import { useQuery } from '@tanstack/react-query'
import api from '@/lib/api'
import { useAuthStore } from '@/store/auth'

/**
 * Selo pequeno com o saldo de séries do pacote do paciente (canto superior direito do paciente/caso).
 * Equipe: produzidas x contratadas e alerta "cobrar novamente". Dentista: utilizadas e quantas restam.
 */
export function SaldoSeriesSelo({ patientId }: { patientId?: string | null }) {
  const { user } = useAuthStore()
  const dentista = user?.role === 'DENTIST'
  const { data } = useQuery({
    queryKey: ['saldo-series', patientId],
    queryFn: () => api.get(`/patients/${patientId}/saldo-series`).then(r => r.data),
    enabled: !!patientId,
  })
  const s = data?.saldo
  if (!s) return null
  if (s.semPacote) {
    // casos antigos do Ortholab 1 sem pacote registrado: só a equipe vê o total produzido
    if (dentista) return null
    return (
      <div className="rounded-lg border bg-white px-3 py-1.5 text-right leading-tight">
        <p className="text-[10px] uppercase tracking-wide text-gray-400">Sem pacote registrado</p>
        <p className="text-sm font-semibold text-gray-800 tabular-nums">{s.produzidas} séries produzidas{s.emAndamento ? ` (+${s.emAndamento} neste envio)` : ''}</p>
      </div>
    )
  }
  const nome = String(s.pacote || '').replace(/^EA /, '')
  const andamento = s.emAndamento ? ` (+${s.emAndamento} neste envio)` : ''
  if (s.porFase || (s.contratadas == null && s.tipo !== 'FULL')) {
    // Unidade do Ortholab 1 (paga por fase) ou pacote sem quantidade informada: só o que foi produzido
    return (
      <div className="rounded-lg border bg-white px-3 py-1.5 text-right leading-tight" title={`Pacote do caso #${s.contratoCaso}`}>
        <p className="text-[10px] uppercase tracking-wide text-gray-400">{nome} · {s.porFase ? 'paga por fase' : 'séries não informadas'}</p>
        <p className="text-sm font-semibold text-gray-800 tabular-nums">{s.produzidas} séries {dentista ? 'utilizadas' : 'produzidas'}{andamento}</p>
        {s.contratoCaso ? <p className="text-[10px] text-gray-400">desde o caso #{s.contratoCaso}</p> : null}
      </div>
    )
  }
  if (s.contratadas == null) {
    return (
      <div className="rounded-lg border bg-white px-3 py-1.5 text-right leading-tight" title={`Pacote do caso #${s.contratoCaso}`}>
        <p className="text-[10px] uppercase tracking-wide text-gray-400">{nome} · alinhadores ilimitados</p>
        <p className="text-sm font-semibold text-gray-800 tabular-nums">{s.produzidas} séries {dentista ? 'utilizadas' : 'produzidas'}{andamento}</p>
        {s.contratoCaso ? <p className="text-[10px] text-gray-400">desde o caso #{s.contratoCaso}</p> : null}
      </div>
    )
  }
  return (
    <div className={`rounded-lg border px-3 py-1.5 text-right leading-tight ${s.excede ? 'border-rose-300 bg-rose-50' : 'bg-white'}`} title={`Pacote do caso #${s.contratoCaso}`}>
      <p className={`text-[10px] uppercase tracking-wide ${s.excede ? 'text-rose-600' : 'text-gray-400'}`}>{nome} · séries</p>
      <p className={`text-sm font-semibold tabular-nums ${s.excede ? 'text-rose-700' : 'text-gray-800'}`}>
        {s.produzidas} de {s.contratadas} {dentista ? 'utilizadas' : 'produzidas'}{andamento}
      </p>
      <p className="text-[10px] text-gray-400">desde o caso #{s.contratoCaso}</p>
      {s.excede
        ? <p className="text-[11px] font-semibold text-rose-700">{dentista
            ? `${s.excedente} série(s) além do contratado serão cobradas`
            : `Passa ${s.excedente} série(s) do contratado: cobrar novamente`}</p>
        : dentista && <p className="text-[11px] text-gray-500">Restam {s.saldo} série(s)</p>}
    </div>
  )
}
