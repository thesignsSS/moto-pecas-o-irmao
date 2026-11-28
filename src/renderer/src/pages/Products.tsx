import { useCallback, useEffect, useState } from 'react'
import { Plus, Upload, Barcode, Pencil, Printer, Package } from 'lucide-react'
import { LabelModal } from '../components/LabelModal'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Input, Field, Modal, MoneyInput, Notice, Table, PageHeader } from '../components/ui'
import type { ProductRow } from '../components/ProductPicker'
import { formatBRL } from '@shared/money'

export function ProductsPage() {
  const { run, person } = useApp()
  const [q, setQ] = useState(''); const [rows, setRows] = useState<ProductRow[]>([])
  const [edit, setEdit] = useState<ProductRow | 'new' | null>(null); const [csv, setCsv] = useState(false); const [labels, setLabels] = useState<ProductRow[] | null>(null)
  const load = useCallback(() => { void call<ProductRow[]>('products:search', { query: q, limit: 100, includeInactive: true }).then(setRows) }, [q])
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t) }, [load])
  return (
    <div className="space-y-4">
      <PageHeader icon={Package} title="Produtos" description="Cadastro das peças: nome, preço, código de barras e etiquetas."
        actions={<>
          <Button variant="ghost" onClick={() => setCsv(true)}><Upload size={20} aria-hidden />Importar planilha</Button>
          <Button variant="ghost" onClick={() => setLabels([])}><Printer size={20} aria-hidden />Etiquetas</Button>
          <Button variant="primary" onClick={() => setEdit('new')}><Plus size={20} aria-hidden />Novo produto</Button>
        </>} />
      <Input className="!min-h-[56px] text-xl" placeholder="Buscar por nome, código ou código de barras" aria-label="Buscar produto" value={q} onChange={(e) => setQ(e.target.value)} />
      <Table head={['Produto', 'Código', 'Código de barras', 'Preço', 'Custo médio', 'Estoque', '']}>
        {rows.map((p) => (
          <tr key={p.id} className={p.active ? '' : 'opacity-50'}>
            <td><b>{p.name}</b><div className="text-sm text-cinza">{p.category ?? ''} {p.brand ? `· ${p.brand}` : ''} {p.active ? '' : '· INATIVO'}</div></td>
            <td>{p.sku}</td><td>{p.barcode ?? <span className="text-cinza">—</span>}</td>
            <td>{formatBRL(p.price_cents)}</td><td>{formatBRL(p.avg_cost_cents)}</td>
            <td className={p.stock <= p.min_stock && p.min_stock > 0 ? 'text-vermelho font-bold' : ''}>{p.stock}</td>
            <td className="whitespace-nowrap"><Button variant="ghost" className="!min-h-[40px] mr-2" onClick={() => setEdit(p)}><Pencil size={18} />Editar</Button><Button variant="ghost" className="!min-h-[40px]" aria-label={`Etiqueta de ${p.name}`} onClick={() => setLabels([p])}><Printer size={18} /></Button></td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={7} className="text-center text-cinza py-8">Nenhum produto. Cadastre o primeiro ou importe um CSV.</td></tr>}
      </Table>
      {edit && person && <ProductForm product={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
      {labels && person && <LabelModal initial={labels} onClose={() => { setLabels(null); load() }} />}
      {csv && person && <CsvImport onClose={() => { setCsv(false); load() }} />}
    </div>
  )
}

function ProductForm({ product, onClose, onSaved }: { product: ProductRow | null; onClose: () => void; onSaved: () => void }) {
  const { run, person } = useApp()
  const [f, setF] = useState({
    name: product?.name ?? '', sku: product?.sku ?? '', barcode: product?.barcode ?? '', category: product?.category ?? '', brand: product?.brand ?? '',
    compatibleModels: (product as any)?.compatible_models ?? '', cost: product?.avg_cost_cents ?? 0, price: product?.price_cents ?? 0,
    minStock: String(product?.min_stock ?? 0), location: product?.location ?? '', active: product ? !!product.active : true
  })
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  const payload = () => ({
    name: f.name, sku: f.sku || null, barcode: f.barcode || null, category: f.category || null, brand: f.brand || null, compatibleModels: f.compatibleModels || null,
    costCents: f.cost, priceCents: f.price, minStock: Number(f.minStock) || 0, location: f.location || null, active: f.active
  })
  return (
    <Modal wide title={product ? 'Editar produto' : 'Novo produto'} onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancelar</Button>
      <Button variant="ok" disabled={!f.name.trim()} onClick={async () => {
        const r = product ? await run(() => call('products:update', { id: product.id, product: payload(), personId: person!.id }), 'Produto atualizado')
          : await run(() => call('products:create', { product: payload(), personId: person!.id }), 'Produto cadastrado')
        if (r !== undefined) onSaved()
      }}>Salvar</Button>
    </>}>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Nome *" className="col-span-2"><Input autoFocus value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Código interno (SKU)" hint="Deixe em branco para gerar automaticamente"><Input value={f.sku} onChange={(e) => set('sku', e.target.value)} /></Field>
        <Field label="Código de barras" className="col-span-2" hint="Escaneie aqui. Zeros à esquerda são mantidos.">
          <div className="flex gap-2"><Input value={f.barcode} onChange={(e) => set('barcode', e.target.value)} />
            {product && !product.barcode && <Button variant="ghost" onClick={async () => { const c = await run(() => call<string>('products:generateBarcode', { productId: product.id, personId: person!.id }), 'Código gerado'); if (c) set('barcode', c) }}><Barcode size={20} />Gerar</Button>}
          </div></Field>
        <Field label="Localização"><Input value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="Ex.: Prateleira 3" /></Field>
        <Field label="Categoria"><Input value={f.category} onChange={(e) => set('category', e.target.value)} /></Field>
        <Field label="Marca"><Input value={f.brand} onChange={(e) => set('brand', e.target.value)} /></Field>
        <Field label="Estoque mínimo"><Input inputMode="numeric" value={f.minStock} onChange={(e) => set('minStock', e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Preço de venda"><MoneyInput value={f.price} onChange={(c) => set('price', c)} /></Field>
        <Field label="Preço de custo" hint={product ? 'O custo médio muda pelas entradas de mercadoria' : undefined}>{product ? <Input disabled value={formatBRL(f.cost)} /> : <MoneyInput value={f.cost} onChange={(c) => set('cost', c)} />}</Field>
        <Field label="Modelos de moto compatíveis (opcional)" className="col-span-3"><Input value={f.compatibleModels} onChange={(e) => set('compatibleModels', e.target.value)} placeholder="Ex.: CG 160, Fan 160, Titan" /></Field>
        {product && <label className="flex items-center gap-3 col-span-3 text-lg"><input type="checkbox" className="w-6 h-6" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Produto ativo (aparece nas vendas)</label>}
      </div>
      {product && <p className="text-sm text-cinza mt-3">Estoque atual: <b>{product.stock}</b>. Para alterar, use Estoque → Ajustar (fica registrado) ou Entrada de peças.</p>}
    </Modal>
  )
}

type Preview = { rows: Array<{ line: number; ok: boolean; errors: string[]; data?: { name: string; priceCents?: number; costCents?: number; barcode?: string | null; stock?: number } }>; validCount: number; errorCount: number }
function CsvImport({ onClose }: { onClose: () => void }) {
  const { run, person } = useApp()
  const [text, setText] = useState<string | null>(null); const [prev, setPrev] = useState<Preview | null>(null)
  return (
    <Modal wide title="Importar produtos por CSV" onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>Fechar</Button>
      <Button variant="ok" disabled={!prev || prev.validCount === 0} onClick={async () => {
        const r = await run(() => call<{ created: number; skipped: number }>('products:csvCommit', { text, personId: person!.id }))
        if (r) { setPrev(null); setText(null); onClose() }
      }}>Importar {prev?.validCount ?? 0} produto(s)</Button>
    </>}>
      <p className="mb-3">Colunas aceitas (primeira linha): <b>nome</b>; código; código de barras; categoria; marca; custo; preço; mínimo; local; estoque inicial. Separador ; ou ,</p>
      <Button variant="dark" onClick={async () => {
        const t = await run(() => call<string | null>('app:pickCsv'))
        if (t) { setText(t); const p = await run(() => call<Preview>('products:csvPreview', { text: t })); if (p) setPrev(p) }
      }}><Upload size={20} />Escolher arquivo</Button>
      {prev && (
        <div className="mt-4 space-y-3">
          <Notice tone={prev.errorCount ? 'warn' : 'ok'}>{prev.validCount} linha(s) válidas · {prev.errorCount} com erro (serão ignoradas)</Notice>
          <div className="max-h-80 overflow-auto"><Table head={['Linha', 'Produto', 'Venda', 'Estoque', 'Situação']}>
            {prev.rows.map((r) => <tr key={r.line} className={r.ok ? '' : 'bg-red-50'}><td>{r.line}</td><td>{r.data?.name}</td><td>{formatBRL(r.data?.priceCents ?? 0)}</td><td>{r.data?.stock ?? 0}</td><td>{r.ok ? <span className="text-ok font-bold">OK</span> : <span className="text-vermelho">{r.errors.join('; ')}</span>}</td></tr>)}
          </Table></div>
        </div>
      )}
    </Modal>
  )
}
