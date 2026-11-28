import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Field, Input, MoneyInput, Notice, Select, Stat, Table } from '../components/ui'
import { formatBRL, formatDateBR, formatDateTimeBR } from '@shared/money'
import { toCsv, type CsvColumn } from '@shared/csv'
import { cn } from '../lib/utils'

type Range = { from: string; to: string }
const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const dayInput = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const fromInput = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }

const PRESETS = ['hoje', 'ontem', '7dias', 'mes', 'mesPassado', '30dias', 'outro'] as const
const PRESET_LABEL: Record<(typeof PRESETS)[number], string> = { hoje: 'Hoje', ontem: 'Ontem', '7dias': 'Últimos 7 dias', mes: 'Este mês', mesPassado: 'Mês passado', '30dias': 'Últimos 30 dias', outro: 'Escolher datas' }
function presetRange(p: (typeof PRESETS)[number], now: Date, a: string, b: string): Range {
  const t = startOf(now); let s = t, e = addDays(t, 1)
  if (p === 'ontem') { s = addDays(t, -1); e = t }
  if (p === '7dias') s = addDays(t, -6)
  if (p === '30dias') s = addDays(t, -29)
  if (p === 'mes') s = new Date(t.getFullYear(), t.getMonth(), 1)
  if (p === 'mesPassado') { s = new Date(t.getFullYear(), t.getMonth() - 1, 1); e = new Date(t.getFullYear(), t.getMonth(), 1) }
  if (p === 'outro') { s = fromInput(a); e = addDays(fromInput(b), 1) }
  return { from: s.toISOString(), to: e.toISOString() }
}

type Col = CsvColumn & { right?: boolean }
const show = (v: unknown, type?: string) => v === null || v === undefined ? '' : type === 'money' ? formatBRL(Number(v)) : type === 'date' ? (Number.isNaN(new Date(String(v)).getTime()) ? String(v) : formatDateBR(String(v))) : String(v)

function ExportButton({ name, columns, rows, disabled }: { name: string; columns: CsvColumn[]; rows: Array<Record<string, unknown>>; disabled?: boolean }) {
  const { run } = useApp()
  return (
    <Button variant="ghost" disabled={disabled || !rows.length} onClick={async () => {
      const path = await run(() => call<string | null>('app:saveCsv', { filename: name, content: toCsv(columns, rows) }))
      if (path) await run(async () => path, `Planilha salva em ${path}`)
    }}><Download size={22} />Exportar para Excel</Button>
  )
}

function DataTable({ columns, rows, empty = 'Nada neste período.' }: { columns: Col[]; rows: Array<Record<string, any>>; empty?: string }) {
  return (
    <Table head={columns.map((c) => c.label)}>
      {rows.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c.key} className={cn((c.type === 'money' || c.type === 'int') && 'text-right tabular-nums', c.type === 'money' && Number(r[c.key]) < 0 && 'text-vermelho')}>{show(r[c.key], c.type)}</td>)}</tr>)}
      {!rows.length && <tr><td colSpan={columns.length} className="text-center text-cinza py-6">{empty}</td></tr>}
    </Table>
  )
}

function PeriodBar({ value, onChange, children }: { value: Range; onChange: (r: Range) => void; children?: React.ReactNode }) {
  const { } = useApp()
  const [preset, setPreset] = useState<(typeof PRESETS)[number]>('mes')
  const [a, setA] = useState(dayInput(new Date())); const [b, setB] = useState(dayInput(new Date()))
  useEffect(() => { onChange(presetRange(preset, new Date(), a, b)) }, [preset, a, b]) // eslint-disable-line react-hooks/exhaustive-deps
  void value
  return (
    <div className="flex flex-wrap gap-3 items-end bg-white border border-grafite/10 rounded-lg p-3">
      <Field label="Período" className="w-56"><Select value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)}>{PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABEL[p]}</option>)}</Select></Field>
      {preset === 'outro' && <><Field label="De" className="w-44"><Input type="date" value={a} max={b} onChange={(e) => e.target.value && setA(e.target.value)} /></Field><Field label="Até" className="w-44"><Input type="date" value={b} min={a} onChange={(e) => e.target.value && setB(e.target.value)} /></Field></>}
      <div className="ml-auto">{children}</div>
    </div>
  )
}

function useReport<T>(channel: Parameters<typeof call>[0], payload: object | null) {
  const [data, setData] = useState<T | null>(null); const [err, setErr] = useState('')
  const key = JSON.stringify(payload)
  useEffect(() => {
    if (!payload) return
    let live = true; setErr('')
    call<T>(channel, payload).then((d) => live && setData(d)).catch((e) => live && setErr(e instanceof Error ? e.message : 'Erro'))
    return () => { live = false }
  }, [channel, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return { data, err }
}

function DreTab() {
  const [r, setR] = useState<Range | null>(null)
  const { data, err } = useReport<{ lines: Array<{ key: string; label: string; cents: number; kind: string }>; totals: Record<string, number>; counts: { services: number } }>('reports:dre', r)
  const csvRows = useMemo(() => (data?.lines ?? []).map((l) => ({ label: l.label, cents: l.cents })), [data])
  return (
    <div className="space-y-4">
      <PeriodBar value={r ?? { from: '', to: '' }} onChange={setR}><ExportButton name="resultado" columns={[{ key: 'label', label: 'Linha' }, { key: 'cents', label: 'Valor', type: 'money' }]} rows={csvRows} /></PeriodBar>
      {err && <Notice tone="bad">{err}</Notice>}
      {data && (<>
        <div className="grid grid-cols-4 gap-3">
          <Stat label="Faturamento" value={formatBRL(data.totals.revenueCents)} />
          <Stat label="Lucro bruto" value={formatBRL(data.totals.grossCents)} tone={data.totals.grossCents >= 0 ? 'ok' : 'bad'} />
          <Stat label="Despesas" value={formatBRL(data.totals.expensesCents)} />
          <Stat label="Resultado" value={formatBRL(data.totals.resultCents)} tone={data.totals.resultCents >= 0 ? 'ok' : 'bad'} />
        </div>
        <table className="w-full bg-white rounded-lg overflow-hidden border border-grafite/10"><tbody>
          {data.lines.map((l) => (
            <tr key={l.key} className={cn('border-t border-grafite/10', l.kind === 'subtotal' && 'bg-gelo font-bold', l.kind === 'total' && 'bg-grafite text-white font-bold text-lg', l.kind === 'memo' && 'text-cinza text-sm')}>
              <td className="px-4 py-2">{l.label}</td><td className={cn('px-4 py-2 text-right tabular-nums', l.kind !== 'total' && l.cents < 0 && 'text-vermelho')}>{formatBRL(l.cents)}</td></tr>))}
        </tbody></table>
        <p className="text-sm text-cinza">Vendas e serviços contam na data da venda/conclusão (mesmo se o cliente pagar depois). Compra de mercadoria não é despesa: o custo entra quando a peça é vendida. Retirada do proprietário não entra no resultado.</p>
      </>)}
    </div>
  )
}

function Last30Tab() {
  const { data } = useReport<{ rows: Array<Record<string, number | string>>; total: Record<string, number> }>('reports:consolidated', {})
  const cols: Col[] = [{ key: 'date', label: 'Dia', type: 'date' }, { key: 'sales', label: 'Vendas', type: 'money' }, { key: 'services', label: 'Serviços', type: 'money' }, { key: 'revenue', label: 'Faturamento', type: 'money' }, { key: 'cmv', label: 'Custo das peças', type: 'money' }, { key: 'commission', label: 'Comissões', type: 'money' }, { key: 'expenses', label: 'Despesas', type: 'money' }, { key: 'result', label: 'Resultado', type: 'money' }]
  const rows = useMemo(() => data ? [...data.rows, { date: '', ...data.total }].map((r, i, a) => i === a.length - 1 ? { ...r, date: 'TOTAL' } : r) : [], [data])
  return (
    <div className="space-y-4">
      <div className="flex"><span className="text-cinza self-center">Últimos 30 dias, incluindo hoje.</span><div className="ml-auto"><ExportButton name="ultimos-30-dias" columns={cols} rows={rows} /></div></div>
      <DataTable columns={cols} rows={rows} />
    </div>
  )
}

const METHOD: Record<string, string> = { pix: 'PIX', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito', fiado: 'Fiado' }
function SalesTab() {
  const [r, setR] = useState<Range | null>(null)
  const { data } = useReport<{ rows: Array<Record<string, any>>; byMethod: Array<{ method: string; cents: number }>; totalCents: number; count: number }>('reports:sales', r)
  const rows = useMemo(() => (data?.rows ?? []).map((x) => ({ ...x, status: x.status === 'cancelada' ? 'Cancelada' : 'Concluída', methods: String(x.methods ?? '').split(', ').map((m) => METHOD[m] ?? m).join(', ') })), [data])
  const cols: Col[] = [{ key: 'number', label: 'Nº', type: 'int' }, { key: 'occurred_at', label: 'Data', type: 'date' }, { key: 'customer', label: 'Cliente' }, { key: 'person', label: 'Responsável' }, { key: 'methods', label: 'Pagamento' }, { key: 'status', label: 'Situação' }, { key: 'total_cents', label: 'Total', type: 'money' }]
  return (
    <div className="space-y-4">
      <PeriodBar value={r ?? { from: '', to: '' }} onChange={setR}><ExportButton name="vendas" columns={cols} rows={rows} /></PeriodBar>
      {data && <div className="grid grid-cols-4 gap-3"><Stat label={`Vendas (${data.count})`} value={formatBRL(data.totalCents)} />{data.byMethod.map((m) => <Stat key={m.method} label={METHOD[m.method] ?? m.method} value={formatBRL(m.cents)} />)}</div>}
      <DataTable columns={cols} rows={rows} />
    </div>
  )
}

function ProductsTab() {
  const [r, setR] = useState<Range | null>(null)
  const { data } = useReport<Array<Record<string, any>>>('reports:products', r)
  const cols: Col[] = [{ key: 'name', label: 'Produto' }, { key: 'qty', label: 'Qtd.', type: 'int' }, { key: 'revenue', label: 'Vendido', type: 'money' }, { key: 'cost', label: 'Custo', type: 'money' }, { key: 'margin', label: 'Lucro', type: 'money' }]
  return (
    <div className="space-y-4">
      <PeriodBar value={r ?? { from: '', to: '' }} onChange={setR}><ExportButton name="produtos-vendidos" columns={cols} rows={data ?? []} /></PeriodBar>
      <p className="text-sm text-cinza">Inclui peças usadas em serviços. Já desconta devoluções.</p>
      <DataTable columns={cols} rows={data ?? []} />
    </div>
  )
}

function MechanicsTab() {
  const [r, setR] = useState<Range | null>(null)
  const { data } = useReport<Array<Record<string, any>>>('mechanics:report', r)
  const rows = (data ?? []).map((x) => ({ ...x, model: ({ proprietario: 'Dono', percentual: 'Funcionário', independente: 'Independente' } as Record<string, string>)[x.model] ?? x.model }))
  const cols: Col[] = [{ key: 'name', label: 'Mecânico' }, { key: 'model', label: 'Tipo' }, { key: 'services', label: 'Serviços', type: 'int' }, { key: 'labor_cents', label: 'Mão de obra', type: 'money' }, { key: 'mechanic_cents', label: 'Parte do mecânico', type: 'money' }, { key: 'shop_cents', label: 'Parte da oficina', type: 'money' }, { key: 'settled_cents', label: 'Já repassado', type: 'money' }, { key: 'unsettled_cents', label: 'A repassar', type: 'money' }, { key: 'parts_cents', label: 'Peças nos serviços', type: 'money' }]
  return (
    <div className="space-y-4">
      <PeriodBar value={r ?? { from: '', to: '' }} onChange={setR}><ExportButton name="mecanicos" columns={cols} rows={rows} /></PeriodBar>
      <DataTable columns={cols} rows={rows} />
    </div>
  )
}

function DivergencesTab() {
  const [r, setR] = useState<Range | null>(null)
  const { data } = useReport<{ rows: Array<Record<string, any>> }>('reports:divergences', r)
  const cols: Col[] = [{ key: 'date', label: 'Data', type: 'date' }, { key: 'kind', label: 'Tipo' }, { key: 'description', label: 'O quê' }, { key: 'cents', label: 'Valor', type: 'money' }, { key: 'reason', label: 'Motivo informado' }]
  return (
    <div className="space-y-4">
      <PeriodBar value={r ?? { from: '', to: '' }} onChange={setR}><ExportButton name="divergencias" columns={cols} rows={data?.rows ?? []} /></PeriodBar>
      <DataTable columns={cols} rows={data?.rows ?? []} empty="Nenhuma diferença, cancelamento ou devolução no período." />
    </div>
  )
}

type Account = { id: string; name: string; kind: string; balanceCents: number }
function AccountsTab() {
  const { run, person, refreshCash } = useApp()
  const [accounts, setAccounts] = useState<Account[]>([]); const [bal, setBal] = useState<{ receivableCents: number; payableCents: number } | null>(null)
  const [from, setFrom] = useState('acc_card'); const [to, setTo] = useState('acc_bank'); const [amount, setAmount] = useState(0); const [note, setNote] = useState('')
  const [acc, setAcc] = useState('acc_bank'); const [r, setR] = useState<Range | null>(null); const [catName, setCatName] = useState('')
  const load = useCallback(() => { void call<Account[]>('finance:accounts').then(setAccounts); void call<typeof bal>('reports:balances').then(setBal) }, [])
  useEffect(load, [load])
  const { data: st } = useReport<{ openingCents: number; closingCents: number; rows: Array<Record<string, any>> }>('finance:statement', r ? { accountId: acc, ...r } : null)
  const rows = (st?.rows ?? []).map((x) => ({ ...x, method: METHOD[x.payment_method] ?? '' }))
  const cols: Col[] = [{ key: 'occurred_at', label: 'Data', type: 'date' }, { key: 'category', label: 'Categoria' }, { key: 'description', label: 'Descrição' }, { key: 'method', label: 'Forma' }, { key: 'signed_cents', label: 'Valor', type: 'money' }, { key: 'balance_cents', label: 'Saldo', type: 'money' }]
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-5 gap-3">
        {accounts.map((a) => <Stat key={a.id} label={a.name} value={formatBRL(a.balanceCents)} />)}
        {bal && <Stat label="A receber (fiado)" value={formatBRL(bal.receivableCents)} />}
        {bal && <Stat label="A pagar (fornecedores)" value={formatBRL(bal.payableCents)} tone={bal.payableCents ? 'warn' : undefined} />}
      </div>
      <section className="bg-white border border-grafite/10 rounded-lg p-4 space-y-3">
        <h3 className="font-bold text-lg">Transferir entre contas</h3>
        <p className="text-sm text-cinza">Use quando o dinheiro só muda de lugar (ex.: cartão caiu no banco). Não conta como receita nem despesa.</p>
        <div className="grid grid-cols-[1fr_1fr_180px_1fr_auto] gap-3 items-end">
          <Field label="Sai de"><Select value={from} onChange={(e) => setFrom(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
          <Field label="Entra em"><Select value={to} onChange={(e) => setTo(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
          <Field label="Valor"><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Field label="Observação (opcional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <Button variant="ok" disabled={!person || amount <= 0 || from === to} onClick={async () => { if (await run(() => call('finance:transfer', { personId: person!.id, fromAccountId: from, toAccountId: to, amountCents: amount, note: note || null }), 'Transferência registrada')) { setAmount(0); setNote(''); load(); refreshCash() } }}>Transferir</Button>
        </div>
      </section>
      <section className="bg-white border border-grafite/10 rounded-lg p-4 space-y-3">
        <h3 className="font-bold text-lg">Nova categoria de despesa</h3>
        <div className="flex gap-3 items-end max-w-xl"><Field label="Nome" className="flex-1"><Input value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Ex.: Propaganda" /></Field>
          <Button variant="ok" disabled={!person || catName.trim().length < 2} onClick={async () => { if (await run(() => call('finance:categoryCreate', { personId: person!.id, name: catName.trim() }), 'Categoria criada. Já aparece em Despesa.')) setCatName('') }}>Criar</Button></div>
      </section>
      <section className="space-y-3">
        <h3 className="font-bold text-lg">Extrato da conta</h3>
        <PeriodBar value={r ?? { from: '', to: '' }} onChange={setR}>
          <div className="flex gap-3 items-end"><Select aria-label="Conta" value={acc} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select><ExportButton name="extrato" columns={cols} rows={rows} /></div>
        </PeriodBar>
        {st && <div className="text-cinza">Saldo anterior: <b className="text-grafite">{formatBRL(st.openingCents)}</b> · Saldo final: <b className="text-grafite">{formatBRL(st.closingCents)}</b></div>}
        <DataTable columns={cols} rows={rows} />
      </section>
    </div>
  )
}

const TABS = [['dre', 'Resultado'], ['30', 'Últimos 30 dias'], ['vendas', 'Vendas'], ['produtos', 'Produtos'], ['mecanicos', 'Mecânicos'], ['contas', 'Contas e transferências'], ['div', 'Diferenças e cancelamentos']] as const
export function ReportsPage() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('dre')
  void formatDateTimeBR
  return (
    <div className="max-w-6xl space-y-4">
      <h1 className="text-3xl font-bold">Relatórios</h1>
      <div className="flex gap-2 flex-wrap" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('px-4 min-h-[48px] rounded-lg font-semibold', tab === k ? 'bg-grafite text-white' : 'bg-white border-2 border-grafite/20')}>{l}</button>)}</div>
      {tab === 'dre' && <DreTab />}{tab === '30' && <Last30Tab />}{tab === 'vendas' && <SalesTab />}{tab === 'produtos' && <ProductsTab />}
      {tab === 'mecanicos' && <MechanicsTab />}{tab === 'contas' && <AccountsTab />}{tab === 'div' && <DivergencesTab />}
    </div>
  )
}
