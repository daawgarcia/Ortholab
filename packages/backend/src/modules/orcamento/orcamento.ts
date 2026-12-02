import { FastifyInstance } from 'fastify'
import { PrismaClient, Role } from '@prisma/client'
import { authenticate, requireRole, JwtPayload } from '../../plugins/auth'
import {
  getCasePricingSnapshot, getProgressiveAlignerDiscountRate, getAllowedInstallmentOptions, isAlignerService,
  midForaDoEnquadramento,
} from '../services/pricing.utils'
import { getPricingContext } from '../financial/pricing-context'
import { calcularFrete, siglaUF } from './frete'
import { normalizarPais } from '../acesso/escopo'
import { continuidadeDoCaso } from '../saldo/saldo-series'

/** Dentista de fora do Brasil: só escolhe o pacote; o faturamento é interno, para o laboratório do país. */
export function semCobrancaDentista(dentist: any) {
  return normalizarPais(dentist?.country) !== 'brasil'
}

/**
 * Orçamento do caso no momento da aprovação:
 * pacote (Unidade/MID/FULL...) + parcelas + desconto progressivo do mês + taxa da checagem (> 30 dias)
 * + frete pelo endereço de entrega (ou zero quando RETIRA).
 */
export async function calcularOrcamento(
  prisma: PrismaClient,
  caso: any, // com dentist, checagem, approvedAt, id, caseNumber, dentistId
  servico: any, // com prices
  opts: { installmentOption?: string | null; deliveryMethod?: string | null; coupon?: any } = {},
) {
  const quandoAprova = caso.approvedAt ? new Date(caso.approvedAt) : new Date()
  const ctx = await getPricingContext(prisma, { ...caso, approvedAt: quandoAprova })
  const progressivo = getProgressiveAlignerDiscountRate(servico.type, ctx.approvedBefore)
  const snap = getCasePricingSnapshot(servico, opts.installmentOption, opts.coupon || null, progressivo, {
    quantity: ctx.quantity, checagemFee: ctx.checagemFee,
  })
  // MID: guias de attachment cobradas pelo preço do alinhador unitário (FULL: inclusas)
  let guias = 0
  let valorGuias = 0
  if (servico.type === 'MID') {
    // guias: informação do laboratório (sem desconto progressivo)
    guias = Number(caso.planejamentoLab?.guias ?? caso.planningFormData?.guiaAttachments ?? 0)
    if (guias > 0) {
      const unidade = await prisma.service.findFirst({
        where: { type: 'UNIDADE', active: true },
        include: { prices: { orderBy: { validFrom: 'desc' } } },
        orderBy: { createdAt: 'desc' },
      })
      const preco = unidade?.prices.find((p: any) => !p.groupId || p.groupId === 'CASH')
      valorGuias = Number(((Number(preco?.price || 0)) * guias).toFixed(2))
    }
  }
  const retira = String(opts.deliveryMethod || '').toUpperCase() === 'RETIRA'
  const frete = retira
    ? { valor: 0, uf: null, cidade: null, origem: 'Retira no laboratório' }
    : await calcularFrete(prisma, caso.dentist)
  const total = Number((snap.finalAmount + valorGuias + (frete.valor || 0)).toFixed(2))
  // Unidade: cobra o tratamento estimado; informa o que vai no primeiro envio (fase definida pelo laboratório / PDF)
  let primeiroEnvio: { superior: number; inferior: number } | null = null
  if (servico.type === 'UNIDADE') {
    const lab = caso.planejamentoLab
    // em alinhadores: o que a equipe informou ou, sem isso, as séries da fase no PDF × 2
    const sup = Number(lab?.seriesSuperior ?? Number(caso.checagem?.seriesFaseSuperior ?? 0) * 2)
    const inf = Number(lab?.seriesInferior ?? Number(caso.checagem?.seriesFaseInferior ?? 0) * 2)
    if (sup + inf > 0) primeiroEnvio = { superior: sup, inferior: inf }
  }
  return {
    servico: { id: servico.id, nome: servico.name, tipo: servico.type },
    seriesTratamento: servico.type === 'UNIDADE' ? ctx.seriesTratamento : null,
    primeiroEnvio,
    parcelas: snap.installmentOption,
    quantidade: servico.type === 'UNIDADE' ? snap.quantity : null,
    precoUnitario: snap.unitPrice,
    valorCheio: snap.baseAmount,
    descontoProgressivo: progressivo,
    casoNoMes: ctx.approvedBefore + 1,
    valorComDesconto: snap.amountAfterProgressive,
    taxaChecagem: snap.checagemFee,
    guiasAttachment: guias ? { quantidade: guias, valor: valorGuias } : null,
    frete,
    entrega: retira ? 'RETIRA' : 'ENTREGA',
    total,
    totalSemFrete: Number((snap.finalAmount + valorGuias).toFixed(2)),
  }
}

/** Aviso fixo de cada pacote, mostrado ao dentista na hora de escolher. */
export const AVISO_PACOTE: Record<string, string> = {
  UNIDADE: 'Valor do tratamento estimado. As séries seguem em envios por fase, sem nova cobrança; se forem necessárias séries além das estimadas, a produção extra terá um novo custo.',
  MID: 'Pacote de até 52 alinhadores.',
  FULL: 'Alinhadores ilimitados.',
}
export const MOTIVO_MID_BLOQUEADO = 'Este pacote não se enquadra no tratamento: o planejamento indica mais de 12 séries por arcada.'

/** Pacote que não pode ser escolhido para este caso (null = pode). */
export function bloqueioPacote(caso: any, tipo: string): string | null {
  if (tipo === 'MID' && midForaDoEnquadramento(caso?.checagem)) return MOTIVO_MID_BLOQUEADO
  return null
}

export async function orcamentoRoutes(fastify: FastifyInstance) {
  /** Opções de pacote com o valor de cada uma, para o dentista escolher ao aprovar. */
  fastify.get('/caso/:caseId', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { caseId } = request.params as { caseId: string }
    const { serviceId, parcelas, entrega } = request.query as any
    const caso = await fastify.prisma.case.findUnique({ where: { id: caseId }, include: { dentist: true } })
    if (!caso) return reply.status(404).send({ error: 'Caso não encontrado' })
    if (user.role === Role.DENTIST && caso.dentistId !== user.id) return reply.status(403).send({ error: 'Acesso negado' })

    const servicos = await fastify.prisma.service.findMany({
      where: serviceId ? { id: serviceId } : { active: true, type: { in: ['UNIDADE', 'MID', 'FULL'] } },
      include: { prices: { orderBy: { validFrom: 'desc' } } },
    })
    const ordem: Record<string, number> = { UNIDADE: 1, MID: 2, FULL: 3 }
    servicos.sort((a, b) => (ordem[a.type] || 9) - (ordem[b.type] || 9))
    // Continuidade do tratamento já contratado: sem escolher pacote; cobra só séries além do contratado
    const continuidade = await continuidadeDoCaso(fastify.prisma, caso)
    if (continuidade) {
      const semCob = semCobrancaDentista(caso.dentist)
      const retira = String(entrega || '').toUpperCase() === 'RETIRA'
      // cada envio paga o frete (ou a dentista retira no laboratório)
      const frete = semCob ? null : retira
        ? { valor: 0, uf: null, cidade: null, origem: 'Retira no laboratório' }
        : await calcularFrete(fastify.prisma, caso.dentist)
      const total = Number(((semCob ? 0 : continuidade.valorExtra) + (frete?.valor || 0)).toFixed(2))
      return { continuidade: { ...continuidade, semCobranca: semCob, frete, entrega: retira ? 'RETIRA' : 'ENTREGA', total }, opcoes: [] }
    }
    if (semCobrancaDentista(caso.dentist)) {
      return {
        semCobranca: true,
        pais: normalizarPais(caso.dentist.country),
        opcoes: servicos.map(s => ({ servico: { id: s.id, nome: s.name, tipo: s.type }, parcelasPermitidas: ['1x'], parcelas: '1x', aviso: AVISO_PACOTE[s.type] || null, bloqueado: bloqueioPacote(caso, s.type) })),
      }
    }
    const opcoes = []
    for (const s of servicos) {
      const permitidas = getAllowedInstallmentOptions(s as any)
      const p = permitidas.includes(String(parcelas || '1x')) ? String(parcelas || '1x') : '1x'
      const extra = { parcelasPermitidas: permitidas, aviso: AVISO_PACOTE[s.type] || null, bloqueado: bloqueioPacote(caso, s.type) }
      try {
        opcoes.push({ ...(await calcularOrcamento(fastify.prisma, caso, s, { installmentOption: p, deliveryMethod: entrega })), ...extra })
      } catch (err: any) {
        opcoes.push({ servico: { id: s.id, nome: s.name, tipo: s.type }, erro: err.message, ...extra })
      }
    }
    return {
      opcoes,
      endereco: {
        uf: siglaUF(caso.dentist.deliveryState) || siglaUF(caso.dentist.state),
        cidade: caso.dentist.deliveryCity || caso.dentist.city,
      },
    }
  })

  // ---- tabela de frete (admin)
  fastify.get('/frete', { preHandler: authenticate }, async () => {
    const faixas = await fastify.prisma.freightRate.findMany({ orderBy: [{ uf: 'asc' }, { cidade: 'asc' }] })
    return { faixas }
  })

  fastify.put('/frete', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const { faixas } = request.body as { faixas: Array<{ uf: string; cidade?: string | null; valor: number; prazoDias?: number | null }> }
    if (!Array.isArray(faixas) || !faixas.length) return reply.status(400).send({ error: 'Envie a tabela de frete' })
    const limpas = faixas
      .map(f => ({ uf: siglaUF(f.uf) || '', cidade: f.cidade?.trim() || null, valor: Number(f.valor), prazoDias: f.prazoDias ? Number(f.prazoDias) : null }))
      .filter(f => f.uf && Number.isFinite(f.valor) && f.valor >= 0)
    await fastify.prisma.$transaction([
      fastify.prisma.freightRate.deleteMany({}),
      fastify.prisma.freightRate.createMany({ data: limpas }),
    ])
    await fastify.audit.log(request, { action: 'admin.frete_atualizado', metadata: { linhas: limpas.length } })
    return { ok: true, linhas: limpas.length }
  })
}

export { isAlignerService }
