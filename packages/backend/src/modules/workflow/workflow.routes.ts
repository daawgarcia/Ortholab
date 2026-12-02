import { dentistaNoEscopo } from '../acesso/escopo'
import { semCobrancaDentista } from '../orcamento/orcamento'
import { calcularFrete } from '../orcamento/frete'
import { FastifyInstance } from 'fastify'
import { authenticate, JwtPayload } from '../../plugins/auth'
import { Role } from '@prisma/client'
import { EventMailer } from '../mailer/event-mailer'
import { calcularOrcamento, bloqueioPacote } from '../orcamento/orcamento'
import { continuidadeDoCaso } from '../saldo/saldo-series'
import { applyCouponDiscount, getAllowedInstallmentOptions, getChargeAmountForCase, isAlignerService, normalizeInstallmentOption, serviceMatchesProductType } from '../services/pricing.utils'

const WORKFLOW_STAGES = [
  { stage: 1, name: 'Recebimento dos modelos' },
  { stage: 2, name: 'Preparo dos modelos' },
  { stage: 3, name: 'Movimento' },
  { stage: 4, name: 'Status de aprovação enviado' },
  { stage: 5, name: 'Caso aprovado para produção' },
  { stage: 6, name: 'Tipo de faturamento' },
  { stage: 7, name: 'Impressão 3D' },
  { stage: 8, name: 'Recorte acabamento' },
  { stage: 9, name: 'Postagem dos alinhadores' },
]

const BILLING_SERVICE_MAP: Record<string, string> = {
  FULL: 'FULL',
  MID: 'MID',
  'EA AIR2': 'AIR',
  'EA AIR²': 'AIR',
  UNIDADE: 'UNIDADE',
  EXPRESS: 'EXPRESS',
  'FINALIZACAO (CONTENCAO)': 'RETAINER',
  'FINALIZAÇÃO (CONTENÇÃO)': 'RETAINER',
  'PLACA MIORRELAXANTE': 'OTHER',
}

function normalizeBillingKey(value?: string | null) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
}

export async function workflowEventRoutes(fastify: FastifyInstance) {
  const mailer = new EventMailer(fastify)

  async function ensureSellerAccess(user: JwtPayload, dentistId: string) {
    if (user.role !== Role.SELLER) return true
    const relation = await fastify.prisma.sellerClient.findUnique({
      where: { sellerId_clientId: { sellerId: user.id, clientId: dentistId } },
    })
    return !!relation
  }

  async function resolveService(caseData: any, billingType?: string, serviceId?: string) {
    if (serviceId) {
      return fastify.prisma.service.findFirst({
        where: { id: serviceId, active: true },
        include: { prices: { orderBy: { validFrom: 'desc' } } },
      })
    }

    if (caseData.service) {
      return caseData.service
    }

    const billingKey = normalizeBillingKey(billingType)
    const serviceType = BILLING_SERVICE_MAP[billingKey]
    if (!serviceType && !billingKey) return null

    const serviceTypeConditions = serviceType
      ? serviceType === 'UNIDADE'
        ? [{ type: 'UNIDADE' }, { type: 'EXPRESS' }]
        : serviceType === 'EXPRESS'
          ? [{ type: 'EXPRESS' }, { type: 'UNIDADE' }]
          : [{ type: serviceType }]
      : []

    return fastify.prisma.service.findFirst({
      where: {
        active: true,
        OR: [
          ...serviceTypeConditions,
          billingType ? { name: { equals: billingType, mode: 'insensitive' } } : undefined,
        ].filter(Boolean) as any,
      },
      include: { prices: { orderBy: { validFrom: 'desc' } } },
      orderBy: { createdAt: 'asc' },
    })
  }

  async function syncDentistInvoice(caseData: any, amount: number) {
    const description = `Caso #${caseData.caseNumber} - ${caseData.patientName} - ${caseData.service?.name || caseData.billingType || caseData.productType || 'Serviço'}`
    const dueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    const existingInvoice = await fastify.prisma.dentistInvoice.findFirst({
      where: { caseId: caseData.id, dentistId: caseData.dentistId },
      orderBy: { createdAt: 'desc' },
    })

    if (existingInvoice?.status === 'PAID') return

    if (existingInvoice) {
      await fastify.prisma.dentistInvoice.update({
        where: { id: existingInvoice.id },
        data: {
          invoiceNumber: existingInvoice.invoiceNumber || `ORTHO-${caseData.caseNumber}`,
          description,
          amount,
          dueDate,
          status: 'OPEN',
        },
      })
      return
    }

    await fastify.prisma.dentistInvoice.create({
      data: {
        dentistId: caseData.dentistId,
        caseId: caseData.id,
        invoiceNumber: `ORTHO-${caseData.caseNumber}`,
        description,
        amount,
        dueDate,
      },
    })
  }

  async function clearOpenDentistInvoices(caseId: string, dentistId: string) {
    await fastify.prisma.dentistInvoice.deleteMany({
      where: {
        caseId,
        dentistId,
        status: 'OPEN',
      },
    })
  }

  async function persistBilling(caseData: any, payload: any, userId?: string) {
    const { billingType, installmentOption, dropoutInsurance, discountCoupon, packActive, serviceId, deliveryMethod } = payload
    const wantsPricing = !!(billingType || installmentOption || discountCoupon || serviceId)
    const service = await resolveService(caseData, billingType, serviceId)

    if (wantsPricing && !service) {
      throw new Error('Selecione um tipo de produto/pacote válido antes de salvar o faturamento')
    }

    if (service && !serviceMatchesProductType(caseData.productType, service.type)) {
      throw new Error('Este produto/pacote não é compatível com o tipo de tratamento do paciente')
    }
    // MID não se enquadra quando o planejamento indica mais de 12 séries por arcada
    const bloqueio = service ? bloqueioPacote(caseData, service.type) : null
    if (bloqueio) throw new Error(bloqueio)

    const normalizedInstallment = service ? normalizeInstallmentOption(installmentOption) : null
    if (service) {
      const allowedInstallments = getAllowedInstallmentOptions(service)
      if (normalizedInstallment && !allowedInstallments.includes(normalizedInstallment)) {
        throw new Error('Parcelamento não permitido para este serviço')
      }
    }

    const normalizedCoupon = String(discountCoupon || '').trim().toUpperCase()
    let coupon: any = null

    if (normalizedCoupon) {
      if (!service || !isAlignerService(service.type)) {
        throw new Error('Cupom só pode ser aplicado em casos de alinhadores')
      }

      coupon = await fastify.prisma.coupon.findUnique({ where: { code: normalizedCoupon } })
      if (!coupon || !coupon.active) {
        throw new Error('Cupom inválido ou inativo')
      }

      const previousUse = await fastify.prisma.case.findFirst({
        where: {
          dentistId: caseData.dentistId,
          id: { not: caseData.id },
          discountCoupon: normalizedCoupon,
        },
        select: { caseNumber: true },
      })
      if (previousUse) {
        throw new Error(`Este cupom já foi usado por este dentista no caso #${previousUse.caseNumber}`)
      }

      if (normalizedCoupon.startsWith('PRIMEIROCASO')) {
        const previousFirstCaseCouponUse = await fastify.prisma.case.findFirst({
          where: {
            dentistId: caseData.dentistId,
            id: { not: caseData.id },
            discountCoupon: { startsWith: 'PRIMEIROCASO' },
          },
          select: { caseNumber: true },
          orderBy: { createdAt: 'asc' },
        })

        if (previousFirstCaseCouponUse) {
          throw new Error(`Cupom PRIMEIROCASO já foi utilizado por este dentista no caso #${previousFirstCaseCouponUse.caseNumber}`)
        }

        const previousBilledCase = await fastify.prisma.case.findFirst({
          where: {
            dentistId: caseData.dentistId,
            id: { not: caseData.id },
            financial: { is: { billedAt: { not: null } } },
          },
          select: { caseNumber: true },
          orderBy: { createdAt: 'asc' },
        })

        if (previousBilledCase && !caseData.dentist?.firstCaseCouponEligible) {
          throw new Error(`Cupom PRIMEIROCASO disponível apenas para dentistas sem compras anteriores. Primeiro caso faturado encontrado: #${previousBilledCase.caseNumber}`)
        }
      }
    }

    const updated = await fastify.prisma.case.update({
      where: { id: caseData.id },
      data: {
        billingType: billingType || caseData.billingType || null,
        installmentOption: normalizedInstallment || caseData.installmentOption || null,
        dropoutInsurance: typeof dropoutInsurance === 'boolean' ? dropoutInsurance : !!caseData.dropoutInsurance,
        discountCoupon: service && isAlignerService(service.type) ? (normalizedCoupon || null) : null,
        // relatório de cupons: quem colocou o cupom (equipe ou o próprio dentista)
        ...(normalizedCoupon && normalizedCoupon !== caseData.discountCoupon && userId ? { couponAppliedById: userId, couponAppliedAt: new Date() } : {}),
        ...(!normalizedCoupon ? { couponAppliedById: null, couponAppliedAt: null } : {}),
        packActive: typeof packActive === 'boolean' ? packActive : !!caseData.packActive,
        serviceId: service?.id || caseData.serviceId || null,
        deliveryMethod: deliveryMethod ? (String(deliveryMethod).toUpperCase() === 'RETIRA' ? 'RETIRA' : 'ENTREGA') : caseData.deliveryMethod || null,
      },
      include: {
        dentist: true,
        patient: true,
        service: { include: { prices: { orderBy: { validFrom: 'desc' } } } },
      },
    })

    // 21x is handled by the financial team manually and must not generate payment titles.
    if ((updated.installmentOption || '').toLowerCase() === '21x') {
      await clearOpenDentistInvoices(updated.id, updated.dentistId)
      return { updated, baseAmount: null, finalAmount: null, requiresManualPricing: true }
    }

    // Colômbia, México, Portugal etc.: o dentista só escolhe Unidade/MID/FULL; não há cobrança do dentista
    // (faturamos internamente para o laboratório do país, que acerta os preços direto com ele).
    if (semCobrancaDentista(updated.dentist)) {
      await clearOpenDentistInvoices(updated.id, updated.dentistId)
      await fastify.prisma.case.update({ where: { id: updated.id }, data: { freightAmount: null, installmentOption: null } })
      return { updated, baseAmount: null, finalAmount: null, requiresManualPricing: false, semCobranca: true }
    }

    if (updated.service) {
      try {
        // orçamento completo: desconto progressivo do mês, quantidade (Unidade), taxa da checagem e frete
        const orc = await calcularOrcamento(fastify.prisma, updated, updated.service, {
          installmentOption: updated.installmentOption, deliveryMethod: updated.deliveryMethod, coupon,
        })
        await fastify.prisma.case.update({ where: { id: updated.id }, data: { freightAmount: orc.frete.valor ?? null } })
        await syncDentistInvoice(updated, orc.total)
        return { updated, baseAmount: orc.valorCheio, finalAmount: orc.total, orcamento: orc, requiresManualPricing: orc.frete.valor === null }
      } catch (error: any) {
        const message = String(error?.message || '')
        const isMissingPrice = message.includes('Preco nao configurado') || message.includes('Preco invalido') || message.includes('Quantidade de alinhadores')
        if (!isMissingPrice) throw error

        // When there is no configured table for this product yet, allow billing save
        // and let financial team set the amount manually.
        return { updated, baseAmount: null, finalAmount: null, requiresManualPricing: true }
      }
    }

    return { updated, baseAmount: null, finalAmount: null, requiresManualPricing: false }
  }

  fastify.get('/case/:caseId', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { caseId } = request.params as { caseId: string }

    const caseData = await fastify.prisma.case.findUnique({
      where: { id: caseId },
      include: {
        workflowEvents: {
          include: { performer: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        },
        dentist: { select: { name: true, clinic: true } },
        patient: { select: { name: true } },
        service: { include: { prices: { orderBy: { validFrom: 'desc' } } } },
      },
    })
    if (!caseData) return reply.status(404).send({ error: 'Caso não encontrado' })
    if (user.role === Role.DENTIST && caseData.dentistId !== user.id)
      return reply.status(403).send({ error: 'Acesso negado' })
    if (!(await ensureSellerAccess(user, caseData.dentistId)))
      return reply.status(403).send({ error: 'Acesso negado' })

    return { case: caseData, stages: WORKFLOW_STAGES }
  })

  fastify.post('/case/:caseId/advance', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const internalWorkflowRoles: Role[] = [Role.ADMIN, Role.LAB_TECH, Role.FINANCIAL, Role.EXPEDITION]
    if (!internalWorkflowRoles.includes(user.role)) {
      return reply.status(403).send({ error: 'Acesso negado' })
    }

    const { caseId } = request.params as { caseId: string }
    const body = ((request.body as any) || {}) as { notes?: string; seriesSuperior?: number; seriesInferior?: number; guias?: number }
    const { notes } = body

    const caseData = await fastify.prisma.case.findUnique({
      where: { id: caseId },
      include: { workflowEvents: { orderBy: { stage: 'desc' }, take: 1 }, dentist: true },
    })
    if (caseData && !(await dentistaNoEscopo(fastify.prisma, user, caseData.dentistId))) {
      return reply.status(403).send({ error: 'Caso de outro país' })
    }
    if (!caseData) return reply.status(404).send({ error: 'Caso não encontrado' })

    const lastStage = caseData.workflowEvents[0]?.stage || 0
    const nextStage = lastStage + 1
    if (nextStage > 9) return reply.status(400).send({ error: 'Workflow já concluído' })

    const stageName = WORKFLOW_STAGES.find(s => s.stage === nextStage)?.name || ''

    // Igual ao Ortholab 1: o evento registra a etapa CONCLUÍDA e o caso vai para a coluna seguinte
    const stageToStatus: Record<number, string> = {
      1: 'IN_PLANNING',      // modelos recebidos  -> casos a preparar
      2: 'IN_MOVEMENT',      // modelos preparados -> casos a movimentar
      3: 'LAB_APPROVAL',     // movimento feito    -> aprovar resp. lab.
      4: 'WAITING_APPROVAL', // checagem enviada   -> aguardando o dentista
      5: 'APPROVED',         // aprovado           -> faturamento
      6: 'PRINTING_3D',      // faturamento        -> impressão 3D
      7: 'LABORATORY',       // impresso           -> recorte/acabamento
      8: 'EXPEDITION',       // recortado          -> expedição
      9: 'SHIPPED',          // postado
    }
    const newStatus = stageToStatus[nextStage]

    const updateData: any = { status: newStatus as any }
    let avisoSeries: string | null = null
    // Envio para aprovação: o laboratório informa os ALINHADORES de cada arcada e as guias de attachment
    // (os campos seguem com o nome seriesSuperior/seriesInferior por compatibilidade)
    if (nextStage === 4) {
      const sup = Number(body.seriesSuperior), inf = Number(body.seriesInferior), guias = Number(body.guias ?? 0)
      if (![sup, inf, guias].every((n) => Number.isInteger(n) && n >= 0) || sup + inf === 0) {
        return reply.status(400).send({ error: 'Informe a quantidade de alinhadores superiores e inferiores e de guias de attachment' })
      }
      updateData.planejamentoLab = { seriesSuperior: sup, seriesInferior: inf, guias, preenchidoPor: user.id, em: new Date().toISOString() }
      const pdf: any = caseData.checagem
      if (pdf && (pdf.seriesFaseSuperior != null || pdf.seriesFaseInferior != null)
        && (Number(pdf.seriesFaseSuperior || 0) * 2 !== sup || Number(pdf.seriesFaseInferior || 0) * 2 !== inf)) {
        // PDF em séries; 1 série = 2 alinhadores
        avisoSeries = `Atenção: o PDF do planejamento indica ${pdf.seriesFaseSuperior ?? 0} séries superiores e ${pdf.seriesFaseInferior ?? 0} inferiores (${Number(pdf.seriesFaseSuperior || 0) * 2} e ${Number(pdf.seriesFaseInferior || 0) * 2} alinhadores)`
      }
    }
    if (nextStage === 1 && !caseData.totvsOrderId) {
      updateData.totvsOrderId = `CAIXA-${caseData.caseNumber}`
    }

    const caseLabel = `Caso #${String(caseData.caseNumber).padStart(6, '0')} — ${caseData.patientName}`

    await fastify.prisma.$transaction([
      fastify.prisma.workflowEvent.create({
        data: { caseId, stage: nextStage, stageName, performedBy: user.id, notes },
      }),
      fastify.prisma.case.update({
        where: { id: caseId },
        data: updateData,
      }),
    ])

    // Notification outside transaction — failure here does not block the advance
    fastify.prisma.notification.create({
      data: {
        userId: caseData.dentistId,
        title: caseLabel,
        message: `Etapa avançada: ${stageName}`,
        link: caseData.patientId ? `/patients/${caseData.patientId}` : `/cases/${caseId}`,
      },
    }).catch(() => { /* non-critical */ })

    mailer.onWorkflowAdvanced(caseData, stageName).catch(() => { /* non-critical */ })

    return { ok: true, stage: nextStage, stageName, newStatus, avisoSeries }
  })

  fastify.patch('/case/:caseId/billing', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const billingRoles: Role[] = [Role.ADMIN, Role.LAB_TECH, Role.FINANCIAL, Role.EXPEDITION]
    if (!billingRoles.includes(user.role)) {
      return reply.status(403).send({ error: 'Faturamento centralizado no Financeiro' })
    }
    const { caseId } = request.params as { caseId: string }

    const caseData = await fastify.prisma.case.findUnique({
      where: { id: caseId },
      include: {
        service: { include: { prices: { orderBy: { validFrom: 'desc' } } } },
        dentist: { select: { firstCaseCouponEligible: true } },
      },
    })

    if (!caseData) return reply.status(404).send({ error: 'Caso não encontrado' })
    if (!caseData.service) return reply.status(400).send({ error: 'Caso sem serviço vinculado' })

    try {
      const billingResult = await persistBilling(caseData, request.body as any, (request.user as any)?.id)
      return {
        case: billingResult.updated,
        amount: billingResult.finalAmount,
        baseAmount: billingResult.baseAmount,
        requiresManualPricing: billingResult.requiresManualPricing,
      }
    } catch (error: any) {
      return reply.status(400).send({ error: error.message || 'Falha ao atualizar faturamento' })
    }
  })

  // Caso com mais de um planejamento: dentista (do caso), admin ou laboratório escolhem qual vale (séries e valor seguem ele)
  fastify.post('/case/:caseId/planejamento-escolhido', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { caseId } = request.params as { caseId: string }
    const { arquivoId } = (request.body as any) || {}
    const caso = await fastify.prisma.case.findUnique({ where: { id: caseId } })
    if (!caso) return reply.status(404).send({ error: 'Caso não encontrado' })
    const pode = user.role === Role.ADMIN || user.role === Role.LAB_TECH || (user.role === Role.DENTIST && caso.dentistId === user.id)
    if (!pode || !(await dentistaNoEscopo(fastify.prisma, user, caso.dentistId))) return reply.status(403).send({ error: 'Acesso negado' })
    const atual: any = caso.checagem || {}
    const lista: any[] = Array.isArray(atual.planejamentos) ? atual.planejamentos : []
    const p = lista.find(x => String(x.arquivoId) === String(arquivoId))
    if (!p) return reply.status(400).send({ error: 'Planejamento não encontrado neste caso' })
    if (!['IN_PLANNING', 'IN_MOVEMENT', 'LAB_APPROVAL', 'WAITING_APPROVAL', 'REVISION_REQUESTED', 'SUBMITTED'].includes(caso.status as any) && user.role === Role.DENTIST) {
      return reply.status(400).send({ error: 'Este caso já foi aprovado; fale com o laboratório para trocar o planejamento.' })
    }
    await fastify.prisma.case.update({ where: { id: caseId }, data: { checagem: { ...p, planejamentos: lista, escolhido: p.arquivoId, escolhidoPor: user.id, escolhidoEm: new Date().toISOString() } as any } })
    return { ok: true }
  })

  fastify.post('/case/:caseId/approve', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { caseId } = request.params as { caseId: string }

    const caseData = await fastify.prisma.case.findUnique({
      where: { id: caseId },
      include: {
        dentist: true,
        patient: true,
        service: { include: { prices: { orderBy: { validFrom: 'desc' } } } },
        workflowEvents: { orderBy: { stage: 'desc' }, take: 1 },
      },
    })

    if (!caseData) return reply.status(404).send({ error: 'Caso não encontrado' })

    const isDentistOwner = user.role === Role.DENTIST && caseData.dentistId === user.id
    const isAdmin = user.role === Role.ADMIN
    const isSeller = user.role === Role.SELLER && await ensureSellerAccess(user, caseData.dentistId)

    if (!isDentistOwner && !isAdmin && !isSeller) {
      return reply.status(403).send({ error: 'Acesso negado' })
    }

    if (caseData.status !== 'WAITING_APPROVAL' && caseData.status !== 'APPROVED') {
      return reply.status(400).send({ error: 'Caso não está aguardando aprovação' })
    }

    if (isSeller) {
      if (!caseData.patientId) return reply.status(400).send({ error: 'Caso sem paciente vinculado' })
      const proofPhoto = await fastify.prisma.photo.findFirst({
        where: { patientId: caseData.patientId, isPrivate: true },
        orderBy: { createdAt: 'desc' },
      })
      if (!proofPhoto) {
        return reply.status(400).send({ error: 'O vendedor precisa anexar uma foto na área restrita antes de aprovar para o dentista' })
      }
    }

    let currentCase: any = caseData
    const lastStage = caseData.workflowEvents[0]?.stage || 5
    const billingPayload = request.body as any
    // Continuidade: paciente com tratamento contratado — não escolhe pacote nem paga de novo;
    // só as séries além do contratado (Unidade/MID) viram cobrança
    const continuidade = await continuidadeDoCaso(fastify.prisma, caseData as any)
    let cobraContinuidade = false
    if (continuidade) {
      const semCob = semCobrancaDentista(caseData.dentist)
      const retira = String(billingPayload?.deliveryMethod || '').toUpperCase() === 'RETIRA'
      // cada envio paga o frete (ou a dentista retira no laboratório)
      const frete = semCob || retira ? 0 : Number((await calcularFrete(fastify.prisma, caseData.dentist)).valor || 0)
      const extra = semCob ? 0 : continuidade.valorExtra
      const total = Number((extra + frete).toFixed(2))
      cobraContinuidade = total > 0
      await fastify.prisma.case.update({
        where: { id: caseId },
        data: { billingType: 'CONTINUIDADE', installmentOption: '1x', deliveryMethod: retira ? 'RETIRA' : 'ENTREGA', freightAmount: semCob ? null : frete,
          faturamentoPendente: cobraContinuidade, faturamentoDesde: cobraContinuidade ? new Date() : null },
      })
      const desc = [extra > 0 ? `Alinhadores extras (${continuidade.excedentes})` : '', frete > 0 ? 'Frete' : ''].filter(Boolean).join(' + ')
      if (cobraContinuidade) await syncDentistInvoice({ ...caseData, billingType: `Continuidade: ${desc}` }, total)
      const cobraExtra = extra > 0
      await fastify.prisma.caseActivity.create({ data: { caseId, userId: user.id, action: 'CONTINUIDADE',
        description: `Continuidade do ${continuidade.pacote} (caso #${continuidade.contratoCaso}): ${continuidade.esteEnvio} alinhadores neste envio`
          + (continuidade.contratadas != null ? `, ${continuidade.produzidas} de ${continuidade.contratadas} alinhadores já produzidos` : ', pacote ilimitado')
          + (cobraExtra ? `; ${continuidade.excedentes} alinhador(es) além do contratado cobrados (R$ ${continuidade.valorExtra.toFixed(2)})` : '; sem cobrança de alinhadores')
          + (frete > 0 ? `; frete R$ ${frete.toFixed(2)}` : retira ? '; retira no laboratório' : '') } })
    } else if (Object.keys(billingPayload || {}).length > 0) {
      try {
        const billingResult = await persistBilling(caseData, billingPayload, (request.user as any)?.id)
        currentCase = billingResult.updated
      } catch (error: any) {
        return reply.status(400).send({ error: error.message || 'Falha ao salvar faturamento' })
      }
    }

    const operations = [] as any[]

    // Aprovação = etapas 5 (aprovado) e 6 (faturamento) concluídas -> vai para Impressão 3D
    if (lastStage < 5) {
      operations.push(fastify.prisma.workflowEvent.create({
        data: { caseId, stage: 5, stageName: 'Caso aprovado para produção', performedBy: user.id, notes: isDentistOwner ? 'Caso aprovado pelo dentista' : 'Caso aprovado para o dentista pelo time interno' },
      }))
    }
    if (lastStage < 6) {
      operations.push(fastify.prisma.workflowEvent.create({
        data: { caseId, stage: 6, stageName: 'Tipo de faturamento', performedBy: user.id, notes: isDentistOwner ? 'Faturamento definido pelo dentista' : 'Faturamento definido pelo time interno' },
      }))
    }

    operations.push(fastify.prisma.case.update({ where: { id: caseId }, data: continuidade
      ? { status: 'PRINTING_3D' as any, faturamentoPendente: cobraContinuidade }
      : { status: 'PRINTING_3D' as any } }))
    operations.push(fastify.prisma.caseActivity.create({
      data: {
        caseId,
        userId: user.id,
        action: 'APPROVED',
        description: isDentistOwner ? 'Planejamento aprovado pelo dentista' : 'Planejamento aprovado para o dentista pelo time interno',
      },
    }))

    await fastify.prisma.$transaction(operations)

    fastify.prisma.notification.create({
      data: {
        userId: caseData.dentistId,
        title: `Caso #${String(caseData.caseNumber).padStart(6, '0')} aprovado`,
        message: isDentistOwner ? 'Seu caso foi liberado para impressão 3D.' : 'Seu caso foi aprovado pelo time interno e liberado para impressão 3D.',
        link: caseData.patientId ? `/patients/${caseData.patientId}` : `/cases/${caseId}`,
      },
    }).catch(() => { /* non-critical */ })

    const approvedCase = await fastify.prisma.case.findUnique({
      where: { id: caseId },
      include: { dentist: true, patient: true, service: true },
    })
    if (approvedCase) {
      mailer.onCaseApproved(approvedCase).catch(() => { /* non-critical */ })
    }

    return { ok: true }
  })

  fastify.post('/case/:caseId/ship', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    if (user.role === Role.DENTIST) return reply.status(403).send({ error: 'Acesso negado' })

    const { caseId } = request.params as { caseId: string }
    const { trackingCode, carrier } = ((request.body as any) || {}) as { trackingCode?: string; carrier?: string }

    if (user.role === Role.SELLER) return reply.status(403).send({ error: 'Acesso negado' })
    if (!trackingCode?.trim()) return reply.status(400).send({ error: 'Código de rastreio obrigatório' })

    const caseData = await fastify.prisma.case.findUnique({
      where: { id: caseId },
      include: { dentist: true },
    })
    if (!caseData) return reply.status(404).send({ error: 'Caso não encontrado' })
    if (caseData.status !== 'EXPEDITION' as any) return reply.status(400).send({ error: 'Caso não está em Expedição' })

    await fastify.prisma.$transaction([
      fastify.prisma.production.upsert({
        where: { caseId },
        update: { trackingCode: trackingCode.trim(), carrier: carrier?.trim() || null, shippedAt: new Date() },
        create: { caseId, trackingCode: trackingCode.trim(), carrier: carrier?.trim() || null, shippedAt: new Date() },
      }),
      fastify.prisma.workflowEvent.create({
        data: { caseId, stage: 9, stageName: 'Postagem dos alinhadores', performedBy: user.id, notes: `Rastreio: ${trackingCode.trim()}` },
      }),
      fastify.prisma.case.update({
        where: { id: caseId },
        data: { status: 'SHIPPED' as any },
      }),
      fastify.prisma.caseActivity.create({
        data: { caseId, userId: user.id, action: 'SHIPPED', description: `Caso postado — rastreio: ${trackingCode.trim()}` },
      }),
    ])

    // Notify dentist (non-critical)
    fastify.prisma.notification.create({
      data: {
        userId: caseData.dentistId,
        title: `Caso #${String(caseData.caseNumber).padStart(6, '0')} postado!`,
        message: `Seu case foi enviado. Rastreio: ${trackingCode.trim()}`,
        link: `/cases/${caseId}`,
      },
    }).catch(() => { /* non-critical */ })

    return { ok: true }
  })

  fastify.post('/case/:caseId/request-revision', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { caseId } = request.params as { caseId: string }
    const { notes } = request.body as { notes?: string }

    if (user.role !== Role.DENTIST) return reply.status(403).send({ error: 'Apenas dentistas podem solicitar alteração' })

    const revCase = await fastify.prisma.case.findUnique({ where: { id: caseId } })
    if (!revCase) return reply.status(404).send({ error: 'Caso não encontrado' })

    await fastify.prisma.$transaction([
      fastify.prisma.case.update({ where: { id: caseId }, data: { status: 'REVISION_REQUESTED' as any } }),
      fastify.prisma.workflowEvent.create({
        data: { caseId, stage: 0, stageName: 'Solicitação de alteração pelo dentista', performedBy: user.id, notes },
      }),
      fastify.prisma.notification.create({
        data: {
          userId: revCase.dentistId,
          title: `Alteração solicitada — Caso #${String(revCase.caseNumber).padStart(6, '0')}`,
          message: notes || 'O dentista solicitou alteração neste caso.',
          link: `/cases/${caseId}`,
        },
      }),
    ])
    return { ok: true }
  })
}
