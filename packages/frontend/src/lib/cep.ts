import api from '@/lib/api'

/** Busca rua, bairro, cidade e UF pelo CEP (8 números). Devolve null se não achar. */
export async function buscarCep(cep: string): Promise<{ logradouro: string; bairro: string; cidade: string; uf: string } | null> {
  const so = cep.replace(/\D/g, '')
  if (so.length !== 8) return null
  try { return (await api.get(`/cep/${so}`)).data } catch { return null }
}

export const formatarCep = (v: string) => v.replace(/\D/g, '').slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2')
