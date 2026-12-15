import { FastifyInstance } from 'fastify'
import { Role } from '@prisma/client'
import { requireRole, JwtPayload } from '../../plugins/auth'
import { correiosApi } from '../../services/correios-api'

/**
 * Etiqueta dos Correios direto do Ortholab (API Pré-postagem do contrato).
 * Destinatário = endereço de envio da dentista; remetente e pacote padrão ficam em Configurações.
 */
const CHAVE = 'correios_etiqueta'
const EQUIPE = [Role.ADMIN, Role.LAB_TECH, Role.EXPEDITION, Role.FINANCIAL]

export type ConfigEtiqueta = {
  remetente: { nome: string; cpfCnpj: string; telefone: string; email: string; cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string }
  codigoServico: string
  pesoGramas: string
  alturaCm: string
  larguraCm: string
  comprimentoCm: string
  conteudo: string
  valorConteudo: string
}

const PADRAO: ConfigEtiqueta = {
  remetente: { nome: 'Esthetic Aligner', cpfCnpj: '', telefone: '', email: '', cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' },
  codigoServico: '03220',
  pesoGramas: '300',
  alturaCm: '5',
  larguraCm: '15',
  comprimentoCm: '20',
  conteudo: 'Alinhadores ortodônticos',
  valorConteudo: '100,00',
}

const so = (v?: string | null) => String(v || '').replace(/\D/g, '')
function telefone(v?: string | null) {
  let d = so(v)
  if (d.startsWith('55') && d.length > 11) d = d.slice(2)
  if (d.length < 10) return null
  return { ddd: d.slice(0, 2), numero: d.slice(2) }
}

async function lerConfig(fastify: FastifyInstance): Promise<ConfigEtiqueta> {
  const s = await fastify.prisma.systemSetting.findUnique({ where: { key: CHAVE } })
  if (!s) return PADRAO
  try { const j = JSON.parse(s.value); return { ...PADRAO, ...j, remetente: { ...PADRAO.remetente, ...(j.remetente || {}) } } } catch { return PADRAO }
}

function faltasRemetente(c: ConfigEtiqueta) {
  const r = c.remetente, f: string[] = []
  if (!r.nome) f.push('nome do remetente')
  if (so(r.cep).length !== 8) f.push('CEP do remetente')
  if (!r.logradouro || !r.numero || !r.bairro || !r.cidade || !/^[A-Z]{2}$/i.test(r.uf)) f.push('endereço do remetente')
  if (!so(c.codigoServico)) f.push('serviço (SEDEX/PAC)')
  if (!(Number(c.pesoGramas) > 0)) f.push('peso do pacote')
  return f
}

function destinoDoDentista(d: any) {
  const end = {
    nome: d?.name || '',
    clinica: d?.clinic || '',
    cep: so(d?.deliveryZip),
    logradouro: d?.deliveryStreet || '',
    numero: d?.deliveryNumber || '',
    complemento: d?.deliveryComplement || '',
    bairro: d?.deliveryNeighborhood || '',
    cidade: d?.deliveryCity || '',
    uf: String(d?.deliveryState || '').trim().toUpperCase(),
    celular: d?.deliveryMobile || d?.phone || '',
    telefone: d?.deliveryPhone || '',
    email: d?.email || '',
    cpfCnpj: so(d?.cnpj || d?.cpf),
  }
  const faltando: string[] = []
  if (end.cep.length !== 8) faltando.push('CEP')
  if (!end.logradouro) faltando.push('rua')
  if (!end.numero) faltando.push('número')
  if (!end.bairro) faltando.push('bairro')
  if (!end.cidade) faltando.push('cidade')
  if (!/^[A-Z]{2}$/.test(end.uf)) faltando.push('UF')
  return { end, faltando }
}

export async function etiquetasRoutes(fastify: FastifyInstance) {
  fastify.get('/config', { preHandler: requireRole(...EQUIPE) }, async () => {
    const c = await lerConfig(fastify)
    return { ...c, faltando: faltasRemetente(c), integrado: correiosApi.configurado }
  })

  fastify.put('/config', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const b = (request.body || {}) as Partial<ConfigEtiqueta>
    const atual = await lerConfig(fastify)
    const nova: ConfigEtiqueta = {
      ...atual, ...b,
      remetente: { ...atual.remetente, ...(b.remetente || {}) },
    }
    nova.remetente.cep = so(nova.remetente.cep)
    nova.remetente.uf = String(nova.remetente.uf || '').toUpperCase().slice(0, 2)
    nova.codigoServico = so(nova.codigoServico)
    await fastify.prisma.systemSetting.upsert({ where: { key: CHAVE }, update: { value: JSON.stringify(nova) }, create: { key: CHAVE, value: JSON.stringify(nova) } })
    await fastify.audit.log(request, { action: 'admin.correios_etiqueta_config', status: 'OK' })
    return { ...nova, faltando: faltasRemetente(nova) }
  })

  // situação do caso: destino, pendências e etiquetas já geradas
  fastify.get('/caso/:caseId', { preHandler: requireRole(...EQUIPE) }, async (request, reply) => {
    const { caseId } = request.params as { caseId: string }
    const caso = await fastify.prisma.case.findUnique({ where: { id: caseId }, include: { dentist: true } })
    if (!caso) return reply.status(404).send({ error: 'Caso não encontrado' })
    const cfg = await lerConfig(fastify)
    const { end, faltando } = destinoDoDentista(caso.dentist)
    const etiquetas = await fastify.prisma.etiqueta.findMany({ where: { caseId }, orderBy: { createdAt: 'desc' } })
    return {
      integrado: correiosApi.configurado,
      retira: (caso as any).deliveryMethod === 'RETIRA',
      destino: end,
      dentistId: caso.dentistId,
      faltandoDestino: faltando,
      faltandoConfig: faltasRemetente(cfg),
      etiquetas,
    }
  })

  fastify.post('/caso/:caseId', { preHandler: requireRole(...EQUIPE) }, async (request, reply) => {
    const { caseId } = request.params as { caseId: string }
    if (!correiosApi.configurado) return reply.status(400).send({ error: 'Integração com os Correios ainda não configurada (Configurações).' })
    const caso = await fastify.prisma.case.findUnique({ where: { id: caseId }, include: { dentist: true } })
    if (!caso) return reply.status(404).send({ error: 'Caso não encontrado' })
    const ativa = await fastify.prisma.etiqueta.findFirst({ where: { caseId, situacao: 'ATIVA' } })
    if (ativa) return reply.status(400).send({ error: `Este caso já tem etiqueta (${ativa.codigoObjeto || 'gerada'}). Cancele antes de gerar outra.` })
    const cfg = await lerConfig(fastify)
    const fc = faltasRemetente(cfg)
    if (fc.length) return reply.status(400).send({ error: `Complete em Configurações: ${fc.join(', ')}.` })
    const { end, faltando } = destinoDoDentista(caso.dentist)
    if (faltando.length) return reply.status(400).send({ error: `Endereço de envio da dentista incompleto: falta ${faltando.join(', ')}.` })

    const r = cfg.remetente
    const telR = telefone(r.telefone)
    const cel = telefone(end.celular)
    const fixo = telefone(end.telefone)
    const corpo: Record<string, unknown> = {
      remetente: {
        nome: r.nome.slice(0, 50),
        ...(so(r.cpfCnpj) ? { cpfCnpj: so(r.cpfCnpj) } : {}),
        ...(r.email ? { email: r.email } : {}),
        ...(telR ? (telR.numero.length === 9 ? { dddCelular: telR.ddd, celular: telR.numero } : { dddTelefone: telR.ddd, telefone: telR.numero }) : {}),
        endereco: { cep: so(r.cep), logradouro: r.logradouro, numero: r.numero, complemento: r.complemento || undefined, bairro: r.bairro, cidade: r.cidade, uf: r.uf.toUpperCase() },
      },
      destinatario: {
        nome: (end.nome || end.clinica).slice(0, 50),
        ...(end.cpfCnpj ? { cpfCnpj: end.cpfCnpj } : {}),
        ...(end.email ? { email: end.email } : {}),
        ...(cel && cel.numero.length === 9 ? { dddCelular: cel.ddd, celular: cel.numero } : {}),
        ...(fixo && fixo.numero.length === 8 ? { dddTelefone: fixo.ddd, telefone: fixo.numero } : {}),
        endereco: {
          cep: end.cep, logradouro: end.logradouro, numero: end.numero,
          complemento: [end.complemento, end.clinica && end.clinica !== end.nome ? end.clinica : ''].filter(Boolean).join(' - ').slice(0, 30) || undefined,
          bairro: end.bairro, cidade: end.cidade, uf: end.uf,
        },
      },
      codigoServico: so(cfg.codigoServico),
      itensDeclaracaoConteudo: [{ conteudo: cfg.conteudo || 'Alinhadores ortodônticos', quantidade: '1', valor: String(cfg.valorConteudo || '100,00').replace('.', ',') }],
      pesoInformado: String(Math.round(Number(cfg.pesoGramas))),
      codigoFormatoObjetoInformado: '2',
      alturaInformada: String(cfg.alturaCm || ''),
      larguraInformada: String(cfg.larguraCm || ''),
      comprimentoInformado: String(cfg.comprimentoCm || ''),
      cienteObjetoNaoProibido: '1',
      emiteDCe: 'S', // os Correios emitem a declaração de conteúdo eletrônica
      observacao: `Caso ${caso.caseNumber}`.slice(0, 50),
    }
    let pre: { id: string; codigoObjeto: string | null }
    try {
      pre = await correiosApi.prepostar(corpo)
    } catch (e: any) {
      await fastify.audit.log(request, { action: 'etiqueta.criar', status: 'FAILED', resource: 'Case', resourceId: caseId, metadata: { erro: String(e?.message).slice(0, 300) } })
      return reply.status(400).send({ error: `Os Correios recusaram a etiqueta: ${String(e?.message || '').slice(0, 300)}` })
    }
    const user = request.user as JwtPayload
    const etq = await fastify.prisma.etiqueta.create({
      data: { caseId, idPrePostagem: pre.id, codigoObjeto: pre.codigoObjeto, codigoServico: so(cfg.codigoServico), destinatario: end as any, criadoPorId: user.id },
    })
    if (pre.codigoObjeto) {
      await fastify.prisma.rastreio.createMany({ data: [{ caseId, codigo: pre.codigoObjeto }], skipDuplicates: true }).catch(() => {})
    }
    await fastify.audit.log(request, { action: 'etiqueta.criar', status: 'OK', resource: 'Case', resourceId: caseId, metadata: { codigoObjeto: pre.codigoObjeto } })
    return { etiqueta: etq }
  })

  fastify.get('/:id/pdf', { preHandler: requireRole(...EQUIPE) }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const etq = await fastify.prisma.etiqueta.findUnique({ where: { id } })
    if (!etq || etq.situacao !== 'ATIVA') return reply.status(404).send({ error: 'Etiqueta não encontrada' })
    try {
      const pdf = await correiosApi.etiquetaPdf(etq.idPrePostagem)
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `inline; filename="etiqueta-${etq.codigoObjeto || etq.id}.pdf"`)
        .send(pdf)
    } catch (e: any) {
      return reply.status(502).send({ error: String(e?.message || 'Falha ao gerar a etiqueta').slice(0, 300) })
    }
  })

  fastify.delete('/:id', { preHandler: requireRole(...EQUIPE) }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const etq = await fastify.prisma.etiqueta.findUnique({ where: { id } })
    if (!etq || etq.situacao !== 'ATIVA') return reply.status(404).send({ error: 'Etiqueta não encontrada' })
    try { await correiosApi.cancelarPrepostagem(etq.idPrePostagem) } catch (e: any) {
      return reply.status(400).send({ error: `Os Correios não cancelaram: ${String(e?.message || '').slice(0, 300)}` })
    }
    await fastify.prisma.etiqueta.update({ where: { id }, data: { situacao: 'CANCELADA', canceladaEm: new Date() } })
    if (etq.codigoObjeto) await fastify.prisma.rastreio.deleteMany({ where: { caseId: etq.caseId, codigo: etq.codigoObjeto, situacao: { in: ['PENDENTE', 'NAO_ENCONTRADO'] } } })
    await fastify.audit.log(request, { action: 'etiqueta.cancelar', status: 'OK', resource: 'Case', resourceId: etq.caseId, metadata: { codigoObjeto: etq.codigoObjeto } })
    return { ok: true }
  })
}
