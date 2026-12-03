import { FastifyInstance } from 'fastify'
import { EventMailer } from '../mailer/event-mailer'

/**
 * Envio do caso para aprovação do dentista (etapa 4 do workflow).
 * Usado pelo botão "Enviar para aprovação" e pelo envio do relatório (PDF) ou do vídeo de checagem.
 */

export const STAGE_ENVIO_APROVACAO = 4

// Etapas anteriores ao envio: ao subir o relatório ou o vídeo, o caso vai direto ao dentista
export const STATUS_ANTES_DA_APROVACAO = ['IN_PLANNING', 'IN_MOVEMENT', 'LAB_APPROVAL', 'REVISION_REQUESTED']

const NOMES_ETAPAS: Record<number, string> = {
  1: 'Recebimento dos modelos',
  2: 'Preparo dos modelos',
  3: 'Movimento',
  4: 'Status de aprovação enviado',
}

export type NumerosAprovacao = { seriesSuperior: number; seriesInferior: number; guias: number }

/** Valida os alinhadores de cada arcada e as guias de attachment informados pelo laboratório. */
export function lerNumerosAprovacao(body: any): NumerosAprovacao | null {
  const sup = Number(body?.seriesSuperior), inf = Number(body?.seriesInferior), guias = Number(body?.guias ?? 0)
  if (body?.seriesSuperior === undefined || body?.seriesSuperior === '' || body?.seriesInferior === undefined || body?.seriesInferior === '') return null
  if (![sup, inf, guias].every((n) => Number.isInteger(n) && n >= 0) || sup + inf === 0) return null
  return { seriesSuperior: sup, seriesInferior: inf, guias }
}

export const ERRO_NUMEROS_APROVACAO = 'Informe a quantidade de alinhadores superiores e inferiores e de guias de attachment'

/** Dados do planejamento do laboratório + aviso se não bater com o PDF do planejamento (1 série = 2 alinhadores). */
export function planejamentoLab(caseData: any, nums: NumerosAprovacao, userId: string) {
  const dados = { ...nums, preenchidoPor: userId, em: new Date().toISOString() }
  let avisoSeries: string | null = null
  const pdf: any = caseData.checagem
  if (pdf && (pdf.seriesFaseSuperior != null || pdf.seriesFaseInferior != null)
    && (Number(pdf.seriesFaseSuperior || 0) * 2 !== nums.seriesSuperior || Number(pdf.seriesFaseInferior || 0) * 2 !== nums.seriesInferior)) {
    avisoSeries = `Atenção: o PDF do planejamento indica ${pdf.seriesFaseSuperior ?? 0} séries superiores e ${pdf.seriesFaseInferior ?? 0} inferiores (${Number(pdf.seriesFaseSuperior || 0) * 2} e ${Number(pdf.seriesFaseInferior || 0) * 2} alinhadores)`
  }
  return { dados, avisoSeries }
}

/**
 * Envia o caso para "Aguardando aprovação do dentista" ao subir o relatório ou o vídeo da checagem.
 * Etapas anteriores ainda abertas (preparo, movimento) são registradas como concluídas, sem passar pela
 * coluna "Aprovar resp. lab.". Avisa o dentista por notificação e e-mail.
 */
export async function enviarParaAprovacaoPeloArquivo(
  fastify: FastifyInstance,
  caseId: string,
  userId: string,
  nums: NumerosAprovacao,
  origem: 'relatório' | 'vídeo de checagem',
) {
  const caseData: any = await fastify.prisma.case.findUnique({
    where: { id: caseId },
    include: { workflowEvents: { where: { stage: { gt: 0 } }, orderBy: { stage: 'desc' }, take: 1 }, dentist: true },
  })
  if (!caseData) return { enviado: false, avisoSeries: null as string | null }

  const lastStage = caseData.workflowEvents[0]?.stage || 0
  const { dados, avisoSeries } = planejamentoLab(caseData, nums, userId)
  const nota = `Enviado automaticamente para aprovação ao subir o ${origem}`

  const eventos: any[] = []
  // Reenvio após pedido de alteração: registra de novo a etapa 4
  const desde = caseData.status === 'REVISION_REQUESTED' ? Math.min(lastStage + 1, STAGE_ENVIO_APROVACAO) : lastStage + 1
  for (let stage = desde; stage <= STAGE_ENVIO_APROVACAO; stage++) {
    eventos.push(fastify.prisma.workflowEvent.create({
      data: { caseId, stage, stageName: NOMES_ETAPAS[stage], performedBy: userId, notes: stage === STAGE_ENVIO_APROVACAO ? nota : `Concluída automaticamente ao subir o ${origem}` },
    }))
  }
  if (caseData.status === 'REVISION_REQUESTED' && lastStage >= STAGE_ENVIO_APROVACAO) {
    eventos.push(fastify.prisma.workflowEvent.create({
      data: { caseId, stage: STAGE_ENVIO_APROVACAO, stageName: NOMES_ETAPAS[STAGE_ENVIO_APROVACAO], performedBy: userId, notes: `Reenviado para aprovação ao subir o ${origem}` },
    }))
  }

  await fastify.prisma.$transaction([
    ...eventos,
    fastify.prisma.case.update({ where: { id: caseId }, data: { status: 'WAITING_APPROVAL' as any, planejamentoLab: dados as any } }),
    fastify.prisma.caseActivity.create({
      data: { caseId, userId, action: 'SENT_FOR_APPROVAL',
        description: `${nota}: ${nums.seriesSuperior} alinhadores superiores, ${nums.seriesInferior} inferiores e ${nums.guias} guia(s) de attachment` },
    }),
  ])

  const stageName = NOMES_ETAPAS[STAGE_ENVIO_APROVACAO]
  fastify.prisma.notification.create({
    data: {
      userId: caseData.dentistId,
      title: `Caso #${String(caseData.caseNumber).padStart(6, '0')} — ${caseData.patientName}`,
      message: 'Planejamento pronto: aguardando a sua aprovação',
      link: caseData.patientId ? `/patients/${caseData.patientId}` : `/cases/${caseId}`,
    },
  }).catch(() => { /* não crítico */ })
  new EventMailer(fastify).onWorkflowAdvanced(caseData, stageName).catch(() => { /* não crítico */ })

  return { enviado: true, avisoSeries }
}
