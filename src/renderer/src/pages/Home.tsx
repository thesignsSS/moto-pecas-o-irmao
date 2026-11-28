import { useEffect, useState } from 'react'
import { ScanBarcode, Wrench, PackagePlus, Wallet, Boxes, Calculator } from 'lucide-react'
import { call } from '../lib/api'
import { useApp, type Page } from '../lib/app-context'
import { Stat, Notice, Button } from '../components/ui'
import { formatBRL } from '@shared/money'
import { cn } from '../lib/utils'

type Dash = { partsSalesCents: number; serviceReceiptsCents: number; expensesCents: number; expectedCashCents: number | null; cashOpen: boolean; servicesInProgress: number; lowStock: Array<{ id: string; name: string; stock: number; min_stock: number }> }

export function HomePage() {
  const { go, cashOpen } = useApp()
  const [d, setD] = useState<Dash | null>(null)
  useEffect(() => { void call<Dash>('dashboard:today').then(setD) }, [cashOpen])

  const big: Array<{ page: Page; label: string; key: string; icon: React.ElementType; primary?: boolean; action?: () => void }> = [
    { page: 'pdv', label: 'NOVA VENDA', key: 'F2', icon: ScanBarcode, primary: true },
    { page: 'servicos', label: 'NOVO SERVIÇO', key: 'F3', icon: Wrench },
    { page: 'entrada', label: 'ENTRADA DE PEÇAS', key: 'F4', icon: PackagePlus },
    { page: 'caixa', label: 'DESPESA', key: 'F5', icon: Wallet, action: () => { go('caixa'); setTimeout(() => window.dispatchEvent(new CustomEvent('mpoi:expense')), 50) } }
  ]
  return (
    <div className="max-w-5xl space-y-5">
      {d && !d.cashOpen && <Notice tone="warn">O caixa está fechado. <button className="underline" onClick={() => go('caixa')}>Abrir caixa</button></Notice>}
      <div className="grid grid-cols-2 gap-4">
        {big.map((b) => (
          <button key={b.label} onClick={b.action ?? (() => go(b.page))}
            className={cn('rounded-xl min-h-[130px] flex flex-col items-center justify-center gap-2 text-white font-bold text-xl', b.primary ? 'bg-vermelho hover:bg-red-800' : 'bg-grafite hover:bg-black')}>
            <b.icon size={34} />{b.label}<span className="text-sm font-normal opacity-70">{b.key}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Button variant="ghost" onClick={() => go('estoque')}><Boxes size={22} />Consultar estoque</Button>
        <Button variant="ghost" onClick={() => go('caixa')}><Calculator size={22} />Caixa</Button>
      </div>
      {d && (
        <>
          <h2 className="text-xl font-bold pt-2">Hoje</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Vendas de peças" value={formatBRL(d.partsSalesCents)} />
            <Stat label="Recebimentos de serviços" value={formatBRL(d.serviceReceiptsCents)} />
            <Stat label="Despesas" value={formatBRL(d.expensesCents)} tone={d.expensesCents ? 'bad' : undefined} />
            <Stat label="Dinheiro esperado no caixa" value={d.expectedCashCents === null ? 'Caixa fechado' : formatBRL(d.expectedCashCents)} tone="ok" />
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
