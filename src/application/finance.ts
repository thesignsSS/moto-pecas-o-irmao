import type { Ctx } from './context'
import { iso } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { receivePaymentInput, expenseInput, transferInput, categoryInput } from '../shared/schemas'

export const ACCOUNT = { cash: 'acc_cash', bank: 'acc_bank', card: 'acc_card' } as const
export const CAT = {
  salePart: 'cat_sale_parts', serviceIncome: 'cat_service_income', mechanicContribution: 'cat_mechanic_contribution',
  merchandise: 'cat_merchandise', ownerWithdrawal: 'cat_owner_withdrawal', capital: 'cat_capital', transfer: 'cat_transfer'
} as const

/** Para onde vai o dinheiro de cada forma de pagamento. */
export function accountFor(method: string): string {
  switch (method) {
    case 'dinheiro': return ACCOUNT.cash
    case 'pix': return ACCOUNT.bank
    case 'debito':
    case 'credito': return ACCOUNT.card
    default: throw new DomainError('invalid_method', `Forma de pagamento sem conta financeira: ${method}`)
  }
}

export function openCashSessionId(ctx: Ctx): string | null {
  const r = ctx.db.prepare(`SELECT id FROM cash_sessions WHERE status='aberto'`).get() as { id: string } | undefined
  return r?.id ?? null
}

/** Regra da oficina: venda, serviço, compra, despesa e qualquer pagamento só com o caixa aberto. */
export function requireOpenCash(ctx: Ctx): string {
  const id = openCashSessionId(ctx)
  if (!id) throw new DomainError('cash_closed', 'O caixa está fechado. Abra o caixa antes de registrar vendas, serviços ou pagamentos.')
  return id
}

export type TxInput = {
  accountId: string
  direction: 'in' | 'out'
  amountCents: number
  categoryId: string
  description?: string | null
  method?: string | null
  personId?: string | null
  refType?: string | null
  refId?: string | null
  transferId?: string | null
  occurredAt?: string
}

/** Lança no livro financeiro (append-only). Vincula ao caixa aberto quando a conta é o caixa físico. */
export function postTx(ctx: Ctx, t: TxInput): string {
  const id = ctx.newId()
  const session = t.accountId === ACCOUNT.cash ? openCashSessionId(ctx) : null
  ctx.db
    .prepare(
      `INSERT INTO financial_transactions
       (id,account_id,direction,amount_cents,category_id,occurred_at,description,payment_method,person_id,ref_type,ref_id,transfer_id,cash_session_id,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(id, t.accountId, t.direction, t.amountCents, t.categoryId, t.occurredAt ?? iso(ctx), t.description ?? null,
      t.method ?? null, t.personId ?? null, t.refType ?? null, t.refId ?? null, t.transferId ?? null, session, iso(ctx))
  return id
}

/** Estorna (lançamento oposto) todas as transações ainda não estornadas de uma origem. */
export function reverseTxByRef(ctx: Ctx, refType: string, refId: string, personId: string, description: string): number {
  const rows = ctx.db
    .prepare(
      `SELECT * FROM financial_transactions t WHERE ref_type=? AND ref_id=? AND reverses_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM financial_transactions r WHERE r.reverses_id = t.id)`
    )
    .all(refType, refId) as Array<{ id: string; account_id: string; direction: 'in' | 'out'; amount_cents: number; category_id: string; payment_method: string | null }>
  for (const t of rows) {
    const id = postTx(ctx, {
      accountId: t.account_id, direction: t.direction === 'in' ? 'out' : 'in', amountCents: t.amount_cents,
      categoryId: t.category_id, description, method: t.payment_method, personId, refType, refId
    })
    ctx.db.prepare(`UPDATE financial_transactions SET reverses_id=? WHERE id=?`).run(t.id, id)
  }
  return rows.length
}

/** Recebe pagamento de conta a receber (ex.: fiado). Receita de venda já está no faturamento; aqui só entra o caixa. */
export function receivePayment(ctx: Ctx, raw: unknown) {
  const input = receivePaymentInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const r = ctx.db.prepare(`SELECT * FROM receivables WHERE id=?`).get(input.receivableId) as
      | { id: string; amount_cents: number; paid_cents: number; credited_cents: number; status: string; origin_type: string } | undefined
    if (!r) throw new DomainError('not_found', 'Conta a receber não encontrada')
    if (r.status !== 'aberta') throw new DomainError('not_open', 'Esta conta não está em aberto')
    const pending = r.amount_cents - r.paid_cents - r.credited_cents
    if (input.amountCents > pending) throw new DomainError('over_payment', 'Valor maior que o saldo a receber')
    const cat = r.origin_type === 'service' ? CAT.serviceIncome : CAT.salePart
    postTx(ctx, {
      accountId: accountFor(input.method), direction: 'in', amountCents: input.amountCents, categoryId: cat,
      description: 'Recebimento de conta a receber', method: input.method, personId: input.personId,
      refType: 'receivable', refId: r.id
    })
    const paid = r.paid_cents + input.amountCents
    const done = paid + r.credited_cents >= r.amount_cents
    ctx.db.prepare(`UPDATE receivables SET paid_cents=?, status=?, updated_at=? WHERE id=?`).run(paid, done ? 'paga' : 'aberta', iso(ctx), r.id)
    recordAudit(ctx, { action: 'receivable.payment', entity: 'receivable', entityId: r.id, personId: input.personId,
      before: { paid_cents: r.paid_cents }, after: { paid_cents: paid } })
    return { pendingCents: r.amount_cents - paid - r.credited_cents }
  })()
}

/** Registra uma despesa paga na hora (aluguel, energia, etc.). */
export function registerExpense(ctx: Ctx, raw: unknown): string {
  const input = expenseInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const cat = ctx.db.prepare(`SELECT kind FROM financial_categories WHERE id=?`).get(input.categoryId) as { kind: string } | undefined
    if (!cat) throw new DomainError('not_found', 'Categoria não encontrada')
    if (cat.kind === 'receita' || cat.kind === 'neutra' || cat.kind === 'aporte')
      throw new DomainError('invalid_category', 'Escolha uma categoria de despesa')
    const id = postTx(ctx, {
      accountId: accountFor(input.method), direction: 'out', amountCents: input.amountCents, categoryId: input.categoryId,
      description: input.description, method: input.method, personId: input.personId, refType: 'expense', occurredAt: input.occurredAt
    })
    ctx.db.prepare(`UPDATE financial_transactions SET ref_id=? WHERE id=?`).run(id, id)
    recordAudit(ctx, { action: 'expense.create', entity: 'financial_transaction', entityId: id, personId: input.personId,
      after: { amountCents: input.amountCents, categoryId: input.categoryId } })
    return id
  })()
}

export function accountBalance(ctx: Ctx, accountId: string): number {
  const r = ctx.db.prepare(
    `SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount_cents ELSE -amount_cents END),0) AS b
     FROM financial_transactions WHERE account_id=?`).get(accountId) as { b: number }
  return r.b
}

/** Transferência entre contas (ex.: cartão → banco, caixa → banco). Duas pernas ligadas por transfer_id; não é receita nem despesa. */
export function transferBetweenAccounts(ctx: Ctx, raw: unknown) {
  const input = transferInput.parse(raw)
  return ctx.db.transaction(() => {
    if (input.fromAccountId === input.toAccountId) throw new DomainError('same_account', 'Escolha contas diferentes')
    if (input.fromAccountId === ACCOUNT.cash || input.toAccountId === ACCOUNT.cash) requireOpenCash(ctx) // mexe na gaveta
    const acc = (id: string) => ctx.db.prepare(`SELECT id,name FROM financial_accounts WHERE id=? AND active=1`).get(id) as { id: string; name: string } | undefined
    const from = acc(input.fromAccountId), to = acc(input.toAccountId)
    if (!from || !to) throw new DomainError('not_found', 'Conta não encontrada')
    if (accountBalance(ctx, from.id) < input.amountCents) throw new DomainError('insufficient', `Saldo insuficiente em "${from.name}"`)
    const t = ctx.newId()
    const base = { categoryId: CAT.transfer, personId: input.personId, refType: 'transfer', refId: t, transferId: t }
    postTx(ctx, { ...base, accountId: from.id, direction: 'out', amountCents: input.amountCents, description: `Transferência para ${to.name}${input.note ? ` — ${input.note}` : ''}` })
    postTx(ctx, { ...base, accountId: to.id, direction: 'in', amountCents: input.amountCents, description: `Transferência de ${from.name}${input.note ? ` — ${input.note}` : ''}` })
    recordAudit(ctx, { action: 'finance.transfer', entity: 'transfer', entityId: t, personId: input.personId, after: { from: from.id, to: to.id, amountCents: input.amountCents } })
    return { transferId: t }
  })()
}

export function listAccounts(ctx: Ctx) {
  return (ctx.db.prepare(`SELECT id,name,kind FROM financial_accounts WHERE active=1 ORDER BY id`).all() as Array<{ id: string; name: string; kind: string }>)
    .map((a) => ({ ...a, balanceCents: accountBalance(ctx, a.id) }))
}

/** Categoria de despesa personalizada (as do sistema não mudam). */
export function createExpenseCategory(ctx: Ctx, raw: unknown): string {
  const input = categoryInput.parse(raw)
  return ctx.db.transaction(() => {
    if (ctx.db.prepare(`SELECT 1 FROM financial_categories WHERE name=? COLLATE NOCASE`).get(input.name)) throw new DomainError('duplicate', 'Já existe uma categoria com esse nome')
    const id = ctx.newId()
    ctx.db.prepare(`INSERT INTO financial_categories (id,code,name,kind,is_system,created_at,updated_at) VALUES (?,NULL,?,'despesa',0,?,?)`).run(id, input.name, iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'finance.category_create', entity: 'financial_category', entityId: id, personId: input.personId, after: { name: input.name } })
    return id
  })()
}
