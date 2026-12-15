import { FastifyInstance } from 'fastify'
import { authenticate } from '../../plugins/auth'

/** Busca de endereço pelo CEP (ViaCEP, com BrasilAPI de reserva). */
const cache = new Map<string, { t: number; v: any }>()

export async function cepRoutes(fastify: FastifyInstance) {
  fastify.get('/:cep', { preHandler: authenticate, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const cep = String((request.params as any).cep || '').replace(/\D/g, '')
    if (cep.length !== 8) return reply.status(400).send({ error: 'CEP deve ter 8 números.' })
    const c = cache.get(cep)
    if (c && Date.now() - c.t < 7 * 86400_000) return c.v
    let v: any = null
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(6000) })
      const j: any = await r.json()
      if (r.ok && !j.erro) v = { cep, logradouro: j.logradouro || '', bairro: j.bairro || '', cidade: j.localidade || '', uf: j.uf || '' }
    } catch { /* tenta a reserva */ }
    if (!v) {
      try {
        const r = await fetch(`https://brasilapi.com.br/api/cep/v1/${cep}`, { signal: AbortSignal.timeout(6000) })
        const j: any = await r.json()
        if (r.ok && j.city) v = { cep, logradouro: j.street || '', bairro: j.neighborhood || '', cidade: j.city || '', uf: j.state || '' }
      } catch { /* sem resposta */ }
    }
    if (!v) return reply.status(404).send({ error: 'CEP não encontrado.' })
    cache.set(cep, { t: Date.now(), v })
    return v
  })
}
