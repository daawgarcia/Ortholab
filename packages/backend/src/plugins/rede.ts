import fp from 'fastify-plugin'
import { FastifyPluginAsync } from 'fastify'

declare module 'fastify' {
  interface FastifyInstance {
    rede: RedeService
  }
}

interface RedeTransactionResponse {
  returnCode: string
  returnMessage: string
  tid: string
  nsu: string
  authorizationCode?: string
  status?: string
  [key: string]: unknown
}

interface RedePixTransactionParams {
  amount: number       // em reais (ex: 199.90)
  reference: string    // ID interno (paymentId)
  expiresInMinutes?: number  // padrão: 30
}

interface RedePixTransactionResponse {
  returnCode: string
  returnMessage: string
  tid: string
  nsu: string
  qrCodeResponse?: {
    DatetimeExpiration: string
    qrCodeImage: string   // base64 PNG
    qrCodeData: string    // EMV copia-e-cola
  }
  [key: string]: unknown
}

interface RedeCreateTransactionParams {
  amount: number           // em reais (ex: 199.90)
  installments: number     // 1 = à vista, 2-21 = parcelado
  cardNumber?: string
  cardHolder?: string
  expirationMonth?: string  // "01"-"12"
  expirationYear?: string   // "2027"
  securityCode?: string
  cardToken?: string        // tokenização e-Rede.js (preferido)
  softDescriptor?: string
  reference: string        // ID interno (paymentId ou invoicePaymentId)
  capture?: boolean        // default true
}

/** Rede desligou o HTTP Basic (API v1) em 05/01/2026: agora é OAuth 2.0 (client_credentials) + API v2.
 *  PV = clientId, Chave de Integração = clientSecret. */
const URLS = {
  production: { token: 'https://api.userede.com.br/redelabs/oauth2/token', api: 'https://api.userede.com.br/erede/v2' },
  sandbox: { token: 'https://rl7-sandbox-api.useredecloud.com.br/oauth2/token', api: 'https://sandbox-erede.useredecloud.com.br/v2' },
} as const

class RedeService {
  private pv = ''
  private token = ''
  private baseUrl = ''
  private cache: { token: string; expira: number } | null = null
  /** 'sandbox' | 'production' */
  ambiente: 'sandbox' | 'production' = 'sandbox'
  /** valor exato do cabeçalho Authorization que a Rede manda no aviso de PIX */
  webhookAuth = ''
  /** de onde veio a configuração em uso */
  origem: 'tela' | 'servidor' | null = null

  constructor() {
    this.aplicar({
      pv: process.env.REDE_PV || '',
      token: process.env.REDE_TOKEN || '',
      ambiente: (process.env.REDE_ENV || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox',
      webhookAuth: process.env.REDE_WEBHOOK_AUTH || '',
    })
    this.origem = this.isConfigured ? 'servidor' : null
  }

  /** Troca as credenciais em uso (tela Admin > Configurações > Rede). */
  aplicar(c: { pv: string; token: string; ambiente: 'sandbox' | 'production'; webhookAuth?: string }) {
    this.pv = c.pv
    this.token = c.token
    this.ambiente = c.ambiente
    if (c.webhookAuth !== undefined) this.webhookAuth = c.webhookAuth
    this.baseUrl = URLS[c.ambiente].api
    this.cache = null
  }

  get pvAtual() { return this.pv }
  get tokenAtual() { return this.token }
  get finalChave() { return this.token ? this.token.slice(-4) : '' }

  /** Gera o access_token da Rede (OAuth 2.0 client_credentials). */
  static async obterToken(pv: string, chave: string, ambiente: 'sandbox' | 'production'): Promise<{ token: string; expiraEm: number }> {
    const url = URLS[ambiente].token
    const basic = 'Basic ' + Buffer.from(`${pv}:${chave}`).toString('base64')
    const tentar = (corpo: string, comBasic: boolean) => fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(comBasic ? { Authorization: basic } : {}) },
      body: corpo,
      signal: AbortSignal.timeout(15000),
    })
    let r = await tentar('grant_type=client_credentials', true)
    if (r.status === 400 || r.status === 401) {
      // alguns ambientes pedem as credenciais no corpo
      r = await tentar(new URLSearchParams({ grant_type: 'client_credentials', client_id: pv, client_secret: chave }).toString(), false)
    }
    const txt = await r.text()
    let j: any = {}
    try { j = JSON.parse(txt) } catch { /* resposta não-JSON */ }
    if (!r.ok || !j.access_token) {
      const e: any = new Error(`Rede OAuth ${r.status}: ${(j.error_description || j.error || txt || '').toString().slice(0, 200)}`)
      e.status = r.status
      throw e
    }
    const segundos = Number(j.expires_in) > 0 ? Number(j.expires_in) : 1440
    return { token: String(j.access_token), expiraEm: Date.now() + segundos * 1000 }
  }

  /**
   * Confere se PV e chave são aceitos pela Rede sem criar cobrança:
   * gera o token OAuth e consulta uma referência que não existe.
   */
  static async testar(pv: string, token: string, ambiente: 'sandbox' | 'production'): Promise<{ ok: boolean; status: number; mensagem: string }> {
    let acesso: string
    try {
      acesso = (await RedeService.obterToken(pv, token, ambiente)).token
    } catch (e: any) {
      if (e?.status === 400 || e?.status === 401 || e?.status === 403) return { ok: false, status: e.status, mensagem: 'A Rede recusou o PV ou a chave de integração.' }
      if (e?.status >= 500) return { ok: false, status: e.status, mensagem: 'A Rede está instável no momento. Tente de novo em alguns minutos.' }
      return { ok: false, status: 0, mensagem: 'Não foi possível falar com a Rede (tempo esgotado).' }
    }
    try {
      const r = await fetch(`${URLS[ambiente].api}/transactions?reference=testeconexao0001`, {
        headers: { Authorization: `Bearer ${acesso}` },
        signal: AbortSignal.timeout(15000),
      })
      if (r.status === 401 || r.status === 403) return { ok: false, status: r.status, mensagem: 'A chave foi aceita, mas a filial não está liberada para o e.Rede. Fale com a Rede para habilitar o e-commerce nessa filial.' }
      if (r.status >= 500) return { ok: false, status: r.status, mensagem: 'A Rede está instável no momento. Tente de novo em alguns minutos.' }
      return { ok: true, status: r.status, mensagem: 'Conexão com a Rede funcionando.' }
    } catch {
      return { ok: false, status: 0, mensagem: 'Não foi possível falar com a Rede (tempo esgotado).' }
    }
  }

  get isConfigured(): boolean {
    return !!this.pv && !!this.token
  }

  /** Bearer com o token OAuth em cache; renova 2 minutos antes de vencer. */
  private async authHeader(): Promise<string> {
    if (!this.cache || Date.now() > this.cache.expira - 120_000) {
      const t = await RedeService.obterToken(this.pv, this.token, this.ambiente)
      this.cache = { token: t.token, expira: t.expiraEm }
    }
    return `Bearer ${this.cache.token}`
  }

  /**
   * Rede aceita no máximo 16 caracteres alfanuméricos no campo reference.
   * Convertemos o UUID (36 chars com hífens) para os 16 primeiros chars sem hífen.
   */
  private shortRef(ref: string): string {
    return ref.replace(/-/g, '').substring(0, 16)
  }

  /**
   * Cria uma transação de crédito (à vista ou parcelada)
   */
  async createTransaction(params: RedeCreateTransactionParams): Promise<RedeTransactionResponse> {
    if (!this.isConfigured) throw new Error('Rede não configurada (REDE_PV/REDE_TOKEN ausentes)')

    const amountInCents = Math.round(params.amount * 100)

    const body: Record<string, unknown> = {
      capture: params.capture ?? true,
      reference: this.shortRef(params.reference),
      amount: amountInCents,
      installments: params.installments,
      kind: 'credit',
      softDescriptor: (params.softDescriptor || 'ESTHETIC ALIG').substring(0, 13),
    }

    if (params.cardToken) {
      // Caminho preferido (PCI-DSS): tokenização via e-Rede.js
      body.cardToken = params.cardToken
    } else if (params.cardNumber && params.cardHolder && params.expirationMonth && params.expirationYear && params.securityCode) {
      // Fallback legado — manter apenas até a migração do front concluir
      body.cardholderName = params.cardHolder
      body.cardNumber = params.cardNumber.replace(/\s/g, '')
      body.expirationMonth = params.expirationMonth.padStart(2, '0')
      body.expirationYear = params.expirationYear
      body.securityCode = params.securityCode
    } else {
      throw new Error('Dados de cartão ausentes (informe cardToken ou cardData completo)')
    }

    const response = await fetch(`${this.baseUrl}/transactions`, {
      method: 'POST',
      headers: {
        'Authorization': await this.authHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })

    const data = await response.json() as RedeTransactionResponse

    if (!response.ok || (data.returnCode && data.returnCode !== '00')) {
      const msg = data.returnMessage || `Erro Rede HTTP ${response.status}`
      // Nunca logar PAN/CVV/token completo
      const safeBody = { ...body, cardNumber: '****', securityCode: '***', cardToken: body.cardToken ? '***' : undefined }
      console.error('[Rede Card] request body:', JSON.stringify(safeBody))
      console.error('[Rede Card] response code:', data.returnCode, 'msg:', msg)
      throw new Error(`Rede: ${data.returnCode || response.status} - ${msg}`)
    }

    return data
  }

  /**
   * Cria uma transação PIX via Rede — retorna qrCodeData (copia-e-cola) e qrCodeImage (base64 PNG)
   */
  async createPixTransaction(params: RedePixTransactionParams): Promise<RedePixTransactionResponse> {
    if (!this.isConfigured) throw new Error('Rede não configurada (REDE_PV/REDE_TOKEN ausentes)')

    const amountInCents = Math.round(params.amount * 100)
    const expiresAt = new Date(Date.now() + (params.expiresInMinutes ?? 30) * 60 * 1000)
    // Rede exige formato sem milissegundos e sem Z: "2023-09-30T13:15:59"
    const datetimeExpiration = expiresAt.toISOString().replace('Z', '').replace(/\.\d{3}$/, '')

    const body = {
      kind: 'pix',
      reference: this.shortRef(params.reference),
      amount: amountInCents,
      qrCode: { DatetimeExpiration: datetimeExpiration },
    }

    const response = await fetch(`${this.baseUrl}/transactions`, {
      method: 'POST',
      headers: {
        'Authorization': await this.authHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })

    const data = await response.json() as RedePixTransactionResponse

    if (!response.ok || (data.returnCode && data.returnCode !== '00')) {
      const msg = data.returnMessage || `Erro Rede HTTP ${response.status}`
      // Log completo para diagnóstico
      console.error('[Rede PIX] request body:', JSON.stringify(body))
      console.error('[Rede PIX] response:', JSON.stringify(data))
      throw new Error(`Rede PIX: ${data.returnCode || response.status} - ${msg}`)
    }

    return data
  }

  /**
   * Registra URL de webhook PIX no ambiente sandbox/produção
   * Deve ser chamado uma única vez por ambiente
   */
  async registerPixWebhookUrl(webhookUrl: string): Promise<void> {
    if (!this.isConfigured) throw new Error('Rede não configurada')

    if (!this.webhookAuth) throw new Error('Senha do aviso de PIX não gerada')
    const token = this.webhookAuth

    const response = await fetch(`${this.baseUrl}/transactions/notification-url`, {
      method: 'POST',
      headers: {
        'Authorization': await this.authHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: webhookUrl,
        authorization: { type: 'Basic', token },
      }),
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Rede webhook register failed ${response.status}: ${text}`)
    }
  }

  /**
   * Consulta uma transação pelo TID
   */
  async getTransaction(tid: string): Promise<RedeTransactionResponse> {
    if (!this.isConfigured) throw new Error('Rede não configurada')

    const response = await fetch(`${this.baseUrl}/transactions/${tid}`, {
      method: 'GET',
      headers: { 'Authorization': await this.authHeader() },
    })

    return response.json() as Promise<RedeTransactionResponse>
  }

  /**
   * Cancela/estorna uma transação
   */
  async cancelTransaction(tid: string, amount?: number): Promise<RedeTransactionResponse> {
    if (!this.isConfigured) throw new Error('Rede não configurada')

    const url = amount
      ? `${this.baseUrl}/transactions/${tid}/refunds`
      : `${this.baseUrl}/transactions/${tid}`

    const options: RequestInit = {
      method: amount ? 'POST' : 'DELETE',
      headers: {
        'Authorization': await this.authHeader(),
        'Content-Type': 'application/json',
      },
    }

    if (amount) {
      options.body = JSON.stringify({ amount: Math.round(amount * 100) })
    }

    const response = await fetch(url, options)
    return response.json() as Promise<RedeTransactionResponse>
  }
}

const redePlugin: FastifyPluginAsync = fp(async (server) => {
  server.decorate('rede', new RedeService())
})

export { redePlugin, RedeService }
