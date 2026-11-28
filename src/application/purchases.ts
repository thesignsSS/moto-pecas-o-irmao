import type { Ctx } from './context'
import { iso } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { recordMovement } from './inventory'
import { postTx, accountFor, CAT, requireOpenCash } from './finance'
import { purchaseInput } from '../shared/schemas'
import { z } from 'zod'

/**
 * Entrada de mercadoria. Atômica: compra + itens + movimentos (custo médio) + saída financeira SOMENTE do valor pago
 * + conta a pagar do saldo pendente. A compra de estoque não é despesa de resultado (vira CMV na venda).
 */
export function registerPurchase(ctx: Ctx, raw: unknown) {
  const input = purchaseInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const total = input.items.reduce((s, i) => s + i.quantity * i.unitCostCents, 0)
    if (total <= 0) throw new DomainError('zero_total', 'O valor total da compra deve ser maior que zero')
    if (input.paidCents > total) throw new DomainError('over_paid', 'Valor pago maior que o total da compra')
    if (input.paidCents > 0 && !input.paymentMethod) throw new DomainError('method_required', 'Informe a forma de pagamento')
    const pending = total - input.paidCents
    if (pending > 0 && !input.dueDate && !input.supplierId)
      throw new DomainError('supplier_required', 'Para compra com saldo pendente, informe o fornecedor ou o vencimento')

    const id = ctx.newId()
    const date = input.purchaseDate ?? iso(ctx)
    ctx.db.prepare(
      `INSERT INTO purchases (id,supplier_id,purchase_date,invoice_number,total_cents,paid_cents,pending_cents,payment_method,due_date,note,person_id,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(id, input.supplierId ?? null, date, input.invoiceNumber ?? null, total, input.paidCents, pending, input.paymentMethod ?? null,
      input.dueDate ?? null, input.note ?? null, input.personId, iso(ctx), iso(ctx))

    for (const it of input.items) {
      ctx.db.prepare(`INSERT INTO purchase_items (id,purchase_id,product_id,quantity,unit_cost_cents,total_cents) VALUES (?,?,?,?,?,?)`)
        .run(ctx.newId(), id, it.productId, it.quantity, it.unitCostCents, it.quantity * it.unitCostCents)
      recordMovement(ctx, {
        productId: it.productId, type: 'compra', quantity: it.quantity, unitCostCents: it.unitCostCents,
        personId: input.personId, refType: 'purchase', refId: id, note: input.invoiceNumber ? `NF ${input.invoiceNumber}` : null, occurredAt: undefined
      })
    }
    if (input.paidCents > 0) {
      postTx(ctx, {
        accountId: accountFor(input.paymentMethod!), direction: 'out', amountCents: input.paidCents, categoryId: CAT.merchandise,
        description: 'Compra de mercadorias', method: input.paymentMethod, personId: input.personId, refType: 'purchase', refId: id
      })
    }
    if (pending > 0) {
      ctx.db.prepare(
        `INSERT INTO payables (id,supplier_id,origin_type,origin_id,description,amount_cents,paid_cents,due_date,status,created_at,updated_at)
         VALUES (?,?,?,?,?,?,0,?,'aberta',?,?)`
      ).run(ctx.newId(), input.supplierId ?? null, 'purchase', id, 'Saldo de compra de mercadorias', pending, input.dueDate ?? null, iso(ctx), iso(ctx))
    }
    recordAudit(ctx, { action: 'purchase.create', entity: 'purchase', entityId: id, personId: input.personId,
      after: { totalCents: total, paidCents: input.paidCents, pendingCents: pending, items: input.items.length } })
    return { purchaseId: id, totalCents: total, paidCents: input.paidCents, pendingCents: pending }
  })()
}

const payPayableInput = z.object({
  payableId: z.string(), personId: z.string(), amountCents: z.number().int().positive(),
  method: z.enum(['pix', 'dinheiro', 'debito', 'credito'])
})

/** Paga (total ou parcialmente) uma conta a pagar. Gera a saída financeira apenas do valor pago agora. */
export function payPayable(ctx: Ctx, raw: unknown) {
  const input = payPayableInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const p = ctx.db.prepare(`SELECT * FROM payables WHERE id=?`).get(input.payableId) as
      | { id: string; amount_cents: number; paid_cents: number; status: string; origin_type: string } | undefined
    if (!p) throw new DomainError('not_found', 'Conta a pagar não encontrada')
    if (p.status !== 'aberta') throw new DomainError('not_open', 'Esta conta não está em aberto')
    if (input.amountCents > p.amount_cents - p.paid_cents) throw new DomainError('over_payment', 'Valor maior que o saldo a pagar')
    postTx(ctx, {
      accountId: accountFor(input.method), direction: 'out', amountCents: input.amountCents,
      categoryId: p.origin_type === 'purchase' ? CAT.merchandise : 'cat_other',
      description: 'Pagamento de conta a pagar', method: input.method, personId: input.personId, refType: 'payable', refId: p.id
    })
    const paid = p.paid_cents + input.amountCents
    ctx.db.prepare(`UPDATE payables SET paid_cents=?, status=?, updated_at=? WHERE id=?`).run(paid, paid >= p.amount_cents ? 'paga' : 'aberta', iso(ctx), p.id)
    recordAudit(ctx, { action: 'payable.payment', entity: 'payable', entityId: p.id, personId: input.personId,
      before: { paid_cents: p.paid_cents }, after: { paid_cents: paid } })
    return { pendingCents: p.amount_cents - paid }
  })()
}
