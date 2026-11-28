import { useEffect, useState } from 'react'
import { ScanBarcode, Wrench, PackagePlus, Wallet, Boxes, Calculator } from 'lucide-react'
import { call } from '../lib/api'
import { useApp, type Page } from '../lib/app-context'
import { Stat } from '../components/ui'
import { formatBRL } from '@shared/money'
import { cn } from '../lib/utils'

type Dash = { partsSalesCents: number; serviceReceiptsCents: number; expensesCents: number; expectedCashCents: number | null; cashOpen: boolean; servicesInProgress: number; lowStock: Array<{ id: string; name: string; stock: number; min_stock: number }> }

export function HomePage() {
  const { go, cashOpen } = useApp()
  const [d, setD] = useState<Dash | null>(null)
  useEffect(() => { void call<Dash>('dashboard:today').then(setD) }, [cashOpen])

  const later = (ev: string) => setTimeout(() => window.dispatchEvent(new CustomEvent(ev)), 50)
  const big: Array<{ label: string; hint: string; key?: string; icon: React.ElementType; tone: 'primary' | 'dark' | 'warn'; onClick: () => void }> = [
    { label: 'Nova venda', hint: 'Ler o código e receber', key: 'F2', icon: ScanBarcode, tone: 'primary', onClick: () => go('pdv') },
    { label: 'Novo serviço', hint: 'Abrir ordem de serviço', key: 'F3', icon: Wrench, tone: 'dark', onClick: () => { go('servicos'); later('mpoi:new-service') } },
    { label: 'Entrada de peças', hint: 'Mercadoria que chegou', key: 'F4', icon: PackagePlus, tone: 'dark', onClick: () => go('entrada') },
    { label: 'Despesa', hint: 'Aluguel, energia, compras', key: 'F5', icon: Wallet, tone: 'dark', onClick: () => { go('caixa'); later('mpoi:expense') } },
    { label: 'Consultar estoque', hint: 'Quanto tem de cada peça', icon: Boxes, tone: 'dark', onClick: () => go('estoque') },
    cashOpen === false
      ? { label: 'Abrir caixa', hint: 'O caixa está fechado', key: 'F6', icon: Calculator, tone: 'warn', onClick: () => go('caixa') }
      : { label: 'Fechar caixa', hint: 'Contar o dinheiro do dia', key: 'F6', icon: Calculator, tone: 'dark', onClick: () => go('caixa') }
  ]
  return (
    <div className="max-w-6xl space-y-6">
      <h1 className="text-3xl font-bold">O que você quer fazer?</h1>
      <div className="grid grid-cols-2 xl:grid-cols-3 gap-4">
        {big.map((b) => (
          <button key={b.label} onClick={b.onClick}
            className={cn('rounded-xl min-h-[140px] px-5 py-4 flex items-center gap-4 text-left',
              b.tone === 'primary' && 'bg-vermelho text-white hover:bg-red-800',
              b.tone === 'dark' && 'bg-grafite text-white hover:bg-black',
              b.tone === 'warn' && 'bg-amber-400 text-black hover:bg-amber-300')}>
            <b.icon size={44} className="shrink-0" aria-hidden />
            <span className="flex-1">
              <span className="block text-2xl font-bold leading-tight">{b.label}</span>
              <span className="block text-base opacity-80 mt-1">{b.hint}</span>
            </span>
            {b.key && <kbd className="self-start text-sm font-sans font-semibold rounded border border-current px-1.5 leading-6 opacity-80">{b.key}</kbd>}
          </button>
        ))}
      </div>
      {d && (
        <>
          <h2 className="text-2xl font-bold pt-2">Hoje</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Vendas de peças" value={formatBRL(d.partsSalesCents)} />
            <Stat label="Recebimentos de serviços" value={formatBRL(d.serviceReceiptsCents)} />
            <Stat label="Despesas" value={formatBRL(d.expensesCents)} tone={d.expensesCents ? 'bad' : undefined} />
            <Stat label="Dinheiro esperado no caixa" value={d.expectedCashCents === null ? 'Caixa fechado' : formatBRL(d.expectedCashCents)} tone={d.expectedCashCents === null ? 'warn' : 'ok'} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Serviços em andamento" value={String(d.servicesInProgress)} />
            <div className="bg-white rounded-lg p-4 border border-grafite/10">
              <div className="text-sm text-cinza font-semibold">Estoque baixo ({d.lowStock.length})</div>
              {d.lowStock.length === 0 ? <div className="text-ok font-bold mt-1">Tudo em dia</div> : (
                <ul className="mt-1 text-base">{d.lowStock.slice(0, 5).map((p) => <li key={p.id}>{p.name} — <b className="text-vermelho">{p.stock}</b> (mín. {p.min_stock})</li>)}</ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
