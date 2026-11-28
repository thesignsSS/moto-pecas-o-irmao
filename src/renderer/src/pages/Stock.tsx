import { useCallback, useEffect, useState } from 'react'
import { ClipboardCheck, Boxes } from 'lucide-react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Input, Field, Modal, Notice, Select, Stat, Table, PageHeader } from '../components/ui'
import type { ProductRow } from '../components/ProductPicker'
import { formatBRL, formatDateTimeBR } from '@shared/money'

const TYPE_LABEL: Record<string, string> = { inventario_inicial: 'Inventário inicial', compra: 'Compra', venda: 'Venda', consumo_servico: 'Consumo em serviço', devolucao: 'Devolução', perda: 'Perda', avaria: 'Avaria', ajuste: 'Ajuste', cancelamento: 'Cancelamento' }

export function StockPage() {
  const { person } = useApp()
  const [q, setQ] = useState(''); const [rows, setRows] = useState<ProductRow[]>([])
  const [sum, setSum] = useState<{ costValueCents: number; saleValueCents: number; lowStockCount: number } | null>(null)
  const [adj, setAdj] = useState<ProductRow | null>(null); const [hist, setHist] = useState<ProductRow | null>(null); const [count, setCount] = useState(false)
  const [top, setTop] = useState<Array<{ id: string; name: string; sold: number }>>([]); const [idle, setIdle] = useState<Array<{ id: string; name: string }>>([])
  const load = useCallback(() => {
    void call<ProductRow[]>('products:search', { query: q, limit: 200 }).then(setRows)
    void call('stock:summary').then(setSum)
    const now = new Date(), from = new Date(now.getTime() - 30 * 86400000)
    void call('stock:top', { from: from.toISOString(), to: new Date(now.getTime() + 86400000).toISOString() }).then(setTop)
    void call('stock:idle', { since: from.toISOString() }).then(setIdle)
  }, [q])
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t) }, [load])
  return (
    <div className="space-y-4">
      <PageHeader icon={Boxes} title="Estoque" description="Quanto tem de cada peça, histórico de entradas e saídas, ajustes e conferência."
        actions={<Button variant="dark" onClick={() => setCount(true)}><ClipboardCheck size={20} aria-hidden />Conferência física</Button>} />
      <Input className="!min-h-[56px] text-xl" placeholder="Buscar peça" aria-label="Buscar peça" value={q} onChange={(e) => setQ(e.target.value)} />
      {sum && <div className="grid grid-cols-3 gap-3">
        <Stat label="Valor do estoque (a custo)" value={formatBRL(sum.costValueCents)} /><Stat label="Valor potencial de venda" value={formatBRL(sum.saleValueCents)} />
        <Stat label="Produtos com estoque baixo" value={String(sum.lowStockCount)} tone={sum.lowStockCount ? 'bad' : 'ok'} /></div>}
      <Table head={['Peça', 'Local', 'Estoque', 'Mínimo', 'Custo médio', '']}>
        {rows.map((p) => (
          <tr key={p.id}><td><b>{p.name}</b><div className="text-sm text-cinza">{p.sku}</div></td><td>{p.location ?? '—'}</td>
            <td className={p.min_stock > 0 && p.stock <= p.min_stock ? 'text-vermelho font-bold' : 'font-bold'}>{p.stock}</td><td>{p.min_stock}</td><td>{formatBRL(p.avg_cost_cents)}</td>
            <td className="flex gap-2"><Button variant="ghost" className="!min-h-[40px]" onClick={() => setHist(p)}>Histórico</Button><Button variant="ghost" className="!min-h-[40px]" onClick={() => setAdj(p)}>Ajustar</Button></td></tr>
        ))}
      </Table>
      <div className="grid grid-cols-2 gap-4">
        <div><h2 className="font-bold text-xl mb-2">Mais vendidas (30 dias)</h2><Table head={['Peça', 'Saída']}>{top.map((t) => <tr key={t.id}><td>{t.name}</td><td>{t.sold}</td></tr>)}{!top.length && <tr><td colSpan={2} className="text-cinza">Sem vendas no período.</td></tr>}</Table></div>
        <div><h2 className="font-bold text-xl mb-2">Sem saída há 30 dias</h2><Table head={['Peça']}>{idle.slice(0, 15).map((t) => <tr key={t.id}><td>{t.name}</td></tr>)}{!idle.length && <tr><td className="text-cinza">Nenhuma.</td></tr>}</Table></div>
      </div>
      {adj && person && <Adjust product={adj} onClose={() => setAdj(null)} onDone={() => { setAdj(null); load() }} />}
      {hist && <History product={hist} onClose={() => setHist(null)} />}
      {count && person && <Count products={rows} onClose={() => setCount(false)} onDone={() => { setCount(false); load() }} />}
    </div>
  )
}

function Adjust({ product, onClose, onDone }: { product: ProductRow; onClose: () => void; onDone: () => void }) {
  const { run, person } = useApp()
  const [type, setType] = useState('ajuste'); const [qty, setQty] = useState('1'); const [note, setNote] = useState('')
  const [sign, setSign] = useState<1 | -1>(1)
  const n = Number(qty) || 0
  const signed = type === 'ajuste' ? sign * n : n
  return (
    <Modal title={`Ajustar: ${product.name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button>
      <Button variant="ok" disabled={n <= 0 || (type === 'ajuste' && !note.trim())} onClick={async () => {
        const r = await run(() => call('stock:manual', { productId: product.id, type, quantity: signed, note: note || null, personId: person!.id }), 'Movimentação registrada')
        if (r) onDone()
      }}>Registrar</Button></>}>
      <Notice tone="warn">Estoque atual: <b>{product.stock}</b>. Todo ajuste fica registrado no histórico e na auditoria.</Notice>
      <div className="grid gap-3 mt-4">
        <Field label="Tipo"><Select value={type} onChange={(e) => setType(e.target.value)}><option value="ajuste">Ajuste de inventário</option><option value="inventario_inicial">Inventário inicial (entrada)</option><option value="perda">Perda (saída)</option><option value="avaria">Avaria (saída)</option></Select></Field>
        {type === 'ajuste' && <div className="flex gap-2"><Button variant={sign === 1 ? 'dark' : 'ghost'} onClick={() => setSign(1)}>Aumentar (+)</Button><Button variant={sign === -1 ? 'dark' : 'ghost'} onClick={() => setSign(-1)}>Diminuir (−)</Button></div>}
        <Field label="Quantidade"><Input autoFocus inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label={type === 'ajuste' ? 'Motivo (obrigatório)' : 'Observação (opcional)'}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function History({ product, onClose }: { product: ProductRow; onClose: () => void }) {
  const [rows, setRows] = useState<any[]>([])
  useEffect(() => { void call('stock:history', { productId: product.id }).then(setRows) }, [product.id])
  return (
    <Modal wide title={`Histórico: ${product.name}`} onClose={onClose}>
      <Table head={['Data', 'Tipo', 'Qtd.', 'Custo un.', 'Responsável', 'Observação']}>
        {rows.map((r) => <tr key={r.id}><td>{formatDateTimeBR(r.occurred_at)}</td><td>{TYPE_LABEL[r.type] ?? r.type}</td><td className={r.quantity < 0 ? 'text-vermelho font-bold' : 'text-ok font-bold'}>{r.quantity > 0 ? '+' : ''}{r.quantity}</td><td>{formatBRL(r.unit_cost_cents)}</td><td>{r.person_name ?? '—'}</td><td>{r.note ?? ''}</td></tr>)}
      </Table>
    </Modal>
  )
}

function Count({ products, onClose, onDone }: { products: ProductRow[]; onClose: () => void; onDone: () => void }) {
  const { run, person } = useApp()
  const [vals, setVals] = useState<Record<string, string>>({})
  const filled = products.filter((p) => vals[p.id] !== undefined && vals[p.id] !== '')
  const diffs = filled.filter((p) => Number(vals[p.id]) !== p.stock)
  return (
    <Modal wide title="Conferência física do estoque" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button>
      <Button variant="ok" disabled={!filled.length} onClick={async () => {
        const r = await run(() => call<{ divergences: unknown[] }>('stock:count', { personId: person!.id, items: filled.map((p) => ({ productId: p.id, countedQty: Number(vals[p.id]) })) }))
        if (r) { onDone() }
      }}>Registrar contagem ({filled.length} item(ns), {diffs.length} divergência(s))</Button></>}>
      <p className="mb-3">Digite a quantidade contada de cada peça. Deixe em branco o que não foi contado. Divergências viram ajustes registrados.</p>
      <Table head={['Peça', 'Sistema', 'Contado', 'Diferença']}>
        {products.map((p) => { const v = vals[p.id]; const d = v === undefined || v === '' ? null : Number(v) - p.stock
          return <tr key={p.id}><td>{p.name}</td><td>{p.stock}</td><td className="w-36"><Input inputMode="numeric" value={v ?? ''} onChange={(e) => setVals({ ...vals, [p.id]: e.target.value.replace(/\D/g, '') })} /></td>
            <td className={d ? 'font-bold text-vermelho' : ''}>{d === null ? '' : d > 0 ? `+${d}` : d}</td></tr> })}
      </Table>
    </Modal>
  )
}
