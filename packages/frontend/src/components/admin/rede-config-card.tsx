import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { CreditCard, CheckCircle2, AlertTriangle, Loader2, ShieldCheck } from 'lucide-react'

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '')

/** Admin cola o PV e a chave de integração da Rede. A chave nunca volta para a tela. */
export function RedeConfigCard() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['rede-config'], queryFn: () => api.get('/admin/integracoes/rede').then(r => r.data) })
  const [pv, setPv] = useState('')
  const [chave, setChave] = useState('')
  const [ambiente, setAmbiente] = useState<'production' | 'sandbox'>('production')

  useEffect(() => {
    if (data) { setPv(data.pv || ''); if (data.configurado) setAmbiente(data.ambiente) }
  }, [data])

  const erro = (e: any) => toast({ variant: 'destructive', title: 'Rede', description: e?.response?.data?.error || 'Não foi possível concluir.' })
  const salvar = useMutation({
    mutationFn: () => api.put('/admin/integracoes/rede', { pv, chave, ambiente }).then(r => r.data),
    onSuccess: (r: any) => { setChave(''); qc.invalidateQueries({ queryKey: ['rede-config'] }); toast({ title: 'Rede configurada', description: r?.mensagem }) },
    onError: erro,
  })
  const testar = useMutation({
    mutationFn: () => api.post('/admin/integracoes/rede/testar').then(r => r.data),
    onSuccess: (r: any) => toast({ title: 'Teste da Rede', description: r?.mensagem }),
    onError: erro,
  })
  const webhook = useMutation({
    mutationFn: () => api.post('/admin/integracoes/rede/registrar-webhook').then(r => r.data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['rede-config'] }); toast({ title: 'Aviso de PIX registrado na Rede' }) },
    onError: erro,
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><CreditCard className="w-4 h-4" /> Integração Rede (cartão e PIX)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? <Loader2 className="w-4 h-4 animate-spin text-gray-400" /> : (
          <div className={`flex items-start gap-2 rounded-lg p-3 text-sm ring-1 ${data?.configurado ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}>
            {data?.configurado ? <CheckCircle2 className="mt-0.5 w-4 h-4 shrink-0" /> : <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />}
            <div>
              {data?.configurado ? (
                <>
                  <p className="font-medium">{`Conectado · filial ${data.pv} · ${data.ambiente === 'production' ? 'produção' : 'teste'}`}</p>
                  <p className="text-xs opacity-80">{`Chave terminada em ${data.finalChave}`}{data.atualizadoEm ? ` · salva em ${fmt(data.atualizadoEm)}${data.atualizadoPor ? ` por ${data.atualizadoPor}` : ''}` : ''}</p>
                </>
              ) : <p className="font-medium">Rede ainda não configurada — os pagamentos por cartão e PIX ficam desligados.</p>}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Número da filial (PV)</Label>
            <Input inputMode="numeric" value={pv} onChange={e => setPv(e.target.value.replace(/\D/g, ''))} placeholder="ex.: 95048812" />
          </div>
          <div className="space-y-1.5">
            <Label>Ambiente</Label>
            <select value={ambiente} onChange={e => setAmbiente(e.target.value as any)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="production">Produção (cobranças reais)</option>
              <option value="sandbox">Teste (sandbox da Rede)</option>
            </select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Chave de integração</Label>
            <Input type="password" autoComplete="off" value={chave} onChange={e => setChave(e.target.value.trim())}
              placeholder={data?.configurado ? 'Deixe em branco para manter a chave atual' : 'Cole aqui a chave do Portal Rede'} />
            <p className="flex items-center gap-1 text-xs text-gray-500"><ShieldCheck className="w-3.5 h-3.5" /> A chave é guardada criptografada e não aparece de novo nesta tela.</p>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          {data?.configurado && (
            <Button variant="outline" onClick={() => testar.mutate()} disabled={testar.isPending}>
              {testar.isPending && <Loader2 className="mr-2 w-4 h-4 animate-spin" />} Testar conexão
            </Button>
          )}
          <Button onClick={() => salvar.mutate()} disabled={salvar.isPending || !pv || (!chave && !data?.configurado)}>
            {salvar.isPending && <Loader2 className="mr-2 w-4 h-4 animate-spin" />} Testar e salvar
          </Button>
        </div>

        {data?.configurado && (
          <div className="border-t pt-4 space-y-2">
            <p className="text-sm font-medium text-gray-800">Aviso de PIX pago</p>
            <p className="text-xs text-gray-500">
              A Rede avisa o Ortholab quando um PIX é pago, e a parcela baixa sozinha no Financeiro. Registre uma vez depois de salvar a chave (e de novo se trocar de ambiente).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => webhook.mutate()} disabled={webhook.isPending}>
                {webhook.isPending && <Loader2 className="mr-2 w-4 h-4 animate-spin" />} {data.webhookRegistradoEm ? 'Registrar de novo' : 'Registrar aviso de PIX'}
              </Button>
              {data.webhookRegistradoEm && <span className="text-xs text-emerald-700">{`Registrado em ${fmt(data.webhookRegistradoEm)}`}</span>}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
