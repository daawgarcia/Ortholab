import { PrismaClient } from '@prisma/client'
import { seriesEstimadasTratamento } from '../services/pricing.utils'

/** MID: pacote de até 52 alinhadores = 26 séries (1 série = 2 alinhadores). */
export const MID_SERIES_CONTRATADAS = 26

// a partir daqui o caso já foi para produção (as séries dele contam como produzidas)
const PRODUZIDO = ['APPROVED', 'PRINTING_3D', 'LABORATORY', 'EXPEDITION', 'SHIPPED', 'COMPLETED']
const EM_ANDAMENTO = ['IN_PLANNING', 'IN_MOVEMENT', 'LAB_APPROVAL', 'WAITING_APPROVAL', 'REVISION_REQUESTED', 'SUBMITTED']

const series = (lab: any) => (lab ? Number(lab.seriesSuperior || 0) + Number(lab.seriesInferior || 0) : 0)

/**
 * Saldo de séries do tratamento contratado do paciente.
 * Contrato = último caso aprovado com pacote Unidade/MID/FULL. Contratadas: Unidade = tratamento estimado
 * (menor número da faixa); MID = 26 séries (52 alinhadores); FULL = ilimitado.
 * Produzidas = séries definidas pelo laboratório nos casos desse paciente, desde o contrato, que já foram para produção.
 */
export async function saldoSeries(prisma: PrismaClient, patientId: string) {
  const casos = await prisma.case.findMany({
    where: { patientId },
    orderBy: { createdAt: 'asc' },
    select: { id: true, caseNumber: true, status: true, createdAt: true, approvedAt: true, planejamentoLab: true, checagem: true,
      service: { select: { name: true, type: true } } },
  })
  const contrato = [...casos].reverse().find(c => c.approvedAt && ['UNIDADE', 'MID', 'FULL'].includes(String(c.service?.type)))
  if (!contrato) return null
  const tipo = String(contrato.service!.type) as 'UNIDADE' | 'MID' | 'FULL'
  let contratadas: number | null = null
  if (tipo === 'MID') contratadas = MID_SERIES_CONTRATADAS
  if (tipo === 'UNIDADE') {
    const est = seriesEstimadasTratamento(contrato.checagem)
    contratadas = est ? est.total : series(contrato.planejamentoLab) || null
  }
  const desde = casos.filter(c => c.createdAt >= contrato.createdAt)
  const produzidas = desde.filter(c => PRODUZIDO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
  const emAndamento = desde.filter(c => EM_ANDAMENTO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
  const excede = contratadas != null && produzidas + emAndamento > contratadas
  return {
    pacote: contrato.service!.name, tipo, contratoCaso: contrato.caseNumber,
    contratadas, produzidas, emAndamento,
    saldo: contratadas != null ? Math.max(0, contratadas - produzidas) : null,
    excede, excedente: excede ? produzidas + emAndamento - (contratadas as number) : 0,
  }
}
