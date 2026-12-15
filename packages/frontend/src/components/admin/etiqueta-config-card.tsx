import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { buscarCep, formatarCep } from '@/lib/cep'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Tag, Loader2, AlertTriangle } from 'lucide-react'

const SERVICOS = [['03220', 'SEDEX (contrato)'], ['03298', 'PAC (contrato)'], ['03204', 'SEDEX Hoje'], ['03158', 'SEDEX 10']]

/** Remetente e pacote padrão da etiqueta dos Correios. */
export function EtiquetaConfigCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['etiqueta-config'], queryFn: () => api.get('/etiquetas/config').then(r => r.data) })
  const [f, setF] = useState<any>(null)
  useEffect(() => { if (data && !f) setF(data) }, [data, f])
  const salvar = useMutation({
    mutationFn: () => api.put('/etiquetas/config', f).then(r => r.data),
    onSuccess: (r: any) => { setF(r); qc.invalidateQueries({ queryKey: ['etiqueta-config'] }); toast({ title: 'Dados da etiqueta salvos' }) },
    onError: (e: any) => toast({ variant: 'destructive', title: 'Etiqueta', description: e?.response?.data?.error }),
  })
  if (!data?.integrado || !f) return null
  const r = f.remetente
  const setR = (k: string, v: string) => setF({ ...f, remetente: { ...r, [k]: v } })
  const aoCep = async (v: string) => {
    setR('cep', formatarCep(v))
    const e = await buscarCep(v)
    if (e) setF((x: any) => ({ ...x, remetente: { ...x.remetente, cep: formatarCep(v), logradouro: e.logradouro || x.remetente.logradouro, bairro: e.bairro || x.remetente.bairro, cidade: e.cidade, uf: e.uf } }))
  }
  const campo = (k: string, l: string, cls = '') => (
    <div className={`space-y-1 ${cls}`}><Label className="text-xs">{l}</Label><Input value={r[k] || ''} onChange={e => setR(k, e.target.value)} /></div>
  )
  const pac = (k: string, l: string) => (
    <div className="space-y-1"><Label className="text-xs">{l}</Label><Input inputMode="decimal" value={f[k] || ''} onChange={e => setF({ ...f, [k]: e.target.value.replace(/[^\d,]/g, '') })} /></div>
  )
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Tag className="w-4 h-4" /> Etiqueta dos Correios (remetente e pacote)</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {data.faltando?.length > 0 && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 ring-1 ring-amber-200"><AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" /> {`Falta preencher: ${data.faltando.join(', ')}.`}</p>
        )}
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Remetente (laboratório)</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
          {campo('nome', 'Nome', 'sm:col-span-4')}
          {campo('cpfCnpj', 'CNPJ', 'sm:col-span-2')}
          <div className="space-y-1 sm:col-span-2"><Label className="text-xs">CEP</Label><Input inputMode="numeric" value={r.cep ? formatarCep(r.cep) : ''} onChange={e => aoCep(e.target.value)} placeholder="00000-000" /></div>
          {campo('logradouro', 'Rua', 'sm:col-span-4')}
          {campo('numero', 'Número', 'sm:col-span-1')}
          {campo('complemento', 'Complemento', 'sm:col-span-2')}
          {campo('bairro', 'Bairro', 'sm:col-span-3')}
          {campo('cidade', 'Cidade', 'sm:col-span-4')}
          {campo('uf', 'UF', 'sm:col-span-2')}
          {campo('telefone', 'Telefone', 'sm:col-span-3')}
          {campo('email', 'E-mail', 'sm:col-span-3')}
        </div>
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Envio padrão</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <div className="col-span-2 space-y-1 sm:col-span-3">
            <Label className="text-xs">Serviço</Label>
            <select value={f.codigoServico} onChange={e => setF({ ...f, codigoServico: e.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
              {!SERVICOS.some(([c]) => c === f.codigoServico) && <option value={f.codigoServico}>{`Código ${f.codigoServico}`}</option>}
              {SERVICOS.map(([c, l]) => <option key={c} value={c}>{`${l} · ${c}`}</option>)}
            </select>
          </div>
          {pac('pesoGramas', 'Peso (g)')}
          {pac('alturaCm', 'Altura (cm)')}
          {pac('larguraCm', 'Largura (cm)')}
          {pac('comprimentoCm', 'Comprimento (cm)')}
          <div className="col-span-2 space-y-1 sm:col-span-4"><Label className="text-xs">Conteúdo (declaração)</Label><Input value={f.conteudo || ''} onChange={e => setF({ ...f, conteudo: e.target.value })} /></div>
          {pac('valorConteudo', 'Valor declarado (R$)')}
        </div>
        <div className="flex justify-end">
          <Button onClick={() => salvar.mutate()} disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="mr-2 w-4 h-4 animate-spin" />} Salvar dados da etiqueta</Button>
        </div>
      </CardContent>
    </Card>
  )
}
