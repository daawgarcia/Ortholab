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

/**
 * Caso de CONTINUIDADE: o paciente já tem um tratamento contratado (Unidade/MID/FULL aprovado antes deste caso).
 * A dentista só aprova, sem escolher pacote nem pagar de novo; séries além do contratado (Unidade/MID)
 * são cobradas a R$ 95 por alinhador (2 alinhadores por série). FULL: ilimitado.
 */
export async function continuidadeDoCaso(prisma: PrismaClient, caso: { id: string; patientId: string | null; createdAt: Date; serviceId?: string | null; planejamentoLab?: any; checagem?: any }) {
  if (!caso.patientId || caso.serviceId) return null
  const casos = await prisma.case.findMany({
    where: { patientId: caso.patientId, id: { not: caso.id }, createdAt: { lt: caso.createdAt } },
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
  const produzidas = casos.filter(c => c.createdAt >= contrato.createdAt && PRODUZIDO.includes(c.status as any))
    .reduce((n, c) => n + series(c.planejamentoLab), 0)
  const esteEnvio = series(caso.planejamentoLab)
    || Number(caso.checagem?.seriesFaseSuperior || 0) + Number(caso.checagem?.seriesFaseInferior || 0)
  const excedentes = contratadas == null ? 0 : Math.min(esteEnvio, Math.max(0, produzidas + esteEnvio - contratadas))
  const unidade = excedentes > 0
    ? await prisma.service.findFirst({ where: { type: 'UNIDADE', active: true }, include: { prices: { orderBy: { validFrom: 'desc' } } }, orderBy: { createdAt: 'desc' } })
    : null
  const precoAlinhador = Number(unidade?.prices.find((p: any) => !p.groupId || p.groupId === 'CASH')?.price || 95)
  const precoSerie = precoAlinhador * 2
  return {
    pacote: contrato.service!.name, tipo, contratoCaso: contrato.caseNumber,
    contratadas, produzidas, esteEnvio,
    saldoAntes: contratadas != null ? Math.max(0, contratadas - produzidas) : null,
    excedentes, precoSerie, valorExtra: Number((excedentes * precoSerie).toFixed(2)),
  }
}
