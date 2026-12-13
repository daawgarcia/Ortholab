import { limparCacheEscopo } from '../acesso/escopo'
import { FastifyInstance } from 'fastify'
import { requireRole, JwtPayload } from '../../plugins/auth'
import { Prisma, Role, UserStatus } from '@prisma/client'
import ExcelJS from 'exceljs'

export async function adminRoutes(fastify: FastifyInstance) {
  fastify.post('/users', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const bcrypt = require('bcryptjs')
    const { name, email, password, role, cro, clinic, cnpj, phone, address, city, state, zipCode, firstCaseCouponEligible } = request.body as any

    const existing = await fastify.prisma.user.findUnique({ where: { email } })
    if (existing) return reply.status(400).send({ error: 'E-mail já cadastrado' })

    const hash = await bcrypt.hash(password, 12)
    const user = await fastify.prisma.user.create({
      data: {
        name,
        email,
        password: hash,
        // quem recebeu a senha do admin troca no primeiro acesso
        mustChangePassword: true,
        senhaDefinidaNoOl2: true,
        role: role || 'DENTIST',
        status: 'ACTIVE',
        emailVerified: true,
        cro,
        clinic,
        cnpj,
        phone,
        address,
        city,
        state,
        zipCode,
        firstCaseCouponEligible: role === 'DENTIST' ? Boolean(firstCaseCouponEligible) : false,
      },
      select: { id: true, name: true, email: true, role: true, status: true, firstCaseCouponEligible: true },
    })
    return reply.status(201).send({ user })
  })

  // Lançamento: exige que a equipe do Brasil troque a senha no próximo acesso ao Ortholab 2
  fastify.post('/exigir-troca-senha', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const { confirmar, simular } = (request.body || {}) as { confirmar?: boolean; simular?: boolean }
    const where: any = {
      status: UserStatus.ACTIVE,
      role: { not: Role.DENTIST },
      oculto: false,
      senhaDefinidaNoOl2: false,
      OR: [{ allowedCountries: { isEmpty: true } }, { allowedCountries: { hasSome: ['brasil', 'Brasil', 'BR', 'br', 'brazil'] } }],
    }
    const total = await fastify.prisma.user.count({ where })
    if (simular || !confirmar) return { total, aplicado: false }
    const r = await fastify.prisma.user.updateMany({ where, data: { mustChangePassword: true } })
    await fastify.audit.log(request, { action: 'admin.exigir_troca_senha', resource: 'User', metadata: { total: r.count } })
    return { total: r.count, aplicado: true }
  })

  fastify.get('/users', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { role, status, search, page = '1', limit = '20' } = request.query as any
    const skip = (parseInt(page) - 1) * parseInt(limit)
    const where: any = {}
    
    // Support multiple roles separated by comma
    if (role) {
      const roles = role.split(',').map((r: string) => r.trim())
      if (roles.length > 1) {
        where.role = { in: roles }
      } else {
        where.role = roles[0]
      }
    }
    
    if (status) where.status = status
    if (search) where.OR = [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }]

    const [users, total] = await Promise.all([
      fastify.prisma.user.findMany({
        where,
        select: { id: true, name: true, email: true, role: true, status: true, cro: true, clinic: true, phone: true, createdAt: true, firstCaseCouponEligible: true, allowedCountries: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: parseInt(limit),
      }),
      fastify.prisma.user.count({ where }),
    ])
    return { users, total }
  })

  fastify.patch('/users/:id/status', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { id } = request.params as { id: string }
    const { status } = request.body as { status: UserStatus }
    const user = await fastify.prisma.user.update({
      where: { id },
      data: { status, ...(status === 'INACTIVE' ? { tokenVersion: { increment: 1 } } : {}) },
      select: { id: true, name: true, email: true, status: true },
    })
    await fastify.audit.log(request, { action: 'admin.user_status', resource: 'User', resourceId: id, metadata: { status } })
    return { user }
  })

  // Laboratórios por país: países que o funcionário pode ver (vazio = todos)
  fastify.patch('/users/:id/countries', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { id } = request.params as { id: string }
    const { countries } = request.body as { countries: string[] }
    const lista = (Array.isArray(countries) ? countries : []).map((c) => String(c).toLowerCase().trim()).filter(Boolean)
    const user = await fastify.prisma.user.update({ where: { id }, data: { allowedCountries: lista }, select: { id: true, allowedCountries: true } })
    limparCacheEscopo(id)
    await fastify.audit.log(request, { action: 'admin.user_countries', resource: 'User', resourceId: id, metadata: { countries: lista } })
    return user
  })

  fastify.patch('/users/:id/role', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { id } = request.params as { id: string }
    const { role } = request.body as { role: Role }
    const user = await fastify.prisma.user.update({
      where: { id },
      data: { role, roleDefinidoNoOl2: true, tokenVersion: { increment: 1 } },
      select: { id: true, name: true, email: true, role: true },
    })
    await fastify.audit.log(request, { action: 'admin.user_role', resource: 'User', resourceId: id, metadata: { role } })
    return { user }
  })

  fastify.patch('/users/:id/first-case-coupon', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const { firstCaseCouponEligible } = request.body as { firstCaseCouponEligible: boolean }

    const currentUser = await fastify.prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true },
    })

    if (!currentUser) return reply.status(404).send({ error: 'Usuário não encontrado' })
    if (currentUser.role !== Role.DENTIST) return reply.status(400).send({ error: 'Benefício disponível apenas para dentistas' })

    const user = await fastify.prisma.user.update({
      where: { id },
      data: { firstCaseCouponEligible: Boolean(firstCaseCouponEligible) },
      select: { id: true, name: true, email: true, firstCaseCouponEligible: true },
    })

    return { user }
  })

  fastify.post('/impersonate/:userId', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const { userId } = request.params as { userId: string }
    const admin = request.user as JwtPayload

    const user = await fastify.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, status: true, tokenVersion: true },
    })
    if (!user) return reply.status(404).send({ error: 'Usuário não encontrado' })
    if (user.status !== UserStatus.ACTIVE) return reply.status(400).send({ error: 'Usuário inativo' })

    const accessToken = fastify.tokens.signAccess(user, '30m')
    // Sessão de "Acessar como" com renovação própria, limitada a 2 h (antes o access token ia
    // no lugar do refresh token, a renovação automática falhava e o admin caía no login)
    const refreshToken = fastify.tokens.signRefresh(user, '2h')

    await fastify.audit.log(request, {
      action: 'admin.impersonate',
      resource: 'User',
      resourceId: user.id,
      metadata: { adminId: admin.id, adminEmail: admin.email, targetEmail: user.email },
    })

    fastify.log.warn(
      {
        event: 'impersonation',
        adminId: admin.id,
        adminEmail: admin.email,
        targetUserId: user.id,
        targetEmail: user.email,
        ip: request.ip,
        at: new Date().toISOString(),
      },
      'Admin impersonation started'
    )

    const payload = { id: user.id, email: user.email, role: user.role, name: user.name }
    return { accessToken, refreshToken, user: payload, impersonated: true }
  })

  fastify.get('/stats', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { period } = request.query as { period?: string }

    let dateFilter: any = undefined
    const now = new Date()
    if (period === 'day') {
      const start = new Date(now); start.setHours(0, 0, 0, 0)
      dateFilter = { gte: start }
    } else if (period === 'week') {
      const start = new Date(now); start.setDate(now.getDate() - 7); start.setHours(0, 0, 0, 0)
      dateFilter = { gte: start }
    } else if (period === 'month') {
      const start = new Date(now); start.setDate(1); start.setHours(0, 0, 0, 0)
      dateFilter = { gte: start }
    }

    const caseWhere: any = dateFilter ? { createdAt: dateFilter } : {}
    // Count patients who have at least one case in the period (not just new registrations)
    const patientWhere: any = dateFilter
      ? { cases: { some: { createdAt: dateFilter } } }
      : {}
    // For 'all', only count records that were actually billed (billedAt not null)
    const billedWhere: any = dateFilter
      ? { billedAt: dateFilter }
      : { billedAt: { not: null } }

    const [totalCases, totalPatients, totalUsers, pendingUsers, casesByStatus, billedCases, billedAmountAggregate] = await Promise.all([
      fastify.prisma.case.count({ where: caseWhere }),
      fastify.prisma.patient.count({ where: patientWhere }),
      fastify.prisma.user.count({ where: { status: UserStatus.ACTIVE } }),
      fastify.prisma.user.count({ where: { status: UserStatus.PENDING } }),
      fastify.prisma.case.groupBy({ by: ['status'], where: caseWhere, _count: { _all: true } }),
      fastify.prisma.financial.count({ where: billedWhere }),
      fastify.prisma.financial.aggregate({ where: billedWhere, _sum: { amount: true } }),
    ])

    return {
      totalCases,
      totalPatients,
      totalUsers,
      pendingUsers,
      casesByStatus,
      billedCases,
      billedAmount: Number(billedAmountAggregate._sum.amount || 0),
    }
  })

  fastify.get('/dentists', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { search } = request.query as any
    const where: any = { role: Role.DENTIST, status: UserStatus.ACTIVE }
    // Busca por palavras, sem diferenciar acentos/maiúsculas ("joao silva" acha "JOÃO DA SILVA"),
    // em nome, e-mail, clínica e CRO
    const termos = String(search || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[%_\\]/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 6)
    if (termos.length) {
      const campo = Prisma.sql`translate(lower(coalesce(u."name",'') || ' ' || coalesce(u."email",'') || ' ' || coalesce(u."clinic",'') || ' ' || coalesce(u."cro",'')), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')`
      const conds = termos.map(t => Prisma.sql`${campo} LIKE ${'%' + t + '%'}`)
      const achados = await fastify.prisma.$queryRaw<{ id: string }[]>`
        SELECT u."id" FROM "User" u
        WHERE u."role"::text = 'DENTIST' AND u."status"::text = 'ACTIVE' AND ${Prisma.join(conds, ' AND ')}
        LIMIT 50`
      where.id = { in: achados.map(a => a.id) }
    }
    const dentists = await fastify.prisma.user.findMany({
      where,
      select: { id: true, name: true, email: true, clinic: true, cro: true },
      orderBy: { name: 'asc' },
      take: 20,
    })
    return { dentists }
  })

  fastify.get('/coupons', { preHandler: requireRole(Role.ADMIN) }, async () => {
    const coupons = await fastify.prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } })
    return { coupons }
  })

  // Início do Ortholab 2: configurável (SystemSetting ortholab2_data_inicio, AAAA-MM-DD);
  // sem configuração, o 1º caso criado direto no Ortholab 2 (sem vir do Ortholab 1); sem nenhum, hoje.
  async function inicioOrtholab2(): Promise<Date> {
    const conf = await fastify.prisma.systemSetting.findUnique({ where: { key: 'ortholab2_data_inicio' } })
    if (conf?.value && !isNaN(Date.parse(conf.value))) return new Date(`${conf.value}T00:00:00-03:00`)
    const primeiro = await fastify.prisma.case.findFirst({ where: { legacyId: null }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })
    if (primeiro) return primeiro.createdAt
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0); return hoje
  }

  // período do relatório de cupons: data do uso = quando o cupom foi colocado (ou a criação do caso)
  async function filtroCupons(query: any, todos = false) {
    const where: any = { discountCoupon: { not: null } }
    const de = query?.de ? new Date(`${query.de}T00:00:00-03:00`) : (todos ? null : await inicioOrtholab2())
    const ate = query?.ate ? new Date(`${query.ate}T23:59:59.999-03:00`) : null
    if (de || ate) {
      const faixa: any = {}
      if (de) faixa.gte = de
      if (ate) faixa.lte = ate
      where.OR = [{ couponAppliedAt: faixa }, { couponAppliedAt: null, createdAt: faixa }]
    }
    return { where, de, ate }
  }

  const SELECT_USO_CUPOM = {
    id: true, caseNumber: true, discountCoupon: true, status: true, createdAt: true,
    dentist: { select: { id: true, name: true, clinic: true, email: true } },
    patientName: true, patient: { select: { name: true, boxNumber: true } },
    couponAppliedAt: true, couponAppliedBy: { select: { name: true, role: true } },
    service: { select: { name: true, type: true } },
    financial: { select: { billedAt: true, amount: true, invoiceNumber: true } },
  } as const

  fastify.get('/coupons/report', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const q = request.query as any
    const { where, de, ate } = await filtroCupons(q)
    const page = Math.max(1, parseInt(q?.page || '1'))
    const limit = Math.min(50, Math.max(1, parseInt(q?.limit || '10')))
    const [usages, total, porCupom] = await Promise.all([
      fastify.prisma.case.findMany({ where, select: SELECT_USO_CUPOM, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      fastify.prisma.case.count({ where }),
      fastify.prisma.case.findMany({ where, select: { discountCoupon: true, dentistId: true } }),
    ])
    const usageByCoupon = new Map<string, { code: string; totalUses: number; dentists: Set<string> }>()
    for (const item of porCupom) {
      const code = item.discountCoupon || ''
      if (!code) continue
      const existing = usageByCoupon.get(code) || { code, totalUses: 0, dentists: new Set<string>() }
      existing.totalUses += 1
      if (item.dentistId) existing.dentists.add(item.dentistId)
      usageByCoupon.set(code, existing)
    }
    return {
      usages, total, page, limit,
      de: de ? de.toISOString() : null, ate: ate ? ate.toISOString() : null,
      inicioOrtholab2: (await inicioOrtholab2()).toISOString(),
      summary: Array.from(usageByCoupon.values()).sort((a, b) => b.totalUses - a.totalUses).map((item) => ({
        code: item.code, totalUses: item.totalUses, uniqueDentists: item.dentists.size,
      })),
    }
  })

  fastify.get('/coupons/report.xlsx', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    // ?tudo=1 baixa todo o histórico (inclusive o que veio do Ortholab 1); senão, o período escolhido
    const q = request.query as any
    const { where } = await filtroCupons(q, q?.tudo === '1')
    const cases = await fastify.prisma.case.findMany({
      where,
      select: {
        id: true,
        caseNumber: true,
        discountCoupon: true,
        status: true,
        createdAt: true,
        dentist: { select: { id: true, name: true, clinic: true, email: true } },
        patientName: true,
        patient: { select: { name: true, boxNumber: true } },
        couponAppliedAt: true,
        couponAppliedBy: { select: { name: true, role: true } },
        service: { select: { name: true, type: true } },
        financial: { select: { billedAt: true, amount: true, invoiceNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
    })

    const workbook = new ExcelJS.Workbook()
    const summarySheet = workbook.addWorksheet('Resumo')
    const usagesSheet = workbook.addWorksheet('Usos')

    const usageByCoupon = new Map<string, { code: string; totalUses: number; dentists: Set<string> }>()
    for (const item of cases) {
      const code = item.discountCoupon || ''
      if (!code) continue
      const existing = usageByCoupon.get(code) || { code, totalUses: 0, dentists: new Set<string>() }
      existing.totalUses += 1
      if (item.dentist?.id) existing.dentists.add(item.dentist.id)
      usageByCoupon.set(code, existing)
    }

    const summaryRows = Array.from(usageByCoupon.values())
      .sort((a, b) => b.totalUses - a.totalUses)
      .map((item) => ({
        Cupom: item.code,
        'Total de usos': item.totalUses,
        'Dentistas únicos': item.dentists.size,
      }))

    summarySheet.columns = [
      { header: 'Cupom', key: 'Cupom', width: 24 },
      { header: 'Total de usos', key: 'Total de usos', width: 18 },
      { header: 'Dentistas únicos', key: 'Dentistas únicos', width: 20 },
    ]
    summaryRows.forEach((row) => summarySheet.addRow(row))

    usagesSheet.columns = [
      { header: 'Cupom', key: 'Cupom', width: 18 },
      { header: 'Caixa', key: 'Caixa', width: 10 },
      { header: 'Paciente', key: 'Paciente', width: 32 },
      { header: 'Cupom colocado por', key: 'Colocado por', width: 30 },
      { header: 'Quem colocou', key: 'Quem', width: 14 },
      { header: 'Caso', key: 'Caso', width: 10 },
      { header: 'Status', key: 'Status', width: 20 },
      { header: 'Dentista', key: 'Dentista', width: 28 },
      { header: 'Clínica', key: 'Clínica', width: 30 },
      { header: 'Email Dentista', key: 'Email Dentista', width: 34 },
      { header: 'Serviço', key: 'Serviço', width: 24 },
      { header: 'NF', key: 'NF', width: 18 },
      { header: 'Valor Faturado', key: 'Valor Faturado', width: 18 },
      { header: 'Data Referência', key: 'Data Referência', width: 16 },
    ]

    cases.forEach((item) => {
      usagesSheet.addRow({
        Cupom: item.discountCoupon || '',
        Caixa: item.patient?.boxNumber || '',
        Paciente: item.patient?.name || item.patientName || '',
        'Colocado por': item.couponAppliedBy?.name || '',
        Quem: !item.couponAppliedBy ? 'Não registrado' : item.couponAppliedBy.role === 'DENTIST' ? 'Dentista' : 'Equipe',
        Caso: item.caseNumber,
        Status: item.status,
        Dentista: item.dentist?.name || '',
        'Clínica': item.dentist?.clinic || '',
        'Email Dentista': item.dentist?.email || '',
        'Serviço': item.service?.name || item.service?.type || '',
        NF: item.financial?.invoiceNumber || '',
        'Valor Faturado': item.financial?.amount ?? '',
        'Data Referência': new Date(item.financial?.billedAt || item.createdAt).toLocaleDateString('pt-BR'),
      })
    })

    summarySheet.getRow(1).font = { bold: true }
    usagesSheet.getRow(1).font = { bold: true }
    summarySheet.views = [{ state: 'frozen', ySplit: 1 }]
    usagesSheet.views = [{ state: 'frozen', ySplit: 1 }]

    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', 'attachment; filename="relatorio-uso-cupons.xlsx"')

    const buffer = await workbook.xlsx.writeBuffer()
    return reply.send(Buffer.from(buffer))
  })

  fastify.post('/coupons', { preHandler: requireRole(Role.ADMIN) }, async (request, reply) => {
    const { code, description, type, value, active } = request.body as any
    const normalizedCode = String(code || '').trim().toUpperCase()
    if (!normalizedCode || !type || value === undefined) return reply.status(400).send({ error: 'code, type e value são obrigatórios' })

    const existing = await fastify.prisma.coupon.findUnique({ where: { code: normalizedCode } })
    if (existing) return reply.status(400).send({ error: 'Cupom já existe' })

    const coupon = await fastify.prisma.coupon.create({ data: { code: normalizedCode, description, type, value: Number(value), active: active ?? true } })
    return reply.status(201).send({ coupon })
  })

  fastify.patch('/coupons/:id', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { id } = request.params as { id: string }
    const { code, description, type, value, active } = request.body as any
    const normalizedCode = code !== undefined ? String(code).trim().toUpperCase() : undefined
    const coupon = await fastify.prisma.coupon.update({
      where: { id },
      data: { code: normalizedCode, description, type, value: value !== undefined ? Number(value) : undefined, active },
    })
    return { coupon }
  })

  fastify.delete('/coupons/:id', { preHandler: requireRole(Role.ADMIN) }, async (request) => {
    const { id } = request.params as { id: string }
    await fastify.prisma.coupon.delete({ where: { id } })
    return { ok: true }
  })
}
