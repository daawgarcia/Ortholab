import { Outlet, useLocation } from 'react-router-dom'
import { Sidebar } from './sidebar'
import { Header } from './header'
import { useUiStore } from '@/store/ui'
import { AceiteTermos } from '@/components/lgpd/aceite-termos'
import { AlertaAprovacao } from './alerta-aprovacao'
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import api from '@/lib/api'
import { useAuthStore } from '@/store/auth'
import { AplicarIdioma } from './seletor-idioma'

export default function AppLayout() {
  const sidebarHidden = useUiStore(s => s.sidebarHidden)
  const menuMobile = useUiStore(s => s.menuMobile)
  const setMenuMobile = useUiStore(s => s.setMenuMobile)
  const { pathname } = useLocation()
  // no celular o menu fecha sozinho ao trocar de tela
  useEffect(() => { setMenuMobile(false) }, [pathname, setMenuMobile])
  useEffect(() => {
    if (!menuMobile) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuMobile(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuMobile, setMenuMobile])
  const updateUser = useAuthStore(s => s.updateUser)
  // mantém país, países liberados e idioma sempre atualizados (o admin pode mudar a qualquer momento)
  const { data: me } = useQuery({ queryKey: ['auth-me'], queryFn: () => api.get('/auth/me').then(r => r.data.user), staleTime: 60_000 })
  useEffect(() => {
    if (me) updateUser({ pais: me.pais, paises: me.paises, idioma: me.idioma, name: me.name, role: me.role })
  }, [me, updateUser])
  return (
    <div className="flex h-screen h-[100dvh] overflow-hidden bg-gray-50">
      <AplicarIdioma />
      <AceiteTermos />
      {/* computador: menu fixo (pode ser ocultado) */}
      {!sidebarHidden && <div className="hidden lg:flex"><Sidebar /></div>}
      {/* celular e tablet: menu em gaveta por cima da tela */}
      {menuMobile && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50 animate-in fade-in" onClick={() => setMenuMobile(false)} />
          <div className="relative h-full w-[85vw] max-w-xs shadow-2xl animate-in slide-in-from-left duration-200">
            <Sidebar mobile onClose={() => setMenuMobile(false)} />
          </div>
        </div>
      )}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Header />
        <AlertaAprovacao />
        <main className="flex-1 overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 lg:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
