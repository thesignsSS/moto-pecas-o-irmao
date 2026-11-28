import { useEffect, useMemo, useRef, useState } from 'react'
import { Trash2, PackagePlus } from 'lucide-react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Input, Field, MoneyInput, Notice, Select, PageHeader, Card } from '../components/ui'
import { ProductPicker, type ProductRow, type PickerHandle } from '../components/ProductPicker'
import { formatBRL } from '@shared/money'

type Line = { product: ProductRow; qty: number; cost: number }
export function PurchasePage() {
  const { run, person, refreshCash } = useApp()
  const picker = useRef<PickerHandle>(null)
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([])
  const [supplierId, setSupplierId] = useState(''); const [newSup, setNewSup] = useState('')
  const [lines, setLines] = useState<Line[]>([]); const [invoice, setInvoice] = useState('')
  const [method, setMethod] = useState<'pix' | 'dinheiro' | 'debito' | 'credito'>('pix')
  const [paid, setPaid] = useState<number | null>(null); const [due, setDue] = useState('')
  const total = useMemo(() => lines.reduce((s, l) => s + l.qty * l.cost, 0), [lines])
  const paidNow = paid ?? total; const pending = total - paidNow
  const loadSup = () => { void call<Array<{ id: string; name: string }>>('suppliers:list').then(setSuppliers) }
  useEffect(loadSup, [])

  const add = (p: ProductRow) => setLines((ls) => ls.find((l) => l.product.id === p.id) ? ls.map((l) => l.product.id === p.id ? { ...l, qty: l.qty + 1 } : l) : [...ls, { product: p, qty: 1, cost: p.avg_cost_cents }])
  const upd = (id: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => l.product.id === id ? { ...l, ...patch } : l))

  const valid = lines.length > 0 && total > 0 && paidNow >= 0 && paidNow <= total && (pending === 0 || !!supplierId || !!due)
  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader icon={PackagePlus} title="Entrada de peças" description="Registre as peças que chegaram: o estoque e o custo médio se atualizam sozinhos." />
      <Card title="1. De quem veio">
      <div className="grid grid-cols-3 gap-4">
        <Field label="Fornecedor (opcional se pago na hora)"><Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">— sem fornecedor —</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Novo fornecedor"><div className="flex gap-2"><Input value={newSup} onChange={(e) => setNewSup(e.target.value)} placeholder="Nome" /><Button variant="ghost" disabled={newSup.trim().length < 2} onClick={async () => { const id = await run(() => call<string>('suppliers:create', { name: newSup.trim() }), 'Fornecedor cadastrado'); if (id) { loadSup(); setSupplierId(id); setNewSup('') } }}>Salvar</Button></div></Field>
        <Field label="Nº da nota/comprovante (opcional)"><Input value={invoice} onChange={(e) => setInvoice(e.target.value)} /></Field>
      </div>
      </Card>
      <Card title="2. Peças que chegaram">
      <div className="space-y-3">
      <ProductPicker ref={picker} onPick={add} placeholder="Leia o código ou pesquise a peça que chegou" keepFocus />
      <table className="w-full bg-white rounded-lg overflow-hidden border border-grafite/10 [&_th]:font-semibold">
        <thead className="bg-grafite text-white text-sm"><tr><th className="px-3 py-2 text-left">Peça</th><th className="w-28">Qtd.</th><th className="w-44">Custo unitário</th><th className="w-36 text-right px-3">Total</th><th className="w-12" /></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.product.id} className="border-t border-grafite/10"><td className="px-3 py-2"><b>{l.product.name}</b><div className="text-sm text-cinza">em estoque: {l.product.stock}</div></td>
              <td><Input className="text-center" inputMode="numeric" value={l.qty} onChange={(e) => upd(l.product.id, { qty: Number(e.target.value.replace(/\D/g, '')) || 1 })} /></td>
              <td><MoneyInput value={l.cost} onChange={(c) => upd(l.product.id, { cost: c })} /></td>
              <td className="text-right px-3 font-bold">{formatBRL(l.qty * l.cost)}</td>
              <td><button className="p-2 text-vermelho" aria-label="Remover" onClick={() => setLines((ls) => ls.filter((x) => x.product.id !== l.product.id))}><Trash2 size={22} /></button></td></tr>
          ))}
          {!lines.length && <tr><td colSpan={5} className="text-center text-cinza py-8">Nenhuma peça adicionada.</td></tr>}
        </tbody>
      </table>
      </div>
      </Card>
      <Card title="3. Pagamento">
      <div className="grid grid-cols-4 gap-4 items-end">
        <div><div className="text-sm text-cinza font-semibold">Total da compra</div><div className="text-3xl font-bold">{formatBRL(total)}</div></div>
        <Field label="Forma de pagamento"><Select value={method} onChange={(e) => setMethod(e.target.value as typeof method)}><option value="pix">PIX</option><option value="dinheiro">Dinheiro</option><option value="debito">Débito</option><option value="credito">Crédito</option></Select></Field>
        <Field label="Valor pago agora"><MoneyInput value={paidNow} onChange={setPaid} /></Field>
        <Field label="Vencimento do restante"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} disabled={pending <= 0} /></Field>
      </div>
      {pending > 0 && <div className="mt-4"><Notice tone="warn">Ficarão {formatBRL(pending)} em contas a pagar{!supplierId && !due ? ' — informe o fornecedor ou o vencimento' : ''}.</Notice></div>}
      </Card>
      <Button variant="ok" className="!min-h-[64px] text-xl px-10" disabled={!valid || !person} onClick={async () => {
        const r = await run(() => call('purchases:create', {
          personId: person!.id, supplierId: supplierId || null, invoiceNumber: invoice || null, paymentMethod: paidNow > 0 ? method : undefined, paidCents: paidNow, dueDate: due || null,
          items: lines.map((l) => ({ productId: l.product.id, quantity: l.qty, unitCostCents: l.cost }))
        }), 'Entrada registrada. Estoque e custo médio atualizados.')
        if (r) { setLines([]); setPaid(null); setInvoice(''); setDue(''); refreshCash(); picker.current?.focus() }
      }}>Concluir entrada</Button>
    </div>
  )
}
