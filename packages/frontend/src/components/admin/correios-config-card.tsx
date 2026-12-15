import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Truck, CheckCircle2, AlertTriangle, Loader2, ShieldCheck } from 'lucide-react'

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '')

/** Admin cola usuário do Meu Correios, código de acesso às APIs e cartão de postagem. O código nunca volta para a tela. */
export function CorreiosConfigCard() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['correios-config'], queryFn: () => api.get('/admin/integracoes/correios').then(r => r.data) })
  const [usuario, setUsuario] = useState('')
  const [cartao, setCartao] = useState('')
  const [codigo, setCodigo] = useState('')
  useEffect(() => { if (data) { setUsuario(data.usuario || ''); setCartao(data.cartao || '') } }, [data])

  const erro = (e: any) => toast({ variant: 'destructive', title: 'Correios', description: e?.response?.data?.error || 'Não foi possível concluir.' })
  const salvar = useMutation({
    mutationFn: () => api.put('/admin/integracoes/correios', { usuario, cartao, codigoAcesso: codigo }).then(r => r.data),
    onSuccess: () => { setCodigo(''); qc.invalidateQueries({ queryKey: ['correios-config'] }); toast({ title: 'Correios conectado', description: 'O rastreio começa a ser consultado em alguns minutos.' }) },
    onError: erro,
  })
  const varrer = useMutation({
    mutationFn: () => api.post('/rastreio/varrer').then(r => r.data),
    onSuccess: (r: any) => { qc.invalidateQueries({ queryKey: ['correios-config'] }); toast({ title: 'Rastreio atualizado', description: `${r.consultados} objeto(s) consultado(s), ${r.entregues} entregue(s).` }) },
    onError: erro,
  })

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Truck className="w-4 h-4" /> Integração Correios (rastreio)</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? <Loader2 className="w-4 h-4 animate-spin text-gray-400" /> : (
          <div className={`flex items-start gap-2 rounded-lg p-3 text-sm ring-1 ${data?.configurado ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}>
            {data?.configurado ? <CheckCircle2 className="mt-0.5 w-4 h-4 shrink-0" /> : <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />}
            <div>
              {data?.configurado ? (
                <>
                  <p className="font-medium">{`Conectado · cartão ${data.cartao} · código terminado em ${data.finalCodigo}`}</p>
                  <p className="text-xs opacity-80">{`${data.rastreios.total} objeto(s) acompanhados · ${data.rastreios.entregues} entregue(s) · ${data.rastreios.transito} em trânsito`}{data.rastreios.ultimaConsulta ? ` · última consulta ${fmt(data.rastreios.ultimaConsulta)}` : ''}</p>
                </>
              ) : <p className="font-medium">Correios ainda não conectado — o rastreio fica só pelo link do site dos Correios.</p>}
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Usuário do Meu Correios</Label>
            <Input value={usuario} onChange={e => setUsuario(e.target.value.trim())} autoComplete="off" placeholder="ex.: estheticaligner" />
          </div>
          <div className="space-y-1.5">
            <Label>Cartão de postagem</Label>
            <Input inputMode="numeric" value={cartao} onChange={e => setCartao(e.target.value.replace(/\D/g, ''))} placeholder="ex.: 0076543210" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Código de acesso às APIs</Label>
            <Input type="password" autoComplete="off" value={codigo} onChange={e => setCodigo(e.target.value.trim())}
              placeholder={data?.configurado ? 'Deixe em branco para manter o código atual' : 'Cole o código de acesso do CWS'} />
            <p className="flex items-center gap-1 text-xs text-gray-500"><ShieldCheck className="w-3.5 h-3.5" /> Guardado criptografado. É o código já em uso — não gere um novo no CWS, senão o atual para de funcionar.</p>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {data?.configurado && (
            <Button variant="outline" onClick={() => varrer.mutate()} disabled={varrer.isPending}>
              {varrer.isPending && <Loader2 className="mr-2 w-4 h-4 animate-spin" />} Atualizar rastreios agora
            </Button>
          )}
          <Button onClick={() => salvar.mutate()} disabled={salvar.isPending || !usuario || !cartao || (!codigo && !data?.configurado)}>
            {salvar.isPending && <Loader2 className="mr-2 w-4 h-4 animate-spin" />} Testar e salvar
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
