import { PrismaClient } from '@prisma/client'
import { seriesEstimadasTratamento } from '../services/pricing.utils'

/**
 * Tudo aqui é contado em ALINHADORES (a equipe lança alinhadores por arcada; o PDF traz séries, × 2).
 * MID: pacote de até 52 alinhadores.
 */
export const MID_ALINHADORES_CONTRATADOS = 52

// a partir daqui o caso já foi para produção (as séries dele contam como produzidas)
const PRODUZIDO = ['APPROVED', 'PRINTING_3D', 'LABORATORY', 'EXPEDITION', 'SHIPPED', 'COMPLETED']
const EM_ANDAMENTO = ['IN_PLANNING', 'IN_MOVEMENT', 'LAB_APPROVAL', 'WAITING_APPROVAL', 'REVISION_REQUESTED', 'SUBMITTED']

/** Alinhadores informados pela equipe no envio para aprovação (superiores + inferiores). */
const series = (lab: any) => (lab ? Number(lab.seriesSuperior || 0) + Number(lab.seriesInferior || 0) : 0)

type Pacote = { tipo: 'UNIDADE' | 'MID' | 'FULL'; nome: string }
const NOMES: Record<string, string> = { UNIDADE: 'EA Unidade', MID: 'EA MID', FULL: 'EA FULL' }
/** Pacote do caso: o do Ortholab 2 (serviço) ou, nos casos vindos do Ortholab 1, o tipo de faturamento (unit/MID/FULL). */
function pacoteDoCaso(c: { service?: { name: string; type: string } | null; billingType?: string | null }): Pacote | null {
  const t = String(c.service?.type || '').toUpperCase()
  if (['UNIDADE', 'MID', 'FULL'].includes(t)) return { tipo: t as Pacote['tipo'], nome: c.service!.name }
  const b = String(c.billingType || '').trim().toUpperCase()
  const tipo = b === 'UNIT' || b === 'UNIDADE' ? 'UNIDADE' : b === 'MID' ? 'MID' : b === 'FULL' ? 'FULL' : null
  return tipo ? { tipo, nome: NOMES[tipo] } : null
}
const SELECT = { id: true, caseNumber: true, status: true, createdAt: true, approvedAt: true, planejamentoLab: true, checagem: true, billingType: true, legacyId: true,
  service: { select: { name: true, type: true } } } as const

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
    select: SELECT,
  })
  const contrato = [...casos].reverse().find(c => c.approvedAt && pacoteDoCaso(c))
  if (!contrato) {
    // sem pacote registrado (casos antigos do Ortholab 1): mostra só o total de séries produzidas
    const produzidas = casos.filter(c => PRODUZIDO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
    const emAndamento = casos.filter(c => EM_ANDAMENTO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
    if (!produzidas && !emAndamento) return null
    return { pacote: null, tipo: null, contratoCaso: null, contratadas: null, produzidas, emAndamento, saldo: null, excede: false, excedente: 0, semPacote: true }
  }
  const pac = pacoteDoCaso(contrato)!
  const tipo = pac.tipo
  if (tipo === 'UNIDADE' && contrato.legacyId) {
    // Unidade do Ortholab 1: paga por fase, não tem saldo — só mostra o que já foi produzido
    const desdeU = casos.filter(c => c.createdAt >= contrato.createdAt)
    const produzidasU = desdeU.filter(c => PRODUZIDO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
    const andamentoU = desdeU.filter(c => EM_ANDAMENTO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
    return { pacote: pac.nome, tipo, contratoCaso: contrato.caseNumber, semPacote: false, porFase: true,
      contratadas: null, produzidas: produzidasU, emAndamento: andamentoU, saldo: null, excede: false, excedente: 0 }
  }
  let contratadas: number | null = null
  if (tipo === 'MID') contratadas = MID_ALINHADORES_CONTRATADOS
  if (tipo === 'UNIDADE') {
    // Ortholab 1: a Unidade era paga por fase, então o contratado é o que aquela fase produziu
    const est = contrato.legacyId ? null : seriesEstimadasTratamento(contrato.checagem)
    contratadas = est ? est.total * 2 : series(contrato.planejamentoLab) || null
  }
  const desde = casos.filter(c => c.createdAt >= contrato.createdAt)
  const produzidas = desde.filter(c => PRODUZIDO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
  const emAndamento = desde.filter(c => EM_ANDAMENTO.includes(c.status as any)).reduce((n, c) => n + series(c.planejamentoLab), 0)
  const excede = contratadas != null && produzidas + emAndamento > contratadas
  return {
    pacote: pac.nome, tipo, contratoCaso: contrato.caseNumber, semPacote: false, porFase: false,
    contratadas, produzidas, emAndamento,
    saldo: contratadas != null ? Math.max(0, contratadas - produzidas) : null,
    excede, excedente: excede ? produzidas + emAndamento - (contratadas as number) : 0,
  }
}

/**
 * Caso de CONTINUIDADE: o paciente já tem um tratamento contratado (Unidade/MID/FULL aprovado antes deste caso).
 * A dentista só aprova, sem escolher pacote nem pagar de novo; séries além do contratado (Unidade/MID)
 * são cobrados a R$ 95 por alinhador. FULL: ilimitado. Quantidades em alinhadores.
 */
export async function continuidadeDoCaso(prisma: PrismaClient, caso: { id: string; patientId: string | null; createdAt: Date; serviceId?: string | null; planejamentoLab?: any; checagem?: any }) {
  if (!caso.patientId || caso.serviceId) return null
  const casos = await prisma.case.findMany({
    where: { patientId: caso.patientId, id: { not: caso.id }, createdAt: { lt: caso.createdAt } },
    orderBy: { createdAt: 'asc' },
    select: SELECT,
  })
  const contrato = [...casos].reverse().find(c => c.approvedAt && pacoteDoCaso(c))
  if (!contrato) return null
  const pac = pacoteDoCaso(contrato)!
  const tipo = pac.tipo
  // Unidade do Ortholab 1 era paga por fase: a próxima fase escolhe pacote normalmente
  if (tipo === 'UNIDADE' && contrato.legacyId) return null
  let contratadas: number | null = null
  if (tipo === 'MID') contratadas = MID_ALINHADORES_CONTRATADOS
  if (tipo === 'UNIDADE') {
    // Ortholab 1: a Unidade era paga por fase, então o contratado é o que aquela fase produziu
    const est = contrato.legacyId ? null : seriesEstimadasTratamento(contrato.checagem)
    contratadas = est ? est.total * 2 : series(contrato.planejamentoLab) || null
  }
  const produzidas = casos.filter(c => c.createdAt >= contrato.createdAt && PRODUZIDO.includes(c.status as any))
    .reduce((n, c) => n + series(c.planejamentoLab), 0)
  const esteEnvio = series(caso.planejamentoLab)
    || (Number(caso.checagem?.seriesFaseSuperior || 0) + Number(caso.checagem?.seriesFaseInferior || 0)) * 2
  const excedentes = contratadas == null ? 0 : Math.min(esteEnvio, Math.max(0, produzidas + esteEnvio - contratadas))
  const unidade = excedentes > 0
    ? await prisma.service.findFirst({ where: { type: 'UNIDADE', active: true }, include: { prices: { orderBy: { validFrom: 'desc' } } }, orderBy: { createdAt: 'desc' } })
    : null
  const precoAlinhador = Number(unidade?.prices.find((p: any) => !p.groupId || p.groupId === 'CASH')?.price || 95)
  const precoSerie = precoAlinhador // preço por ALINHADOR excedente (nome mantido por compatibilidade)
  return {
    pacote: pac.nome, tipo, contratoCaso: contrato.caseNumber,
    contratadas, produzidas, esteEnvio,
    saldoAntes: contratadas != null ? Math.max(0, contratadas - produzidas) : null,
    excedentes, precoSerie, valorExtra: Number((excedentes * precoSerie).toFixed(2)),
  }
}
