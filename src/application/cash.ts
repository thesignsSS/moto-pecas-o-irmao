import type { Ctx } from './context'
import { iso, dayRange } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { postTx, ACCOUNT, CAT, openCashSessionId } from './finance'
import { openCashInput, cashMovementInput, closeCashInput } from '../shared/schemas'
import { lowStock } from './inventory'

type Session = {
  id: string; opened_at: string; opening_cents: number; status: string; closed_at: string | null
  expected_cents: number | null; counted_cents: number | null; difference_cents: number | null; difference_note: string | null
}

export function openCash(ctx: Ctx, raw: unknown): string {
  const input = openCashInput.parse(raw)
  return ctx.db.transaction(() => {
    if (openCashSessionId(ctx)) throw new DomainError('already_open', 'Já existe um caixa aberto')
    const id = ctx.newId()
    ctx.db.prepare(`INSERT INTO cash_sessions (id,opened_at,opening_cents,opened_by,status,created_at,updated_at) VALUES (?,?,?,?, 'aberto',?,?)`)
      .run(id, iso(ctx), input.openingCents, input.personId, iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'cash.open', entity: 'cash_session', entityId: id, personId: input.personId, after: { openingCents: input.openingCents } })
    return id
  })()
}

/** Totais da sessão por forma de pagamento + saldo esperado em dinheiro. PIX/cartão NÃO entram no saldo físico. */
export function cashSummary(ctx: Ctx, sessionId: string) {
  const s = ctx.db.prepare(`SELECT * FROM cash_sessions WHERE id=?`).get(sessionId) as Session | undefined
  if (!s) throw new DomainError('not_found', 'Caixa não encontrado')
  const cashNet = (ctx.db.prepare(
    `SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount_cents ELSE -amount_cents END),0) AS v FROM financial_transactions WHERE cash_session_id=?`
  ).get(sessionId) as { v: number }).v
  // Período da sessão para PIX e cartão (informativo)
  const to = s.closed_at ?? iso(ctx)
  const by = ctx.db.prepare(
    `SELECT payment_method m, COALESCE(SUM(CASE direction WHEN 'in' THEN amount_cents ELSE -amount_cents END),0) v
     FROM financial_transactions WHERE occurred_at>=? AND occurred_at<=? AND payment_method IN ('pix','debito','credito') GROUP BY payment_method`
  ).all(s.opened_at, to) as Array<{ m: string; v: number }>
  const get = (m: string) => by.find((b) => b.m === m)?.v ?? 0
  const movs = ctx.db.prepare(`SELECT kind, COALESCE(SUM(amount_cents),0) v FROM cash_movements WHERE session_id=? GROUP BY kind`).all(sessionId) as Array<{ kind: string; v: number }>
  return {
    session: s,
    openingCents: s.opening_cents,
    cashMovementNetCents: cashNet,
    expectedCashCents: s.opening_cents + cashNet,
    pixCents: get('pix'), debitCents: get('debito'), creditCents: get('credito'), cardCents: get('debito') + get('credito'),
    suppliesCents: movs.find((m) => m.kind === 'suprimento')?.v ?? 0,
    withdrawalsCents: movs.find((m) => m.kind === 'sangria')?.v ?? 0
  }
}

export function currentCash(ctx: Ctx) {
  const id = openCashSessionId(ctx)
  return id ? cashSummary(ctx, id) : null
}

function requireOpen(ctx: Ctx): string {
  const id = openCashSessionId(ctx)
  if (!id) throw new DomainError('no_open_cash', 'Não há caixa aberto. Abra o caixa primeiro.')
  return id
}

/** Suprimento (entrada de dinheiro no caixa) — do proprietário (aporte) ou do banco (transferência). */
export function addSupply(ctx: Ctx, raw: unknown): string {
  const input = cashMovementInput.parse(raw)
  return ctx.db.transaction(() => {
    const sid = requireOpen(ctx)
    const id = ctx.newId()
    if (input.counterpart === 'proprietario') {
      postTx(ctx, { accountId: ACCOUNT.cash, direction: 'in', amountCents: input.amountCents, categoryId: CAT.capital,
        description: input.reason ?? 'Suprimento de caixa', personId: input.personId, refType: 'cash_movement', refId: id })
    } else {
      const t = ctx.newId()
      postTx(ctx, { accountId: ACCOUNT.bank, direction: 'out', amountCents: input.amountCents, categoryId: CAT.transfer, description: 'Transferência para o caixa', personId: input.personId, refType: 'cash_movement', refId: id, transferId: t })
      postTx(ctx, { accountId: ACCOUNT.cash, direction: 'in', amountCents: input.amountCents, categoryId: CAT.transfer, description: 'Transferência do banco', personId: input.personId, refType: 'cash_movement', refId: id, transferId: t })
    }
    ctx.db.prepare(`INSERT INTO cash_movements (id,session_id,kind,counterpart,amount_cents,reason,person_id,occurred_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(id, sid, 'suprimento', input.counterpart, input.amountCents, input.reason ?? null, input.personId, iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'cash.supply', entity: 'cash_movement', entityId: id, personId: input.personId, after: input, reason: input.reason ?? null })
    return id
  })()
}

/** Sangria (saída de dinheiro do caixa) — retirada do proprietário (classificada como retirada) ou depósito no banco (transferência). */
export function addWithdrawal(ctx: Ctx, raw: unknown): string {
  const input = cashMovementInput.parse(raw)
  return ctx.db.transaction(() => {
    const sid = requireOpen(ctx)
    const expected = cashSummary(ctx, sid).expectedCashCents
    if (input.amountCents > expected) throw new DomainError('insufficient_cash', 'Valor da sangria maior que o dinheiro esperado no caixa')
    const id = ctx.newId()
    if (input.counterpart === 'proprietario') {
      postTx(ctx, { accountId: ACCOUNT.cash, direction: 'out', amountCents: input.amountCents, categoryId: CAT.ownerWithdrawal,
        description: input.reason ?? 'Sangria — retirada do proprietário', personId: input.personId, refType: 'cash_movement', refId: id })
    } else {
      const t = ctx.newId()
      postTx(ctx, { accountId: ACCOUNT.cash, direction: 'out', amountCents: input.amountCents, categoryId: CAT.transfer, description: 'Depósito no banco', personId: input.personId, refType: 'cash_movement', refId: id, transferId: t })
      postTx(ctx, { accountId: ACCOUNT.bank, direction: 'in', amountCents: input.amountCents, categoryId: CAT.transfer, description: 'Depósito do caixa', personId: input.personId, refType: 'cash_movement', refId: id, transferId: t })
    }
    ctx.db.prepare(`INSERT INTO cash_movements (id,session_id,kind,counterpart,amount_cents,reason,person_id,occurred_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(id, sid, 'sangria', input.counterpart, input.amountCents, input.reason ?? null, input.personId, iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'cash.withdrawal', entity: 'cash_movement', entityId: id, personId: input.personId, after: input, reason: input.reason ?? null })
    return id
  })()
}

/** Fecha o caixa comparando contado × esperado. Divergência exige justificativa; não gera lançamento financeiro. */
export function closeCash(ctx: Ctx, raw: unknown) {
  const input = closeCashInput.parse(raw)
  return ctx.db.transaction(() => {
    const sid = requireOpen(ctx)
    const sum = cashSummary(ctx, sid)
    const diff = input.countedCents - sum.expectedCashCents
    if (diff !== 0 && !input.note?.trim()) throw new DomainError('note_required', 'Há divergência no caixa: informe a justificativa')
    ctx.db.prepare(
      `UPDATE cash_sessions SET status='fechado', closed_at=?, closed_by=?, expected_cents=?, counted_cents=?, difference_cents=?, difference_note=?, updated_at=? WHERE id=?`
    ).run(iso(ctx), input.personId, sum.expectedCashCents, input.countedCents, diff, input.note ?? null, iso(ctx), sid)
    recordAudit(ctx, { action: 'cash.close', entity: 'cash_session', entityId: sid, personId: input.personId,
      after: { expected: sum.expectedCashCents, counted: input.countedCents, difference: diff }, reason: input.note ?? null })
    return { sessionId: sid, expectedCents: sum.expectedCashCents, countedCents: input.countedCents, differenceCents: diff }
  })()
}

export function listClosedSessions(ctx: Ctx, limit = 50) {
  return ctx.db.prepare(`SELECT * FROM cash_sessions WHERE status='fechado' ORDER BY closed_at DESC LIMIT ?`).all(limit)
}

/** Indicadores da tela inicial (visão operacional). */
export function dashboardToday(ctx: Ctx) {
  const { from, to } = dayRange(ctx.now())
  const one = (sql: string, ...p: unknown[]) => (ctx.db.prepare(sql).get(...p) as { v: number }).v
  const sales = one(`SELECT COALESCE(SUM(total_cents),0) v FROM sales WHERE status='concluida' AND occurred_at>=? AND occurred_at<?`, from, to)
  const refunds = one(`SELECT COALESCE(SUM(ri.refund_cents),0) v FROM sale_return_items ri JOIN sale_returns r ON r.id=ri.return_id JOIN sales s ON s.id=r.sale_id WHERE r.occurred_at>=? AND r.occurred_at<? AND s.status='concluida'`, from, to)
  const services = one(
    `SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount_cents ELSE -amount_cents END),0) v FROM financial_transactions
     WHERE category_id='cat_service_income' AND occurred_at>=? AND occurred_at<?`, from, to)
  const expenses = one(
    `SELECT COALESCE(SUM(CASE t.direction WHEN 'out' THEN t.amount_cents ELSE -t.amount_cents END),0) v FROM financial_transactions t JOIN financial_categories c ON c.id=t.category_id
     WHERE c.kind IN ('despesa','pagamento_mecanico') AND t.occurred_at>=? AND t.occurred_at<?`, from, to)
  const cash = currentCash(ctx)
  return {
    partsSalesCents: sales - refunds,
    serviceReceiptsCents: services,
    expensesCents: expenses,
    expectedCashCents: cash?.expectedCashCents ?? null,
    cashOpen: !!cash,
    servicesInProgress: countServicesInProgress(ctx),
    lowStock: lowStock(ctx).slice(0, 10)
  }
}

export const countServicesInProgress = (ctx: Ctx): number =>
  (ctx.db.prepare(`SELECT COUNT(*) n FROM service_orders WHERE status IN ('aberta','em_andamento')`).get() as { n: number }).n

/** Para pagar em dinheiro a partir do caixa: exige caixa aberto e dinheiro esperado suficiente. */
export function assertCashAvailable(ctx: Ctx, cents: number): void {
  const sid = openCashSessionId(ctx)
  if (!sid) throw new DomainError('cash_closed', 'Abra o caixa para pagar em dinheiro')
  if (cents > cashSummary(ctx, sid).expectedCashCents) throw new DomainError('insufficient_cash', 'Valor maior que o dinheiro esperado no caixa')
}
