import type { Ctx } from './context'
import { iso } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { recordMovement } from './inventory'
import { postTx, accountFor, reverseTxByRef, CAT, requireOpenCash } from './finance'
import { saleInput, cancelSaleInput, returnInput } from '../shared/schemas'
import { allocate } from '../domain/inventory'
import { calcChange } from '../domain/cash'

type ProductRow = { id: string; name: string; price_cents: number; avg_cost_cents: number; active: number }

/**
 * Finaliza venda em UMA transação: venda, itens (custo histórico), saídas de estoque, recebimentos efetivos,
 * conta a receber (fiado) e auditoria. Qualquer falha desfaz tudo.
 */
export function finalizeSale(ctx: Ctx, raw: unknown) {
  const input = saleInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const prods = new Map<string, ProductRow>()
    const lines = input.items.map((it) => {
      let p = prods.get(it.productId)
      if (!p) {
        p = ctx.db.prepare(`SELECT id,name,price_cents,avg_cost_cents,active FROM products WHERE id=?`).get(it.productId) as ProductRow | undefined
        if (!p) throw new DomainError('not_found', 'Produto não encontrado')
        if (!p.active) throw new DomainError('inactive', `Produto "${p.name}" está inativo`)
        prods.set(p.id, p)
      }
      const unit = it.unitPriceCents ?? p.price_cents
      const gross = unit * it.quantity
      if (it.discountCents > gross) throw new DomainError('bad_discount', `Desconto maior que o valor de "${p.name}"`)
      return { ...it, p, unit, gross, net: gross - it.discountCents }
    })
    const subtotal = lines.reduce((s, l) => s + l.net, 0)
    if (input.discountCents >= subtotal) throw new DomainError('bad_discount', 'Desconto maior ou igual ao total da venda')
    const total = subtotal - input.discountCents

    // Valida pagamentos
    const paid = input.payments.reduce((s, p) => s + p.amountCents, 0)
    if (paid !== total) throw new DomainError('payment_mismatch', `Pagamentos (${paid}) não fecham com o total (${total})`)
    const fiado = input.payments.filter((p) => p.method === 'fiado')
    if (fiado.length > 1) throw new DomainError('payment_mismatch', 'Informe o fiado em um único pagamento')
    if (fiado.length && !input.customerId) throw new DomainError('customer_required', 'Venda fiada exige a identificação do cliente')
    if (input.customerId && !ctx.db.prepare(`SELECT 1 FROM customers WHERE id=?`).get(input.customerId))
      throw new DomainError('not_found', 'Cliente não encontrado')
    const payRows = input.payments.map((p) => {
      let change: number | null = null, tendered: number | null = null
      if (p.method === 'dinheiro') {
        tendered = p.tenderedCents ?? p.amountCents
        change = calcChange(p.amountCents, tendered)
      } else if (p.tenderedCents !== undefined && p.tenderedCents !== p.amountCents) {
        throw new DomainError('payment_mismatch', 'Troco só é permitido em dinheiro')
      }
      return { ...p, tendered, change }
    })

    // Rateia o desconto da venda nos itens (preserva centavos)
    const shares = input.discountCents ? allocate(input.discountCents, lines.map((l) => l.net)) : lines.map(() => 0)

    const saleId = ctx.newId()
    const num = (ctx.db.prepare(`SELECT COALESCE(MAX(number),0)+1 AS n FROM sales`).get() as { n: number }).n
    ctx.db.prepare(
      `INSERT INTO sales (id,number,status,customer_id,subtotal_cents,discount_cents,total_cents,person_id,occurred_at,note,created_at,updated_at)
       VALUES (?,?, 'concluida',?,?,?,?,?,?,?,?,?)`
    ).run(saleId, num, input.customerId ?? null, lines.reduce((s, l) => s + l.gross, 0), input.discountCents + lines.reduce((s, l) => s + l.discountCents, 0),
      total, input.personId, iso(ctx), input.note ?? null, iso(ctx), iso(ctx))

    lines.forEach((l, i) => {
      ctx.db.prepare(
        `INSERT INTO sale_items (id,sale_id,product_id,description,quantity,unit_price_cents,unit_cost_cents,total_cents) VALUES (?,?,?,?,?,?,?,?)`
      ).run(ctx.newId(), saleId, l.p.id, l.p.name, l.quantity, l.unit, l.p.avg_cost_cents, l.net - shares[i])
      recordMovement(ctx, { productId: l.p.id, type: 'venda', quantity: -l.quantity, personId: input.personId, refType: 'sale', refId: saleId })
    })

    for (const p of payRows) {
      ctx.db.prepare(`INSERT INTO sale_payments (id,sale_id,method,amount_cents,tendered_cents,change_cents) VALUES (?,?,?,?,?,?)`)
        .run(ctx.newId(), saleId, p.method, p.amountCents, p.tendered, p.change)
      if (p.method === 'fiado') {
        ctx.db.prepare(
          `INSERT INTO receivables (id,customer_id,origin_type,origin_id,amount_cents,status,created_at,updated_at) VALUES (?,?,?,?,?,'aberta',?,?)`
        ).run(ctx.newId(), input.customerId, 'sale', saleId, p.amountCents, iso(ctx), iso(ctx))
      } else {
        postTx(ctx, {
          accountId: accountFor(p.method), direction: 'in', amountCents: p.amountCents, categoryId: CAT.salePart,
          description: `Venda #${num}`, method: p.method, personId: input.personId, refType: 'sale', refId: saleId
        })
      }
    }
    recordAudit(ctx, { action: 'sale.finalize', entity: 'sale', entityId: saleId, personId: input.personId,
      after: { number: num, totalCents: total, items: lines.length, methods: payRows.map((p) => p.method) } })
    return { saleId, number: num, totalCents: total, changeCents: payRows.reduce((s, p) => s + (p.change ?? 0), 0) }
  })()
}

/** Cancela venda inteira: estorna financeiro, devolve estoque (movimento compensatório) e cancela fiado. Não apaga nada. */
export function cancelSale(ctx: Ctx, raw: unknown) {
  const input = cancelSaleInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const sale = ctx.db.prepare(`SELECT * FROM sales WHERE id=?`).get(input.saleId) as { id: string; number: number; status: string; total_cents: number } | undefined
    if (!sale) throw new DomainError('not_found', 'Venda não encontrada')
    if (sale.status === 'cancelada') throw new DomainError('already_cancelled', 'Esta venda já foi cancelada')
    if (ctx.db.prepare(`SELECT 1 FROM sale_returns WHERE sale_id=?`).get(sale.id))
      throw new DomainError('has_returns', 'Esta venda já tem devolução registrada; use devolução para os itens restantes')
    const items = ctx.db.prepare(`SELECT product_id, quantity, unit_cost_cents FROM sale_items WHERE sale_id=?`).all(sale.id) as
      Array<{ product_id: string; quantity: number; unit_cost_cents: number }>
    for (const it of items) {
      recordMovement(ctx, { productId: it.product_id, type: 'cancelamento', quantity: it.quantity, unitCostCents: it.unit_cost_cents,
        personId: input.personId, note: `Cancelamento da venda #${sale.number}: ${input.reason}`, refType: 'sale', refId: sale.id })
    }
    const desc = `Estorno da venda #${sale.number}`
    reverseTxByRef(ctx, 'sale', sale.id, input.personId, desc)
    // recebimentos posteriores do fiado dessa venda
    const recs = ctx.db.prepare(`SELECT id FROM receivables WHERE origin_type='sale' AND origin_id=?`).all(sale.id) as Array<{ id: string }>
    for (const r of recs) {
      reverseTxByRef(ctx, 'receivable', r.id, input.personId, desc)
      ctx.db.prepare(`UPDATE receivables SET status='cancelada', updated_at=? WHERE id=?`).run(iso(ctx), r.id)
    }
    ctx.db.prepare(`UPDATE sales SET status='cancelada', cancelled_at=?, cancel_reason=?, cancelled_by=?, updated_at=? WHERE id=?`)
      .run(iso(ctx), input.reason, input.personId, iso(ctx), sale.id)
    recordAudit(ctx, { action: 'sale.cancel', entity: 'sale', entityId: sale.id, personId: input.personId,
      before: { status: 'concluida' }, after: { status: 'cancelada' }, reason: input.reason })
    return { saleId: sale.id }
  })()
}

/** Devolução total/parcial de itens. Reabre estoque, abate fiado em aberto e reembolsa o restante. */
export function returnSaleItems(ctx: Ctx, raw: unknown) {
  const input = returnInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const sale = ctx.db.prepare(`SELECT id,number,status FROM sales WHERE id=?`).get(input.saleId) as { id: string; number: number; status: string } | undefined
    if (!sale) throw new DomainError('not_found', 'Venda não encontrada')
    if (sale.status === 'cancelada') throw new DomainError('cancelled', 'Venda cancelada não aceita devolução')
    const returnId = ctx.newId()
    ctx.db.prepare(`INSERT INTO sale_returns (id,sale_id,occurred_at,reason,person_id,refund_cents,refund_method,created_at) VALUES (?,?,?,?,?,0,?,?)`)
      .run(returnId, sale.id, iso(ctx), input.reason, input.personId, input.refundMethod, iso(ctx))
    let totalRefund = 0
    for (const r of input.items) {
      const it = ctx.db.prepare(`SELECT * FROM sale_items WHERE id=? AND sale_id=?`).get(r.saleItemId, sale.id) as
        | { id: string; product_id: string; quantity: number; unit_cost_cents: number; total_cents: number; description: string } | undefined
      if (!it) throw new DomainError('not_found', 'Item não pertence a esta venda')
      const done = ctx.db.prepare(`SELECT COALESCE(SUM(quantity),0) q, COALESCE(SUM(refund_cents),0) c FROM sale_return_items WHERE sale_item_id=?`).get(it.id) as { q: number; c: number }
      const remaining = it.quantity - done.q
      if (r.quantity > remaining) throw new DomainError('over_return', `Só é possível devolver ${remaining} de "${it.description}"`)
      const refund = r.quantity === remaining ? it.total_cents - done.c : Math.round((it.total_cents * r.quantity) / it.quantity)
      ctx.db.prepare(`INSERT INTO sale_return_items (id,return_id,sale_item_id,quantity,refund_cents) VALUES (?,?,?,?,?)`).run(ctx.newId(), returnId, it.id, r.quantity, refund)
      recordMovement(ctx, { productId: it.product_id, type: 'devolucao', quantity: r.quantity, unitCostCents: it.unit_cost_cents,
        personId: input.personId, note: `Devolução da venda #${sale.number}: ${input.reason}`, refType: 'sale_return', refId: returnId })
      totalRefund += refund
    }
    // Primeiro abate o fiado em aberto; só o restante sai do caixa
    let credited = 0
    const rec = ctx.db.prepare(`SELECT * FROM receivables WHERE origin_type='sale' AND origin_id=? AND status='aberta'`).get(sale.id) as
      | { id: string; amount_cents: number; paid_cents: number; credited_cents: number } | undefined
    if (rec) {
      credited = Math.min(totalRefund, rec.amount_cents - rec.paid_cents - rec.credited_cents)
      const newCred = rec.credited_cents + credited
      ctx.db.prepare(`UPDATE receivables SET credited_cents=?, status=?, updated_at=? WHERE id=?`)
        .run(newCred, rec.paid_cents + newCred >= rec.amount_cents ? 'paga' : 'aberta', iso(ctx), rec.id)
    }
    const cashRefund = totalRefund - credited
    if (cashRefund > 0) {
      postTx(ctx, { accountId: accountFor(input.refundMethod), direction: 'out', amountCents: cashRefund, categoryId: CAT.salePart,
        description: `Devolução da venda #${sale.number}`, method: input.refundMethod, personId: input.personId, refType: 'sale_return', refId: returnId })
    }
    ctx.db.prepare(`UPDATE sale_returns SET refund_cents=?, credited_receivable_cents=? WHERE id=?`).run(cashRefund, credited, returnId)
    recordAudit(ctx, { action: 'sale.return', entity: 'sale_return', entityId: returnId, personId: input.personId,
      after: { saleId: sale.id, totalRefund, credited, cashRefund }, reason: input.reason })
    return { returnId, totalRefundCents: totalRefund, creditedCents: credited, paidBackCents: cashRefund }
  })()
}

export function getSale(ctx: Ctx, saleId: string) {
  const sale = ctx.db.prepare(`SELECT s.*, c.name AS customer_name, p.name AS person_name FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN people p ON p.id=s.person_id WHERE s.id=?`).get(saleId)
  const items = ctx.db.prepare(`SELECT si.*, COALESCE((SELECT SUM(quantity) FROM sale_return_items r WHERE r.sale_item_id=si.id),0) AS returned_qty FROM sale_items si WHERE sale_id=?`).all(saleId)
  const payments = ctx.db.prepare(`SELECT * FROM sale_payments WHERE sale_id=?`).all(saleId)
  return { sale, items, payments }
}

export function listSales(ctx: Ctx, fromIso: string, toIso: string) {
  return ctx.db.prepare(`SELECT s.*, c.name AS customer_name FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE occurred_at>=? AND occurred_at<? ORDER BY number DESC`).all(fromIso, toIso)
}

export function createCustomer(ctx: Ctx, name: string, phone?: string | null): string {
  const n = name.trim()
  if (n.length < 2) throw new DomainError('invalid_name', 'Informe o nome do cliente')
  const id = ctx.newId()
  ctx.db.prepare(`INSERT INTO customers (id,name,phone,created_at,updated_at) VALUES (?,?,?,?,?)`).run(id, n, phone ?? null, iso(ctx), iso(ctx))
  recordAudit(ctx, { action: 'customer.create', entity: 'customer', entityId: id, after: { name: n } })
  return id
}
