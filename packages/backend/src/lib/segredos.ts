import crypto from 'crypto'

/** Criptografia AES-256-GCM para credenciais salvas no banco (SystemSetting). */
function chave(finalidade: string) {
  return crypto.createHash('sha256').update(`ortholab2:${finalidade}:${process.env.JWT_SECRET || ''}`).digest()
}

export function cifrar(finalidade: string, obj: unknown): string {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', chave(finalidade), iv)
  const dados = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()])
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), dados.toString('base64')].join('.')
}

export function decifrar<T>(finalidade: string, txt: string): T | null {
  try {
    const [v, iv, tag, dados] = txt.split('.')
    if (v !== 'v1') return null
    const d = crypto.createDecipheriv('aes-256-gcm', chave(finalidade), Buffer.from(iv, 'base64'))
    d.setAuthTag(Buffer.from(tag, 'base64'))
    return JSON.parse(Buffer.concat([d.update(Buffer.from(dados, 'base64')), d.final()]).toString('utf8'))
  } catch { return null }
}
