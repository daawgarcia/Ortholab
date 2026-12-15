import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Mail, Link2 } from 'lucide-react'
import { RedeConfigCard } from '@/components/admin/rede-config-card'
import { CorreiosConfigCard } from '@/components/admin/correios-config-card'
import { EtiquetaConfigCard } from '@/components/admin/etiqueta-config-card'

export default function AdminSettingsPage() {
  const save = () => toast({ title: 'Configurações salvas!', description: 'Aplique via variáveis de ambiente no servidor.' })

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Configurações</h1>
      <RedeConfigCard />
      <CorreiosConfigCard />
      <EtiquetaConfigCard />
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Mail className="w-4 h-4" /> SMTP / E-mail</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[['SMTP_HOST','Servidor SMTP'],['SMTP_PORT','Porta'],['SMTP_USER','Usuário'],['SMTP_PASS','Senha'],['SMTP_FROM','Remetente']].map(([k, l]) => (
            <div key={k} className="space-y-2"><Label>{l}</Label><Input placeholder={`ex: ${k}`} /></div>
          ))}
          <div className="sm:col-span-2 flex justify-end"><Button onClick={save}>Salvar SMTP</Button></div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Link2 className="w-4 h-4" /> Integração TOTVS</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[['TOTVS_BASE_URL','URL Base'],['TOTVS_API_KEY','API Key'],['TOTVS_WEBHOOK_SECRET','Webhook Secret']].map(([k, l]) => (
            <div key={k} className="sm:col-span-2 space-y-2"><Label>{l}</Label><Input placeholder={k} /></div>
          ))}
          <div className="sm:col-span-2 flex justify-end"><Button onClick={save}>Salvar TOTVS</Button></div>
        </CardContent>
      </Card>
    </div>
  )
}
