import { lerChecagemDoPdf } from '../checagem/checagem'
import { buscarPacientes, ordenarPor } from '../busca/busca'
import { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authenticate, JwtPayload } from '../../plugins/auth'
import { Role, CaseStatus, UserStatus, EntryType } from '@prisma/client'
import { paisesDoUsuario, whereDentistaPais, dentistaNoEscopo } from '../acesso/escopo'
import { EventMailer } from '../mailer/event-mailer'
import { createEntry } from '../entries/entry.routes'
import { saldoSeries } from '../saldo/saldo-series'

function extractStorageKey(url: string) {
  if (!url) return null

  const localMarker = '/api/uploads/'
  const localIndex = url.indexOf(localMarker)
  if (localIndex >= 0) {
    const relativeKey = decodeURIComponent(url.slice(localIndex + localMarker.length))
    return `local/${relativeKey}`
  }

  const bucket = process.env.S3_BUCKET || 'ortholab-files'
  const bucketMarker = `/${bucket}/`
  const bucketIndex = url.indexOf(bucketMarker)
  if (bucketIndex >= 0) {
    return url.slice(bucketIndex + bucketMarker.length)
  }

  return null
}

const patientSchema = z.object({
  name: z.string().min(2),
  gender: z.string().optional(),
  dob: z.string().optional(),
  dentistId: z.string().optional(),
  active: z.boolean().optional(),
  teethData: z.any().optional(),
  productType: z.string().optional(),
  planningFormData: z.any().optional(),
})

const importantNotesSchema = z.object({
  importantNotes: z.string().max(5000).optional().nullable(),
})

function buildPatientSelect(includeImportantNotes: boolean, includeLatestCase = false) {
  return {
    id: true,
    name: true,
    boxNumber: true,
    gender: true,
    dob: true,
    dentistId: true,
    active: true,
    importantNotes: includeImportantNotes,
    teethData: true,
    createdAt: true,
    updatedAt: true,
    dentist: { select: { name: true, clinic: true, email: true } },
    _count: { select: { cases: true } },
    cases: includeLatestCase
      ? {
          select: {
            id: true,
            productType: true,
            service: { select: { name: true, type: true } },
          },
          orderBy: { createdAt: 'desc' as const },
          take: 1,
        }
      : false,
  }
}


// guarda que o usuário abriu o paciente (não atrapalha a resposta se falhar)
export function registrarVisto(prisma: any, userId: string, patientId: string) {
  const agora = new Date()
  prisma.pacienteVisto.upsert({
    where: { userId_patientId: { userId, patientId } },
    update: { vistoEm: agora },
    create: { userId, patientId, vistoEm: agora },
  }).catch(() => {})
}

export async function patientRoutes(fastify: FastifyInstance) {
  const mailer = new EventMailer(fastify)

  async function canAccessPatient(user: JwtPayload, dentistId: string) {
    // Dentista: só os próprios pacientes. Equipe/Vendas/Admin: conforme o país (estrangeiro só vê o seu país).
    if (user.role === Role.DENTIST) return dentistId === user.id
    return dentistaNoEscopo(fastify.prisma, user, dentistId)
  }

  async function getAccessiblePatient(id: string, user: JwtPayload) {
    const patient = await fastify.prisma.patient.findUnique({ where: { id } })
    if (!patient) return null

    const allowed = await canAccessPatient(user, patient.dentistId)
    if (!allowed) return 'FORBIDDEN' as const

    return patient
  }

  async function getInternalNotificationUserIds(dentistId: string) {
    const [admins, labs, sellers] = await Promise.all([
      fastify.prisma.user.findMany({ where: { role: Role.ADMIN, status: 'ACTIVE' as any }, select: { id: true } }),
      fastify.prisma.user.findMany({ where: { role: Role.LAB_TECH, status: 'ACTIVE' as any }, select: { id: true } }),
      fastify.prisma.sellerClient.findMany({ where: { clientId: dentistId }, select: { sellerId: true } }),
    ])

    return [...new Set([...admins.map((item) => item.id), ...labs.map((item) => item.id), ...sellers.map((item) => item.sellerId)])]
  }

  fastify.get('/', { preHandler: authenticate }, async (request) => {
    const user = request.user as JwtPayload
    const { search, dentistId, page = '1', limit = '50' } = request.query as any
    const skip = (parseInt(page) - 1) * parseInt(limit)
    const includeImportantNotes = user.role !== Role.DENTIST

    const where: any = {}
    if (user.role === Role.DENTIST) {
      where.dentistId = user.id
    } else {
      const paises = await paisesDoUsuario(fastify.prisma, user)
      if (paises) {
        const ds = await fastify.prisma.user.findMany({ where: { role: Role.DENTIST, ...whereDentistaPais(paises) }, select: { id: true } })
        const ids = ds.map((d) => d.id)
        where.dentistId = { in: dentistId ? ids.filter((x) => x === dentistId) : ids }
      } else if (dentistId) {
        where.dentistId = dentistId
      }
    }
    // busca inteligente: acentos, várias palavras, nº da caixa, nome do dentista e erros de digitação
    if (search && String(search).trim().length >= 2) {
      const restricao = typeof where.dentistId === 'string' ? [where.dentistId]
        : where.dentistId?.in ? where.dentistId.in : null
      const r = await buscarPacientes(fastify.prisma, String(search), { dentistIds: restricao, limit: parseInt(limit), offset: skip })
      const encontrados = await fastify.prisma.patient.findMany({
        where: { id: { in: r.ids } },
        select: buildPatientSelect(includeImportantNotes, true),
      })
      return { patients: ordenarPor(r.ids, encontrados as any), total: r.total }
    }

    const [patients, total] = await Promise.all([
      fastify.prisma.patient.findMany({
        where,
        select: buildPatientSelect(includeImportantNotes, true),
        orderBy: { name: 'asc' },
        skip,
        take: parseInt(limit),
      }),
      fastify.prisma.patient.count({ where }),
    ])

    return { patients, total }
  })

  // Tela inicial: os 5 últimos pacientes que este usuário abriu
  fastify.get('/vistos-recentes', { preHandler: authenticate }, async (request) => {
    const user = request.user as JwtPayload
    const vistos = await fastify.prisma.pacienteVisto.findMany({
      where: { userId: user.id }, orderBy: { vistoEm: 'desc' }, take: 12,
    })
    const ids = vistos.map(v => v.patientId)
    const pacientes = await fastify.prisma.patient.findMany({
      where: { id: { in: ids }, ...(user.role === Role.DENTIST ? { dentistId: user.id } : {}) },
      select: {
        id: true, name: true, boxNumber: true,
        dentist: { select: { name: true, clinic: true } },
        cases: {
          orderBy: { createdAt: 'desc' }, take: 1,
          select: { id: true, status: true, productType: true, service: { select: { name: true } }, workflowEvents: { orderBy: { stage: 'desc' }, take: 1 } },
        },
      },
    })
    const porId = new Map(pacientes.map(p => [p.id, p]))
    return {
      pacientes: vistos.map(v => porId.get(v.patientId) && { ...porId.get(v.patientId)!, vistoEm: v.vistoEm })
        .filter(Boolean).slice(0, 5),
    }
  })

  fastify.get('/:id', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { id } = request.params as { id: string }
    const includeImportantNotes = user.role !== Role.DENTIST

    const accessiblePatient = await getAccessiblePatient(id, user)
    if (!accessiblePatient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (accessiblePatient === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })

    const patient = await fastify.prisma.patient.findUnique({
      where: { id },
      select: {
        ...buildPatientSelect(includeImportantNotes),
        dentist: { select: { name: true, clinic: true, email: true } },
        cases: {
          orderBy: { createdAt: 'desc' },
          include: {
            service: { select: { id: true, name: true, type: true } },
            workflowEvents: { orderBy: { stage: 'desc' }, take: 1 },
          },
        },
      },
    })

    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })

    registrarVisto(fastify.prisma, user.id, id)
    return patient
  })

  fastify.patch('/:id/important-notes', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    if (user.role === Role.DENTIST) {
      return reply.status(403).send({ error: 'Dentistas não podem acessar informações internas' })
    }

    const { id } = request.params as { id: string }
    const { importantNotes } = importantNotesSchema.parse(request.body)

    const existing = await fastify.prisma.patient.findUnique({ where: { id }, select: { id: true } })
    if (!existing) return reply.status(404).send({ error: 'Paciente não encontrado' })

    const patient = await fastify.prisma.patient.update({
      where: { id },
      select: { id: true, importantNotes: true, updatedAt: true },
      data: {
        importantNotes: importantNotes?.trim() ? importantNotes.trim() : null,
      },
    })

    return { patient }
  })

  fastify.post('/:id/open-workflow', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { id } = request.params as { id: string }

    const patient = await getAccessiblePatient(id, user)
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (patient === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })

    const existingOpen = await fastify.prisma.case.findFirst({
      where: { patientId: id, status: { notIn: ['COMPLETED', 'SHIPPED'] as CaseStatus[] } },
      orderBy: { createdAt: 'desc' },
      include: { dentist: true },
    })

    const targetCase = existingOpen || await fastify.prisma.case.create({
      data: {
        dentistId: patient.dentistId,
        patientId: id,
        patientName: patient.name,
        patientDob: patient.dob ?? undefined,
        gender: patient.gender ?? undefined,
        status: CaseStatus.DRAFT,
      },
      include: { dentist: true },
    })

    const lastEvent = await fastify.prisma.workflowEvent.findFirst({
      where: { caseId: targetCase.id },
      orderBy: { stage: 'desc' },
    })

    if (lastEvent) {
      return reply.status(400).send({ error: 'Este fluxo já foi iniciado para o paciente' })
    }

    const updatedCase = await fastify.prisma.case.update({
      where: { id: targetCase.id },
      data: {
        status: CaseStatus.IN_PLANNING,
        totvsOrderId: targetCase.totvsOrderId || `CAIXA-${targetCase.caseNumber}`,
      },
      include: { dentist: true },
    })

    await fastify.prisma.$transaction([
      fastify.prisma.workflowEvent.create({
        data: {
          caseId: updatedCase.id,
          stage: 1,
          stageName: 'Recebimento dos modelos',
          performedBy: user.id,
          notes: 'Recebimento inicial registrado via painel do paciente',
        },
      }),
      fastify.prisma.caseActivity.create({
        data: {
          caseId: updatedCase.id,
          userId: user.id,
          action: 'WORKFLOW_STARTED',
          description: 'Fluxo iniciado e enviado para preparo dos modelos',
        },
      }),
      fastify.prisma.notification.create({
        data: {
          userId: updatedCase.dentistId,
          title: `Caixa aberta - Caso #${String(updatedCase.caseNumber).padStart(6, '0')}`,
          message: 'Seu caso entrou em preparo de modelos.',
          link: `/patients/${id}`,
        },
      }),
    ])

    mailer.onCasePlanningStarted(updatedCase).catch(console.error)

    return reply.status(201).send({ case: updatedCase })
  })

  fastify.post('/', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const data = patientSchema.parse(request.body)
    const dentistId = user.role === Role.DENTIST ? user.id : (data.dentistId || user.id)

    const [patient, createdCase] = await fastify.prisma.$transaction(async (tx) => {
      const createdPatient = await tx.patient.create({
        data: {
          name: data.name,
          gender: data.gender,
          dob: data.dob ? new Date(data.dob) : undefined,
          dentistId,
          active: data.active ?? true,
          teethData: data.teethData,
        },
        include: { dentist: { select: { name: true, clinic: true, email: true } } },
      })

      const caseData = await tx.case.create({
        data: {
          dentistId,
          patientId: createdPatient.id,
          patientName: createdPatient.name,
          patientDob: createdPatient.dob ?? undefined,
          gender: createdPatient.gender ?? undefined,
          productType: (data.productType as any) || undefined,
          planningFormData: data.planningFormData || undefined,
          status: CaseStatus.DRAFT,
        },
      })

      await tx.caseActivity.create({
        data: {
          caseId: caseData.id,
          userId: user.id,
          action: 'PATIENT_CREATED',
          description: 'Paciente e caso inicial cadastrados',
        },
      })

      return [createdPatient, caseData]
    })

    mailer.onPatientCreated(patient).catch(console.error)
    const internalUsers = await getInternalNotificationUserIds(dentistId)
    if (internalUsers.length > 0) {
      await fastify.prisma.notification.createMany({
        data: internalUsers.map((userId) => ({
          userId,
          title: 'Novo paciente cadastrado',
          message: `${patient.name} foi cadastrado e já possui um caso inicial.`,
          link: `/patients/${patient.id}`,
        })),
      })
    }

    // Criar entrada no workflow
    await createEntry(fastify, {
      patientId: patient.id,
      dentistId,
      caseId: createdCase.id,
      entryType: EntryType.NEW_PATIENT,
      boxNumber: `CAIXA-${createdCase.caseNumber}`,
    }).catch(console.error)

    return reply.status(201).send({ ...patient, initialCaseId: createdCase.id })
  })

  fastify.put('/:id', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    const { id } = request.params as { id: string }
    const data = patientSchema.partial().parse(request.body)

    const existing = await getAccessiblePatient(id, user)
    if (!existing) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (existing === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })

    const patient = await fastify.prisma.patient.update({
      where: { id },
      data: {
        name: data.name,
        gender: data.gender,
        dob: data.dob ? new Date(data.dob) : undefined,
        active: data.active,
        teethData: data.teethData,
      },
    })

    return patient
  })

  fastify.post('/:id/transfer', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    if (user.role !== Role.ADMIN) return reply.status(403).send({ error: 'Apenas administradores podem transferir pacientes' })

    const { id } = request.params as { id: string }
    const { dentistId } = request.body as { dentistId?: string }

    if (!dentistId) return reply.status(400).send({ error: 'Dentista de destino é obrigatório' })

    const patient = await fastify.prisma.patient.findUnique({ where: { id } })
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (patient.dentistId === dentistId) return reply.status(400).send({ error: 'O paciente já está vinculado a este dentista' })

    const dentist = await fastify.prisma.user.findFirst({
      where: { id: dentistId, role: Role.DENTIST, status: UserStatus.ACTIVE },
      select: { id: true, name: true, clinic: true },
    })
    if (!dentist) return reply.status(404).send({ error: 'Dentista de destino não encontrado' })

    const transferredPatient = await fastify.prisma.$transaction(async (tx) => {
      const caseIds = (await tx.case.findMany({ where: { patientId: id }, select: { id: true } })).map((item) => item.id)

      await tx.patient.update({ where: { id }, data: { dentistId } })
      await tx.case.updateMany({ where: { patientId: id }, data: { dentistId } })
      await tx.planningForm.updateMany({ where: { patientId: id }, data: { dentistId } })
      await tx.completionForm.updateMany({ where: { patientId: id }, data: { dentistId } })
      await tx.otherServicesForm.updateMany({ where: { patientId: id }, data: { dentistId } })
      await tx.clinicalRecord.updateMany({ where: { patientId: id }, data: { dentistId } })

      if (caseIds.length > 0) {
        await tx.payment.updateMany({ where: { caseId: { in: caseIds } }, data: { dentistId } })
      }

      return tx.patient.findUnique({
        where: { id },
        include: { dentist: { select: { name: true, clinic: true, email: true } } },
      })
    })

    return { patient: transferredPatient, dentist }
  })

  fastify.delete('/:id', { preHandler: authenticate }, async (request, reply) => {
    const user = request.user as JwtPayload
    if (user.role !== Role.ADMIN) return reply.status(403).send({ error: 'Apenas administradores podem apagar pacientes' })

    const { id } = request.params as { id: string }
    const patient = await fastify.prisma.patient.findUnique({ where: { id }, select: { id: true, name: true } })
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })

    const [photos, digitalModels, workFiles] = await Promise.all([
      fastify.prisma.photo.findMany({ where: { patientId: id }, select: { url: true } }),
      fastify.prisma.digitalModel.findMany({ where: { patientId: id }, select: { url: true } }),
      fastify.prisma.workFile.findMany({ where: { patientId: id }, select: { url: true } }),
    ])

    await fastify.prisma.$transaction(async (tx) => {
      const caseIds = (await tx.case.findMany({ where: { patientId: id }, select: { id: true } })).map((item) => item.id)
      const planningIds = (await tx.planning.findMany({ where: { caseId: { in: caseIds } }, select: { id: true } })).map((item) => item.id)

      if (planningIds.length > 0) {
        await tx.revision.deleteMany({ where: { planningId: { in: planningIds } } })
      }

      if (caseIds.length > 0) {
        await tx.workflowEvent.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.caseActivity.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.emailLog.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.financial.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.payment.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.production.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.caseDocument.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.planning.deleteMany({ where: { caseId: { in: caseIds } } })
        await tx.case.deleteMany({ where: { id: { in: caseIds } } })
      }

      await tx.photo.deleteMany({ where: { patientId: id } })
      await tx.digitalModel.deleteMany({ where: { patientId: id } })
      await tx.workFile.deleteMany({ where: { patientId: id } })
      await tx.planningForm.deleteMany({ where: { patientId: id } })
      await tx.completionForm.deleteMany({ where: { patientId: id } })
      await tx.otherServicesForm.deleteMany({ where: { patientId: id } })
      await tx.clinicalRecord.deleteMany({ where: { patientId: id } })
      await tx.patient.delete({ where: { id } })
    })

    const storedFiles = [...photos, ...digitalModels, ...workFiles]
    await Promise.all(storedFiles.map(async (file) => {
      const key = extractStorageKey(file.url)
      if (!key) return
      try {
        await fastify.s3.delete(key)
      } catch {
        // Ignore storage cleanup errors after DB deletion.
      }
    }))

    return { ok: true, deletedPatientId: id, name: patient.name }
  })

  // Bucket privado: devolve links temporários (1 h) em vez da URL crua do arquivo
  const withSignedUrls = <T extends { url: string }>(items: T[]) =>
    Promise.all(items.map(async (item) => ({ ...item, url: await fastify.s3.signedUrlForUrl(item.url, /\.(mp4|mov|webm|m4v)(\?|$)/i.test(String((item as any).filename || item.url)) ? 6 * 3600 : 3600) })))

  fastify.get('/:id/photos', { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string }
    const { isPrivate } = request.query as any
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient || patient === 'FORBIDDEN') return { photos: [] }
    // Fotos restritas são só da equipe: o dentista nunca recebe
    if (user.role === Role.DENTIST && isPrivate === 'true') return { photos: [] }

    const photos = await fastify.prisma.photo.findMany({
      where: { patientId: id, isPrivate: isPrivate === 'true' },
      orderBy: { createdAt: 'desc' },
    })
    return { photos: await withSignedUrls(photos) }
  })

  fastify.post('/:id/photos', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (patient === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })

    const parts = request.parts()
    const saved: any[] = []
    const failed: any[] = []
    const filesToUpload: Array<{ filename: string; mimetype: string; buffer: Buffer }> = []
    let isPrivate = false

    for await (const part of parts) {
      if (part.type === 'field' && part.fieldname === 'isPrivate') {
        isPrivate = part.value === 'true' && user.role !== Role.DENTIST
      } else if (part.type === 'file') {
        const chunks: Buffer[] = []
        for await (const chunk of part.file) chunks.push(chunk)
        const buffer = Buffer.concat(chunks)

        filesToUpload.push({ filename: part.filename, mimetype: part.mimetype, buffer })
      }
    }

    for (const file of filesToUpload) {
      try {
        const { url } = await fastify.s3.upload(file.buffer, file.filename, file.mimetype, `patients/${id}/photos`)
        const photo = await fastify.prisma.photo.create({
          data: { patientId: id, url, filename: file.filename, size: file.buffer.length, isPrivate },
        })
        saved.push(photo)
      } catch {
        failed.push({ filename: file.filename, error: 'Falha ao enviar arquivo' })
      }
    }

    if (saved.length === 0 && failed.length > 0) {
      return reply.status(500).send({ error: 'Falha ao enviar arquivos', failed })
    }

    if (saved.length > 0) {
      mailer.onPatientPhotosUploaded(patient, saved.length, isPrivate).catch(console.error)
      const internalUsers = await getInternalNotificationUserIds(patient.dentistId)
      if (internalUsers.length > 0) {
        await fastify.prisma.notification.createMany({
          data: internalUsers.map((userId) => ({
            userId,
            title: isPrivate ? 'Fotos restritas enviadas' : 'Fotos enviadas',
            message: `${saved.length} arquivo(s) adicionado(s) ao paciente ${patient.name}.`,
            link: `/patients/${id}`,
          })),
        })
      }
    }

    return reply.status(201).send({ photos: saved, failed })
  })

  fastify.delete('/:id/photos/:photoId', { preHandler: authenticate }, async (request, reply) => {
    const { id, photoId } = request.params as { id: string; photoId: string }
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (patient === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })
    const foto = await fastify.prisma.photo.findUnique({ where: { id: photoId }, select: { patientId: true, isPrivate: true } })
    if (!foto || foto.patientId !== id) return reply.status(404).send({ error: 'Foto não encontrada' })
    if (foto.isPrivate && user.role === Role.DENTIST) return reply.status(403).send({ error: 'Acesso negado' })
    await fastify.prisma.photo.delete({ where: { id: photoId } })
    return { ok: true }
  })

  fastify.get('/:id/digital-models', { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string }
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient || patient === 'FORBIDDEN') return { files: [] }

    const files = await fastify.prisma.digitalModel.findMany({
      where: { patientId: id },
      orderBy: { createdAt: 'desc' },
    })
    return { files: await withSignedUrls(files) }
  })

  fastify.post('/:id/digital-models', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (patient === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })

    const parts = request.parts()
    let kind = 'upper'

    for await (const part of parts) {
      if (part.type === 'field' && part.fieldname === 'kind') {
        kind = String(part.value)
      } else if (part.type === 'file') {
        const chunks: Buffer[] = []
        for await (const chunk of part.file) chunks.push(chunk)
        const buffer = Buffer.concat(chunks)

        try {
          const { url } = await fastify.s3.upload(buffer, part.filename, part.mimetype, `patients/${id}/stl`)
          const file = await fastify.prisma.digitalModel.create({
            data: { patientId: id, url, filename: part.filename, size: buffer.length, kind },
          })
          mailer.onDigitalModelsUploaded(patient, part.filename, kind).catch(console.error)
          const internalUsers = await getInternalNotificationUserIds(patient.dentistId)
          if (internalUsers.length > 0) {
            await fastify.prisma.notification.createMany({
              data: internalUsers.map((userId) => ({
                userId,
                title: 'Modelo digital enviado',
                message: `${patient.name} recebeu um novo modelo digital (${kind}).`,
                link: `/patients/${id}`,
              })),
            })
          }
          
          // Criar entrada no workflow
          await createEntry(fastify, {
            patientId: id,
            dentistId: patient.dentistId,
            entryType: EntryType.STL_FILE,
            sourceId: file.id,
            sourceType: 'DigitalModel',
          }).catch(console.error)
          
          return reply.status(201).send(file)
        } catch {
          return reply.status(500).send({ filename: part.filename, kind, error: 'Falha ao enviar arquivo STL' })
        }
      }
    }
    return reply.status(400).send({ error: 'No file provided' })
  })

  // Saldo de séries do tratamento contratado (equipe e a dentista dona do paciente)
  fastify.get('/:id/saldo-series', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (patient === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })
    return { saldo: await saldoSeries(fastify.prisma, id) }
  })

  fastify.get('/:id/work-files', { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string }
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient || patient === 'FORBIDDEN') return { files: [] }

    const files = await fastify.prisma.workFile.findMany({
      where: { patientId: id },
      orderBy: { createdAt: 'desc' },
    })
    return { files: await withSignedUrls(files) }
  })

  fastify.post('/:id/work-files', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const user = request.user as JwtPayload
    const patient = await getAccessiblePatient(id, user)
    if (!patient) return reply.status(404).send({ error: 'Paciente não encontrado' })
    if (patient === 'FORBIDDEN') return reply.status(403).send({ error: 'Acesso negado' })

    const parts = request.parts()

    for await (const part of parts) {
      if (part.type === 'file') {
        const chunks: Buffer[] = []
        for await (const chunk of part.file) chunks.push(chunk)
        const buffer = Buffer.concat(chunks)

        try {
          const { url } = await fastify.s3.upload(buffer, part.filename, part.mimetype, `patients/${id}/works`)
          const file = await fastify.prisma.workFile.create({
            data: { patientId: id, url, filename: part.filename, size: buffer.length },
          })
          // PDF do planejamento 3D: lê a indicação da checagem e grava no caso em andamento
          if (/\.pdf$/i.test(part.filename) || part.mimetype === 'application/pdf') {
            lerChecagemDoPdf(buffer, part.filename).then(async (checagem) => {
              if (!checagem) return
              const caso = await fastify.prisma.case.findFirst({
                where: { patientId: id, status: { notIn: ['COMPLETED', 'SHIPPED', 'DRAFT'] as any } },
                orderBy: { createdAt: 'desc' },
              })
              if (caso) {
                // guarda todos os planejamentos do caso; o novo passa a ser o escolhido (dá para trocar no card)
                const atual: any = caso.checagem || {}
                const anteriores: any[] = Array.isArray(atual.planejamentos) ? atual.planejamentos : (atual.arquivoId ? [{ ...atual, planejamentos: undefined, escolhido: undefined }] : [])
                const novo = { ...checagem, arquivoId: file.id, arquivo: part.filename, data: new Date().toISOString() }
                const planejamentos = [...anteriores.filter(p => p.arquivoId !== file.id), novo]
                await fastify.prisma.case.update({
                  where: { id: caso.id },
                  data: { checagem: { ...novo, planejamentos, escolhido: file.id } as any },
                })
              }
            }).catch(console.error)
          }
          mailer.onDigitalModelsUploaded(patient, part.filename, 'work-file').catch(console.error)
          const internalUsers = await getInternalNotificationUserIds(patient.dentistId)
          if (internalUsers.length > 0) {
            await fastify.prisma.notification.createMany({
              data: internalUsers.map((userId) => ({
                userId,
                title: 'Arquivo de trabalho enviado',
                message: `${patient.name} recebeu um novo arquivo de trabalho.`,
                link: `/patients/${id}`,
              })),
            })
          }
          return reply.status(201).send(file)
        } catch {
          return reply.status(500).send({ filename: part.filename, error: 'Falha ao enviar arquivo' })
        }
      }
    }
    return reply.status(400).send({ error: 'No file provided' })
  })
}
