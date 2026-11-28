import React, { useEffect } from 'react'
import { Wrench, ScanBarcode, PackagePlus, Wallet, Boxes, Calculator, BarChart3, Settings as Cog, Home, Package, AlertTriangle, CheckCircle2 } from 'lucide-react'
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

type NavItem = { page: Page; label: string; icon: React.ElementType; key?: string }
// Agrupado pelo que a pessoa faz: o trabalho do balcão em cima, consultas e administração embaixo.
const NAV: Array<{ title: string; items: NavItem[] }> = [
  { title: 'Dia a dia', items: [
    { page: 'home', label: 'Início', icon: Home },
    { page: 'pdv', label: 'Nova venda', icon: ScanBarcode, key: 'F2' },
    { page: 'servicos', label: 'Serviços', icon: Wrench, key: 'F3' },
    { page: 'entrada', label: 'Entrada de peças', icon: PackagePlus, key: 'F4' },
    { page: 'caixa', label: 'Caixa', icon: Calculator, key: 'F6' }
  ] },
  { title: 'Consultas e gestão', items: [
    { page: 'produtos', label: 'Produtos', icon: Package },
    { page: 'estoque', label: 'Estoque', icon: Boxes },
    { page: 'relatorios', label: 'Relatórios', icon: BarChart3 },
    { page: 'ajustes', label: 'Ajustes e backup', icon: Cog }
  ] }
]
// Telas onde vender/receber com o caixa fechado deixa o dinheiro fora da conferência
const CASH_PAGES: Page[] = ['pdv', 'servicos', 'entrada']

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
          <div className="font-bold text-xl tracking-wide">MOTO PEÇAS O IRMÃO</div>
        </div>
        {cashOpen !== null && (
          <button onClick={() => go('caixa')} className={cn('ml-4 flex items-center gap-2 rounded-full px-4 min-h-[44px] font-semibold', cashOpen ? 'bg-ok/20 text-green-200 hover:bg-ok/30' : 'bg-amber-400 text-black hover:bg-amber-300')}>
            <span className={cn('w-3 h-3 rounded-full', cashOpen ? 'bg-green-400' : 'bg-black')} aria-hidden />{cashOpen ? 'Caixa aberto' : 'Caixa fechado — abrir'}
          </button>
        )}
        <div className="ml-auto flex items-center gap-2" title="Identificação simples. Não é login nem senha.">
          <span className="text-sm text-white/70 hidden lg:block">Responsável (não é senha):</span>
          <Select aria-label="Responsável" className="!min-h-[44px] !w-56 text-black" value={person?.id ?? ''} onChange={(e) => setPersonId(e.target.value)}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </div>
      </header>
      <div className="flex flex-1 min-h-0">
        <nav className="w-72 bg-grafite-2 text-white p-3 flex flex-col gap-5 shrink-0 overflow-y-auto" aria-label="Navegação principal">
          {NAV.map((g) => (
            <div key={g.title} className="flex flex-col gap-1">
              <div className="px-3 pb-1 text-sm font-semibold text-white/60">{g.title}</div>
              {g.items.map((n) => (
                <button key={n.page} onClick={() => go(n.page)} aria-current={page === n.page ? 'page' : undefined}
                  className={cn('flex items-center gap-3 px-3 min-h-[54px] rounded-lg text-left font-semibold hover:bg-white/10', page === n.page && 'bg-vermelho hover:bg-vermelho')}>
                  <n.icon size={24} aria-hidden /><span className="flex-1">{n.label}</span>
                  {n.key && <kbd className="text-sm font-sans font-semibold rounded border border-white/30 px-1.5 leading-6 opacity-80">{n.key}</kbd>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <main className="flex-1 overflow-auto p-6">
          {cashOpen === false && CASH_PAGES.includes(page) && (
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
        {toasts.map((t) => (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-3 px-5 py-4 rounded-lg shadow-lg font-semibold text-lg text-white max-w-lg', t.kind === 'ok' ? 'bg-ok' : 'bg-vermelho')}>
            {t.kind === 'ok' ? <CheckCircle2 size={26} className="shrink-0" aria-hidden /> : <AlertTriangle size={26} className="shrink-0" aria-hidden />}<span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export const App = () => <AppProvider><Shell /></AppProvider>
