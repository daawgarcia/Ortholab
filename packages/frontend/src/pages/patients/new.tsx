import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useAuthStore } from '@/store/auth'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { ChevronLeft } from 'lucide-react'
import { DentalChart, ToothData } from '@/components/dental-chart'
import { AlignerForm } from '@/components/aligner-planning-form'

const PRODUCTS = [
  { key: 'ALINHADORES', label: 'Alinhadores' },
  { key: 'FINALIZACAO', label: 'Contenção' },
  { key: 'EA_AIR2', label: 'EA Air²' },
  { key: 'PLACA_MIORRELAXANTE', label: 'EA Mio' },
]


export default function NewPatientPage() {
  const { user } = useAuthStore()
  const navigate = useNavigate()
  const [toothChart, setToothChart] = useState<ToothData>({})
  const [selectedProduct, setSelectedProduct] = useState('')
  const [planningForm, setPlanningForm] = useState<any>({})

  const { register, handleSubmit, watch, formState: { errors } } = useForm({
    defaultValues: { name: '', gender: 'M', dob: '', dentistId: '', active: true },
  })

  const { data: dentistsData } = useQuery({
    queryKey: ['dentists-select'],
    queryFn: () => api.get('/admin/dentists').then(r => r.data),
    enabled: user?.role !== 'DENTIST',
  })

  const createMutation = useMutation({
    mutationFn: async (formData: any) => {
      const patient = await api.post('/patients', {
        ...formData,
        teethData: selectedProduct === 'ALINHADORES' ? toothChart : undefined,
        dentistId: user?.role === 'DENTIST' ? user.id : formData.dentistId,
        productType: selectedProduct || undefined,
        planningFormData: selectedProduct === 'ALINHADORES' ? planningForm : undefined,
      })

      return patient.data
    },
    onSuccess: (patient) => {
      toast({ title: 'Paciente cadastrado com sucesso' })
      navigate(`/patients/${patient.id}`)
    },
    onError: (err: any) => {
      toast({ variant: 'destructive', title: 'Erro', description: err.response?.data?.error || 'Erro ao cadastrar' })
    },
  })

  const onSubmit = (data: any) => {
    if (!selectedProduct) {
      toast({
        variant: 'destructive',
        title: 'Selecione o tipo de tratamento',
        description: 'Escolha Alinhadores, Contenção, EA Air² ou EA Mio para continuar.',
      })
      return
    }

    createMutation.mutate(data)
  }

  return (
    <div className="lg:p-6 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/patients')} className="text-gray-400 hover:text-gray-600">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <h1 className="text-xl font-bold text-gray-500 uppercase">Paciente — Novo</h1>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <div className="border rounded-lg bg-white shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b bg-gray-50">
            <p className="text-sm font-semibold text-gray-700">Novo paciente</p>
          </div>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-5 items-end">
              <div>
                <Label>Nome *</Label>
                <Input {...register('name', { required: true })} placeholder="Nome completo" className="mt-1" />
              </div>
              <div>
                <Label>Sexo</Label>
                <div className="flex gap-4 mt-2">
                  <label className="flex items-center gap-1.5 cursor-pointer text-sm">
                    <input type="radio" value="M" {...register('gender')} className="accent-primary" />
                    Masc
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-sm">
                    <input type="radio" value="F" {...register('gender')} className="accent-primary" />
                    Fem
                  </label>
                </div>
              </div>
              <div>
                <Label>Data de Nascimento</Label>
                <Input type="date" {...register('dob')} className="mt-1" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-5 items-end sm:col-span-2">
              {user?.role !== 'DENTIST' && dentistsData?.dentists ? (
                <div>
                  <Label>Dentista *</Label>
                  <select {...register('dentistId', { required: user?.role !== 'DENTIST' })}
                    className="mt-1 w-full border rounded-md px-3 py-2 text-sm">
                    <option value="">Selecione o dentista</option>
                    {dentistsData.dentists.map((d: any) => (
                      <option key={d.id} value={d.id}>{d.name}{d.clinic ? ` — ${d.clinic}` : ''}</option>
                    ))}
                  </select>
                </div>
              ) : <div />}
              <div>
                <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-gray-700">
                  <input type="checkbox" {...register('active')} defaultChecked className="accent-primary w-4 h-4" />
                  Ativo
                </label>
              </div>
            </div>
          </div>
        </div>

        <div className="border rounded-lg bg-white shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b bg-gray-50">
            <p className="text-sm font-semibold text-gray-700">Tipo de Tratamento *</p>
          </div>
          <div className="p-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {PRODUCTS.map(p => (
              <button
                key={p.key}
                type="button"
                onClick={() => setSelectedProduct(prev => prev === p.key ? '' : p.key)}
                className={`px-4 py-3 rounded-lg border-2 text-sm font-medium transition-all text-center ${
                  selectedProduct === p.key
                    ? 'border-primary bg-primary text-white'
                    : 'border-gray-200 text-gray-600 hover:border-primary/50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {selectedProduct === 'ALINHADORES' && (
          <div className="space-y-3">
            <h2 className="font-bold text-gray-500 uppercase tracking-wide">Planejamento Alinhadores</h2>
            <div className="border rounded-lg bg-white shadow-sm overflow-hidden">
              <div className="px-5 py-3 border-b bg-gray-50">
                <p className="text-sm font-semibold text-gray-700">Dentes</p>
              </div>
              <div className="lg:p-6 space-y-3">
                <DentalChart value={toothChart} onChange={setToothChart} />
              </div>
            </div>
            <AlignerForm value={planningForm} onChange={setPlanningForm} />
          </div>
        )}

        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => navigate('/patients')}>Cancelar</Button>
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Salvando...' : 'Salvar'}
          </Button>
        </div>
      </form>
    </div>
  )
}
