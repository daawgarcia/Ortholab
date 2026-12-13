import { PlanningTeeth } from '@/components/dental-chart'

export function AlignerForm({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const set = (field: string, val: any) => onChange({ ...value, [field]: val })
  const radio = (field: string, options: string[]) => (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {options.map(opt => (
        <label key={opt} className="flex items-center gap-1.5 cursor-pointer py-1">
          <input type="radio" name={field} checked={value[field] === opt} onChange={() => set(field, opt)} className="accent-primary" />
          <span className="text-sm">{opt}</span>
        </label>
      ))}
    </div>
  )

  return (
    <div className="space-y-0 divide-y border rounded-lg bg-white">
      <FormRow label="Arcadas a serem tratadas *">
        {radio('arcadas', ['Superior', 'Inferior', 'Ambas'])}
      </FormRow>
      <FormRow label="Expansão superior *">
        {radio('expansaoSuperior', ['Sim', 'Não', 'Se necessário'])}
      </FormRow>
      <FormRow label="Expansão inferior *">
        {radio('expansaoInferior', ['Sim', 'Não', 'Se necessário'])}
      </FormRow>
      <FormRow label="Desgaste interproximal *">
        {radio('desgaste', ['Aceita', 'Não aceita'])}
      </FormRow>
      <FormRow label="Comprimento de arco superior *">
        {radio('arcoSuperior', ['Manter', 'Aumentar', 'Reduzir'])}
      </FormRow>
      <FormRow label="Comprimento de arco inferior *">
        {radio('arcoInferior', ['Manter', 'Aumentar', 'Reduzir'])}
      </FormRow>

      <div className="px-4 sm:px-5 py-4">
        <p className="text-sm text-gray-700 mb-3">Melhorar os seguintes dentes:</p>
        <PlanningTeeth value={value.selectedTeeth || []} onChange={next => set('selectedTeeth', next)} />
      </div>

      <div className="px-4 sm:px-5 py-4 space-y-3">
        <p className="text-sm text-gray-500 italic">Linha média (correções maiores que 2mm, desgaste ou mudança do comp. de arco podem ser necessárias):</p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:grid sm:grid-cols-[80px_1fr_1fr_1fr] sm:gap-3">
          <span className="w-full sm:w-auto text-sm text-gray-700">Superior *</span>
          {radio('linhaSuperiorMov', ['Manter', 'Mover'])}
          {value.linhaSuperiorMov === 'Mover' && radio('linhaSuperiorDir', ['D', 'E'])}
          {value.linhaSuperiorMov === 'Mover' && radio('linhaSuperiorMm', ['1-2mm', '+2mm'])}
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:grid sm:grid-cols-[80px_1fr_1fr_1fr] sm:gap-3">
          <span className="w-full sm:w-auto text-sm text-gray-700">Inferior *</span>
          {radio('linhaInferiorMov', ['Manter', 'Mover'])}
          {value.linhaInferiorMov === 'Mover' && radio('linhaInferiorDir', ['D', 'E'])}
          {value.linhaInferiorMov === 'Mover' && radio('linhaInferiorMm', ['1-2mm', '+2mm'])}
        </div>
      </div>

      <FormRow label="Relação sagital *">
        {radio('relacaoSagital', ['Manter', 'Melhorar Classe II', 'Melhorar Classe III'])}
      </FormRow>
      <FormRow label="Sobremordida *">
        {radio('sobremordida', ['Manter', 'Melhorar'])}
      </FormRow>
      <FormRow label="Sobressaliência *">
        {radio('sobressaliencia', ['Manter', 'Melhorar'])}
      </FormRow>
      <FormRow label="Espaço superior *">
        {radio('espacoSuperior', ['Manter', 'Fechar espaços possíveis', 'Criar espaços possíveis'])}
      </FormRow>
      <FormRow label="Espaço inferior *">
        {radio('espacoInferior', ['Manter', 'Fechar espaços possíveis', 'Criar espaços possíveis'])}
      </FormRow>

      <div className="px-4 sm:px-5 py-4 space-y-3">
        <p className="text-sm font-medium text-gray-700">Attachments *</p>
        <div className="space-y-2">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
            <span className="text-sm text-gray-600 sm:w-48">Aceita attachments anteriores</span>
            {radio('attachAnt', ['Sim', 'Não'])}
          </div>
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
            <span className="text-sm text-gray-600 sm:w-48">Aceita attachments posteriores</span>
            {radio('attachPost', ['Sim', 'Não'])}
          </div>
          <p className="text-xs text-gray-400 italic">A não realização de attachments impedem a realização de certos movimentos</p>
        </div>
      </div>

      <div className="px-4 sm:px-5 py-4 space-y-2">
        <p className="text-sm font-medium text-gray-700">Acessórios *</p>
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
          <span className="text-sm text-gray-600 sm:w-80">Aceita botões ortodônticos e a mecânica dos elásticos (sempre se necessário):</span>
          {radio('acessorios', ['Sim', 'Não'])}
        </div>
        <p className="text-xs text-gray-400 italic">A não realização dos mesmos impedem a realização de certos movimentos</p>
      </div>

      <FormRow label="Tipo do caso *">
        {radio('tipoCaso', ['Convencional', 'Periodontal'])}
      </FormRow>

      <div className="px-4 sm:px-5 py-4">
        <label className="text-sm text-gray-700 block mb-2">Observações</label>
        <textarea
          value={value.observacoes || ''}
          onChange={e => set('observacoes', e.target.value)}
          rows={3}
          className="w-full border rounded-md px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
          placeholder="Observações adicionais..."
        />
      </div>
    </div>
  )
}

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1.5 px-4 py-3 [&>*]:min-w-0 sm:grid-cols-[280px_1fr] sm:items-center sm:gap-4 sm:px-5">
      <span className="text-sm text-gray-700">{label}</span>
      <div>{children}</div>
    </div>
  )
}
