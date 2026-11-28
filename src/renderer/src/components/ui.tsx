import React, { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '../lib/utils'
import { formatBRL, parseBRL } from '@shared/money'

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'dark' | 'ok' | 'ghost' | 'danger' }
export function Button({ variant = 'dark', className, ...p }: BtnProps) {
  const v = {
    primary: 'bg-vermelho text-white hover:bg-red-800',
    dark: 'bg-grafite text-white hover:bg-black',
    ok: 'bg-ok text-white hover:bg-green-800',
    danger: 'bg-white text-vermelho border-2 border-vermelho hover:bg-red-50',
    ghost: 'bg-white text-grafite border-2 border-grafite/30 hover:bg-gelo'
  }[variant]
  return <button {...p} className={cn('min-h-[52px] px-5 rounded-lg font-semibold text-lg transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2', v, className)} />
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} {...p} className={cn('w-full min-h-[52px] px-4 rounded-lg border-2 border-grafite/30 bg-white focus:border-vermelho', className)} />
))
Input.displayName = 'Input'

export function Select({ className, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cn('w-full min-h-[52px] px-3 rounded-lg border-2 border-grafite/30 bg-white', className)} />
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="block text-sm font-semibold mb-1 text-grafite">{label}</span>
      {children}
      {hint && <span className="block text-xs text-cinza mt-1">{hint}</span>}
    </label>
  )
}

/** Campo de valor em reais; entrega centavos inteiros. */
export function MoneyInput({ value, onChange, onBlur, ...p }: { value: number; onChange: (c: number) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value ? (value / 100).toFixed(2).replace('.', ',') : '')
  const last = useRef(value)
  useEffect(() => {
    if (value !== last.current) { last.current = value; setText(value ? (value / 100).toFixed(2).replace('.', ',') : '') }
  }, [value])
  return (
    <Input
      {...p} inputMode="decimal" value={text} placeholder="0,00"
      onChange={(e) => { setText(e.target.value); const c = parseBRL(e.target.value); const v = c ?? 0; last.current = v; onChange(v) }}
      onBlur={(e) => { setText(last.current ? (last.current / 100).toFixed(2).replace('.', ',') : ''); onBlur?.(e) }}
    />
  )
}

export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-40 bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className={cn('bg-gelo rounded-xl w-full max-h-[94vh] flex flex-col', wide ? 'max-w-5xl' : 'max-w-xl')}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-grafite/15">
          <h2 className="text-2xl font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="p-2 rounded hover:bg-grafite/10"><X size={28} /></button>
        </div>
        <div className="p-6 overflow-auto flex-1">{children}</div>
        {footer && <div className="px-6 py-4 border-t border-grafite/15 flex gap-3 justify-end">{footer}</div>}
      </div>
    </div>
  )
}

/** Número de destaque. `featured` = o número principal da tela (maior, com borda forte). */
export function Stat({ label, value, tone, featured }: { label: string; value: string; tone?: 'ok' | 'bad' | 'warn'; featured?: boolean }) {
  return (
    <div className={cn('bg-white rounded-xl p-4', featured ? 'border-2 border-grafite' : 'border border-grafite/10')}>
      <div className={cn('font-semibold text-cinza', featured ? 'text-base' : 'text-sm')}>{label}</div>
      <div className={cn('font-bold mt-1 tabular-nums', featured ? 'text-4xl' : 'text-3xl', tone === 'ok' && 'text-ok', tone === 'bad' && 'text-vermelho', tone === 'warn' && 'text-amber-700')}>{value}</div>
    </div>
  )
}

export const Money = ({ cents, className }: { cents: number; className?: string }) => <span className={className}>{formatBRL(cents)}</span>

export function Notice({ tone = 'warn', children }: { tone?: 'warn' | 'bad' | 'ok'; children: React.ReactNode }) {
  const c = { warn: 'bg-amber-100 text-amber-900 border-amber-400', bad: 'bg-red-100 text-red-900 border-red-400', ok: 'bg-green-100 text-green-900 border-green-500' }[tone]
  return <div className={cn('rounded-lg border-2 px-4 py-3 font-semibold', c)} role="status">{children}</div>
}

export function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <table className="w-full text-left bg-white rounded-lg overflow-hidden border border-grafite/10">
      <thead className="bg-grafite text-white text-sm"><tr>{head.map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
      <tbody className="[&>tr]:border-t [&>tr]:border-grafite/10 [&>tr>td]:px-3 [&>tr>td]:py-2">{children}</tbody>
    </table>
  )
}

/** Abas grandes. Setas ←/→ trocam de aba (padrão ARIA de tabs). */
export function Tabs<K extends string>({ tabs, value, onChange, label }: { tabs: ReadonlyArray<readonly [K, string]>; value: K; onChange: (k: K) => void; label: string }) {
  const move = (dir: 1 | -1) => {
    const i = tabs.findIndex(([k]) => k === value)
    const next = tabs[(i + dir + tabs.length) % tabs.length][0]
    onChange(next)
    requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus())
  }
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-2 border-b-2 border-grafite/10 pb-3"
      onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); move(1) } if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1) } }}>
      {tabs.map(([k, l]) => (
        <button key={k} id={`tab-${k}`} role="tab" aria-selected={value === k} tabIndex={value === k ? 0 : -1} onClick={() => onChange(k)}
          className={cn('px-5 min-h-[52px] rounded-lg font-semibold text-lg', value === k ? 'bg-grafite text-white' : 'bg-white text-grafite border-2 border-grafite/20 hover:bg-gelo')}>{l}</button>
      ))}
    </div>
  )
}

/** Cabeçalho padrão de tela: ícone, título igual ao do menu, uma frase do que a tela faz e as ações à direita. */
export function PageHeader({ icon: Icon, title, description, actions }: { icon?: React.ElementType; title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-4 mb-1">
      <div className="flex items-start gap-3 min-w-0 flex-1">
        {Icon && <Icon size={34} className="mt-1 shrink-0 text-vermelho" aria-hidden />}
        <div className="min-w-0">
          <h1 className="text-3xl font-bold leading-tight">{title}</h1>
          {description && <p className="text-lg text-cinza mt-1">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-3 [&>button]:whitespace-nowrap">{actions}</div>}
    </div>
  )
}

/** Bloco branco de conteúdo, com título opcional. */
export function Card({ title, children, className, aside }: { title?: string; children: React.ReactNode; className?: string; aside?: React.ReactNode }) {
  return (
    <section className={cn('bg-white rounded-xl border border-grafite/10 p-5', className)}>
      {(title || aside) && <div className="flex items-center gap-3 mb-4">{title && <h2 className="text-xl font-bold">{title}</h2>}{aside && <div className="ml-auto">{aside}</div>}</div>}
      {children}
    </section>
  )
}
