import React, { useEffect } from 'react'
import { Wrench, ScanBarcode, PackagePlus, Wallet, Boxes, Calculator, BarChart3, Settings as Cog, Home, Package, AlertTriangle } from 'lucide-react'
import { AppProvider, useApp, type Page } from './lib/app-context'
import { Select, Notice } from './components/ui'
import { cn } from './lib/utils'
import { HomePage } from './pages/Home'
import { PdvPage } from './pages/Pdv'
import { ProductsPage } from './pages/Products'
import { PurchasePage } from './pages/Purchase'
import { StockPage } from './pages/Stock'
import { CashPage } from './pages/Cash'
import { ServicesPage } from './pages/Services'
import { ReportsPage } from './pages/Reports'
import { SettingsPage } from './pages/Settings'

const NAV: Array<{ page: Page; label: string; icon: React.ElementType; key?: string }> = [
  { page: 'home', label: 'Início', icon: Home },
  { page: 'pdv', label: 'Nova venda', icon: ScanBarcode, key: 'F2' },
  { page: 'servicos', label: 'Serviços', icon: Wrench, key: 'F3' },
  { page: 'entrada', label: 'Entrada de peças', icon: PackagePlus, key: 'F4' },
  { page: 'produtos', label: 'Produtos', icon: Package },
  { page: 'estoque', label: 'Estoque', icon: Boxes },
  { page: 'caixa', label: 'Caixa', icon: Calculator, key: 'F6' },
  { page: 'relatorios', label: 'Relatórios', icon: BarChart3 },
  { page: 'ajustes', label: 'Ajustes e backup', icon: Cog }
]

function Shell() {
  const { page, go: goRaw, people, person, setPersonId, info, cashOpen, toasts } = useApp()

  const [tick, setTick] = React.useState(0)
  // Clicar de novo em "Nova venda" (ou F2) sempre começa uma venda limpa
  const go = React.useCallback((p: Page) => { if (p === 'pdv') setTick((t) => t + 1); goRaw(p) }, [goRaw])
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const map: Record<string, Page> = { F2: 'pdv', F3: 'servicos', F4: 'entrada', F6: 'caixa' }
      if (map[e.key]) { e.preventDefault(); go(map[e.key]) }
      if (e.key === 'F5') { e.preventDefault(); go('caixa'); window.dispatchEvent(new CustomEvent('mpoi:expense')) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [go])

  return (
    <div className="h-full flex flex-col">
      {info?.demo && <div className="bg-amber-400 text-black text-center font-bold py-1">MODO DEMONSTRAÇÃO — dados fictícios, não são os dados reais da oficina</div>}
      <header className="bg-grafite text-white flex items-center gap-4 px-4 h-16 shrink-0">
        <div className="flex items-center gap-3">
          <div className="bg-vermelho rounded-lg p-2"><Wrench size={26} /></div>
          <div className="leading-tight"><div className="font-bold text-xl tracking-wide">MOTO PEÇAS O IRMÃO</div>
            <div className="text-xs text-cinza">{cashOpen === null ? '' : cashOpen ? 'Caixa aberto' : 'Caixa fechado'}</div></div>
        </div>
        <div className="ml-auto flex items-center gap-2" title="Identificação simples. Não é login nem senha.">
          <span className="text-sm text-cinza hidden lg:block">Responsável (não é senha):</span>
          <Select aria-label="Responsável" className="!min-h-[44px] !w-56 text-black" value={person?.id ?? ''} onChange={(e) => setPersonId(e.target.value)}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </div>
      </header>
      <div className="flex flex-1 min-h-0">
        <nav className="w-56 bg-grafite-2 text-white p-2 flex flex-col gap-1 shrink-0" aria-label="Navegação principal">
          {NAV.map((n) => (
            <button key={n.page} onClick={() => go(n.page)} className={cn('flex items-center gap-3 px-3 min-h-[52px] rounded-lg text-left font-semibold hover:bg-white/10', page === n.page && 'bg-vermelho hover:bg-vermelho')}>
              <n.icon size={22} /><span className="flex-1">{n.label}</span>{n.key && <span className="text-xs opacity-70">{n.key}</span>}
            </button>
          ))}
        </nav>
        <main className="flex-1 overflow-auto p-5">
          {cashOpen === false && page !== 'caixa' && page !== 'home' && (
            <div className="mb-4"><Notice tone="warn"><AlertTriangle className="inline mr-2" size={20} />O caixa está fechado. Você pode vender, mas os valores só entram na contagem quando o caixa estiver aberto.{' '}
              <button className="underline" onClick={() => go('caixa')}>Abrir caixa</button></Notice></div>
          )}
          {page === 'home' && <HomePage />}
          {page === 'pdv' && <PdvPage key={tick} />}
          {page === 'produtos' && <ProductsPage />}
          {page === 'entrada' && <PurchasePage />}
          {page === 'estoque' && <StockPage />}
          {page === 'caixa' && <CashPage />}
          {page === 'servicos' && <ServicesPage />}
          {page === 'relatorios' && <ReportsPage />}
          {page === 'ajustes' && <SettingsPage />}
        </main>
      </div>
      <div className="fixed bottom-4 right-4 flex flex-col gap-2 z-50" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={cn('px-5 py-3 rounded-lg shadow-lg font-semibold text-white max-w-md', t.kind === 'ok' ? 'bg-ok' : 'bg-vermelho')}>{t.text}</div>)}
      </div>
    </div>
  )
}

export const App = () => <AppProvider><Shell /></AppProvider>
