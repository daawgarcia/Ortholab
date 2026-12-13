import { useQuery } from '@tanstack/react-query'
import api from '@/lib/api'
import { FileText, Download, ExternalLink, Tag } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}`
  : 'http://localhost:3001'

const SLUGS = [
  { slug: 'precos', label: 'Observações sobre preços' },
  { slug: 'regras', label: 'Regras e Políticas' },
  { slug: 'servicos', label: 'Catálogo de Serviços' },
]

function ContentCard({ slug, label, ocultarVazio }: { slug: string; label: string; ocultarVazio?: boolean }) {
  const { data, isLoading } = useQuery({
    queryKey: ['content', slug],
    queryFn: () => api.get(`/content/${slug}`).then(r => r.data.page),
    retry: false,
  })
  if (ocultarVazio && !isLoading && (!data || (!data.body && !data.fileUrl))) return null

  return (
    <div className="bg-white border rounded-xl overflow-hidden">
      <div className="px-4 sm:px-5 py-4 border-b bg-gray-50 flex items-center gap-2">
        <FileText className="w-4 h-4 text-primary" />
        <h2 className="font-semibold text-gray-800">{data?.title || label}</h2>
      </div>
      <div className="p-4 sm:p-5">
        {isLoading ? (
          <div className="h-20 flex items-center justify-center text-gray-400 text-sm">Carregando...</div>
        ) : !data ? (
          <p className="text-gray-400 text-sm italic">Conteúdo não cadastrado ainda.</p>
        ) : (
          <div className="space-y-4">
            {data.body && (
              <div className="prose prose-sm max-w-none text-gray-700 whitespace-pre-wrap text-sm leading-relaxed">
                {data.body}
              </div>
            )}
            {data.fileUrl && (
              <a href={`${API_BASE}${data.fileUrl}`} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-2 text-sm text-primary hover:underline font-medium">
                <Download className="w-4 h-4" />
                {data.fileName || 'Baixar arquivo'}
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            )}
            {!data.body && !data.fileUrl && (
              <p className="text-gray-400 text-sm italic">Conteúdo ainda não disponível.</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}


// Ordem de exibição: alinhadores primeiro, depois os demais produtos
const ORDEM: Record<string, number> = { FULL: 1, MID: 2, UNIDADE: 3, AIR: 4, OTHER: 5, CHECAGEM: 9 }

/** Tabela de preços puxada direto do cadastro de Serviços e Preços (sempre atualizada). */
function TabelaServicos() {
  const { data, isLoading } = useQuery({
    queryKey: ['services'],
    queryFn: () => api.get('/services').then(r => r.data.services as any[]),
    staleTime: 60_000,
  })
  const servicos = [...(data || [])].sort((a, b) => (ORDEM[a.type] ?? 6) - (ORDEM[b.type] ?? 6) || String(a.name).localeCompare(String(b.name)))
  const fmt = (n?: number | null) => (n !== undefined && n !== null ? formatCurrency(Number(n)) : null)

  return (
    <div className="bg-white border rounded-xl overflow-hidden">
      <div className="px-4 sm:px-5 py-4 border-b bg-gray-50 flex items-center gap-2">
        <Tag className="w-4 h-4 text-primary" />
        <h2 className="font-semibold text-gray-800">Tabela de Preços</h2>
        <span className="ml-auto text-xs text-gray-400">valores vigentes</span>
      </div>
      {isLoading ? (
        <div className="h-20 flex items-center justify-center text-gray-400 text-sm">Carregando...</div>
      ) : servicos.length === 0 ? (
        <p className="p-5 text-gray-400 text-sm italic">Nenhum serviço disponível no momento.</p>
      ) : (
        <div className="divide-y">
          {servicos.map(s => {
            const p = s.latestPrices || {}
            const unidade = s.type === 'UNIDADE'
            const parcelas = [
              p.installment2 != null && ['2x', p.installment2],
              p.installment6 != null && ['6x', p.installment6],
              p.installment12 != null && ['12x', p.installment12],
              p.installment21 != null && ['21x', p.installment21],
            ].filter(Boolean) as [string, number][]
            const faixas = (['D10', 'D15'] as const).filter(t => s.discountTiers?.[t])
            return (
              <div key={s.id} className="p-4 sm:p-5 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 className="font-semibold text-gray-900">{s.name}</h3>
                  {fmt(p.cash) && (
                    <p className="text-lg font-bold text-primary tabular-nums">
                      {fmt(p.cash)} <span className="text-xs font-normal text-gray-500">{unidade ? 'por alinhador' : 'à vista'}</span>
                    </p>
                  )}
                </div>
                {s.description && <p className="text-sm text-gray-600">{s.description}</p>}
                {parcelas.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {parcelas.map(([n, v]) => (
                      <span key={n} className="rounded-md bg-gray-50 px-2.5 py-1 text-xs text-gray-700 ring-1 ring-gray-200 tabular-nums">
                        {n} de {fmt(v)}
                      </span>
                    ))}
                  </div>
                )}
                {faixas.length > 0 && (
                  <div className="rounded-lg border border-dashed p-2.5 text-xs text-gray-600 space-y-1">
                    <p className="font-medium">Desconto progressivo no mês (pela data de aprovação)</p>
                    {faixas.map(t => {
                      const v = s.discountTiers[t]
                      return (
                        <p key={t}>
                          <span className="font-semibold">{t === 'D10' ? '2º caso (-10%)' : '3º caso em diante (-15%)'}:</span>{' '}
                          {[fmt(v.cash) && `${fmt(v.cash)}${unidade ? ' por alinhador' : ' à vista'}`,
                            fmt(v.installment6) && `6x ${fmt(v.installment6)}`,
                            fmt(v.installment12) && `12x ${fmt(v.installment12)}`,
                            fmt(v.installment21) && `21x ${fmt(v.installment21)}`].filter(Boolean).join(' • ')}
                        </p>
                      )
                    })}
                  </div>
                )}
                {s.productionDays > 0 && (
                  <p className="text-xs text-gray-400">Prazo de produção: {s.productionDays} dias</p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function PricesRulesPage() {
  return (
    <div className="lg:p-6 max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Preços, Regras e Serviços</h1>
        <p className="text-gray-500 text-sm mt-1">Informações sobre preços, regras de utilização e catálogo de serviços da Esthetic Aligner</p>
      </div>
      <TabelaServicos />
      {SLUGS.map(s => <ContentCard key={s.slug} {...s} ocultarVazio={s.slug === 'precos'} />)}
    </div>
  )
}
