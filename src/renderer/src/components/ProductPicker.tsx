import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { call } from '../lib/api'
import { Input } from './ui'
import { formatBRL } from '@shared/money'

export type ProductRow = { id: string; name: string; sku: string; barcode: string | null; price_cents: number; avg_cost_cents: number; stock: number; min_stock: number; location: string | null; brand: string | null; category: string | null; active: number }
export type PickerHandle = { focus: () => void }

/**
 * Campo único de leitura: leitor USB (digita código + Enter) ou pesquisa manual por nome/SKU.
 * - Enter com código exato → onPick; nome com 1 resultado → onPick; vários → lista; nenhum → onUnknown.
 */
export const ProductPicker = forwardRef<PickerHandle, { onPick: (p: ProductRow) => void; onUnknown?: (code: string) => void; autoFocus?: boolean; placeholder?: string; keepFocus?: boolean }>(
  ({ onPick, onUnknown, autoFocus = true, placeholder = 'Leia o código de barras ou digite o nome da peça', keepFocus }, ref) => {
    const input = useRef<HTMLInputElement>(null)
    const [text, setText] = useState('')
    const [list, setList] = useState<ProductRow[]>([])
    const [hi, setHi] = useState(0)
    useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }))

    useEffect(() => {
      const q = text.trim()
      if (q.length < 2) { setList([]); return }
      const t = setTimeout(() => { void call<ProductRow[]>('products:search', { query: q, limit: 8 }).then((r) => { setList(r); setHi(0) }).catch(() => setList([])) }, 120)
      return () => clearTimeout(t)
    }, [text])

    const pick = (p: ProductRow) => { setText(''); setList([]); onPick(p); input.current?.focus() }

    const submit = async () => {
      const q = text.trim(); if (!q) return
      setText(''); setList([]) // limpa já: leituras seguidas do leitor não podem se perder
      const exact = await call<ProductRow | null>('products:findByCode', { code: q })
      if (exact) return pick(exact)
      const res = await call<ProductRow[]>('products:search', { query: q, limit: 8 })
      if (res.length === 1) return pick(res[0])
      if (res.length > 1) { setText(q); setList(res); return }
      onUnknown?.(q)
    }

    return (
      <div className="relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-cinza" size={24} />
        <Input
          ref={input} autoFocus={autoFocus} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="Ler código ou pesquisar produto"
          className="!pl-14 !min-h-[60px] text-xl" autoComplete="off"
          onBlur={() => { if (keepFocus) setTimeout(() => { if (document.activeElement === document.body) input.current?.focus() }, 50) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
            else if (e.key === 'Enter') { e.preventDefault(); if (list.length > 1 && list[hi] && !/^\d{6,}$/.test(text.trim())) pick(list[hi]); else void submit() }
            else if (e.key === 'Escape') { setText(''); setList([]) }
          }}
        />
        {list.length > 0 && (
          <ul className="absolute z-20 left-0 right-0 mt-1 bg-white border-2 border-grafite/30 rounded-lg shadow-lg overflow-hidden" role="listbox">
            {list.map((p, i) => (
              <li key={p.id} role="option" aria-selected={i === hi}>
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={`w-full text-left px-4 py-3 flex justify-between gap-4 ${i === hi ? 'bg-red-50' : ''} hover:bg-red-50`}>
                  <span><b>{p.name}</b> <span className="text-cinza text-sm">{p.sku}{p.brand ? ` · ${p.brand}` : ''}</span></span>
                  <span className="whitespace-nowrap"><b>{formatBRL(p.price_cents)}</b> <span className={p.stock <= 0 ? 'text-vermelho font-bold' : 'text-cinza'}>· {p.stock} em estoque</span></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  })
ProductPicker.displayName = 'ProductPicker'
