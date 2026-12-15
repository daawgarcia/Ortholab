import { FastifyInstance } from 'fastify'
import { correiosApi } from '../../services/correios-api'

const RE = /\b([A-Z]{2}\d{9}[A-Z]{2})\b/g
const DIAS_ACOMPANHAR = 45

/** Converte "2026-12-15T10:31:00" (horário de Brasília, sem fuso) em Date. */
function dataCorreios(s?: string | null): Date | null {
  if (!s) return null
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}-03:00`)
  return isNaN(d.getTime()) ? null : d
}

/** Cria as linhas de rastreio a partir dos eventos de postagem (etapa 9) com código dos Correios. */
export async function descobrirCodigos(fastify: FastifyInstance, caseId?: string) {
  const desde = new Date(Date.now() - DIAS_ACOMPANHAR * 86400_000)
  const eventos = await fastify.prisma.workflowEvent.findMany({
    where: { ...(caseId ? { caseId } : { createdAt: { gte: desde } }), notes: { not: null } },
    select: { caseId: true, notes: true },
  })
  const pares = new Map<string, { caseId: string; codigo: string }>()
  for (const ev of eventos) for (const m of (ev.notes || '').matchAll(RE)) pares.set(`${ev.caseId}:${m[1]}`, { caseId: ev.caseId, codigo: m[1] })
  // código gravado direto na produção
  const prods = await fastify.prisma.production.findMany({
    where: { trackingCode: { not: null }, ...(caseId ? { caseId } : { shippedAt: { gte: desde } }) },
    select: { caseId: true, trackingCode: true },
  })
  for (const p of prods) if (p.trackingCode && /^[A-Z]{2}\d{9}[A-Z]{2}$/.test(p.trackingCode)) pares.set(`${p.caseId}:${p.trackingCode}`, { caseId: p.caseId, codigo: p.trackingCode })
  if (pares.size) await fastify.prisma.rastreio.createMany({ data: [...pares.values()], skipDuplicates: true })
  return pares.size
}

/** Consulta um código nos Correios e grava o resultado. Caso postado (SHIPPED) e entregue → concluído. */
export async function atualizarRastreio(fastify: FastifyInstance, r: { id: string; caseId: string; codigo: string }) {
  const res = await correiosApi.rastrear(r.codigo)
  const entregueEm = res.entregue ? dataCorreios(res.entregueEm) || new Date() : null
  const situacao = res.entregue ? 'ENTREGUE' : res.encontrado ? 'EM_TRANSITO' : 'NAO_ENCONTRADO'
  const atualizado = await fastify.prisma.rastreio.update({
    where: { id: r.id },
    data: {
      situacao,
      ultimoEvento: res.ultimo?.descricao || res.mensagem || null,
      ultimoLocal: res.ultimo?.local || null,
      ultimoEventoEm: dataCorreios(res.ultimo?.dataHora),
      entregueEm,
      eventos: res.eventos as any,
      consultadoEm: new Date(),
    },
  })
  if (entregueEm) {
    const caso = await fastify.prisma.case.findUnique({ where: { id: r.caseId }, select: { status: true } })
    if (caso?.status === 'SHIPPED') {
      await fastify.prisma.case.update({ where: { id: r.caseId }, data: { status: 'COMPLETED' as any } })
      await fastify.prisma.production.updateMany({ where: { caseId: r.caseId, completedAt: null }, data: { completedAt: entregueEm } })
    }
  }
  return atualizado
}

/** Rodada do job: descobre códigos novos e consulta os que ainda não foram entregues. */
export async function rodadaRastreio(fastify: FastifyInstance, limite = 400) {
  if (!correiosApi.configurado) return { consultados: 0, entregues: 0 }
  await descobrirCodigos(fastify)
  const tresHoras = new Date(Date.now() - 3 * 3600_000)
  const desde = new Date(Date.now() - DIAS_ACOMPANHAR * 86400_000)
  const fila = await fastify.prisma.rastreio.findMany({
    where: {
      situacao: { in: ['PENDENTE', 'EM_TRANSITO', 'NAO_ENCONTRADO'] },
      createdAt: { gte: desde },
      OR: [{ consultadoEm: null }, { consultadoEm: { lt: tresHoras } }],
    },
    orderBy: { consultadoEm: { sort: 'asc', nulls: 'first' } },
    take: limite,
    select: { id: true, caseId: true, codigo: true },
  })
  let entregues = 0, consultados = 0
  for (const r of fila) {
    try {
      const a = await atualizarRastreio(fastify, r)
      consultados++
      if (a.situacao === 'ENTREGUE') entregues++
    } catch (e: any) {
      fastify.log.warn({ codigo: r.codigo, erro: e?.message }, '[rastreio] falha na consulta')
      if (e?.status === 401 || e?.status === 403) break
    }
    await new Promise(res => setTimeout(res, 400))
  }
  return { consultados, entregues }
}

export function startRastreioJob(fastify: FastifyInstance) {
  let rodando = false
  const rodar = async () => {
    const hora = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }))
    if (rodando || hora < 7 || hora > 22) return
    rodando = true
    try {
      const r = await rodadaRastreio(fastify)
      if (r.consultados) fastify.log.info(r, '[rastreio] rodada concluída')
    } catch (e) { fastify.log.error(e, '[rastreio]') } finally { rodando = false }
  }
  setTimeout(rodar, 3 * 60_000)
  const t = setInterval(rodar, 2 * 3600_000)
  return () => clearInterval(t)
}
