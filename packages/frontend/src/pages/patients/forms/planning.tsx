import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import { ChevronLeft } from 'lucide-react'
import { DentalChart, ToothData } from '@/components/dental-chart'
import { AlignerForm } from '@/components/aligner-planning-form'

/** Ficha de planejamento de alinhadores — os dentes aparecem aqui, como no Ortholab 1. */
export default function PlanningFormPage() {
  const { patientId } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState<any>({})
  const [toothChart, setToothChart] = useState<ToothData>({})

  const { data: patient } = useQuery({
    queryKey: ['patient', patientId],
    queryFn: () => api.get(`/patients/${patientId}`).then(r => r.data),
  })

  const mutation = useMutation({
    mutationFn: () => api.post(`/forms/planning/${patientId}`, {
      formData: { ...form, teethChart: toothChart },
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['forms-planning', patientId] })
      toast({ title: 'Ficha de planejamento salva' })
      navigate(`/patients/${patientId}`)
    },
    onError: (e: any) => toast({ variant: 'destructive', title: 'Erro', description: e.response?.data?.error || 'Não foi possível salvar a ficha' }),
  })

  return (
    <div className="lg:p-6 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(`/patients/${patientId}`)} className="text-gray-400 hover:text-gray-600">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-gray-500 uppercase">Planejamento Alinhadores</h1>
          {patient && <p className="text-sm text-gray-400">{patient.name}</p>}
        </div>
      </div>

      <div className="border rounded-lg bg-white shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b bg-gray-50">
          <p className="text-sm font-semibold text-gray-700">Dentes</p>
        </div>
        <div className="lg:p-6 space-y-3">
          <DentalChart value={toothChart} onChange={setToothChart} />
        </div>
      </div>

      <AlignerForm value={form} onChange={setForm} />

      <div className="flex justify-end gap-3">
        <Button variant="outline" onClick={() => navigate(`/patients/${patientId}`)}>Cancelar</Button>
        <Button onClick={() => mutation.mutate()} disabled={mutation.isPending || !form.arcadas}>
          {mutation.isPending ? 'Salvando...' : 'Salvar Ficha'}
        </Button>
      </div>
    </div>
  )
}
