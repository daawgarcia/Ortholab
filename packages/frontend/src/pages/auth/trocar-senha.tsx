import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api from '@/lib/api'
import { useAuthStore } from '@/store/auth'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2, ShieldCheck } from 'lucide-react'

/** Troca de senha obrigatória (primeiro acesso ao Ortholab 2 ou senha definida pelo administrador). */
export default function TrocarSenhaPage() {
  const navigate = useNavigate()
  const { user, logout } = useAuthStore()
  const [atual, setAtual] = useState('')
  const [nova, setNova] = useState('')
  const [confirma, setConfirma] = useState('')
  const [salvando, setSalvando] = useState(false)

  const regras = [
    { ok: nova.length >= 10, txt: 'Pelo menos 10 caracteres' },
    { ok: /[A-Z]/.test(nova), txt: 'Uma letra maiúscula' },
    { ok: /[a-z]/.test(nova), txt: 'Uma letra minúscula' },
    { ok: /[0-9]/.test(nova), txt: 'Um número' },
    { ok: !!nova && nova === confirma, txt: 'As duas senhas iguais' },
  ]

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (regras.some(r => !r.ok)) return
    setSalvando(true)
    try {
      await api.post('/auth/change-password', { currentPassword: atual, newPassword: nova })
      toast({ title: 'Senha alterada', description: 'Entre de novo com a nova senha.' })
      logout()
      navigate('/login', { replace: true })
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Não foi possível trocar a senha', description: err?.response?.data?.error })
    } finally { setSalvando(false) }
  }

  return (
    <div className="min-h-screen min-h-[100dvh] flex items-center justify-center bg-gray-50 p-5 sm:p-8">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-200 sm:p-8">
        <ShieldCheck className="mb-3 h-8 w-8 text-primary" />
        <h1 className="text-xl font-bold text-gray-900">Crie uma nova senha</h1>
        <p className="mt-1 text-sm text-gray-500">
          {user?.name ? `${user.name.split(' ')[0]}, por` : 'Por'} segurança, é preciso trocar a senha antes de continuar no Ortholab 2.
        </p>
        <form onSubmit={salvar} className="mt-6 space-y-4">
          <div className="space-y-1.5">
            <Label>Senha atual</Label>
            <Input type="password" autoComplete="current-password" value={atual} onChange={e => setAtual(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label>Nova senha</Label>
            <Input type="password" autoComplete="new-password" value={nova} onChange={e => setNova(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label>Repita a nova senha</Label>
            <Input type="password" autoComplete="new-password" value={confirma} onChange={e => setConfirma(e.target.value)} required />
          </div>
          <ul className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
            {regras.map(r => (
              <li key={r.txt} className={r.ok ? 'text-emerald-700' : 'text-gray-400'}>{r.ok ? '✓' : '•'} {r.txt}</li>
            ))}
          </ul>
          <Button type="submit" className="w-full" disabled={salvando || regras.some(r => !r.ok)}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar nova senha
          </Button>
          <button type="button" onClick={() => { logout(); navigate('/login', { replace: true }) }} className="w-full text-center text-xs text-gray-500 hover:text-gray-700">
            Sair
          </button>
        </form>
      </div>
    </div>
  )
}
