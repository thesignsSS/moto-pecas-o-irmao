import { useState } from 'react'
import { Trash2, Printer, FileDown } from 'lucide-react'
import JsBarcode from 'jsbarcode'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Field, Input, Modal, Notice, Select } from './ui'
import { ProductPicker, type ProductRow } from './ProductPicker'
import { identifyBarcode } from '../../../domain/barcode'
import { buildLabelsHtml, LABEL_SIZES, type Label, type LabelSize } from '@shared/labels'

/** Gera o SVG do código de barras no formato certo para o tipo do código (EAN-13/8, UPC-A ou Code 128). */
export function barcodeSvg(code: string): string {
  const kind = identifyBarcode(code)
  if (kind === 'INVALIDO') throw new Error(`Código "${code}" não pode virar código de barras`)
  const format = { 'EAN-13': 'EAN13', 'EAN-8': 'EAN8', 'UPC-A': 'UPC', 'CODE-128': 'CODE128' }[kind]
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  JsBarcode(svg, code, { format, displayValue: true, fontSize: 14, margin: 0, height: 60, width: 2, background: '#ffffff' })
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  return svg.outerHTML
}

type Item = { product: ProductRow; copies: number }
export function LabelModal({ initial, onClose }: { initial?: ProductRow[]; onClose: () => void }) {
  const { run, person } = useApp()
  const [items, setItems] = useState<Item[]>((initial ?? []).map((p) => ({ product: p, copies: 1 })))
  const [size, setSize] = useState<LabelSize>('50x30')
  const add = (p: ProductRow) => setItems((l) => l.find((x) => x.product.id === p.id) ? l : [...l, { product: p, copies: Math.max(1, p.stock) }])
  const total = items.reduce((s, i) => s + i.copies, 0)

  const build = async (): Promise<string | null> => {
    if (!person) return null
    const labels: Label[] = []
    for (const it of items) {
      let code = it.product.barcode
      if (!code) code = (await call<string>('products:generateBarcode', { productId: it.product.id, personId: person.id })) // código interno EAN-13
      const svg = barcodeSvg(code)
      for (let i = 0; i < it.copies; i++) labels.push({ name: it.product.name, priceCents: it.product.price_cents, code, svg })
    }
    return buildLabelsHtml(labels, size)
  }
  const send = async (mode: 'print' | 'pdf') => {
    const r = await run(async () => { const html = await build(); return html ? call<string | null>('app:printLabels', { html, mode }) : null })
    if (r === 'printed') onClose()
    else if (r) { await run(async () => r, `PDF salvo em ${r}`); onClose() }
  }
  return (
    <Modal wide title="Imprimir etiquetas de código de barras" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Fechar</Button><Button variant="ghost" disabled={!items.length} onClick={() => send('pdf')}><FileDown size={22} />Salvar PDF</Button><Button variant="ok" disabled={!items.length} onClick={() => send('print')}><Printer size={22} />Imprimir {total} etiqueta{total === 1 ? '' : 's'}</Button></>}>
      <div className="space-y-4">
        <ProductPicker autoFocus={false} placeholder="Leia ou pesquise a peça para etiquetar" onPick={add} />
        <Field label="Tamanho do papel"><Select value={size} onChange={(e) => setSize(e.target.value as LabelSize)}>{Object.entries(LABEL_SIZES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        {items.some((i) => !i.product.barcode) && <Notice tone="warn">Peças sem código de barras recebem um código interno da loja ao imprimir. Depois, cole a etiqueta na peça.</Notice>}
        <table className="w-full bg-white rounded-lg overflow-hidden border border-grafite/10">
          <thead className="bg-grafite text-white text-sm"><tr><th className="px-3 py-2 text-left">Peça</th><th className="text-left">Código</th><th className="w-32">Quantas?</th><th className="w-12" /></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.product.id} className="border-t border-grafite/10"><td className="px-3 py-2 font-bold">{i.product.name}</td><td>{i.product.barcode ?? <span className="text-cinza">será gerado</span>}</td>
                <td><Input aria-label={`Quantidade de etiquetas de ${i.product.name}`} className="text-center !min-h-[44px]" inputMode="numeric" value={i.copies} onChange={(e) => setItems(items.map((x) => x.product.id === i.product.id ? { ...x, copies: Math.min(500, Number(e.target.value.replace(/\D/g, '')) || 1) } : x))} /></td>
                <td><button className="p-2 text-vermelho" aria-label="Remover" onClick={() => setItems(items.filter((x) => x.product.id !== i.product.id))}><Trash2 size={22} /></button></td></tr>
            ))}
            {!items.length && <tr><td colSpan={4} className="text-center text-cinza py-6">Nenhuma peça escolhida.</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
