import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuthStore } from '@/store/auth'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2 } from 'lucide-react'
import { AplicarIdioma, SeletorIdioma } from '@/components/layout/seletor-idioma'
import { IDIOMA_LOCAL } from '@/lib/i18n'

const schema = z.object({ email: z.string().email('E-mail inválido'), password: z.string().min(1, 'Senha obrigatória') })

/** Quem escolheu ES/PT na tela de login fica com essa escolha; senão vale o idioma do país do cadastro. */
function salvarIdiomaEscolhido(user: any) {
  let escolhido: string | null = null
  try { escolhido = localStorage.getItem(IDIOMA_LOCAL) } catch { /* ignore */ }
  if ((escolhido === 'es' || escolhido === 'pt') && escolhido !== user?.idioma) {
    api.patch('/auth/me/idioma', { idioma: escolhido }).catch(() => {})
    useAuthStore.getState().updateUser({ idioma: escolhido as any })
  }
}

export default function LoginPage() {
  const navigate = useNavigate()
  const { setAuth } = useAuthStore()
  const [loading, setLoading] = useState(false)
  const [warmingUp, setWarmingUp] = useState(false)
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(schema) })
  const [desafio, setDesafio] = useState<{ challengeId: string; email: string } | null>(null)
  const [codigo, setCodigo] = useState('')

  const verificarCodigo = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!desafio) return
    setLoading(true)
    try {
      const res = await api.post('/auth/login/verify', { challengeId: desafio.challengeId, code: codigo })
      setAuth(res.data.user, res.data.accessToken, res.data.refreshToken, res.data.pendingPushes)
      salvarIdiomaEscolhido(res.data.user)
      navigate('/')
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Código inválido', description: err.response?.data?.error || 'Tente novamente' })
      if (err.response?.status === 401 && /expirado/i.test(err.response?.data?.error || '')) setDesafio(null)
    } finally {
      setLoading(false)
    }
  }

  const onSubmit = async (data: any) => {
    setLoading(true)
    setWarmingUp(false)
    const warmTimer = setTimeout(() => setWarmingUp(true), 5000)
    try {
      const res = await api.post('/auth/login', data)
      if (res.data.twoFactorRequired) {
        setDesafio({ challengeId: res.data.challengeId, email: res.data.email })
        setCodigo('')
        return
      }
      setAuth(res.data.user, res.data.accessToken, res.data.refreshToken, res.data.pendingPushes)
      salvarIdiomaEscolhido(res.data.user)
      navigate('/')
    } catch (err: any) {
      const msg = err.response?.data?.error
        || err.response?.data?.message
        || (err.code === 'ERR_NETWORK' ? 'Sem conexão com o servidor. Aguarde 30s e tente novamente (servidor em modo sleep).' : null)
        || err.message
        || 'Tente novamente'
      toast({ variant: 'destructive', title: 'Erro no login', description: msg })
    } finally {
      clearTimeout(warmTimer)
      setLoading(false)
      setWarmingUp(false)
    }
  }

  return (
    <div className="min-h-screen flex">
      <div className="hidden lg:flex lg:w-1/2 sidebar-gradient items-center justify-center p-12">
        <div className="text-white max-w-md">
          <img src="/logo-ea.png" alt="Esthetic Aligner" className="h-12 w-auto mb-8" />
          <h1 className="text-4xl font-bold mb-4">Ortholab</h1>
          <p className="text-white/70 text-lg leading-relaxed">
            O portal digital do laboratório Esthetic Aligner. Envie casos, acompanhe planejamentos e solicite a produção dos seus alinhadores.
          </p>
          <div className="mt-10 space-y-3">
            {['Envio de casos com documentação completa','Aprovação do setup ortodôntico','Acompanhamento em tempo real','Histórico completo de tratamentos'].map(f => (
              <div key={f} className="flex items-center gap-3 text-white/80 text-sm">
                <div className="w-1.5 h-1.5 bg-primary rounded-full shrink-0" />
                {f}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-5 sm:p-8">
        <div className="w-full max-w-md">
          <AplicarIdioma />
          <div className="mb-4 flex justify-end"><SeletorIdioma /></div>
          {(() => {
            const m = new URLSearchParams(window.location.search).get('sso')
            const t: Record<string, string> = {
              'expirado': 'O link de acesso expirou. Volte ao portal e clique de novo, ou entre com seu e-mail e senha.',
              'nao-encontrado': 'Não encontramos seu cadastro no Ortholab pelo e-mail, CPF ou CRO. Entre com seu e-mail e senha ou fale com a equipe.',
            }
            return m && t[m] ? <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{t[m]}</div> : null
          })()}
          <div className="mb-8">
            <h2 className="text-2xl font-bold text-gray-900">Bem-vindo de volta</h2>
            <p className="text-muted-foreground mt-1">Entre com suas credenciais para acessar</p>
          </div>

          {desafio ? (
            <form onSubmit={verificarCodigo} className="space-y-5">
              <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">
                Por segurança, enviamos um código de 6 dígitos para <strong>{desafio.email}</strong>. Ele vale por 10 minutos.
              </div>
              <div className="space-y-2">
                <Label htmlFor="codigo">Código de acesso</Label>
                <Input id="codigo" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6}
                  value={codigo} onChange={e => setCodigo(e.target.value.replace(/\D/g, ''))}
                  className="text-center text-2xl tracking-[0.5em] font-semibold" placeholder="••••••" />
              </div>
              <Button type="submit" className="w-full" disabled={loading || codigo.length !== 6}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Entrar
              </Button>
              <button type="button" onClick={() => setDesafio(null)} className="w-full text-center text-sm text-muted-foreground hover:underline">
                Voltar e reenviar código
              </button>
            </form>
          ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input id="email" type="email" placeholder="seu@email.com" {...register('email')} />
              {errors.email && <p className="text-xs text-destructive">{String(errors.email.message)}</p>}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Senha</Label>
                <Link to="/forgot-password" className="text-xs text-primary hover:underline">Esqueceu a senha?</Link>
              </div>
              <Input id="password" type="password" placeholder="••••••••" {...register('password')} />
              {errors.password && <p className="text-xs text-destructive">{String(errors.password.message)}</p>}
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {warmingUp ? 'Aquecendo servidor...' : 'Entrar'}
            </Button>
          </form>
          )}

          <p className="text-center text-sm text-muted-foreground mt-6">
            Não tem conta?{' '}
            <Link to="/register" className="text-primary font-medium hover:underline">Cadastre-se</Link>
          </p>
        </div>
      </div>
    </div>
  )
}
