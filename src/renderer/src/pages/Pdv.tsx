import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus, Trash2, Banknote, QrCode, CreditCard, Landmark, HandCoins } from 'lucide-react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Input, Field, Modal, MoneyInput, Notice, Select } from '../components/ui'
import { ProductPicker, type ProductRow, type PickerHandle } from '../components/ProductPicker'
import { formatBRL } from '@shared/money'
import { beep } from '../lib/utils'

type Line = { product: ProductRow; qty: number }
type Pay = { method: 'pix' | 'dinheiro' | 'debito' | 'credito' | 'fiado'; amount: number; tendered: number }
const METHODS: Array<{ m: Pay['method']; label: string; icon: React.ElementType }> = [
  { m: 'pix', label: 'PIX', icon: QrCode }, { m: 'dinheiro', label: 'Dinheiro', icon: Banknote },
  { m: 'debito', label: 'Débito', icon: CreditCard }, { m: 'credito', label: 'Crédito', icon: Landmark }, { m: 'fiado', label: 'Fiado', icon: HandCoins }
]

export function PdvPage() {
  const { person, run, toast, soundOn, refreshCash } = useApp()
  const picker = useRef<PickerHandle>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [paying, setPaying] = useState(false)
  const [unknown, setUnknown] = useState<string | null>(null)
  const [done, setDone] = useState<{ number: number; total: number; change: number } | null>(null)
  const total = useMemo(() => lines.reduce((s, l) => s + l.qty * l.product.price_cents, 0), [lines])

  const add = useCallback((p: ProductRow) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.product.id === p.id)
      if (i >= 0) return ls.map((l, k) => (k === i ? { ...l, qty: l.qty + 1 } : l))
      return [...ls, { product: p, qty: 1 }]
    })
    if (soundOn) beep('ok')
    if (p.stock <= 0) toast('error', `Sem estoque de "${p.name}". A venda será recusada.`)
  }, [soundOn, toast])

  const setQty = (id: string, q: number) => setLines((ls) => ls.map((l) => (l.product.id === id ? { ...l, qty: Math.max(1, q) } : l)))
  const remove = (id: string) => setLines((ls) => ls.filter((l) => l.product.id !== id))
  const clear = () => { setLines([]); setDone(null); setTimeout(() => picker.current?.focus(), 50) }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'F10' && lines.length && !paying) { e.preventDefault(); setPaying(true) }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [lines.length, paying])

  if (done) {
    return (
      <div className="max-w-xl mx-auto mt-10 text-center space-y-5">
        <div className="bg-ok text-white rounded-xl p-8">
          <div className="text-2xl font-bold">Venda #{done.number} concluída</div>
          <div className="text-5xl font-bold mt-2">{formatBRL(done.total)}</div>
          {done.change > 0 && <div className="text-4xl font-bold mt-4 bg-white text-ok rounded-lg py-3">TROCO: {formatBRL(done.change)}</div>}
        </div>
        <Button variant="primary" className="w-full !min-h-[70px] text-2xl" autoFocus onClick={clear}>Nova venda (Enter)</Button>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-[1fr_340px] gap-5 h-full">
      <div className="flex flex-col gap-4 min-h-0">
        <ProductPicker ref={picker} onPick={add} onUnknown={setUnknown} keepFocus />
        <div className="flex-1 overflow-auto bg-white rounded-lg border border-grafite/10">
          {lines.length === 0 ? <div className="p-10 text-center text-cinza text-xl">Carrinho vazio. Leia um código de barras ou pesquise uma peça.</div> : (
            <table className="w-full">
              <thead className="bg-grafite text-white text-sm"><tr><th className="px-3 py-2 text-left">Peça</th><th className="px-3">Qtd.</th><th className="px-3 text-right">Unitário</th><th className="px-3 text-right">Subtotal</th><th /></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.product.id} className="border-t border-grafite/10">
                    <td className="px-3 py-2"><div className="font-semibold">{l.product.name}</div><div className="text-sm text-cinza">{l.product.sku} · estoque {l.product.stock}</div></td>
                    <td className="px-3"><div className="flex items-center gap-1 justify-center">
                      <Button variant="ghost" className="!min-h-[44px] !px-3" aria-label="Diminuir" onClick={() => setQty(l.product.id, l.qty - 1)}><Minus size={20} /></Button>
                      <Input aria-label="Quantidade" className="!w-20 !min-h-[44px] text-center" inputMode="numeric" value={l.qty} onChange={(e) => setQty(l.product.id, Number(e.target.value.replace(/\D/g, '')) || 1)} />
                      <Button variant="ghost" className="!min-h-[44px] !px-3" aria-label="Aumentar" onClick={() => setQty(l.product.id, l.qty + 1)}><Plus size={20} /></Button>
                    </div></td>
                    <td className="px-3 text-right">{formatBRL(l.product.price_cents)}</td>
                    <td className="px-3 text-right font-bold">{formatBRL(l.qty * l.product.price_cents)}</td>
                    <td className="px-2"><button aria-label="Remover" className="p-2 text-vermelho" onClick={() => remove(l.product.id)}><Trash2 size={22} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <aside className="flex flex-col gap-3">
        <div className="bg-grafite text-white rounded-xl p-5">
          <div className="text-sm text-white/70">TOTAL</div>
          <div className="text-5xl font-bold">{formatBRL(total)}</div>
          <div className="text-sm text-white/70 mt-1">{lines.reduce((s, l) => s + l.qty, 0)} item(ns)</div>
        </div>
        <Button variant="ok" className="!min-h-[80px] text-2xl" disabled={!lines.length} onClick={() => setPaying(true)}>RECEBER (F10)</Button>
        <Button variant="ghost" disabled={!lines.length} onClick={clear}>Cancelar venda</Button>
      </aside>

      {paying && person && (
        <PaymentModal total={total} onClose={() => { setPaying(false); setTimeout(() => picker.current?.focus(), 50) }}
          onConfirm={async (payments, customerId) => {
            const r = await run(() => call<{ number: number; totalCents: number; changeCents: number }>('sales:finalize', {
              personId: person.id, customerId, items: lines.map((l) => ({ productId: l.product.id, quantity: l.qty })),
              payments: payments.map((p) => ({ method: p.method, amountCents: p.amount, ...(p.method === 'dinheiro' ? { tenderedCents: Math.max(p.tendered, p.amount) } : {}) }))
            }))
            if (r) { setPaying(false); setDone({ number: r.number, total: r.totalCents, change: r.changeCents }); refreshCash() }
          }} />
      )}
      {unknown && person && <QuickProduct code={unknown} onClose={() => { setUnknown(null); picker.current?.focus() }} onCreated={(p) => { setUnknown(null); add(p) }} />}
    </div>
  )
}

function PaymentModal({ total, onClose, onConfirm }: { total: number; onClose: () => void; onConfirm: (p: Pay[], customerId?: string) => Promise<void> }) {
  const { run } = useApp()
  const [pays, setPays] = useState<Pay[]>([])
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const paid = pays.reduce((s, p) => s + p.amount, 0)
  const remaining = total - paid
  const needsCustomer = pays.some((p) => p.method === 'fiado')
  const cashOk = pays.every((p) => p.method !== 'dinheiro' || p.tendered === 0 || p.tendered >= p.amount)
  const canFinish = remaining === 0 && pays.length > 0 && (!needsCustomer || !!customer) && cashOk && pays.every((p) => p.amount > 0)

  const addMethod = (m: Pay['method']) => { if (remaining <= 0 && !pays.find((p) => p.method === m)) return; setPays((ps) => (ps.find((p) => p.method === m) ? ps : [...ps, { method: m, amount: Math.max(remaining, 0), tendered: 0 }])) }
  const upd = (m: Pay['method'], patch: Partial<Pay>) => setPays((ps) => ps.map((p) => (p.method === m ? { ...p, ...patch } : p)))

  return (
    <Modal title={`Receber ${formatBRL(total)}`} onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>Voltar</Button>
      <Button variant="ok" className="!min-h-[60px] text-xl" disabled={!canFinish || busy} onClick={async () => { setBusy(true); await onConfirm(pays, customer?.id); setBusy(false) }}>Finalizar venda</Button>
    </>}>
      <div className="grid grid-cols-5 gap-2 mb-4">
        {METHODS.map((m) => (
          <button key={m.m} onClick={() => addMethod(m.m)} className={`min-h-[84px] rounded-lg flex flex-col items-center justify-center gap-1 font-bold border-2 ${pays.find((p) => p.method === m.m) ? 'bg-grafite text-white border-grafite' : 'bg-white border-grafite/30 hover:bg-gelo'}`}>
            <m.icon size={28} />{m.label}
          </button>
        ))}
      </div>
      {pays.length === 0 && <p className="text-cinza">Escolha a forma de pagamento. Para pagamento misto, escolha mais de uma.</p>}
      <div className="space-y-3">
        {pays.map((p) => {
          const label = METHODS.find((m) => m.m === p.method)!.label
          const change = p.method === 'dinheiro' && p.tendered > p.amount ? p.tendered - p.amount : 0
          return (
            <div key={p.method} className="bg-white rounded-lg p-3 border border-grafite/15 grid grid-cols-[120px_1fr_1fr_auto] items-end gap-3">
              <div className="font-bold text-xl pb-3">{label}</div>
              <Field label="Valor"><MoneyInput value={p.amount} onChange={(c) => upd(p.method, { amount: c })} autoFocus={pays.length === 1} /></Field>
              {p.method === 'dinheiro' ? <Field label="Recebido do cliente"><MoneyInput value={p.tendered} onChange={(c) => upd(p.method, { tendered: c })} /></Field> : <div />}
              <div className="flex items-center gap-2 pb-1">
                {change > 0 && <div className="bg-green-100 text-ok font-bold rounded px-3 py-2">Troco {formatBRL(change)}</div>}
                <Button variant="danger" className="!min-h-[44px]" onClick={() => setPays((ps) => ps.filter((x) => x.method !== p.method))}>Tirar</Button>
              </div>
            </div>
          )
        })}
      </div>
      {needsCustomer && <div className="mt-4"><CustomerPick value={customer} onChange={setCustomer} /></div>}
      <div className="mt-4">
        {remaining > 0 && pays.length > 0 && <Notice tone="warn">Falta receber {formatBRL(remaining)}</Notice>}
        {remaining < 0 && <Notice tone="bad">Valores passam do total em {formatBRL(-remaining)}</Notice>}
        {remaining === 0 && pays.length > 0 && <Notice tone="ok">Valores conferem com o total.</Notice>}
      </div>
    </Modal>
  )
}

function CustomerPick({ value, onChange }: { value: { id: string; name: string } | null; onChange: (c: { id: string; name: string } | null) => void }) {
  const { run, person } = useApp()
  const [q, setQ] = useState('')
  const [list, setList] = useState<Array<{ id: string; name: string; phone: string | null }>>([])
  useEffect(() => { if (q.trim().length < 2) { setList([]); return } void call('customers:search', { query: q }).then(setList) }, [q])
  if (value) return <Notice tone="ok">Cliente (fiado): <b>{value.name}</b> <button className="underline ml-3" onClick={() => onChange(null)}>trocar</button></Notice>
  return (
    <div className="bg-amber-50 border-2 border-amber-400 rounded-lg p-3">
      <Field label="Fiado exige identificar o cliente — nome do cliente"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Digite o nome para procurar ou cadastrar" /></Field>
      <div className="mt-2 flex flex-wrap gap-2">
        {list.map((c) => <Button key={c.id} variant="ghost" className="!min-h-[44px]" onClick={() => onChange({ id: c.id, name: c.name })}>{c.name}</Button>)}
        {q.trim().length >= 2 && <Button variant="dark" className="!min-h-[44px]" onClick={async () => {
          const id = await run(() => call<string>('customers:create', { name: q.trim() }))
          if (id) onChange({ id, name: q.trim() })
        }}>Cadastrar “{q.trim()}”</Button>}
      </div>
    </div>
  )
}

function QuickProduct({ code, onClose, onCreated }: { code: string; onClose: () => void; onCreated: (p: ProductRow) => void }) {
  const { run, person } = useApp()
  const [name, setName] = useState(''); const [price, setPrice] = useState(0); const [cost, setCost] = useState(0)
  return (
    <Modal title="Código não cadastrado" onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancelar</Button>
      <Button variant="ok" disabled={!name.trim() || !price} onClick={async () => {
        const id = await run(() => call<string>('products:create', { personId: person!.id, product: { name: name.trim(), barcode: code, priceCents: price, costCents: cost } }), 'Produto cadastrado (sem estoque ainda)')
        if (!id) return
        const p = await call<ProductRow | null>('products:findByCode', { code })
        if (p) onCreated(p)
      }}>Cadastrar</Button>
    </>}>
      <Notice tone="warn">Código <b>{code}</b> não encontrado. Cadastre agora. O produto entra com estoque 0: registre a entrada de peças antes de vender.</Notice>
      <div className="grid gap-3 mt-4">
        <Field label="Nome da peça"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Preço de venda"><MoneyInput value={price} onChange={setPrice} /></Field>
          <Field label="Preço de custo (opcional)"><MoneyInput value={cost} onChange={setCost} /></Field>
        </div>
      </div>
    </Modal>
  )
}
