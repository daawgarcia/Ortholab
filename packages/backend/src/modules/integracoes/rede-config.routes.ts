import { FastifyInstance } from 'fastify'
import crypto from 'crypto'
import { Role } from '@prisma/client'
import { requireRole } from '../../plugins/auth'
import { RedeService } from '../../plugins/rede'

/**
 * Admin > Configurações > Rede: o admin cola o PV e a chave de integração na tela.
 * A chave fica criptografada no banco (AES-256-GCM) e nunca volta para o navegador.
 */
const CHAVE = 'rede_config'

type Config = {
  pv: string
  token: string
  ambiente: 'sandbox' | 'production'
  webhookAuth?: string
  webhookRegistradoEm?: string
  atualizadoEm?: string
  atualizadoPor?: string
}

function chaveCripto() {
  return crypto.createHash('sha256').update(`ortholab2:rede:${process.env.JWT_SECRET || ''}`).digest()
}
function cifrar(obj: Config): string {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', chaveCripto(), iv)
  const dados = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()])
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), dados.toString('base64')].join('.')
}
function decifrar(txt: string): Config | null {
  try {
    const [v, iv, tag, dados] = txt.split('.')
    if (v !== 'v1') return null
    const d = crypto.createDecipheriv('aes-256-gcm', chaveCripto(), Buffer.from(iv, 'base64'))
    d.setAuthTag(Buffer.from(tag, 'base64'))
    return JSON.parse(Buffer.concat([d.update(Buffer.from(dados, 'base64')), d.final()]).toString('utf8'))
  } catch { return null }
}

export async function redeConfigRoutes(fastify: FastifyInstance) {
  const ler = async (): Promise<Config | null> => {
    const s = await fastify.prisma.systemSetting.findUnique({ where: { key: CHAVE } })
    return s ? decifrar(s.value) : null
  }
  const gravar = async (c: Config) => {
    const value = cifrar(c)
    await fastify.prisma.systemSetting.upsert({ where: { key: CHAVE }, update: { value }, create: { key: CHAVE, value } })
  }

  // ao subir o servidor: a configuração salva na tela vale mais que a do .env
  try {
    const c = await ler()
    if (c?.pv && c?.token) {
      fastify.rede.aplicar({ pv: c.pv, token: c.token, ambiente: c.ambiente, webhookAuth: c.webhookAuth || fastify.rede.webhookAuth })
      fastify.rede.origem = 'tela'
    }
  } catch (e) { fastify.log.error(e, 'Falha ao carregar configuração da Rede') }

  const appUrl = () => (process.env.APP_URL || 'https://ortholab2.estheticaligner.com.br').replace(/\/$/, '')

  const resumo = async () => {
    const c = await ler()
    const r = fastify.rede
    return {
      configurado: r.isConfigured,
      origem: r.origem,
      pv: r.pvAtual || '',
      ambiente: r.ambiente,
      finalChave: r.finalChave,
      webhookUrl: `${appUrl()}/api/dentist-financial/webhooks/pix`,
      webhookRegistradoEm: c?.webhookRegistradoEm || null,
      atualizadoEm: c?.atualizadoEm || null,
      atualizadoPor: c?.atualizadoPor || null,
    }
  }

  fastify.get('/', { preHandler: requireRole(Role.ADMIN) }, async () => resumo())

  fastify.put('/', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const b = (request.body || {}) as { pv?: string; chave?: string; ambiente?: string }
    const pv = String(b.pv || '').replace(/\D/g, '')
    const ambiente = b.ambiente === 'sandbox' ? 'sandbox' : 'production'
    const chaveNova = String(b.chave || '').trim()
    if (!/^\d{6,12}$/.test(pv)) return reply.status(400).send({ error: 'Informe o número da filial (PV) só com números.' })
    const atual = await ler()
    const token = chaveNova || (atual?.pv === pv ? atual.token : '') || (fastify.rede.pvAtual === pv && fastify.rede.isConfigured ? fastify.rede.tokenAtual : '')
    if (!token) return reply.status(400).send({ error: 'Cole a chave de integração.' })
    if (!/^[A-Za-z0-9-]{16,128}$/.test(token)) return reply.status(400).send({ error: 'A chave de integração parece incompleta. Copie de novo no Portal Rede.' })

    const teste = await RedeService.testar(pv, token, ambiente)
    if (!teste.ok) {
      await fastify.audit.log(request, { action: 'admin.rede_config', status: 'FAILED', metadata: { pv, ambiente, motivo: teste.mensagem } })
      return reply.status(400).send({ error: `Não salvei: ${teste.mensagem}` })
    }
    const user = request.user as any
    const webhookAuth = atual?.webhookAuth || fastify.rede.webhookAuth || ('Basic ' + Buffer.from(`ortholab:${crypto.randomBytes(24).toString('hex')}`).toString('base64'))
    const nova: Config = {
      pv, token, ambiente, webhookAuth,
      webhookRegistradoEm: atual?.pv === pv && atual?.ambiente === ambiente ? atual.webhookRegistradoEm : undefined,
      atualizadoEm: new Date().toISOString(),
      atualizadoPor: user?.name || user?.email,
    }
    await gravar(nova)
    fastify.rede.aplicar({ pv, token, ambiente, webhookAuth })
    fastify.rede.origem = 'tela'
    await fastify.audit.log(request, { action: 'admin.rede_config', status: 'OK', metadata: { pv, ambiente, chaveTrocada: !!chaveNova } })
    return { ok: true, mensagem: teste.mensagem, ...(await resumo()) }
  })

  fastify.post('/testar', { preHandler: requireRole(Role.ADMIN) }, async (_request, reply) => {
    if (!fastify.rede.isConfigured) return reply.status(400).send({ error: 'A Rede ainda não está configurada.' })
    const t = await RedeService.testar(fastify.rede.pvAtual, fastify.rede.tokenAtual, fastify.rede.ambiente)
    return t.ok ? { ok: true, mensagem: t.mensagem } : reply.status(400).send({ error: t.mensagem })
  })

  fastify.post('/registrar-webhook', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    if (!fastify.rede.isConfigured) return reply.status(400).send({ error: 'Salve o PV e a chave antes.' })
    const atual = await ler()
    if (!atual) return reply.status(400).send({ error: 'Salve o PV e a chave nesta tela antes de registrar o aviso de PIX.' })
    const url = `${appUrl()}/api/dentist-financial/webhooks/pix`
    try {
      await fastify.rede.registerPixWebhookUrl(url)
    } catch (e: any) {
      await fastify.audit.log(request, { action: 'admin.rede_webhook', status: 'FAILED', metadata: { erro: String(e?.message || e).slice(0, 300) } })
      return reply.status(400).send({ error: 'A Rede não aceitou o registro do aviso de PIX. ' + String(e?.message || '').slice(0, 200) })
    }
    await gravar({ ...atual, webhookRegistradoEm: new Date().toISOString() })
    await fastify.audit.log(request, { action: 'admin.rede_webhook', status: 'OK', metadata: { url } })
    return { ok: true, webhookUrl: url }
  })
}
