import { cn } from '@/lib/utils'

const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28]
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38]

type ToothState = 'normal' | 'implant' | 'prosthesis' | 'absent'

const STATES: ToothState[] = ['normal', 'implant', 'prosthesis', 'absent']

// Imagens copiadas do Ortholab 1 (public/teeth/{dente}-{estado}.png)
const STATE_CONFIG: Record<ToothState, { label: string; image: string }> = {
  normal:     { label: 'Normal',       image: 'unselected' },
  implant:    { label: 'Implante',     image: 'implant' },
  prosthesis: { label: 'Prótese Fixa', image: 'fixed_prosthesis' },
  absent:     { label: 'Ausente',      image: 'toothless' },
}

export function toothImage(tooth: number, image: string) {
  return `/teeth/${tooth}-${image}.png`
}

interface ToothData {
  [tooth: number]: ToothState
}

interface DentalChartProps {
  value?: ToothData
  onChange?: (v: ToothData) => void
  readOnly?: boolean
}

function ToothButton({ number, image, title, active, onClick, disabled }: {
  number: number; image: string; title: string; active?: boolean; onClick?: () => void; disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        'flex min-w-0 flex-1 flex-col items-center gap-0.5 group rounded sm:flex-none sm:px-0.5',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        disabled ? 'cursor-default' : 'cursor-pointer'
      )}
    >
      <span className={cn('text-[10px] font-medium leading-none', active ? 'text-primary' : 'text-gray-400 group-hover:text-gray-600')}>{number}</span>
      <img
        src={toothImage(number, image)}
        alt={`Dente ${number}`}
        draggable={false}
        className={cn('h-auto w-full max-h-[50px] object-contain select-none transition-transform sm:h-[50px] sm:w-auto', !disabled && 'group-hover:scale-105')}
      />
    </button>
  )
}

function Arches({ render }: { render: (n: number) => React.ReactNode }) {
  return (
    // no celular os 16 dentes encolhem para caber na largura da tela; no computador ficam no tamanho normal
    <div className="space-y-2 min-w-0 sm:overflow-x-auto">
      <div className="flex gap-px sm:gap-0.5 justify-center sm:min-w-max mx-auto">{UPPER.map(render)}</div>
      <div className="border-t border-dashed border-gray-200 my-1" />
      <div className="flex gap-px sm:gap-0.5 justify-center sm:min-w-max mx-auto">{LOWER.map(render)}</div>
    </div>
  )
}

/** Estado atual dos dentes (normal, implante, prótese fixa, ausente), como no Ortholab 1. */
export function DentalChart({ value = {}, onChange, readOnly = false }: DentalChartProps) {
  const cycleState = (tooth: number) => {
    if (readOnly || !onChange) return
    const current = value[tooth] || 'normal'
    const idx = STATES.indexOf(current)
    const next = STATES[(idx + 1) % STATES.length]
    onChange({ ...value, [tooth]: next })
  }

  return (
    <div className="space-y-2">
      <Arches render={n => {
        const cfg = STATE_CONFIG[value[n] || 'normal']
        return (
          <ToothButton key={n} number={n} image={cfg.image} disabled={readOnly}
            title={`Dente ${n} — ${cfg.label}${readOnly ? '' : '. Clique para alterar.'}`}
            onClick={() => cycleState(n)} />
        )
      }} />
      {!readOnly && (
        <div className="flex gap-4 justify-center pt-1 flex-wrap items-center">
          {STATES.map(s => {
            const cfg = STATE_CONFIG[s]
            return (
              <div key={s} className="flex items-center gap-1.5">
                <img src={toothImage(11, cfg.image)} alt="" className="h-6 w-auto" />
                <span className="text-xs text-gray-500">{cfg.label}</span>
              </div>
            )
          })}
          <span className="text-xs text-gray-400 ml-2">(Clique no dente para alterar)</span>
        </div>
      )}
    </div>
  )
}

/** Dentes a melhorar na ficha de planejamento (cinza = não selecionado, amarelo = melhorar), como no Ortholab 1. */
export function PlanningTeeth({ value = [], onChange, readOnly = false }: {
  value?: number[]; onChange?: (v: number[]) => void; readOnly?: boolean
}) {
  const toggle = (n: number) => {
    if (readOnly || !onChange) return
    onChange(value.includes(n) ? value.filter(t => t !== n) : [...value, n])
  }
  return (
    <Arches render={n => {
      const selected = value.includes(n)
      return (
        <ToothButton key={n} number={n} image={selected ? 'rectify' : 'unselected'} active={selected} disabled={readOnly}
          title={`Dente ${n}${selected ? ' — melhorar' : ''}`}
          onClick={() => toggle(n)} />
      )
    }} />
  )
}

export type { ToothData, ToothState }
