import { FastifyInstance } from 'fastify'
import { Role } from '@prisma/client'
import { requireRole } from '../../plugins/auth'
import { cifrar, decifrar } from '../../lib/segredos'
import { CorreiosApi, CorreiosConfig, correiosApi } from '../../services/correios-api'

/** Admin > Configurações > Correios: usuário do Meu Correios, código de acesso às APIs e cartão de postagem. */
const CHAVE = 'correios_config'
type Salvo = CorreiosConfig & { atualizadoEm?: string; atualizadoPor?: string }

export async function carregarCorreios(fastify: FastifyInstance) {
  const s = await fastify.prisma.systemSetting.findUnique({ where: { key: CHAVE } })
  const c = s ? decifrar<Salvo>('correios', s.value) : null
  correiosApi.configurar(c?.usuario ? { usuario: c.usuario, codigoAcesso: c.codigoAcesso, cartao: c.cartao } : null)
  return c
}

export async function correiosConfigRoutes(fastify: FastifyInstance) {
  try { await carregarCorreios(fastify) } catch (e) { fastify.log.error(e, 'Falha ao carregar configuração dos Correios') }

  const resumo = async () => {
    const s = await fastify.prisma.systemSetting.findUnique({ where: { key: CHAVE } })
    const c = s ? decifrar<Salvo>('correios', s.value) : null
    const [total, entregues, transito] = await Promise.all([
      fastify.prisma.rastreio.count(),
      fastify.prisma.rastreio.count({ where: { situacao: 'ENTREGUE' } }),
      fastify.prisma.rastreio.count({ where: { situacao: 'EM_TRANSITO' } }),
    ])
    const ultima = await fastify.prisma.rastreio.findFirst({ where: { consultadoEm: { not: null } }, orderBy: { consultadoEm: 'desc' }, select: { consultadoEm: true } })
    return {
      configurado: correiosApi.configurado,
      ...(correiosApi.resumo || { usuario: '', cartao: '', finalCodigo: '' }),
      atualizadoEm: c?.atualizadoEm || null,
      atualizadoPor: c?.atualizadoPor || null,
      rastreios: { total, entregues, transito, ultimaConsulta: ultima?.consultadoEm || null },
    }
  }

  fastify.get('/', { preHandler: requireRole(Role.ADMIN) }, async () => resumo())

  fastify.put('/', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const b = (request.body || {}) as { usuario?: string; codigoAcesso?: string; cartao?: string }
    const usuario = String(b.usuario || '').trim()
    const cartao = String(b.cartao || '').replace(/\D/g, '')
    const atualS = await fastify.prisma.systemSetting.findUnique({ where: { key: CHAVE } })
    const atual = atualS ? decifrar<Salvo>('correios', atualS.value) : null
    const codigoAcesso = String(b.codigoAcesso || '').trim() || (atual?.usuario === usuario ? atual.codigoAcesso : '')
    if (!usuario) return reply.status(400).send({ error: 'Informe o usuário do Meu Correios.' })
    if (!/^\d{8,12}$/.test(cartao)) return reply.status(400).send({ error: 'Informe o número do cartão de postagem (só números).' })
    if (!codigoAcesso) return reply.status(400).send({ error: 'Cole o código de acesso às APIs.' })

    const cfg = { usuario, codigoAcesso, cartao }
    try {
      await CorreiosApi.gerarToken(cfg)
    } catch (e: any) {
      await fastify.audit.log(request, { action: 'admin.correios_config', status: 'FAILED', metadata: { usuario, cartao, status: e?.status } })
      const msg = e?.status === 401 || e?.status === 403 || e?.status === 400
        ? 'Os Correios recusaram o usuário, o código de acesso ou o cartão de postagem.'
        : 'Não foi possível falar com os Correios agora. Tente de novo em alguns minutos.'
      return reply.status(400).send({ error: `Não salvei: ${msg}` })
    }
    const user = request.user as any
    const value = cifrar('correios', { ...cfg, atualizadoEm: new Date().toISOString(), atualizadoPor: user?.name || user?.email } as Salvo)
    await fastify.prisma.systemSetting.upsert({ where: { key: CHAVE }, update: { value }, create: { key: CHAVE, value } })
    correiosApi.configurar(cfg)
    await fastify.audit.log(request, { action: 'admin.correios_config', status: 'OK', metadata: { usuario, cartao, codigoTrocado: !!b.codigoAcesso } })
    return { ok: true, ...(await resumo()) }
  })
}
