import { useEffect } from 'react'
import { useAuthStore } from '@/store/auth'
import api from '@/lib/api'

/** Segundos até o access token expirar (lê o "exp" do JWT; -1 se não der para ler). */
function segundosParaExpirar(token: string | null): number {
  if (!token) return -1
  try {
    const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return typeof p.exp === 'number' ? p.exp - Date.now() / 1000 : -1
  } catch {
    return -1
  }
}

/**
 * Renova o access token antes de expirar (verifica a cada minuto e renova quando faltam
 * menos de 2 minutos). Depende só do refresh token: a renovação troca o access token e,
 * antes, isso disparava uma nova renovação em seguida, em laço.
 */
export function useTokenRefresh() {
  const refreshToken = useAuthStore((s) => s.refreshToken)

  useEffect(() => {
    if (!refreshToken) return
    let renovando = false

    const verificar = async () => {
      const { accessToken, refreshToken: atual, setTokens, logout } = useAuthStore.getState()
      if (!atual || renovando) return
      const resta = segundosParaExpirar(accessToken)
      if (resta > 120) return
      renovando = true
      try {
        const { data } = await api.post('/auth/refresh', { refreshToken: atual })
        setTokens(data.accessToken, atual)
      } catch (error) {
        console.error('Token refresh failed:', error)
        logout()
        window.location.href = '/login'
      } finally {
        renovando = false
      }
    }

    verificar()
    const id = setInterval(verificar, 60 * 1000)
    return () => clearInterval(id)
  }, [refreshToken])
}
