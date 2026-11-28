import { useCallback, useEffect, useState } from 'react'
import { Plus, Wrench } from 'lucide-react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Input, Field, MoneyInput, Notice, Select, Modal, Table, Stat } from '../components/ui'
import { ProductPicker, type ProductRow } from '../components/ProductPicker'
import { formatBRL, formatDateTimeBR } from '@shared/money'

type Profile = { model: 'proprietario' } | { model: 'percentual'; shareBp: number } | { model: 'independente'; kind: 'percentual'; bp: number } | { model: 'independente'; kind: 'fixo'; cents: number }
type Mechanic = { id: string; name: string; role: string; model: string | null; share_bp: number | null; contribution_kind: string | null; contribution_bp: number | null; contribution_cents: number | null }
type OrderRow = { id: string; number: number; status: string; description: string; vehicle: string | null; plate: string | null; labor_cents: number; parts_cents: number; parts_estimate_cents: number; customer_name: string | null; mechanic_name: string; covered_cents: number; opened_at: string }
type Method = 'pix' | 'dinheiro' | 'debito' | 'credito' | 'fiado'
const METHOD: Record<Method, string> = { pix: 'PIX', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito', fiado: 'Fiado' }
const STATUS: Record<string, string> = { aberta: 'Aberto', em_andamento: 'Em andamento', concluida: 'Concluído', cancelada: 'Cancelado' }
const pct = (bp: number) => `${(bp / 100).toString().replace('.', ',')}%`

export function describeProfile(m: Pick<Mechanic, 'model' | 'share_bp' | 'contribution_kind' | 'contribution_bp' | 'contribution_cents' | 'role'>) {
  if (m.model === 'percentual') return `Recebe ${pct(m.share_bp ?? 0)} da mão de obra`
  if (m.model === 'independente') return m.contribution_kind === 'fixo' ? `Independente — paga ${formatBRL(m.contribution_cents ?? 0)} por serviço à oficina` : `Independente — paga ${pct(m.contribution_bp ?? 0)} da mão de obra à oficina`
  return m.role === 'proprietario' || m.model === 'proprietario' ? 'Dono — mão de obra fica toda na oficina' : 'Sem configuração de pagamento'
}

function ProfileForm({ value, onChange }: { value: Profile; onChange: (p: Profile) => void }) {
  const [text, setText] = useState(() => value.model === 'percentual' ? String(value.shareBp / 100) : value.model === 'independente' && value.kind === 'percentual' ? String(value.bp / 100) : value.model === 'independente' ? String(value.cents / 100) : '')
  const kind = value.model === 'independente' ? value.kind : 'percentual'
  const num = Number(text.replace(',', '.')) || 0
  const set = (model: Profile['model'], k: 'percentual' | 'fixo', t: string) => {
    const n = Number(t.replace(',', '.')) || 0
    if (model === 'proprietario') onChange({ model })
    else if (model === 'percentual') onChange({ model, shareBp: Math.min(10000, Math.round(n * 100)) })
    else onChange(k === 'percentual' ? { model, kind: k, bp: Math.min(10000, Math.round(n * 100)) } : { model, kind: k, cents: Math.round(n * 100) })
  }
  return (
    <div className="space-y-3">
      <Field label="Como este mecânico trabalha?">
        <Select value={value.model} onChange={(e) => { setText(''); set(e.target.value as Profile['model'], 'percentual', '') }}>
          <option value="percentual">Funcionário — recebe uma porcentagem da mão de obra</option>
          <option value="independente">Independente — paga uma contribuição à oficina por serviço</option>
          <option value="proprietario">Dono — a mão de obra fica toda na oficina</option>
        </Select>
      </Field>
      {value.model === 'independente' && (
        <Field label="Tipo da contribuição"><Select value={kind} onChange={(e) => set('independente', e.target.value as 'percentual' | 'fixo', text)}><option value="percentual">Porcentagem da mão de obra</option><option value="fixo">Valor fixo por serviço (R$)</option></Select></Field>
      )}
      {(value.model === 'percentual' || value.model === 'independente') && (
        <Field label={value.model === 'percentual' ? 'Porcentagem do mecânico (%)' : kind === 'fixo' ? 'Valor fixo por serviço (R$)' : 'Porcentagem da oficina (%)'}>
          <Input inputMode="decimal" value={text} onChange={(e) => { setText(e.target.value); set(value.model, kind, e.target.value) }} placeholder={kind === 'fixo' && value.model === 'independente' ? 'Ex.: 15,00' : 'Ex.: 40'} />
        </Field>
      )}
      <p className="text-sm text-cinza">Vale para os serviços <b>novos</b>. Serviços já abertos mantêm a regra de quando foram abertos. {num > 100 && value.model !== 'independente' ? '' : ''}</p>
    </div>
  )
}
const profileValid = (p: Profile) => p.model === 'proprietario' || (p.model === 'percentual' && p.shareBp > 0) || (p.model === 'independente' && (p.kind === 'percentual' ? p.bp >= 0 : p.cents >= 0))

function Payments({ total, onChange }: { total: number; onChange: (p: Array<{ method: Method; amountCents: number }>) => void }) {
  const [rows, setRows] = useState<Array<{ method: Method; amountCents: number }>>([{ method: 'dinheiro', amountCents: total }])
  useEffect(() => { onChange(rows.filter((r) => r.amountCents > 0)) }, [rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const sum = rows.reduce((s, r) => s + r.amountCents, 0)
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <Select aria-label="Forma" value={r.method} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, method: e.target.value as Method } : x))}>{(Object.keys(METHOD) as Method[]).map((m) => <option key={m} value={m}>{METHOD[m]}</option>)}</Select>
          <MoneyInput value={r.amountCents} onChange={(c) => setRows(rows.map((x, j) => j === i ? { ...x, amountCents: c } : x))} />
          {rows.length > 1 && <Button variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</Button>}
        </div>
      ))}
      <div className="flex items-center gap-3"><Button variant="ghost" onClick={() => setRows([...rows, { method: 'pix', amountCents: Math.max(0, total - sum) }])}>+ outra forma</Button>
        <span className={sum === total ? 'text-ok font-semibold' : 'text-vermelho font-semibold'}>{sum === total ? 'Valor fechado' : sum > total ? `Passou ${formatBRL(sum - total)}` : `Faltam ${formatBRL(total - sum)}`}</span></div>
    </div>
  )
}

// ---------------- Detalhe da OS ----------------
function OrderModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { run, person, refreshCash } = useApp()
  const [d, setD] = useState<any>(null)
  const [mode, setMode] = useState<'view' | 'pay' | 'cancel'>('view')
  const [reason, setReason] = useState(''); const [pays, setPays] = useState<Array<{ method: Method; amountCents: number }>>([])
  const load = useCallback(() => { void call('orders:get', { orderId: id }).then(setD) }, [id])
  useEffect(load, [load])
  if (!d || !person) return null
  const o = d.order, pay = d.payment
  const editable = o.status === 'aberta' || o.status === 'em_andamento'
  const estimate = d.parts.reduce((s: number, p: any) => s + p.quantity * p.unit_price_cents, 0)
  const act = async (ch: Parameters<typeof call>[0], payload: object, msg: string) => { const r = await run(() => call(ch, { orderId: id, personId: person.id, ...payload }), msg); if (r !== undefined) { load(); onChanged(); refreshCash() } return r }
  return (
    <Modal wide title={`Serviço nº ${o.number} — ${STATUS[o.status]}`} onClose={onClose}>
      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="col-span-2 space-y-1">
          <div className="text-xl font-bold">{o.description}</div>
          <div className="text-cinza">Mecânico: <b className="text-grafite">{o.mechanic_name}</b> · Cliente: <b className="text-grafite">{o.customer_name ?? 'não informado'}</b>{o.vehicle ? <> · Moto: <b className="text-grafite">{o.vehicle}</b></> : null}{o.plate ? <> · Placa <b className="text-grafite">{o.plate}</b></> : null}</div>
          <div className="text-sm text-cinza">Aberto em {formatDateTimeBR(o.opened_at)}{o.completed_at ? ` · concluído em ${formatDateTimeBR(o.completed_at)}` : ''}{o.cancel_reason ? ` · motivo do cancelamento: ${o.cancel_reason}` : ''}</div>
        </div>
        <div>
          {editable
            ? <Field label="Mão de obra (R$)"><MoneyInput value={o.labor_cents} onChange={(c) => setD({ ...d, order: { ...o, labor_cents: c } })} onBlur={() => act('orders:update', { laborCents: o.labor_cents }, 'Mão de obra atualizada')} /></Field>
            : <Stat label="Mão de obra" value={formatBRL(o.labor_cents)} />}
        </div>
      </div>

      <h3 className="font-bold text-lg mb-2">Peças usadas</h3>
      {editable && <div className="mb-3"><ProductPicker autoFocus={false} placeholder="Leia o código ou pesquise a peça usada" onPick={(p: ProductRow) => void act('orders:addPart', { productId: p.id, quantity: 1 }, `${p.name} adicionada`)} /></div>}
      <Table head={['Peça', 'Qtd.', 'Preço unit.', 'Total', '']}>
        {d.parts.map((p: any) => (
          <tr key={p.id}><td>{p.description}</td><td>{p.quantity}</td><td>{formatBRL(p.unit_price_cents)}</td><td className="font-bold">{formatBRL(p.quantity * p.unit_price_cents)}</td>
            <td>{editable && <button className="text-vermelho font-semibold" onClick={() => void run(() => call('orders:removePart', { partId: p.id, personId: person.id })).then(load)}>Tirar</button>}</td></tr>
        ))}
        {!d.parts.length && <tr><td colSpan={5} className="text-center text-cinza">Nenhuma peça.</td></tr>}
      </Table>
      {editable && <p className="text-sm text-cinza mt-1">As peças saem do estoque só quando você concluir o serviço.</p>}

      <div className="grid grid-cols-4 gap-3 mt-4">
        <Stat label="Peças" value={formatBRL(editable ? estimate : o.parts_cents)} />
        <Stat label="Total do serviço" value={formatBRL(o.labor_cents + (editable ? estimate : o.parts_cents))} />
        {o.status === 'concluida' && <Stat label="Já recebido / no fiado" value={formatBRL(pay.coveredCents)} tone="ok" />}
        {o.status === 'concluida' && <Stat label="Falta receber" value={formatBRL(pay.pendingCents)} tone={pay.pendingCents ? 'bad' : 'ok'} />}
      </div>
      {d.split && !d.split.cancelled && (
        <div className="mt-3"><Notice tone="ok">Divisão da mão de obra: mecânico {formatBRL(d.split.mechanic_cents)} · oficina {formatBRL(d.split.shop_cents)}{d.split.settlement_id ? ' · repasse já pago' : ''}</Notice></div>
      )}

      {mode === 'pay' && (
        <div className="mt-4 bg-white rounded-lg p-4 border-2 border-grafite/20 space-y-3">
          <h3 className="font-bold text-lg">Receber pagamento — saldo {formatBRL(pay.pendingCents)}</h3>
          <Payments total={pay.pendingCents} onChange={setPays} />
          <div className="flex gap-2"><Button variant="ok" disabled={!pays.length} onClick={async () => { if (await act('orders:pay', { payments: pays }, 'Pagamento registrado') !== undefined) setMode('view') }}>Confirmar recebimento</Button><Button variant="ghost" onClick={() => setMode('view')}>Voltar</Button></div>
        </div>
      )}
      {mode === 'cancel' && (
        <div className="mt-4 bg-white rounded-lg p-4 border-2 border-vermelho space-y-3">
          <h3 className="font-bold text-lg text-vermelho">Cancelar serviço</h3>
          {o.status === 'concluida' && <Notice tone="warn">As peças voltam ao estoque e o dinheiro recebido é estornado. Nada é apagado do histórico.</Notice>}
          <Field label="Motivo (obrigatório)"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="flex gap-2"><Button variant="primary" disabled={reason.trim().length < 3} onClick={async () => { if (await act('orders:cancel', { reason }, 'Serviço cancelado') !== undefined) setMode('view') }}>Confirmar cancelamento</Button><Button variant="ghost" onClick={() => setMode('view')}>Voltar</Button></div>
        </div>
      )}

      {mode === 'view' && (
        <div className="flex gap-3 mt-5 flex-wrap">
          {o.status === 'aberta' && <Button variant="ghost" onClick={() => void act('orders:start', {}, 'Serviço iniciado')}>Iniciar serviço</Button>}
          {editable && <Button variant="ok" onClick={() => void act('orders:complete', {}, 'Serviço concluído. Peças baixadas do estoque.')}>Concluir serviço</Button>}
          {o.status === 'concluida' && pay.pendingCents > 0 && <Button variant="ok" onClick={() => setMode('pay')}>Receber pagamento</Button>}
          {o.status !== 'cancelada' && <Button variant="danger" className="ml-auto" onClick={() => setMode('cancel')}>Cancelar serviço</Button>}
        </div>
      )}
    </Modal>
  )
}

// ---------------- Novo serviço (aberto ou já realizado) ----------------
function NewOrderModal({ mechanics, onClose, onDone }: { mechanics: Mechanic[]; onClose: () => void; onDone: (id: string) => void }) {
  const { run, person, refreshCash } = useApp()
  const [catalog, setCatalog] = useState<Array<{ id: string; name: string; default_price_cents: number; active: number }>>([])
  const [mech, setMech] = useState(mechanics[0]?.id ?? ''); const [desc, setDesc] = useState(''); const [labor, setLabor] = useState(0)
  const [catalogId, setCatalogId] = useState(''); const [vehicle, setVehicle] = useState(''); const [plate, setPlate] = useState('')
  const [custQ, setCustQ] = useState(''); const [custs, setCusts] = useState<Array<{ id: string; name: string }>>([]); const [cust, setCust] = useState<{ id: string; name: string } | null>(null)
  const [done, setDone] = useState(false); const [parts, setParts] = useState<Array<{ p: ProductRow; qty: number }>>([]); const [pays, setPays] = useState<Array<{ method: Method; amountCents: number }>>([]); const [receive, setReceive] = useState(true)
  useEffect(() => { void call<typeof catalog>('catalog:list').then((c) => setCatalog(c.filter((x) => x.active))) }, [])
  useEffect(() => { if (custQ.trim().length < 2) { setCusts([]); return } const t = setTimeout(() => void call<typeof custs>('customers:search', { query: custQ }).then(setCusts), 150); return () => clearTimeout(t) }, [custQ])
  const partsTotal = parts.reduce((s, x) => s + x.qty * x.p.price_cents, 0); const total = labor + partsTotal
  const valid = !!mech && desc.trim().length >= 2 && (!done || total > 0)
  const submit = async () => {
    if (!person) return
    const base = { personId: person.id, mechanicId: mech, customerId: cust?.id ?? null, catalogId: catalogId || null, vehicle: vehicle || null, plate: plate || null, description: desc, laborCents: labor }
    if (!done) { const r = await run(() => call<{ orderId: string; number: number }>('orders:open', base), 'Serviço aberto'); if (r) onDone(r.orderId); return }
    const r = await run(() => call<{ orderId: string }>('orders:quick', { ...base, parts: parts.map((x) => ({ productId: x.p.id, quantity: x.qty })), payments: receive ? pays : [] }), 'Serviço registrado')
    if (r) { refreshCash(); onDone(r.orderId) }
  }
  return (
    <Modal wide title="Novo serviço" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="ok" disabled={!valid || !person} onClick={submit}>{done ? 'Registrar serviço feito' : 'Abrir serviço'}</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Serviço do catálogo (opcional)"><Select value={catalogId} onChange={(e) => { setCatalogId(e.target.value); const c = catalog.find((x) => x.id === e.target.value); if (c) { setDesc(c.name); setLabor(c.default_price_cents) } }}><option value="">— outro serviço —</option>{catalog.map((c) => <option key={c.id} value={c.id}>{c.name} ({formatBRL(c.default_price_cents)})</option>)}</Select></Field>
        <Field label="Mecânico">
          <Select value={mech} onChange={(e) => setMech(e.target.value)}>{mechanics.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
        </Field>
        <Field label="O que será feito" className="col-span-2"><Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Ex.: Troca de pastilha de freio dianteira" autoFocus /></Field>
        <Field label="Moto (modelo)"><Input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="Ex.: CG 160 Titan" /></Field>
        <Field label="Placa"><Input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} maxLength={8} /></Field>
        <Field label="Cliente (opcional)">
          {cust ? <div className="flex gap-2 items-center"><b>{cust.name}</b><Button variant="ghost" onClick={() => setCust(null)}>Trocar</Button></div>
            : <div className="relative"><Input value={custQ} onChange={(e) => setCustQ(e.target.value)} placeholder="Digite o nome" />
              {(custs.length > 0 || custQ.trim().length >= 2) && <div className="absolute z-10 left-0 right-0 bg-white border-2 border-grafite/30 rounded-lg mt-1">{custs.map((c) => <button key={c.id} className="block w-full text-left px-3 py-2 hover:bg-gelo" onClick={() => { setCust(c); setCustQ('') }}>{c.name}</button>)}
                <button className="block w-full text-left px-3 py-2 text-vermelho font-semibold hover:bg-gelo" onClick={async () => { const id = await run(() => call<string>('customers:create', { name: custQ.trim() }), 'Cliente cadastrado'); if (id) { setCust({ id, name: custQ.trim() }); setCustQ('') } }}>+ Cadastrar “{custQ.trim()}”</button></div>}</div>}
        </Field>
        <Field label="Mão de obra (R$)"><MoneyInput value={labor} onChange={setLabor} /></Field>
      </div>
      <label className="flex items-center gap-3 mt-5 text-lg font-semibold cursor-pointer"><input type="checkbox" className="w-6 h-6" checked={done} onChange={(e) => setDone(e.target.checked)} />Este serviço já foi feito (registrar agora com peças e pagamento)</label>
      {done && (
        <div className="mt-3 space-y-3">
          <ProductPicker autoFocus={false} placeholder="Peças usadas: leia o código ou pesquise" onPick={(p) => setParts((ls) => ls.find((x) => x.p.id === p.id) ? ls.map((x) => x.p.id === p.id ? { ...x, qty: x.qty + 1 } : x) : [...ls, { p, qty: 1 }])} />
          {parts.length > 0 && <Table head={['Peça', 'Qtd.', 'Total', '']}>{parts.map((x) => <tr key={x.p.id}><td>{x.p.name}</td>
            <td className="w-24"><Input className="!min-h-[40px] text-center" inputMode="numeric" value={x.qty} onChange={(e) => setParts(parts.map((y) => y.p.id === x.p.id ? { ...y, qty: Number(e.target.value.replace(/\D/g, '')) || 1 } : y))} /></td>
            <td className="font-bold">{formatBRL(x.qty * x.p.price_cents)}</td><td><button className="text-vermelho font-semibold" onClick={() => setParts(parts.filter((y) => y.p.id !== x.p.id))}>Tirar</button></td></tr>)}</Table>}
          <div className="text-2xl font-bold">Total: {formatBRL(total)}</div>
          <label className="flex items-center gap-3 font-semibold cursor-pointer"><input type="checkbox" className="w-6 h-6" checked={receive} onChange={(e) => setReceive(e.target.checked)} />Cliente já pagou agora</label>
          {receive && total > 0 && <Payments key={total} total={total} onChange={setPays} />}
        </div>
      )}
    </Modal>
  )
}

// ---------------- Mecânicos e repasses ----------------
function MechanicsTab({ mechanics, reload }: { mechanics: Mechanic[]; reload: () => void }) {
  const { run, person, refreshCash } = useApp()
  const [edit, setEdit] = useState<Mechanic | 'new' | null>(null)
  const [name, setName] = useState(''); const [prof, setProf] = useState<Profile>({ model: 'percentual', shareBp: 4000 })
  const [bal, setBal] = useState<Record<string, any>>({}); const [settle, setSettle] = useState<Mechanic | null>(null); const [method, setMethod] = useState<'dinheiro' | 'pix'>('dinheiro')
  const loadBal = useCallback(() => { mechanics.forEach((m) => void call('mechanics:balance', { mechanicId: m.id }).then((b) => setBal((x) => ({ ...x, [m.id]: b })))) }, [mechanics])
  useEffect(loadBal, [loadBal])
  const open = (m: Mechanic | 'new') => {
    setEdit(m); setName('')
    if (m === 'new') setProf({ model: 'percentual', shareBp: 4000 })
    else setProf(m.model === 'percentual' ? { model: 'percentual', shareBp: m.share_bp ?? 0 } : m.model === 'independente' ? (m.contribution_kind === 'fixo' ? { model: 'independente', kind: 'fixo', cents: m.contribution_cents ?? 0 } : { model: 'independente', kind: 'percentual', bp: m.contribution_bp ?? 0 }) : { model: 'proprietario' })
  }
  return (
    <div className="space-y-4">
      <div className="flex"><Button variant="primary" className="ml-auto" onClick={() => open('new')}><Plus size={22} />Novo mecânico</Button></div>
      <Table head={['Mecânico', 'Como é pago', 'A repassar agora', 'Aguardando cliente pagar', '']}>
        {mechanics.map((m) => { const b = bal[m.id]; return (
          <tr key={m.id}><td className="font-bold">{m.name}</td><td>{describeProfile(m)}</td>
            <td className="font-bold text-lg">{b ? formatBRL(b.payableCents) : '…'}</td><td>{b ? formatBRL(b.awaitingCustomerPaymentCents) : '…'}</td>
            <td className="text-right whitespace-nowrap"><Button variant="ghost" className="!min-h-[40px] mr-2" onClick={() => open(m)}>Alterar regra</Button>
              <Button variant="ok" className="!min-h-[40px]" disabled={!b || b.payableCents <= 0} onClick={() => setSettle(m)}>Pagar repasse</Button></td></tr>) })}
      </Table>
      <p className="text-sm text-cinza">O repasse só libera quando o cliente já pagou o serviço inteiro (fiado em aberto não libera).</p>
      {edit && (
        <Modal title={edit === 'new' ? 'Novo mecânico' : `Regra de pagamento — ${edit.name}`} onClose={() => setEdit(null)}
          footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button><Button variant="ok" disabled={!person || !profileValid(prof) || (edit === 'new' && name.trim().length < 2)} onClick={async () => {
            const ok = edit === 'new' ? await run(() => call('mechanics:create', { name: name.trim(), profile: prof }), 'Mecânico cadastrado') : await run(() => call('mechanics:setProfile', { personId: edit.id, profile: prof, changedBy: person!.id }), 'Regra atualizada')
            if (ok !== undefined) { setEdit(null); reload() }
          }}>Salvar</Button></>}>
          <div className="space-y-4">{edit === 'new' && <Field label="Nome"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>}<ProfileForm key={edit === 'new' ? 'new' : edit.id} value={prof} onChange={setProf} /></div>
        </Modal>
      )}
      {settle && bal[settle.id] && (
        <Modal title={`Pagar repasse — ${settle.name}`} onClose={() => setSettle(null)}
          footer={<><Button variant="ghost" onClick={() => setSettle(null)}>Cancelar</Button><Button variant="ok" disabled={!person} onClick={async () => { const r = await run(() => call('mechanics:settle', { mechanicId: settle.id, personId: person!.id, method }), 'Repasse registrado'); if (r) { setSettle(null); loadBal(); refreshCash() } }}>Confirmar pagamento de {formatBRL(bal[settle.id].payableCents)}</Button></>}>
          <Table head={['Serviço', 'Mão de obra', 'Repasse']}>{bal[settle.id].eligible.map((e: any) => <tr key={e.split_id}><td>nº {e.number} — {e.description}</td><td>{formatBRL(e.labor_cents)}</td><td className="font-bold">{formatBRL(e.mechanic_cents)}</td></tr>)}</Table>
          <Field label="Pago em" className="mt-4"><Select value={method} onChange={(e) => setMethod(e.target.value as 'dinheiro' | 'pix')}><option value="dinheiro">Dinheiro (sai do caixa)</option><option value="pix">PIX (sai do banco)</option></Select></Field>
        </Modal>
      )}
    </div>
  )
}

function CatalogTab() {
  const { run } = useApp()
  const [list, setList] = useState<Array<{ id: string; name: string; default_price_cents: number; active: number }>>([])
  const [name, setName] = useState(''); const [price, setPrice] = useState(0)
  const load = () => { void call<typeof list>('catalog:list').then(setList) }
  useEffect(load, [])
  return (
    <div className="space-y-4 max-w-3xl">
      <div className="grid grid-cols-[1fr_200px_auto] gap-3 items-end bg-white p-4 rounded-lg border border-grafite/10">
        <Field label="Serviço que se repete"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Troca de óleo" /></Field>
        <Field label="Preço da mão de obra"><MoneyInput value={price} onChange={setPrice} /></Field>
        <Button variant="ok" disabled={name.trim().length < 2} onClick={async () => { if (await run(() => call('catalog:save', { name: name.trim(), defaultPriceCents: price }), 'Serviço salvo') !== undefined) { setName(''); setPrice(0); load() } }}>Salvar</Button>
      </div>
      <Table head={['Serviço', 'Preço padrão', '']}>{list.map((s) => <tr key={s.id} className={s.active ? '' : 'opacity-50'}><td className="font-bold">{s.name}</td><td>{formatBRL(s.default_price_cents)}</td>
        <td className="text-right"><button className="font-semibold underline" onClick={async () => { await run(() => call('catalog:save', { id: s.id, name: s.name, defaultPriceCents: s.default_price_cents, active: !s.active })); load() }}>{s.active ? 'Desativar' : 'Reativar'}</button></td></tr>)}
        {!list.length && <tr><td colSpan={3} className="text-center text-cinza">Nenhum serviço cadastrado.</td></tr>}</Table>
    </div>
  )
}

export function ServicesPage() {
  const { person } = useApp()
  const [tab, setTab] = useState<'os' | 'mec' | 'cat'>('os')
  const [status, setStatus] = useState<string>('abertas')
  const [rows, setRows] = useState<OrderRow[]>([]); const [mechanics, setMechanics] = useState<Mechanic[]>([])
  const [openId, setOpenId] = useState<string | null>(null); const [creating, setCreating] = useState(false)
  const loadOrders = useCallback(() => {
    void call<OrderRow[]>('orders:list', status === 'abertas' ? { status: 'pendentes' } : status ? { status } : {}).then(setRows)
  }, [status])
  const loadMech = useCallback(() => { void call<Mechanic[]>('mechanics:list').then(setMechanics) }, [])
  useEffect(loadOrders, [loadOrders]); useEffect(loadMech, [loadMech])
  useEffect(() => { const h = () => setCreating(true); window.addEventListener('mpoi:new-service', h); return () => window.removeEventListener('mpoi:new-service', h) }, [])
  const usable = mechanics.filter((m) => m.model || m.role === 'proprietario')
  const tabs = [['os', 'Serviços'], ['mec', 'Mecânicos e repasses'], ['cat', 'Serviços do dia a dia']] as const
  return (
    <div className="max-w-6xl space-y-4">
      <div className="flex items-center gap-4"><h1 className="text-3xl font-bold flex items-center gap-3"><Wrench size={30} />Oficina</h1>
        <Button variant="primary" className="ml-auto !min-h-[60px] text-xl" disabled={!person || !usable.length} onClick={() => setCreating(true)}><Plus size={24} />Novo serviço</Button></div>
      <div className="flex gap-2" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-5 min-h-[48px] rounded-lg font-semibold ${tab === k ? 'bg-grafite text-white' : 'bg-white border-2 border-grafite/20'}`}>{l}</button>)}</div>
      {tab === 'os' && (<>
        <div className="flex gap-2 items-center"><span className="font-semibold">Mostrar:</span>
          <Select className="!w-60" value={status} onChange={(e) => setStatus(e.target.value)}><option value="abertas">Pendentes (em aberto ou a receber)</option><option value="concluida">Concluídos</option><option value="cancelada">Cancelados</option><option value="">Todos</option></Select></div>
        <Table head={['Nº', 'Serviço', 'Mecânico / Cliente', 'Situação', 'Total', 'Pagamento']}>
          {rows.map((r) => { const total = r.labor_cents + (r.status === 'concluida' ? r.parts_cents : r.parts_estimate_cents); return (
            <tr key={r.id} className="cursor-pointer hover:bg-gelo" onClick={() => setOpenId(r.id)}>
              <td className="font-bold">{r.number}</td><td>{r.description}<div className="text-sm text-cinza">{[r.vehicle, r.plate].filter(Boolean).join(' · ')}</div></td>
              <td>{r.mechanic_name}<div className="text-sm text-cinza">{r.customer_name ?? '—'}</div></td><td className="font-semibold">{STATUS[r.status]}</td><td className="font-bold">{formatBRL(total)}</td>
              <td>{r.status !== 'concluida' ? '—' : r.covered_cents >= total ? <span className="text-ok font-semibold">Pago</span> : r.covered_cents > 0 ? <span className="text-amber-700 font-semibold">Parcial</span> : <span className="text-vermelho font-semibold">Pendente</span>}</td></tr>) })}
          {!rows.length && <tr><td colSpan={6} className="text-center text-cinza py-6">Nenhum serviço nesta lista.</td></tr>}
        </Table></>)}
      {tab === 'mec' && <MechanicsTab mechanics={mechanics} reload={loadMech} />}
      {tab === 'cat' && <CatalogTab />}
      {openId && <OrderModal id={openId} onClose={() => setOpenId(null)} onChanged={() => { loadOrders(); loadMech() }} />}
      {creating && <NewOrderModal mechanics={usable} onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); setTab('os'); loadOrders(); loadMech(); setOpenId(id) }} />}
    </div>
  )
}
