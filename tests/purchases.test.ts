import { describe, it, expect } from 'vitest'
import { makeCtx, addProduct, OWNER, count } from './helpers'
import { registerPurchase, payPayable } from '../src/application/purchases'
import { getStock } from '../src/application/inventory'
import { accountBalance, ACCOUNT } from '../src/application/finance'

const prod = (db: any, id: string) => db.prepare('SELECT avg_cost_cents c FROM products WHERE id=?').get(id).c

describe('entrada de mercadoria', () => {
  it('atualiza estoque e custo médio ponderado', () => {
    const { ctx, db } = makeCtx()
    const id = addProduct(ctx, { costCents: 1000 }, 10, 1000)
    registerPurchase(ctx, { personId: OWNER, paymentMethod: 'dinheiro', paidCents: 20000, items: [{ productId: id, quantity: 10, unitCostCents: 2000 }] })
    expect(getStock(ctx, id)).toBe(20); expect(prod(db, id)).toBe(1500)
  })
  it('compra paga: saída financeira só do valor pago, sem conta a pagar', () => {
    const { ctx, db } = makeCtx(); const id = addProduct(ctx)
    registerPurchase(ctx, { personId: OWNER, paymentMethod: 'pix', paidCents: 10000, items: [{ productId: id, quantity: 5, unitCostCents: 2000 }] })
    expect(accountBalance(ctx, ACCOUNT.bank)).toBe(-10000); expect(count(db, 'payables')).toBe(0)
  })
  it('pagamento parcial: paga parte, o resto vira conta a pagar', () => {
    const { ctx, db } = makeCtx(); const id = addProduct(ctx)
    const r = registerPurchase(ctx, { personId: OWNER, paymentMethod: 'dinheiro', paidCents: 4000, dueDate: '2026-12-10', items: [{ productId: id, quantity: 5, unitCostCents: 2000 }] })
    expect(r.pendingCents).toBe(6000)
    expect(accountBalance(ctx, ACCOUNT.cash)).toBe(-4000)
    expect(db.prepare('SELECT amount_cents a FROM payables').get()).toEqual({ a: 6000 })
  })
  it('não contabiliza a despesa duas vezes ao quitar a conta a pagar', () => {
    const { ctx, db } = makeCtx(); const id = addProduct(ctx)
    registerPurchase(ctx, { personId: OWNER, paymentMethod: 'dinheiro', paidCents: 4000, dueDate: '2026-12-10', items: [{ productId: id, quantity: 5, unitCostCents: 2000 }] })
    const pid = (db.prepare('SELECT id FROM payables').get() as { id: string }).id
    payPayable(ctx, { payableId: pid, personId: OWNER, amountCents: 6000, method: 'pix' })
    const out = (db.prepare(`SELECT SUM(amount_cents) s FROM financial_transactions WHERE direction='out' AND category_id='cat_merchandise'`).get() as { s: number }).s
    expect(out).toBe(10000) // exatamente o total da compra
    expect(() => payPayable(ctx, { payableId: pid, personId: OWNER, amountCents: 1, method: 'pix' })).toThrow(/não está em aberto/)
  })
  it('rollback: item inválido desfaz a compra inteira', () => {
    const { ctx, db } = makeCtx(); const id = addProduct(ctx)
    expect(() => registerPurchase(ctx, { personId: OWNER, paymentMethod: 'dinheiro', paidCents: 100, items: [{ productId: id, quantity: 1, unitCostCents: 100 }, { productId: 'nope', quantity: 1, unitCostCents: 100 }] })).toThrow()
    expect(count(db, 'purchases')).toBe(0); expect(count(db, 'financial_transactions')).toBe(0); expect(getStock(ctx, id)).toBe(0)
  })
  it('valor pago maior que o total é recusado', () => {
    const { ctx } = makeCtx(); const id = addProduct(ctx)
    expect(() => registerPurchase(ctx, { personId: OWNER, paymentMethod: 'pix', paidCents: 99999, items: [{ productId: id, quantity: 1, unitCostCents: 100 }] })).toThrow(/maior/)
  })
})
