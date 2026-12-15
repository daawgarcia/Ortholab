import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/hooks/use-toast'
import { linkCorreios } from '@/lib/rastreio'
import { PackageCheck, Truck, RefreshCw, ChevronDown, ExternalLink } from 'lucide-react'

const dt = (d?: string | null) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')
const dia = (d?: string | null) => (d ? new Date(d).toLocaleDateString('pt-BR') : '')

/** Rastreio oficial dos Correios de um caso (vem da integração; atualiza sozinho a cada 2 horas). */
export function RastreioCaso({ itens, caseId, patientId }: { itens: any[]; caseId: string; patientId: string }) {
  const { user } = useAuthStore()
  const qc = useQueryClient()
  const [aberto, setAberto] = useState(false)
  const equipe = user?.role && user.role !== 'DENTIST'
  const atualizar = useMutation({
    mutationFn: () => api.post(`/rastreio/caso/${caseId}/atualizar`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rastreio-paciente', patientId] }),
    onError: (e: any) => toast({ variant: 'destructive', title: 'Rastreio', description: e?.response?.data?.error }),
  })
  if (!itens.length) return null
  return (
    <div className="mt-2 space-y-2">
      {itens.map((r: any) => {
        const entregue = r.situacao === 'ENTREGUE'
        return (
          <div key={r.codigo} className={`rounded-md px-3 py-2 text-xs ring-1 ${entregue ? 'bg-emerald-50 ring-emerald-200' : 'bg-sky-50 ring-sky-200'}`}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {entregue ? <PackageCheck className="w-4 h-4 text-emerald-600" /> : <Truck className="w-4 h-4 text-sky-600" />}
              <span className={`font-semibold ${entregue ? 'text-emerald-800' : 'text-sky-800'}`}>
                {entregue ? `Entregue em ${dia(r.entregueEm)}` : r.situacao === 'NAO_ENCONTRADO' ? 'Aguardando os Correios registrarem o objeto' : 'Em trânsito'}
              </span>
              <a href={linkCorreios(r.codigo)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-mono text-primary hover:underline">
                {r.codigo}<ExternalLink className="w-3 h-3" />
              </a>
              <span className="ml-auto flex items-center gap-2">
                {Array.isArray(r.eventos) && r.eventos.length > 0 && (
                  <button type="button" onClick={() => setAberto(v => !v)} className="inline-flex items-center gap-0.5 text-gray-500 hover:text-gray-800">
                    Histórico <ChevronDown className={`w-3 h-3 transition-transform ${aberto ? 'rotate-180' : ''}`} />
                  </button>
                )}
                {equipe && !entregue && (
                  <button type="button" onClick={() => atualizar.mutate()} disabled={atualizar.isPending} title="Consultar os Correios agora" className="text-gray-500 hover:text-gray-800 disabled:opacity-50">
                    <RefreshCw className={`w-3.5 h-3.5 ${atualizar.isPending ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </span>
            </div>
            {!entregue && r.ultimoEvento && (
              <p className="mt-1 text-gray-600">{r.ultimoEvento}{r.ultimoLocal ? ` · ${r.ultimoLocal}` : ''}{r.ultimoEventoEm ? ` · ${dt(r.ultimoEventoEm)}` : ''}</p>
            )}
            {aberto && Array.isArray(r.eventos) && (
              <ol className="mt-2 space-y-1 border-l border-gray-300 pl-3">
                {r.eventos.map((e: any, i: number) => (
                  <li key={i} className="text-gray-600">
                    <span className="text-gray-400">{e.dataHora ? dt(e.dataHora.length <= 19 ? `${e.dataHora}-03:00` : e.dataHora) : ''}</span> · {e.descricao}{e.local ? ` · ${e.local}` : ''}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )
      })}
    </div>
  )
}
