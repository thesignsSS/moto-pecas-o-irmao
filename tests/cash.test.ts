import { describe, it, expect } from 'vitest'
import { makeCtx, addProduct, OWNER } from './helpers'
import { openCash, addSupply, addWithdrawal, closeCash, cashSummary, currentCash, dashboardToday, listClosedSessions } from '../src/application/cash'
import { finalizeSale } from '../src/application/sales'
import { registerExpense, accountBalance, ACCOUNT } from '../src/application/finance'

describe('caixa', () => {
  it('saldo esperado só considera dinheiro; PIX e cartão ficam em totais separados', () => {
    const { ctx } = makeCtx(undefined, { cash: false }); const p = addProduct(ctx, { priceCents: 1000 }, 50)
    const sid = openCash(ctx, { personId: OWNER, openingCents: 10000 })
    const s = (m: string, a: number) => finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: a / 1000 }], payments: [{ method: m, amountCents: a }] })
    s('dinheiro', 5000); s('pix', 3000); s('debito', 2000); s('credito', 1000)
    addSupply(ctx, { personId: OWNER, amountCents: 2000, counterpart: 'proprietario' })
    addWithdrawal(ctx, { personId: OWNER, amountCents: 4000, counterpart: 'banco', reason: 'Depósito' })
    const sum = cashSummary(ctx, sid)
    expect(sum.expectedCashCents).toBe(10000 + 5000 + 2000 - 4000)
    expect(sum).toMatchObject({ pixCents: 3000, cardCents: 3000, suppliesCents: 2000, withdrawalsCents: 4000 })
    expect(accountBalance(ctx, ACCOUNT.bank)).toBe(3000 + 4000) // pix + depósito (transferência, sem virar receita)
  })
  it('fechamento: divergência exige justificativa e fica registrada', () => {
    const { ctx } = makeCtx(undefined, { cash: false }); const p = addProduct(ctx, { priceCents: 1000 }, 5)
    openCash(ctx, { personId: OWNER, openingCents: 5000 })
    finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'dinheiro', amountCents: 1000 }] })
    expect(() => closeCash(ctx, { personId: OWNER, countedCents: 5500 })).toThrow(/justificativa/)
    const r = closeCash(ctx, { personId: OWNER, countedCents: 5500, note: 'Troco errado' })
    expect(r).toMatchObject({ expectedCents: 6000, differenceCents: -500 })
    expect(currentCash(ctx)).toBeNull(); expect(listClosedSessions(ctx)).toHaveLength(1)
  })
  it('fechamento sem divergência não exige justificativa', () => {
    const { ctx } = makeCtx(undefined, { cash: false }); openCash(ctx, { personId: OWNER, openingCents: 1000 })
    expect(closeCash(ctx, { personId: OWNER, countedCents: 1000 }).differenceCents).toBe(0)
  })
  it('só um caixa aberto; sangria não pode exceder o dinheiro esperado', () => {
    const { ctx } = makeCtx(undefined, { cash: false }); openCash(ctx, { personId: OWNER, openingCents: 1000 })
    expect(() => openCash(ctx, { personId: OWNER, openingCents: 1 })).toThrow(/já existe/i)
    expect(() => addWithdrawal(ctx, { personId: OWNER, amountCents: 5000, counterpart: 'proprietario' })).toThrow(/maior/)
  })
  it('com o caixa fechado nada de venda, serviço, compra, despesa ou recebimento', async () => {
    const { ctx } = makeCtx(undefined, { cash: false }); const p = addProduct(ctx, { priceCents: 1000 }, 5)
    const { createMechanic, openOrder, registerQuickService } = await import('../src/application/workshop')
    const { registerPurchase } = await import('../src/application/purchases')
    const msg = /caixa está fechado/
    expect(() => finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'pix', amountCents: 1000 }] })).toThrow(msg)
    expect(() => registerExpense(ctx, { personId: OWNER, categoryId: 'cat_rent', amountCents: 100, method: 'pix' })).toThrow(msg)
    expect(() => registerPurchase(ctx, { personId: OWNER, paymentMethod: 'pix', paidCents: 100, items: [{ productId: p, quantity: 1, unitCostCents: 100 }] })).toThrow(msg)
    const m = createMechanic(ctx, { name: 'Zé', profile: { model: 'proprietario' } })
    expect(() => openOrder(ctx, { personId: OWNER, mechanicId: m, description: 'Troca de óleo', laborCents: 1000 })).toThrow(msg)
    expect(() => registerQuickService(ctx, { personId: OWNER, mechanicId: m, description: 'Troca de óleo', laborCents: 1000 })).toThrow(msg)
    openCash(ctx, { personId: OWNER, openingCents: 0 })
    expect(() => finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'pix', amountCents: 1000 }] })).not.toThrow()
  })
  it('retirada do proprietário é classificada como retirada, não despesa', () => {
    const { ctx } = makeCtx(undefined, { cash: false }); openCash(ctx, { personId: OWNER, openingCents: 10000 })
    addWithdrawal(ctx, { personId: OWNER, amountCents: 3000, counterpart: 'proprietario' })
    expect(dashboardToday(ctx).expensesCents).toBe(0)
    registerExpense(ctx, { personId: OWNER, categoryId: 'cat_energy', amountCents: 2000, method: 'dinheiro' })
    expect(dashboardToday(ctx).expensesCents).toBe(2000)
    expect(() => registerExpense(ctx, { personId: OWNER, categoryId: 'cat_transfer', amountCents: 1, method: 'dinheiro' })).toThrow()
  })
  it('painel do dia: vendas, estoque baixo e saldo esperado', () => {
    const { ctx } = makeCtx(undefined, { cash: false }); const p = addProduct(ctx, { priceCents: 1000, minStock: 5 }, 6, 100)
    openCash(ctx, { personId: OWNER, openingCents: 1000 })
    finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 2 }], payments: [{ method: 'dinheiro', amountCents: 2000 }] })
    const d = dashboardToday(ctx)
    expect(d).toMatchObject({ partsSalesCents: 2000, expectedCashCents: 3000, cashOpen: true })
    expect(d.lowStock).toHaveLength(1)
  })
})
