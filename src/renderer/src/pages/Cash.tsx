import { Calculator, Wallet } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Input, Field, Modal, MoneyInput, Notice, Select, Stat, Table, PageHeader, Tabs, Card } from '../components/ui'
import { formatBRL, formatDateTimeBR, formatDateBR } from '@shared/money'

type Summary = { session: { id: string; opened_at: string }; openingCents: number; expectedCashCents: number; pixCents: number; cardCents: number; suppliesCents: number; withdrawalsCents: number }
type Tab = 'caixa' | 'receber' | 'pagar' | 'historico'

const CASH_TABS = [['caixa', 'Caixa de hoje'], ['receber', 'A receber (fiado)'], ['pagar', 'A pagar'], ['historico', 'Fechamentos anteriores']] as const

export function CashPage() {
  const { run, person, refreshCash, cashOpen } = useApp()
  const [s, setS] = useState<Summary | null>(null); const [tab, setTab] = useState<Tab>('caixa')
  const [modal, setModal] = useState<null | 'open' | 'supply' | 'withdraw' | 'close' | 'expense'>(null)
  const load = useCallback(() => { void call<Summary | null>('cash:current').then(setS); refreshCash() }, [refreshCash])
  useEffect(load, [load])
  useEffect(() => { const h = () => setModal('expense'); window.addEventListener('mpoi:expense', h); return () => window.removeEventListener('mpoi:expense', h) }, [])
  return (
    <div className="space-y-4 max-w-5xl">
      <PageHeader icon={Calculator} title="Caixa" description="Abrir e fechar o caixa, colocar ou tirar dinheiro, despesas e contas."
        actions={s ? <Button variant="primary" onClick={() => setModal('expense')}><Wallet size={20} aria-hidden />Registrar despesa (F5)</Button> : undefined} />
      <Tabs label="Caixa" tabs={CASH_TABS} value={tab} onChange={setTab} />
      {tab === 'caixa' && (!s ? (
        <Card className="max-w-xl border-2 !border-amber-400">
          <h2 className="text-2xl font-bold">O caixa está fechado</h2>
          <p className="text-lg text-cinza mt-1 mb-4">Abra o caixa para começar o dia. Sem ele não dá para vender, registrar serviços nem lançar despesas.</p>
          <Button variant="ok" className="w-full !min-h-[70px] text-xl" autoFocus onClick={() => setModal('open')}>Abrir caixa</Button>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3 items-stretch">
            <Stat featured label="Dinheiro que deve ter na gaveta" value={formatBRL(s.expectedCashCents)} tone="ok" />
            <Stat label="PIX recebido hoje (vai para o banco)" value={formatBRL(s.pixCents)} />
            <Stat label="Cartão hoje (vai para o banco)" value={formatBRL(s.cardCents)} />
          </div>
          <Card title="Como chegou nesse valor" aside={<span className="text-cinza">Aberto em {formatDateTimeBR(s.session.opened_at)}</span>}>
            <dl className="grid grid-cols-3 gap-4 text-lg">
              <div><dt className="text-cinza">Saldo inicial</dt><dd className="font-bold text-2xl tabular-nums">{formatBRL(s.openingCents)}</dd></div>
              <div><dt className="text-cinza">Colocado (suprimentos)</dt><dd className="font-bold text-2xl tabular-nums">+ {formatBRL(s.suppliesCents)}</dd></div>
              <div><dt className="text-cinza">Retirado (sangrias)</dt><dd className="font-bold text-2xl tabular-nums">− {formatBRL(s.withdrawalsCents)}</dd></div>
            </dl>
          </Card>
          <div className="flex flex-wrap gap-3"><Button variant="ghost" onClick={() => setModal('supply')}>Colocar dinheiro (suprimento)</Button><Button variant="ghost" onClick={() => setModal('withdraw')}>Tirar dinheiro (sangria)</Button>
            <Button variant="primary" className="ml-auto !min-h-[60px] text-xl" onClick={() => setModal('close')}>Fechar caixa</Button></div>
        </>
      ))}
      {tab === 'receber' && <Receivables />}
      {tab === 'pagar' && <Payables />}
      {tab === 'historico' && <History />}
      {modal === 'open' && person && <MoneyAsk title="Abrir caixa" label="Dinheiro na gaveta agora (saldo inicial)" cta="Abrir caixa" onClose={() => setModal(null)}
        onOk={async (c) => { if (await run(() => call('cash:open', { personId: person.id, openingCents: c }), 'Caixa aberto')) { setModal(null); load() } }} />}
      {(modal === 'supply' || modal === 'withdraw') && person && <Movement kind={modal} personId={person.id} onClose={() => setModal(null)} onDone={() => { setModal(null); load() }} />}
      {modal === 'close' && s && person && <CloseCash s={s} personId={person.id} onClose={() => setModal(null)} onDone={() => { setModal(null); load() }} />}
      {modal === 'expense' && person && <Expense personId={person.id} onClose={() => setModal(null)} onDone={() => { setModal(null); load() }} />}
    </div>
  )
}

function MoneyAsk({ title, label, cta, onClose, onOk }: { title: string; label: string; cta: string; onClose: () => void; onOk: (c: number) => void }) {
  const [v, setV] = useState(0)
  return <Modal title={title} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="ok" onClick={() => onOk(v)}>{cta}</Button></>}>
    <Field label={label}><MoneyInput autoFocus value={v} onChange={setV} onKeyDown={(e) => { if (e.key === 'Enter') onOk(v) }} /></Field></Modal>
}

function Movement({ kind, personId, onClose, onDone }: { kind: 'supply' | 'withdraw'; personId: string; onClose: () => void; onDone: () => void }) {
  const { run } = useApp()
  const [v, setV] = useState(0); const [cp, setCp] = useState<'proprietario' | 'banco'>('proprietario'); const [reason, setReason] = useState('')
  const sup = kind === 'supply'
  return <Modal title={sup ? 'Suprimento de caixa' : 'Sangria de caixa'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button>
    <Button variant="ok" disabled={!v} onClick={async () => { if (await run(() => call(sup ? 'cash:supply' : 'cash:withdraw', { personId, amountCents: v, counterpart: cp, reason: reason || null }), 'Registrado')) onDone() }}>Confirmar {formatBRL(v)}</Button></>}>
    <div className="grid gap-3">
      <Field label="Valor"><MoneyInput autoFocus value={v} onChange={setV} /></Field>
      <Field label={sup ? 'De onde vem o dinheiro?' : 'Para onde vai o dinheiro?'}><Select value={cp} onChange={(e) => setCp(e.target.value as typeof cp)}>
        <option value="proprietario">{sup ? 'Do proprietário (aporte de capital)' : 'Retirada do proprietário'}</option><option value="banco">{sup ? 'Do banco (transferência)' : 'Depósito no banco (transferência)'}</option></Select></Field>
      <Field label="Motivo (opcional)"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <p className="text-sm text-cinza">{cp === 'banco' ? 'Transferência entre contas: não conta como receita nem despesa.' : sup ? 'Aporte não é receita de vendas.' : 'Retirada do proprietário não é despesa da oficina; aparece separada.'}</p>
    </div></Modal>
}

function CloseCash({ s, personId, onClose, onDone }: { s: Summary; personId: string; onClose: () => void; onDone: () => void }) {
  const { run } = useApp()
  const [counted, setCounted] = useState(0); const [typed, setTyped] = useState(false); const [note, setNote] = useState('')
  const diff = counted - s.expectedCashCents
  return <Modal title="Fechar caixa" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Voltar</Button>
    <Button variant="primary" disabled={!typed || (diff !== 0 && !note.trim())} onClick={async () => { if (await run(() => call('cash:close', { personId, countedCents: counted, note: note || null }), 'Caixa fechado')) onDone() }}>Fechar caixa</Button></>}>
    <div className="grid gap-3">
      <Stat label="Dinheiro esperado" value={formatBRL(s.expectedCashCents)} />
      <Field label="Conte o dinheiro da gaveta e digite o valor"><MoneyInput autoFocus value={counted} onChange={(c) => { setCounted(c); setTyped(true) }} /></Field>
      {typed && (diff === 0 ? <Notice tone="ok">Caixa confere.</Notice> : <Notice tone="bad">{diff > 0 ? 'Sobra' : 'Falta'} de {formatBRL(Math.abs(diff))}. Explique abaixo.</Notice>)}
      {typed && diff !== 0 && <Field label="Justificativa da diferença"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
    </div></Modal>
}

function Expense({ personId, onClose, onDone }: { personId: string; onClose: () => void; onDone: () => void }) {
  const { run } = useApp()
  const [cats, setCats] = useState<Array<{ id: string; name: string; kind: string }>>([]); const [cat, setCat] = useState('cat_energy')
  const [v, setV] = useState(0); const [m, setM] = useState('dinheiro'); const [d, setD] = useState('')
  useEffect(() => { void call<typeof cats>('finance:categories').then((c) => setCats(c.filter((x) => ['despesa', 'pagamento_mecanico'].includes(x.kind)))) }, [])
  return <Modal title="Registrar despesa" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button>
    <Button variant="ok" disabled={!v} onClick={async () => { if (await run(() => call('finance:expense', { personId, categoryId: cat, amountCents: v, method: m, description: d || null }), 'Despesa registrada')) onDone() }}>Registrar {formatBRL(v)}</Button></>}>
    <div className="grid gap-3">
      <Field label="Tipo de despesa"><Select value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      <Field label="Valor"><MoneyInput autoFocus value={v} onChange={setV} /></Field>
      <Field label="Como foi pago?"><Select value={m} onChange={(e) => setM(e.target.value)}><option value="dinheiro">Dinheiro do caixa</option><option value="pix">PIX / banco</option><option value="debito">Débito</option><option value="credito">Crédito</option></Select></Field>
      <Field label="Descrição (opcional)"><Input value={d} onChange={(e) => setD(e.target.value)} /></Field>
      <p className="text-sm text-cinza">Compra de peças para o estoque não é despesa: use “Entrada de peças”.</p>
    </div></Modal>
}

function Receivables() {
  const { run, person } = useApp(); const [rows, setRows] = useState<any[]>([]); const [pay, setPay] = useState<any | null>(null)
  const load = () => { void call<any[]>('receivables:list').then(setRows) }; useEffect(load, [])
  return <>
    <Table head={['Cliente', 'Origem', 'Total', 'Pago', 'Saldo', '']}>
      {rows.map((r) => <tr key={r.id}><td><b>{r.customer_name ?? '—'}</b></td><td>{formatDateBR(r.created_at)}</td><td>{formatBRL(r.amount_cents)}</td><td>{formatBRL(r.paid_cents)}</td><td className="font-bold text-vermelho">{formatBRL(r.pending_cents)}</td><td><Button variant="ok" className="!min-h-[40px]" onClick={() => setPay(r)}>Receber</Button></td></tr>)}
      {!rows.length && <tr><td colSpan={6} className="text-cinza text-center py-6">Nada a receber.</td></tr>}
    </Table>
    {pay && person && <PayModal title={`Receber de ${pay.customer_name}`} max={pay.pending_cents} onClose={() => setPay(null)} onOk={async (c, m) => { if (await run(() => call('receivables:receive', { receivableId: pay.id, personId: person.id, amountCents: c, method: m }), 'Recebimento registrado')) { setPay(null); load() } }} />}
  </>
}
function Payables() {
  const { run, person } = useApp(); const [rows, setRows] = useState<any[]>([]); const [pay, setPay] = useState<any | null>(null)
  const load = () => { void call<any[]>('payables:list').then(setRows) }; useEffect(load, [])
  return <>
    <Table head={['Fornecedor', 'Vencimento', 'Total', 'Pago', 'Saldo', '']}>
      {rows.map((r) => <tr key={r.id}><td><b>{r.supplier_name ?? '—'}</b></td><td>{r.due_date ? formatDateBR(r.due_date) : '—'}</td><td>{formatBRL(r.amount_cents)}</td><td>{formatBRL(r.paid_cents)}</td><td className="font-bold">{formatBRL(r.pending_cents)}</td><td><Button variant="dark" className="!min-h-[40px]" onClick={() => setPay(r)}>Pagar</Button></td></tr>)}
      {!rows.length && <tr><td colSpan={6} className="text-cinza text-center py-6">Nada a pagar.</td></tr>}
    </Table>
    {pay && person && <PayModal title={`Pagar ${pay.supplier_name ?? 'fornecedor'}`} max={pay.pending_cents} onClose={() => setPay(null)} onOk={async (c, m) => { if (await run(() => call('payables:pay', { payableId: pay.id, personId: person.id, amountCents: c, method: m }), 'Pagamento registrado')) { setPay(null); load() } }} />}
  </>
}
function PayModal({ title, max, onClose, onOk }: { title: string; max: number; onClose: () => void; onOk: (c: number, m: string) => void }) {
  const [v, setV] = useState(max); const [m, setM] = useState('dinheiro')
  return <Modal title={title} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="ok" disabled={!v || v > max} onClick={() => onOk(v, m)}>Confirmar {formatBRL(v)}</Button></>}>
    <div className="grid gap-3"><Field label={`Valor (saldo ${formatBRL(max)})`}><MoneyInput autoFocus value={v} onChange={setV} /></Field>
      <Field label="Forma"><Select value={m} onChange={(e) => setM(e.target.value)}><option value="dinheiro">Dinheiro</option><option value="pix">PIX</option><option value="debito">Débito</option><option value="credito">Crédito</option></Select></Field></div></Modal>
}
function History() {
  const [rows, setRows] = useState<any[]>([]); useEffect(() => { void call<any[]>('cash:history').then(setRows) }, [])
  return <Table head={['Fechado em', 'Esperado', 'Contado', 'Diferença', 'Justificativa']}>
    {rows.map((r) => <tr key={r.id}><td>{formatDateTimeBR(r.closed_at)}</td><td>{formatBRL(r.expected_cents)}</td><td>{formatBRL(r.counted_cents)}</td><td className={r.difference_cents ? 'text-vermelho font-bold' : 'text-ok font-bold'}>{formatBRL(r.difference_cents)}</td><td>{r.difference_note ?? ''}</td></tr>)}
    {!rows.length && <tr><td colSpan={5} className="text-cinza text-center py-6">Nenhum fechamento ainda.</td></tr>}</Table>
}
