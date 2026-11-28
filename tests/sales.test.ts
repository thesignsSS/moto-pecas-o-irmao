import { describe, it, expect } from 'vitest'
import { makeCtx, addProduct, OWNER, count } from './helpers'
import { finalizeSale, cancelSale, returnSaleItems, getSale, createCustomer } from '../src/application/sales'
import { getStock } from '../src/application/inventory'
import { accountBalance, ACCOUNT, receivePayment } from '../src/application/finance'

const sale = (ctx: any, items: any[], payments: any[], extra: any = {}) => finalizeSale(ctx, { personId: OWNER, items, payments, ...extra })

describe('venda', () => {
  it('finaliza: registra venda, itens com custo histórico, baixa estoque, recebimento e auditoria', () => {
    const { ctx, db } = makeCtx()
    const p = addProduct(ctx, { priceCents: 5000, costCents: 2000 }, 10, 2000)
    const r = sale(ctx, [{ productId: p, quantity: 2 }], [{ method: 'pix', amountCents: 10000 }])
    expect(r.totalCents).toBe(10000); expect(r.number).toBe(1)
    expect(getStock(ctx, p)).toBe(8)
    expect(db.prepare('SELECT unit_cost_cents c, total_cents t FROM sale_items').get()).toEqual({ c: 2000, t: 10000 })
    expect(accountBalance(ctx, ACCOUNT.bank)).toBe(10000)
    expect(db.prepare(`SELECT COUNT(*) n FROM audit_events WHERE action='sale.finalize'`).get()).toEqual({ n: 1 })
  })
  it('custo histórico não muda quando o custo médio muda depois', () => {
    const { ctx, db } = makeCtx()
    const p = addProduct(ctx, {}, 10, 1000)
    sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'pix', amountCents: 5000 }])
    db.prepare('UPDATE products SET avg_cost_cents=9999').run()
    expect((db.prepare('SELECT unit_cost_cents c FROM sale_items').get() as any).c).toBe(1000)
  })
  it('dinheiro: calcula troco e lança só o valor da venda no caixa', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 4550 }, 5)
    const r = sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'dinheiro', amountCents: 4550, tenderedCents: 5000 }])
    expect(r.changeCents).toBe(450); expect(accountBalance(ctx, ACCOUNT.cash)).toBe(4550)
  })
  it('dinheiro: valor recebido insuficiente é recusado', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, {}, 5)
    expect(() => sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'dinheiro', amountCents: 5000, tenderedCents: 4000 }])).toThrow()
  })
  it('pagamento misto: cada parte vai para a conta certa', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 10000 }, 5)
    sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'dinheiro', amountCents: 3000 }, { method: 'pix', amountCents: 4000 }, { method: 'credito', amountCents: 3000 }])
    expect(accountBalance(ctx, ACCOUNT.cash)).toBe(3000); expect(accountBalance(ctx, ACCOUNT.bank)).toBe(4000); expect(accountBalance(ctx, ACCOUNT.card)).toBe(3000)
  })
  it('pagamentos que não fecham com o total são recusados', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 1000 }, 5)
    expect(() => sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'pix', amountCents: 900 }])).toThrow(/não fecham/)
  })
  it('fiado exige cliente e cria conta a receber sem entrada financeira', () => {
    const { ctx, db } = makeCtx(); const p = addProduct(ctx, { priceCents: 8000 }, 5)
    expect(() => sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'fiado', amountCents: 8000 }])).toThrow(/cliente/)
    const c = createCustomer(ctx, 'João da Silva')
    sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'fiado', amountCents: 8000 }], { customerId: c })
    expect(db.prepare('SELECT amount_cents a, status s FROM receivables').get()).toEqual({ a: 8000, s: 'aberta' })
    expect(count(db, 'financial_transactions')).toBe(0)
  })
  it('venda parcial: parte paga + resto fiado; recebimento posterior quita sem duplicar', () => {
    const { ctx, db } = makeCtx(); const p = addProduct(ctx, { priceCents: 10000 }, 5); const c = createCustomer(ctx, 'Maria')
    sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'pix', amountCents: 4000 }, { method: 'fiado', amountCents: 6000 }], { customerId: c })
    const rid = (db.prepare('SELECT id FROM receivables').get() as any).id
    receivePayment(ctx, { receivableId: rid, personId: OWNER, amountCents: 2000, method: 'dinheiro' })
    expect(receivePayment(ctx, { receivableId: rid, personId: OWNER, amountCents: 4000, method: 'pix' }).pendingCents).toBe(0)
    expect((db.prepare('SELECT status s FROM receivables').get() as any).s).toBe('paga')
    expect(() => receivePayment(ctx, { receivableId: rid, personId: OWNER, amountCents: 1, method: 'pix' })).toThrow()
    const inc = (db.prepare(`SELECT SUM(amount_cents) s FROM financial_transactions WHERE direction='in'`).get() as any).s
    expect(inc).toBe(10000)
  })
  it('impede estoque negativo e faz rollback completo (nada gravado)', () => {
    const { ctx, db } = makeCtx()
    const a = addProduct(ctx, { name: 'A', priceCents: 1000 }, 5), b = addProduct(ctx, { name: 'B', priceCents: 1000 }, 1)
    expect(() => sale(ctx, [{ productId: a, quantity: 2 }, { productId: b, quantity: 3 }], [{ method: 'pix', amountCents: 5000 }])).toThrow(/insuficiente/)
    expect(count(db, 'sales')).toBe(0); expect(count(db, 'sale_items')).toBe(0); expect(count(db, 'financial_transactions')).toBe(0)
    expect(getStock(ctx, a)).toBe(5)
    expect(db.prepare(`SELECT COUNT(*) n FROM audit_events WHERE action='sale.finalize'`).get()).toEqual({ n: 0 })
  })
  it('desconto da venda é rateado sem perder centavos', () => {
    const { ctx, db } = makeCtx(); const a = addProduct(ctx, { name: 'A', priceCents: 3333 }, 5), b = addProduct(ctx, { name: 'B', priceCents: 3333 }, 5)
    sale(ctx, [{ productId: a, quantity: 1 }, { productId: b, quantity: 1 }], [{ method: 'pix', amountCents: 6000 }], { discountCents: 666 })
    expect((db.prepare('SELECT SUM(total_cents) s FROM sale_items').get() as any).s).toBe(6000)
  })
})

describe('cancelamento e devolução', () => {
  it('cancelar: estorno financeiro + estoque compensatório, histórico preservado, justificativa obrigatória', () => {
    const { ctx, db } = makeCtx(); const p = addProduct(ctx, { priceCents: 5000 }, 5)
    const { saleId } = sale(ctx, [{ productId: p, quantity: 2 }], [{ method: 'dinheiro', amountCents: 10000 }])
    expect(() => cancelSale(ctx, { saleId, personId: OWNER, reason: '' })).toThrow()
    cancelSale(ctx, { saleId, personId: OWNER, reason: 'Cliente desistiu' })
    expect(getStock(ctx, p)).toBe(5); expect(accountBalance(ctx, ACCOUNT.cash)).toBe(0)
    expect(count(db, 'sales')).toBe(1); expect(count(db, 'financial_transactions')).toBe(2); expect(count(db, 'sale_items')).toBe(1)
    expect((getSale(ctx, saleId).sale as any).status).toBe('cancelada')
    expect(() => cancelSale(ctx, { saleId, personId: OWNER, reason: 'de novo' })).toThrow(/já foi cancelada/)
  })
  it('cancelar venda fiada cancela o recebível', () => {
    const { ctx, db } = makeCtx(); const p = addProduct(ctx, { priceCents: 5000 }, 5); const c = createCustomer(ctx, 'Zé')
    const { saleId } = sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'fiado', amountCents: 5000 }], { customerId: c })
    cancelSale(ctx, { saleId, personId: OWNER, reason: 'Erro de lançamento' })
    expect((db.prepare('SELECT status s FROM receivables').get() as any).s).toBe('cancelada')
  })
  it('devolução parcial: devolve estoque, reembolsa proporcional, limita ao vendido', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 5000 }, 10)
    const { saleId } = sale(ctx, [{ productId: p, quantity: 3 }], [{ method: 'dinheiro', amountCents: 15000 }])
    const item = (getSale(ctx, saleId).items[0] as any).id
    const r = returnSaleItems(ctx, { saleId, personId: OWNER, reason: 'Peça errada', items: [{ saleItemId: item, quantity: 1 }] })
    expect(r.totalRefundCents).toBe(5000); expect(getStock(ctx, p)).toBe(8); expect(accountBalance(ctx, ACCOUNT.cash)).toBe(10000)
    expect(() => returnSaleItems(ctx, { saleId, personId: OWNER, reason: 'x y z', items: [{ saleItemId: item, quantity: 3 }] })).toThrow(/Só é possível/)
    const r2 = returnSaleItems(ctx, { saleId, personId: OWNER, reason: 'Resto', items: [{ saleItemId: item, quantity: 2 }] })
    expect(r2.totalRefundCents).toBe(10000); expect(accountBalance(ctx, ACCOUNT.cash)).toBe(0)
  })
  it('devolução de venda fiada abate primeiro o saldo a receber', () => {
    const { ctx, db } = makeCtx(); const p = addProduct(ctx, { priceCents: 5000 }, 5); const c = createCustomer(ctx, 'Ana')
    const { saleId } = sale(ctx, [{ productId: p, quantity: 1 }], [{ method: 'fiado', amountCents: 5000 }], { customerId: c })
    const item = (getSale(ctx, saleId).items[0] as any).id
    const r = returnSaleItems(ctx, { saleId, personId: OWNER, reason: 'Devolveu', items: [{ saleItemId: item, quantity: 1 }] })
    expect(r.creditedCents).toBe(5000); expect(r.paidBackCents).toBe(0)
    expect((db.prepare('SELECT status s FROM receivables').get() as any).s).toBe('paga')
    expect(count(db, 'financial_transactions')).toBe(0)
  })
  it('venda com devolução não pode ser cancelada por inteiro', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 5000 }, 5)
    const { saleId } = sale(ctx, [{ productId: p, quantity: 2 }], [{ method: 'pix', amountCents: 10000 }])
    const item = (getSale(ctx, saleId).items[0] as any).id
    returnSaleItems(ctx, { saleId, personId: OWNER, reason: 'Parcial', items: [{ saleItemId: item, quantity: 1 }], refundMethod: 'pix' })
    expect(() => cancelSale(ctx, { saleId, personId: OWNER, reason: 'Cancelar tudo' })).toThrow(/devolução/)
  })
})
