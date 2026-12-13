import { PrismaClient, Role } from '@prisma/client'
import type { JwtPayload } from '../../plugins/auth'
import { dentistaNoEscopo } from './escopo'

/**
 * O usuário pode mexer neste paciente?
 *  - Dentista: só nos próprios pacientes.
 *  - Equipe/Vendas/Admin: conforme o país (funcionário estrangeiro só o seu país).
 */
export async function acessoPaciente(prisma: PrismaClient, user: JwtPayload, patientId?: string | null): Promise<'OK' | 'NAO_EXISTE' | 'NEGADO'> {
  if (!patientId) return 'NAO_EXISTE'
  const p = await prisma.patient.findUnique({ where: { id: patientId }, select: { dentistId: true } })
  if (!p) return 'NAO_EXISTE'
  if (user.role === Role.DENTIST) return p.dentistId === user.id ? 'OK' : 'NEGADO'
  return (await dentistaNoEscopo(prisma, user, p.dentistId)) ? 'OK' : 'NEGADO'
}

/** Responde 404/403 e devolve false quando não pode. */
export async function exigirPaciente(prisma: PrismaClient, user: JwtPayload, patientId: string | null | undefined, reply: any): Promise<boolean> {
  const r = await acessoPaciente(prisma, user, patientId)
  if (r === 'OK') return true
  reply.status(r === 'NAO_EXISTE' ? 404 : 403).send({ error: r === 'NAO_EXISTE' ? 'Paciente não encontrado' : 'Acesso negado' })
  return false
}
