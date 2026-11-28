import type { Ctx } from './context'
import { dayRange } from './context'
import { accountBalance } from './finance'
import { DomainError } from './errors'

type Q = { from: string; to: string } // [from, to) em ISO UTC
const one = <T,>(ctx: Ctx, sql: string, ...p: unknown[]) => ctx.db.prepare(sql).get(...p) as T
const n = (v: unknown) => (typeof v === 'number' ? v : 0)

export type DreLine = { key: string; label: string; cents: number; kind: 'item' | 'subtotal' | 'total' | 'memo' }

/**
 * DRE gerencial (competência pela data da venda / conclusão do serviço; despesas pela data do lançamento).
 * Mecânico independente: só a contribuição à oficina é receita (o resto é valor repassado, não custo).
 * Mecânico percentual: mão de obra inteira é receita e a parte dele é "comissão".
 * Compra de estoque NÃO é despesa (vira CMV na venda). Retirada do proprietário e aporte ficam fora do resultado.
 */
export function dre(ctx: Ctx, q: Q) {
  const sales = n(one<{ v: number }>(ctx, `SELECT COALESCE(SUM(total_cents),0) v FROM sales WHERE status='concluida' AND occurred_at>=? AND occurred_at<?`, q.from, q.to).v)
  const returns = one<{ refund: number; cost: number }>(ctx,
    `SELECT COALESCE(SUM(r.refund_cents),0) refund, COALESCE(SUM(r.quantity*si.unit_cost_cents),0) cost
     FROM sale_return_items r JOIN sale_returns sr ON sr.id=r.return_id JOIN sale_items si ON si.id=r.sale_item_id
     WHERE sr.occurred_at>=? AND sr.occurred_at<?`, q.from, q.to)
  const salesCost = n(one<{ v: number }>(ctx,
    `SELECT COALESCE(SUM(si.quantity*si.unit_cost_cents),0) v FROM sale_items si JOIN sales s ON s.id=si.sale_id
     WHERE s.status='concluida' AND s.occurred_at>=? AND s.occurred_at<?`, q.from, q.to).v)
  const svc = one<{ parts: number; laborRevenue: number; commission: number; independentPassThrough: number; count: number }>(ctx,
    `SELECT COALESCE(SUM(o.parts_cents),0) parts,
            COALESCE(SUM(CASE WHEN s.model='independente' THEN s.shop_cents ELSE s.labor_cents END),0) laborRevenue,
            COALESCE(SUM(CASE WHEN s.model='percentual' THEN s.mechanic_cents ELSE 0 END),0) commission,
            COALESCE(SUM(CASE WHEN s.model='independente' THEN s.mechanic_cents ELSE 0 END),0) independentPassThrough,
            COUNT(*) count
     FROM service_orders o JOIN service_order_splits s ON s.order_id=o.id
     WHERE o.status='concluida' AND s.cancelled=0 AND o.completed_at>=? AND o.completed_at<?`, q.from, q.to)
  const svcPartsCost = n(one<{ v: number }>(ctx,
    `SELECT COALESCE(SUM(pt.quantity*pt.unit_cost_cents),0) v FROM service_order_parts pt JOIN service_orders o ON o.id=pt.order_id
     WHERE o.status='concluida' AND o.completed_at>=? AND o.completed_at<?`, q.from, q.to).v)
  const expenses = ctx.db.prepare(
    `SELECT c.id, c.name, SUM(CASE t.direction WHEN 'out' THEN t.amount_cents ELSE -t.amount_cents END) AS cents
     FROM financial_transactions t JOIN financial_categories c ON c.id=t.category_id
     WHERE c.kind='despesa' AND t.occurred_at>=? AND t.occurred_at<? GROUP BY c.id HAVING cents <> 0 ORDER BY cents DESC`).all(q.from, q.to) as Array<{ id: string; name: string; cents: number }>
  const memo = (kind: string) => n(one<{ v: number }>(ctx,
    `SELECT COALESCE(SUM(CASE t.direction WHEN 'out' THEN t.amount_cents ELSE -t.amount_cents END),0) v
     FROM financial_transactions t JOIN financial_categories c ON c.id=t.category_id WHERE c.kind=? AND t.occurred_at>=? AND t.occurred_at<?`, kind, q.from, q.to).v)

  const partsSalesNet = sales - returns.refund
  const revenue = partsSalesNet + svc.parts + svc.laborRevenue
  const cmv = salesCost - returns.cost + svcPartsCost
  const gross = revenue - cmv
  const expensesTotal = expenses.reduce((s, e) => s + e.cents, 0)
  const result = gross - svc.commission - expensesTotal
  const lines: DreLine[] = [
    { key: 'sales', label: 'Vendas de peças', cents: sales, kind: 'item' },
    { key: 'returns', label: '(−) Devoluções', cents: -returns.refund, kind: 'item' },
    { key: 'svc_parts', label: 'Serviços — peças', cents: svc.parts, kind: 'item' },
    { key: 'svc_labor', label: 'Serviços — mão de obra (líquida)', cents: svc.laborRevenue, kind: 'item' },
    { key: 'revenue', label: 'FATURAMENTO', cents: revenue, kind: 'subtotal' },
    { key: 'cmv', label: '(−) Custo das peças vendidas e usadas (CMV)', cents: -cmv, kind: 'item' },
    { key: 'gross', label: 'LUCRO BRUTO', cents: gross, kind: 'subtotal' },
    { key: 'commission', label: '(−) Comissão de mecânicos', cents: -svc.commission, kind: 'item' },
    ...expenses.map((e) => ({ key: `exp_${e.id}`, label: `(−) ${e.name}`, cents: -e.cents, kind: 'item' as const })),
    { key: 'result', label: 'RESULTADO OPERACIONAL', cents: result, kind: 'total' },
    { key: 'm_withdrawals', label: 'Fora do resultado: retiradas do proprietário', cents: memo('retirada'), kind: 'memo' },
    { key: 'm_capital', label: 'Fora do resultado: aportes do proprietário', cents: -memo('aporte'), kind: 'memo' },
    { key: 'm_independent', label: 'Fora do resultado: valor de mecânicos independentes', cents: svc.independentPassThrough, kind: 'memo' }
  ]
  return {
    lines,
    totals: { salesCents: partsSalesNet, servicesCents: svc.parts + svc.laborRevenue, revenueCents: revenue, cmvCents: cmv, grossCents: gross, commissionCents: svc.commission, expensesCents: expensesTotal, resultCents: result },
    counts: { services: svc.count }
  }
}

/** Últimos `days` dias (padrão 30) terminando no dia local de `endDay`, um dia por linha. */
export function consolidated(ctx: Ctx, endDay?: string, days = 30) {
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new DomainError('bad_range', 'Período inválido')
  const end = endDay ? new Date(endDay) : ctx.now()
  const rows: Array<Record<string, unknown>> = []
  const total = { sales: 0, services: 0, revenue: 0, cmv: 0, commission: 0, expenses: 0, result: 0 }
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i)
    const r = dayRange(d)
    const t = dre(ctx, r).totals
    rows.push({ date: r.from, sales: t.salesCents, services: t.servicesCents, revenue: t.revenueCents, cmv: t.cmvCents, commission: t.commissionCents, expenses: t.expensesCents, result: t.resultCents })
    total.sales += t.salesCents; total.services += t.servicesCents; total.revenue += t.revenueCents; total.cmv += t.cmvCents
    total.commission += t.commissionCents; total.expenses += t.expensesCents; total.result += t.resultCents
  }
  return { rows, total }
}

export function salesReport(ctx: Ctx, q: Q) {
  const rows = ctx.db.prepare(
    `SELECT s.number, s.occurred_at, s.status, s.total_cents, c.name AS customer, p.name AS person,
            (SELECT group_concat(method, ', ') FROM sale_payments sp WHERE sp.sale_id=s.id) AS methods
     FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN people p ON p.id=s.person_id
     WHERE s.occurred_at>=? AND s.occurred_at<? ORDER BY s.number`).all(q.from, q.to)
  const byMethod = ctx.db.prepare(
    `SELECT sp.method, SUM(sp.amount_cents) AS cents FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id
     WHERE s.status='concluida' AND s.occurred_at>=? AND s.occurred_at<? GROUP BY sp.method ORDER BY cents DESC`).all(q.from, q.to)
  const t = one<{ cents: number; n: number }>(ctx, `SELECT COALESCE(SUM(total_cents),0) cents, COUNT(*) n FROM sales WHERE status='concluida' AND occurred_at>=? AND occurred_at<?`, q.from, q.to)
  return { rows, byMethod, totalCents: t.cents, count: t.n }
}

/** Produtos vendidos/usados em serviços, líquido de devoluções: quantidade, receita, custo e margem. */
export function productsReport(ctx: Ctx, q: Q) {
  return ctx.db.prepare(
    `SELECT p.id, p.name, SUM(x.qty) AS qty, SUM(x.revenue) AS revenue, SUM(x.cost) AS cost, SUM(x.revenue) - SUM(x.cost) AS margin
     FROM (
       SELECT si.product_id pid, si.quantity qty, si.total_cents revenue, si.quantity*si.unit_cost_cents cost FROM sale_items si JOIN sales s ON s.id=si.sale_id
         WHERE s.status='concluida' AND s.occurred_at>=? AND s.occurred_at<?
       UNION ALL
       SELECT si.product_id, -r.quantity, -r.refund_cents, -r.quantity*si.unit_cost_cents FROM sale_return_items r JOIN sale_returns sr ON sr.id=r.return_id JOIN sale_items si ON si.id=r.sale_item_id
         WHERE sr.occurred_at>=? AND sr.occurred_at<?
       UNION ALL
       SELECT pt.product_id, pt.quantity, pt.quantity*pt.unit_price_cents, pt.quantity*pt.unit_cost_cents FROM service_order_parts pt JOIN service_orders o ON o.id=pt.order_id
         WHERE o.status='concluida' AND o.completed_at>=? AND o.completed_at<?
     ) x JOIN products p ON p.id=x.pid GROUP BY p.id HAVING qty <> 0 ORDER BY revenue DESC`).all(q.from, q.to, q.from, q.to, q.from, q.to)
}

/** Extrato de uma conta com saldo anterior e saldo corrente. */
export function accountStatement(ctx: Ctx, accountId: string, q: Q) {
  const acc = ctx.db.prepare(`SELECT id,name FROM financial_accounts WHERE id=?`).get(accountId) as { id: string; name: string } | undefined
  if (!acc) throw new DomainError('not_found', 'Conta não encontrada')
  const opening = n(one<{ v: number }>(ctx,
    `SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount_cents ELSE -amount_cents END),0) v FROM financial_transactions WHERE account_id=? AND occurred_at<?`, accountId, q.from).v)
  const tx = ctx.db.prepare(
    `SELECT t.occurred_at, t.direction, t.amount_cents, t.description, t.payment_method, c.name AS category, p.name AS person
     FROM financial_transactions t JOIN financial_categories c ON c.id=t.category_id LEFT JOIN people p ON p.id=t.person_id
     WHERE t.account_id=? AND t.occurred_at>=? AND t.occurred_at<? ORDER BY t.occurred_at, t.created_at, t.rowid`).all(accountId, q.from, q.to) as Array<Record<string, any>>
  let bal = opening
  const rows = tx.map((t) => { const signed = t.direction === 'in' ? t.amount_cents : -t.amount_cents; bal += signed; return { ...t, signed_cents: signed, balance_cents: bal } })
  return { account: acc, openingCents: opening, closingCents: bal, rows }
}

/** Tudo que foge do normal no período: divergência de caixa, de contagem, cancelamentos e devoluções (com motivo). */
export function divergences(ctx: Ctx, q: Q) {
  const rows: Array<{ kind: string; date: string; description: string; cents: number; reason: string | null }> = []
  for (const r of ctx.db.prepare(`SELECT closed_at d, difference_cents c, difference_note r, expected_cents e, counted_cents k FROM cash_sessions WHERE status='fechado' AND difference_cents<>0 AND closed_at>=? AND closed_at<?`).all(q.from, q.to) as any[])
    rows.push({ kind: 'Diferença no caixa', date: r.d, description: `Esperado ${(r.e / 100).toFixed(2).replace('.', ',')}, contado ${(r.k / 100).toFixed(2).replace('.', ',')}`, cents: r.c, reason: r.r })
  for (const r of ctx.db.prepare(
    `SELECT sc.counted_at d, p.name, i.difference diff, p.avg_cost_cents cost FROM stock_count_items i JOIN stock_counts sc ON sc.id=i.count_id JOIN products p ON p.id=i.product_id
     WHERE i.difference<>0 AND sc.counted_at>=? AND sc.counted_at<?`).all(q.from, q.to) as any[])
    rows.push({ kind: 'Diferença na contagem', date: r.d, description: `${r.name}: ${r.diff > 0 ? '+' : ''}${r.diff} un.`, cents: r.diff * r.cost, reason: null })
  for (const r of ctx.db.prepare(`SELECT cancelled_at d, number, total_cents c, cancel_reason r FROM sales WHERE status='cancelada' AND cancelled_at>=? AND cancelled_at<?`).all(q.from, q.to) as any[])
    rows.push({ kind: 'Venda cancelada', date: r.d, description: `Venda nº ${r.number}`, cents: r.c, reason: r.r })
  for (const r of ctx.db.prepare(`SELECT cancelled_at d, number, labor_cents+parts_cents c, cancel_reason r FROM service_orders WHERE status='cancelada' AND cancelled_at>=? AND cancelled_at<?`).all(q.from, q.to) as any[])
    rows.push({ kind: 'Serviço cancelado', date: r.d, description: `Serviço nº ${r.number}`, cents: r.c, reason: r.r })
  for (const r of ctx.db.prepare(`SELECT sr.occurred_at d, s.number, sr.refund_cents+sr.credited_receivable_cents c, sr.reason r FROM sale_returns sr JOIN sales s ON s.id=sr.sale_id WHERE sr.occurred_at>=? AND sr.occurred_at<?`).all(q.from, q.to) as any[])
    rows.push({ kind: 'Devolução', date: r.d, description: `Venda nº ${r.number}`, cents: r.c, reason: r.r })
  rows.sort((a, b) => a.date.localeCompare(b.date))
  return { rows }
}

/** Contas a receber e a pagar em aberto, com atraso quando há vencimento. */
export function openBalances(ctx: Ctx) {
  const rec = ctx.db.prepare(`SELECT COALESCE(SUM(amount_cents-paid_cents-credited_cents),0) v FROM receivables WHERE status='aberta'`).get() as { v: number }
  const pay = ctx.db.prepare(`SELECT COALESCE(SUM(amount_cents-paid_cents),0) v FROM payables WHERE status='aberta'`).get() as { v: number }
  return { receivableCents: rec.v, payableCents: pay.v, cashCents: accountBalance(ctx, 'acc_cash'), bankCents: accountBalance(ctx, 'acc_bank'), cardCents: accountBalance(ctx, 'acc_card') }
}
