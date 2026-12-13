import { useQuery } from '@tanstack/react-query'
import { useAuthStore } from '@/store/auth'
import { Bell, LogOut, Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useUiStore } from '@/store/ui'
import { BuscaGlobal } from './busca-global'
import { SeletorIdioma } from './seletor-idioma'
import { Button } from '@/components/ui/button'
import api from '@/lib/api'
import { useState } from 'react'
import { formatDateTime } from '@/lib/utils'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function Header() {
  const { sidebarHidden, toggleSidebar, setMenuMobile } = useUiStore()
  const { user, logout } = useAuthStore()
  const [showNotifs, setShowNotifs] = useState(false)
  const [selectedNotif, setSelectedNotif] = useState<any | null>(null)
  const [notifPopupOpen, setNotifPopupOpen] = useState(false)

  const { data, refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get('/notifications').then(r => r.data),
    refetchInterval: 30000,
  })

  const unread = data?.unreadCount || 0

  const markRead = async (id: string) => {
    await api.patch(`/notifications/${id}/read`)
    refetch()
  }

  const openNotification = async (notif: any) => {
    if (!notif.read) {
      await markRead(notif.id)
    }
    setSelectedNotif(notif)
    setNotifPopupOpen(true)
  }

  const clearNotifications = async () => {
    await api.delete('/notifications/clear')
    setNotifPopupOpen(false)
    setSelectedNotif(null)
    refetch()
  }

  return (
    <header className="relative h-14 lg:h-16 border-b bg-white px-2 sm:px-4 lg:px-6 flex items-center gap-1 sm:gap-2 shrink-0">
      <Button variant="ghost" size="icon" className="shrink-0 lg:hidden" onClick={() => setMenuMobile(true)} aria-label="Abrir menu">
        <Menu className="w-5 h-5" />
      </Button>
      <Button variant="ghost" size="icon" className="hidden shrink-0 lg:inline-flex" onClick={toggleSidebar}
        title={sidebarHidden ? 'Mostrar menu' : 'Ocultar menu (mais espaço na tela)'}>
        {sidebarHidden ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
      </Button>
      <div className="flex-1 min-w-0 flex justify-center sm:px-4"><BuscaGlobal /></div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-3">
        <SeletorIdioma />
        <div className="sm:relative">
          <Button variant="ghost" size="icon" className="relative" onClick={() => setShowNotifs(!showNotifs)} aria-label="Notificações">
            <Bell className="w-5 h-5" />
            {unread > 0 && (
              <span className="absolute -top-1 -right-1 w-5 h-5 bg-primary text-white text-xs rounded-full flex items-center justify-center font-bold">
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </Button>
          {showNotifs && (
            <div className="absolute inset-x-2 top-full mt-1 sm:inset-x-auto sm:right-0 sm:top-12 sm:mt-0 sm:w-96 bg-white rounded-xl border shadow-xl z-50 overflow-hidden">
              <div className="p-4 border-b flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-sm">Notificações</p>
                <div className="flex items-center gap-3">
                  {unread > 0 && (
                    <button onClick={() => api.patch('/notifications/read-all').then(() => refetch())}
                      className="text-xs text-primary hover:underline">Marcar todas como lidas</button>
                  )}
                  {(data?.notifications?.length || 0) > 0 && (
                    <button onClick={clearNotifications}
                      className="text-xs text-red-600 hover:underline">Limpar notificações</button>
                  )}
                </div>
              </div>
              <div className="max-h-[60dvh] sm:max-h-80 overflow-y-auto divide-y">
                {(!data?.notifications || data.notifications.length === 0) && (
                  <p className="p-4 text-sm text-muted-foreground text-center">Nenhuma notificação</p>
                )}
                {data?.notifications?.map((n: any) => (
                  <div key={n.id} onClick={() => openNotification(n)}
                    className={`p-4 cursor-pointer hover:bg-gray-50 transition-colors ${!n.read ? 'bg-blue-50/50' : ''}`}>
                    <p className={`text-sm ${!n.read ? 'font-medium' : ''}`}>{n.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{n.message}</p>
                    <p className="text-xs text-muted-foreground/60 mt-1">{formatDateTime(n.createdAt)}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <Button variant="ghost" size="icon" className="hidden sm:inline-flex" onClick={logout} title="Sair">
          <LogOut className="w-5 h-5" />
        </Button>
      </div>

      <Dialog open={notifPopupOpen} onOpenChange={setNotifPopupOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selectedNotif?.title || 'Notificação'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-gray-700 whitespace-pre-wrap">{selectedNotif?.message || '-'}</p>
            <p className="text-xs text-gray-500">{selectedNotif?.createdAt ? formatDateTime(selectedNotif.createdAt) : ''}</p>
            {selectedNotif?.link && (
              <Button size="sm" onClick={() => { window.location.href = selectedNotif.link }}>
                Abrir notificação
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </header>
  )
}
