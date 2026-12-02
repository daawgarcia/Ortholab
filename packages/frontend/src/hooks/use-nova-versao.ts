import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

declare const __BUILD_ID__: string

/**
 * Depois de cada atualização do sistema, a aba aberta continuava rodando a versão antiga até alguém
 * recarregar. Aqui a página confere /version.json a cada 2 minutos (e ao voltar para a aba); se houver
 * versão nova, recarrega na próxima troca de tela — sem perder nada que esteja sendo digitado.
 */
export function useNovaVersao() {
  const location = useLocation()
  const pendente = useRef(false)

  useEffect(() => {
    if (typeof __BUILD_ID__ === 'undefined') return
    const conferir = async () => {
      try {
        const r = await fetch('/version.json', { cache: 'no-store' })
        if (!r.ok) return
        const { build } = await r.json()
        if (build && build !== __BUILD_ID__) pendente.current = true
      } catch { /* sem rede: tenta depois */ }
    }
    conferir()
    const id = setInterval(conferir, 2 * 60 * 1000)
    const aoVoltar = () => { if (document.visibilityState === 'visible') conferir() }
    document.addEventListener('visibilitychange', aoVoltar)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', aoVoltar) }
  }, [])

  useEffect(() => {
    if (pendente.current) window.location.reload()
  }, [location.pathname])
}
