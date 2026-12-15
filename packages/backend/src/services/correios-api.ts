/**
 * Correios API (CWS) — contrato da Esthetic Aligner.
 * Token: usuário do Meu Correios + código de acesso às APIs + cartão de postagem.
 * Rastro: SRO Rastro v1 (todos os eventos do objeto).
 */
const BASE = 'https://api.correios.com.br'

export type CorreiosConfig = { usuario: string; codigoAcesso: string; cartao: string }

export type EventoRastro = { codigo: string; tipo: string; descricao: string; dataHora: string; local: string }
export type ResultadoRastro = {
  codigo: string
  encontrado: boolean
  entregue: boolean
  entregueEm: string | null
  ultimo: EventoRastro | null
  eventos: EventoRastro[]
  mensagem?: string
}

export class CorreiosApi {
  private cfg: CorreiosConfig | null = null
  private cache: { token: string; expira: number } | null = null

  configurar(cfg: CorreiosConfig | null) { this.cfg = cfg; this.cache = null }
  get configurado() { return !!(this.cfg?.usuario && this.cfg?.codigoAcesso && this.cfg?.cartao) }
  get resumo() {
    return this.cfg ? { usuario: this.cfg.usuario, cartao: this.cfg.cartao, finalCodigo: this.cfg.codigoAcesso.slice(-4) } : null
  }

  static async gerarToken(cfg: CorreiosConfig): Promise<{ token: string; expira: number }> {
    const r = await fetch(`${BASE}/token/v1/autentica/cartaopostagem`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${cfg.usuario}:${cfg.codigoAcesso}`).toString('base64'),
        'Content-Type': 'application/json',
        Accept: 'application/json', 'Accept-Language': 'pt-BR',
      },
      body: JSON.stringify({ numero: cfg.cartao }),
      signal: AbortSignal.timeout(15000),
    })
    const txt = await r.text()
    let j: any = {}
    try { j = JSON.parse(txt) } catch { /* não-JSON */ }
    if (!r.ok || !j.token) {
      const msg = Array.isArray(j.msgs) ? j.msgs.join(' ') : (j.mensagem || j.message || txt || '').toString()
      const e: any = new Error(`Correios token ${r.status}: ${msg.slice(0, 200)}`)
      e.status = r.status
      throw e
    }
    const expira = j.expiraEm ? new Date(j.expiraEm).getTime() : Date.now() + 60 * 60 * 1000
    return { token: j.token, expira }
  }

  private async token() {
    if (!this.cfg) throw new Error('Correios não configurado')
    if (!this.cache || Date.now() > this.cache.expira - 10 * 60 * 1000) this.cache = await CorreiosApi.gerarToken(this.cfg)
    return this.cache.token
  }

  get cartao() { return this.cfg?.cartao || '' }

  private async chamar(metodo: string, caminho: string, corpo?: unknown) {
    const token = await this.token()
    const r = await fetch(`${BASE}${caminho}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Accept-Language': 'pt-BR', ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(30000),
    })
    const txt = await r.text()
    let j: any = null
    try { j = txt ? JSON.parse(txt) : null } catch { /* não-JSON */ }
    if (r.status === 401) this.cache = null
    if (!r.ok) {
      const msg = Array.isArray(j?.msgs) ? j.msgs.join(' ') : (j?.mensagem || j?.message || txt || '').toString()
      throw Object.assign(new Error(msg.slice(0, 400) || `Correios ${r.status}`), { status: r.status })
    }
    return j
  }

  /** Cria a pré-postagem; devolve { id, codigoObjeto }. */
  async prepostar(corpo: Record<string, unknown>): Promise<{ id: string; codigoObjeto: string | null }> {
    const j = await this.chamar('POST', '/prepostagem/v1/prepostagens', { numeroCartaoPostagem: this.cartao, ...corpo })
    return { id: String(j?.id || ''), codigoObjeto: j?.codigoObjeto || null }
  }

  /** Gera o PDF da etiqueta (pedido assíncrono + download). Devolve o PDF em Buffer.
   *  Logo após criar, a pré-postagem fica "Pendente" enquanto os Correios emitem a DC-e (alguns segundos):
   *  nesse caso (PPN-288) espera e pede de novo. */
  async etiquetaPdf(idPrePostagem: string): Promise<Buffer> {
    const inicio = Date.now()
    let ultimaMsg = ''
    while (Date.now() - inicio < 75_000) {
      const pedido = await this.chamar('POST', '/prepostagem/v1/prepostagens/rotulo/assincrono/pdf', {
        idsPrePostagem: [idPrePostagem],
        numeroCartaoPostagem: this.cartao,
        tipoRotulo: 'P',
        formatoRotulo: 'ET',
        imprimeRemetente: 'S',
        layoutImpressao: 'PADRAO',
      })
      const recibo = pedido?.idRecibo || pedido?.recibo
      if (!recibo) throw new Error('Os Correios não devolveram o recibo da etiqueta.')
      for (let i = 0; i < 4; i++) {
        await new Promise(res => setTimeout(res, 2000))
        let d: any = null
        try {
          d = await this.chamar('GET', `/prepostagem/v1/prepostagens/rotulo/download/assincrono/${encodeURIComponent(recibo)}`)
        } catch (e: any) {
          if (e?.status && ![202, 400, 404].includes(e.status)) throw e
          continue
        }
        if (d?.dados) return Buffer.from(String(d.dados), 'base64')
        ultimaMsg = String(d?.mensagem || '')
        if (/PPN-288|Pendente/i.test(ultimaMsg)) break // ainda pendente: pede o rótulo de novo
        if (ultimaMsg && !/processa|aguard/i.test(ultimaMsg)) throw new Error(ultimaMsg.slice(0, 300))
      }
      await new Promise(res => setTimeout(res, 4000))
    }
    throw new Error(/PPN-288|Pendente/i.test(ultimaMsg)
      ? 'Os Correios ainda estão liberando esta etiqueta (declaração de conteúdo). Tente "Imprimir etiqueta" de novo em 1 minuto.'
      : 'Os Correios ainda estão gerando a etiqueta. Tente "Imprimir etiqueta" de novo em alguns segundos.')
  }

  async cancelarPrepostagem(id: string) {
    await this.chamar('DELETE', `/prepostagem/v1/prepostagens/${encodeURIComponent(id)}`)
  }

  async rastrear(codigo: string): Promise<ResultadoRastro> {
    const token = await this.token()
    const r = await fetch(`${BASE}/srorastro/v1/objetos/${encodeURIComponent(codigo)}?resultado=T`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Accept-Language': 'pt-BR' },
      signal: AbortSignal.timeout(20000),
    })
    if (r.status === 401 || r.status === 403) { this.cache = null; throw Object.assign(new Error(`Correios rastro ${r.status}`), { status: r.status }) }
    const j: any = await r.json().catch(() => ({}))
    if (!r.ok && r.status !== 404) {
      const msg = Array.isArray(j?.msgs) ? j.msgs.join(' ') : `Correios rastro ${r.status}`
      throw Object.assign(new Error(msg.slice(0, 300)), { status: r.status })
    }
    const obj = Array.isArray(j?.objetos) ? j.objetos[0] : null
    const eventos: EventoRastro[] = (obj?.eventos || []).map((e: any) => ({
      codigo: String(e.codigo || ''),
      tipo: String(e.tipo || ''),
      descricao: String(e.descricao || ''),
      dataHora: String(e.dtHrCriado || ''),
      local: [e.unidade?.endereco?.cidade, e.unidade?.endereco?.uf].filter(Boolean).join('/'),
    }))
    const entrega = eventos.find(e => /entregue ao destinat/i.test(e.descricao) || (['BDE', 'BDI', 'BDR'].includes(e.codigo) && e.tipo === '01'))
    return {
      codigo,
      encontrado: eventos.length > 0,
      entregue: !!entrega,
      entregueEm: entrega?.dataHora || null,
      ultimo: eventos[0] || null,
      eventos,
      mensagem: obj?.mensagem || undefined,
    }
  }
}

export const correiosApi = new CorreiosApi()
