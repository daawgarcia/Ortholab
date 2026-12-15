import { FastifyInstance } from 'fastify'
import { Role } from '@prisma/client'
import { authenticate, requireRole, JwtPayload } from '../../plugins/auth'
import { exigirPaciente } from '../acesso/paciente'
import { correiosApi } from '../../services/correios-api'
import { atualizarRastreio, descobrirCodigos, rodadaRastreio } from './rastreio.service'

export async function rastreioRoutes(fastify: FastifyInstance) {
  // rastreios dos casos de um paciente (dentista só vê os próprios)
  fastify.get('/paciente/:patientId', { preHandler: authenticate }, async (request, reply) => {
    const { patientId } = request.params as { patientId: string }
    if (!(await exigirPaciente(fastify.prisma, request.user as JwtPayload, patientId, reply))) return
    const itens = await fastify.prisma.rastreio.findMany({
      where: { case: { patientId } },
      orderBy: { createdAt: 'desc' },
      select: { caseId: true, codigo: true, situacao: true, ultimoEvento: true, ultimoLocal: true, ultimoEventoEm: true, entregueEm: true, consultadoEm: true, eventos: true },
    })
    return { itens, integrado: correiosApi.configurado }
  })

  // equipe: consultar agora os códigos de um caso
  fastify.post('/caso/:caseId/atualizar', { preHandler: requireRole(Role.ADMIN, Role.LAB_TECH, Role.EXPEDITION, Role.FINANCIAL, Role.SELLER) }, async (request, reply) => {
    const { caseId } = request.params as { caseId: string }
    if (!correiosApi.configurado) return reply.status(400).send({ error: 'Integração com os Correios ainda não configurada.' })
    await descobrirCodigos(fastify, caseId)
    const linhas = await fastify.prisma.rastreio.findMany({ where: { caseId }, select: { id: true, caseId: true, codigo: true } })
    if (!linhas.length) return reply.status(404).send({ error: 'Nenhum código de rastreio neste caso.' })
    const out = []
    for (const l of linhas) {
      try { out.push(await atualizarRastreio(fastify, l)) } catch (e: any) { return reply.status(502).send({ error: 'Os Correios não responderam. Tente de novo em instantes.' }) }
    }
    return { itens: out }
  })

  // admin: rodar a varredura agora
  fastify.post('/varrer', { preHandler: requireRole(Role.ADMIN) }, async (_request, reply) => {
    if (!correiosApi.configurado) return reply.status(400).send({ error: 'Integração com os Correios ainda não configurada.' })
    return rodadaRastreio(fastify, 150)
  })
}
