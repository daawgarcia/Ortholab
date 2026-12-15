import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import api from '@/lib/api'
import { toast } from '@/hooks/use-toast'
import { Loader2, Printer, Tag, XCircle, AlertTriangle, Store } from 'lucide-react'

/** Baixa o PDF da etiqueta (com o login) e abre/salva. */
export async function baixarEtiqueta(id: string, codigo?: string | null) {
  const r = await api.get(`/etiquetas/${id}/pdf`, { responseType: 'blob', timeout: 100_000 })
  const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `etiqueta-${codigo || id}.pdf`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

async function erroBlob(e: any) {
  const d = e?.response?.data
  if (d instanceof Blob) { try { return JSON.parse(await d.text())?.error } catch { return undefined } }
  return d?.error
}

/** Etapa de postagem: gera a etiqueta dos Correios com o endereço de envio da dentista e preenche o código de rastreio. */
export function EtiquetaCorreios({ caseId, onCodigo }: { caseId: string; onCodigo: (codigo: string) => void }) {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['etiqueta-caso', caseId], queryFn: () => api.get(`/etiquetas/caso/${caseId}`).then(r => r.data) })
  const recarregar = () => qc.invalidateQueries({ queryKey: ['etiqueta-caso', caseId] })

  const gerar = useMutation({
    mutationFn: () => api.post(`/etiquetas/caso/${caseId}`).then(r => r.data.etiqueta),
    onSuccess: async (etq: any) => {
      recarregar()
      if (etq?.codigoObjeto) onCodigo(etq.codigoObjeto)
      toast({ title: 'Etiqueta gerada', description: etq?.codigoObjeto ? `Código de rastreio ${etq.codigoObjeto} já preenchido abaixo.` : undefined })
      try { await baixarEtiqueta(etq.id, etq.codigoObjeto) } catch (e) {
        toast({ variant: 'destructive', title: 'Etiqueta', description: (await erroBlob(e)) || 'Não foi possível baixar o PDF agora. Use "Imprimir etiqueta".' })
      }
    },
    onError: (e: any) => toast({ variant: 'destructive', title: 'Etiqueta', description: e?.response?.data?.error }),
  })
  const imprimir = useMutation({
    mutationFn: (etq: any) => baixarEtiqueta(etq.id, etq.codigoObjeto),
    onError: async (e: any) => toast({ variant: 'destructive', title: 'Etiqueta', description: (await erroBlob(e)) || 'Não foi possível baixar o PDF.' }),
  })
  const cancelar = useMutation({
    mutationFn: (id: string) => api.delete(`/etiquetas/${id}`),
    onSuccess: () => { recarregar(); toast({ title: 'Etiqueta cancelada nos Correios' }) },
    onError: (e: any) => toast({ variant: 'destructive', title: 'Etiqueta', description: e?.response?.data?.error }),
  })

  if (isLoading) return <div className="rounded-md bg-white p-2 ring-1 ring-gray-200"><Loader2 className="w-4 h-4 animate-spin text-gray-400" /></div>
  if (!data?.integrado) return null
  if (data.retira) {
    return <div className="flex items-center gap-2 rounded-md bg-white p-2 text-xs text-gray-600 ring-1 ring-gray-200"><Store className="w-4 h-4" /> Retirada no laboratório: não precisa de etiqueta.</div>
  }
  const ativa = (data.etiquetas || []).find((e: any) => e.situacao === 'ATIVA')
  const d = data.destino
  return (
    <div className="space-y-2 rounded-md bg-white p-3 ring-1 ring-gray-200">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-gray-700"><Tag className="w-3.5 h-3.5" /> Etiqueta dos Correios</p>
      <div className="text-[11px] leading-snug text-gray-600">
        <p className="font-medium text-gray-800">{d.nome}{d.clinica && d.clinica !== d.nome ? ` · ${d.clinica}` : ''}</p>
        <p>{[d.logradouro, d.numero, d.complemento].filter(Boolean).join(', ')}</p>
        <p>{[d.bairro, d.cidade && `${d.cidade}/${d.uf}`, d.cep && `CEP ${d.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2')}`].filter(Boolean).join(' · ')}</p>
      </div>
      {data.faltandoDestino?.length > 0 && (
        <p className="flex items-start gap-1 text-[11px] text-amber-700">
          <AlertTriangle className="mt-0.5 w-3.5 h-3.5 shrink-0" />
          <span>{`Endereço de envio incompleto (falta ${data.faltandoDestino.join(', ')}).`} <Link to={`/dentists/${data.dentistId}`} className="underline">Completar no cadastro da dentista</Link></span>
        </p>
      )}
      {data.faltandoConfig?.length > 0 && (
        <p className="flex items-start gap-1 text-[11px] text-amber-700"><AlertTriangle className="mt-0.5 w-3.5 h-3.5 shrink-0" /> {`Complete em Configurações: ${data.faltandoConfig.join(', ')}.`}</p>
      )}
      {ativa ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-emerald-700">{ativa.codigoObjeto || 'Pré-postagem criada'}</span>
          <button type="button" onClick={() => imprimir.mutate(ativa)} disabled={imprimir.isPending}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium hover:bg-gray-50 disabled:opacity-50">
            {imprimir.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />} Imprimir etiqueta
          </button>
          {ativa.codigoObjeto && (
            <button type="button" onClick={() => onCodigo(ativa.codigoObjeto)} className="text-[11px] text-primary hover:underline">Usar este código</button>
          )}
          <button type="button" onClick={() => window.confirm('Cancelar esta etiqueta nos Correios?') && cancelar.mutate(ativa.id)} disabled={cancelar.isPending}
            className="ml-auto inline-flex items-center gap-1 text-[11px] text-gray-500 hover:text-red-600">
            <XCircle className="w-3.5 h-3.5" /> Cancelar
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => gerar.mutate()} disabled={gerar.isPending || data.faltandoDestino?.length > 0 || data.faltandoConfig?.length > 0}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-amber-400 px-3 py-2 text-xs font-semibold text-gray-900 hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50">
          {gerar.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />} Gerar etiqueta dos Correios
        </button>
      )}
    </div>
  )
}
