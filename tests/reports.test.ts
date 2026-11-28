import { describe, it, expect } from 'vitest'
import { makeCtx, addProduct, OWNER } from './helpers'
import { finalizeSale, getSale, returnSaleItems, cancelSale } from '../src/application/sales'
import { registerExpense, transferBetweenAccounts, accountBalance, ACCOUNT, createExpenseCategory, listAccounts } from '../src/application/finance'
import * as w from '../src/application/workshop'
import * as rep from '../src/application/reports'
import { toCsv, csvCell } from '../src/shared/csv'

const R = { from: '2026-11-27T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z' }

function scenario() {
  const t = makeCtx()
  const { ctx } = t
  const p = addProduct(ctx, { name: 'Pneu', priceCents: 5000, costCents: 2000 }, 10, 2000)
  const sale = finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 2 }], payments: [{ method: 'pix', amountCents: 10000 }] })
  const item = (getSale(ctx, sale.saleId).items[0] as { id: string }).id
  returnSaleItems(ctx, { saleId: sale.saleId, personId: OWNER, reason: 'Defeito', refundMethod: 'pix', items: [{ saleItemId: item, quantity: 1 }] })
  const part = addProduct(ctx, { name: 'Vela', priceCents: 3000, costCents: 1000 }, 5, 1000)
  const m1 = w.createMechanic(ctx, { name: 'João', profile: { model: 'percentual', shareBp: 4000 } })
  const m2 = w.createMechanic(ctx, { name: 'Lia', profile: { model: 'independente', kind: 'fixo', cents: 1500 } })
  w.registerQuickService(ctx, { personId: OWNER, mechanicId: m1, description: 'Serviço João', laborCents: 10000, parts: [{ productId: part, quantity: 1 }], payments: [{ method: 'pix', amountCents: 13000 }] })
  w.registerQuickService(ctx, { personId: OWNER, mechanicId: m2, description: 'Serviço Lia', laborCents: 8000, payments: [{ method: 'pix', amountCents: 8000 }] })
  registerExpense(ctx, { personId: OWNER, categoryId: 'cat_rent', amountCents: 20000, method: 'pix' })
  return { ...t, p, sale, part }
}

describe('DRE', () => {
  it('fecha as contas: faturamento, CMV, comissão, despesa e independente', () => {
    const { ctx } = scenario()
    const d = rep.dre(ctx, R)
    expect(d.totals).toEqual({ salesCents: 5000, servicesCents: 14500, revenueCents: 19500, cmvCents: 3000, grossCents: 16500, commissionCents: 4000, expensesCents: 20000, resultCents: -7500 })
    const memo = Object.fromEntries(d.lines.map((l) => [l.key, l.cents]))
    expect(memo.m_independent).toBe(6500)
    expect(memo.sales).toBe(10000); expect(memo.returns).toBe(-5000)
  })
  it('compra de estoque não é despesa; período vazio dá zero', () => {
    const { ctx } = scenario()
    expect(rep.dre(ctx, R).lines.some((l) => l.label.includes('Compra de mercadorias'))).toBe(false)
    expect(rep.dre(ctx, { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' }).totals.revenueCents).toBe(0)
  })
  it('venda cancelada e serviço cancelado saem do faturamento', () => {
    const { ctx, p } = scenario()
    const s = finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'pix', amountCents: 5000 }] })
    expect(rep.dre(ctx, R).totals.revenueCents).toBe(24500)
    cancelSale(ctx, { saleId: s.saleId, personId: OWNER, reason: 'Erro de digitação' })
    expect(rep.dre(ctx, R).totals.revenueCents).toBe(19500)
  })
  it('consolidado de 30 dias: 30 linhas e total bate com a DRE do dia', () => {
    const { ctx } = scenario()
    const c = rep.consolidated(ctx, '2026-11-27T15:00:00.000Z')
    expect(c.rows).toHaveLength(30)
    expect(c.total.revenue).toBe(19500)
    expect(() => rep.consolidated(ctx, undefined, 0)).toThrow()
  })
})

describe('relatórios', () => {
  it('vendas por forma de pagamento e produtos com margem líquida de devolução', () => {
    const { ctx } = scenario()
    const s = rep.salesReport(ctx, R)
    expect(s).toMatchObject({ totalCents: 10000, count: 1, byMethod: [{ method: 'pix', cents: 10000 }] })
    const pr = rep.productsReport(ctx, R) as Array<{ name: string; qty: number; revenue: number; cost: number; margin: number }>
    expect(pr.find((x) => x.name === 'Pneu')).toMatchObject({ qty: 1, revenue: 5000, cost: 2000, margin: 3000 })
    expect(pr.find((x) => x.name === 'Vela')).toMatchObject({ qty: 1, revenue: 3000, cost: 1000, margin: 2000 })
  })
  it('extrato com saldo anterior e corrente', () => {
    const { ctx } = scenario()
    const st = rep.accountStatement(ctx, ACCOUNT.bank, R)
    expect(st.openingCents).toBe(0)
    expect(st.closingCents).toBe(accountBalance(ctx, ACCOUNT.bank))
    expect(st.rows.at(-1)!.balance_cents).toBe(st.closingCents)
    expect(rep.accountStatement(ctx, ACCOUNT.bank, { from: '2026-11-28T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z' }).openingCents).toBe(st.closingCents)
    expect(() => rep.accountStatement(ctx, 'nope', R)).toThrow(/não encontrada/)
  })
  it('divergências listam cancelamento e devolução com motivo', () => {
    const { ctx, p } = scenario()
    const s = finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'pix', amountCents: 5000 }] })
    cancelSale(ctx, { saleId: s.saleId, personId: OWNER, reason: 'Cliente desistiu' })
    const kinds = rep.divergences(ctx, R).rows.map((r) => `${r.kind}|${r.reason}`)
    expect(kinds).toContain('Venda cancelada|Cliente desistiu'); expect(kinds).toContain('Devolução|Defeito')
  })
})

describe('transferências e categorias', () => {
  it('transfere cartão → banco sem virar receita/despesa e valida saldo', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 5000 }, 5)
    finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'credito', amountCents: 5000 }] })
    transferBetweenAccounts(ctx, { personId: OWNER, fromAccountId: ACCOUNT.card, toAccountId: ACCOUNT.bank, amountCents: 3000 })
    expect(listAccounts(ctx).map((a) => [a.id, a.balanceCents])).toEqual([[ACCOUNT.bank, 3000], [ACCOUNT.card, 2000], [ACCOUNT.cash, 0]])
    expect(() => transferBetweenAccounts(ctx, { personId: OWNER, fromAccountId: ACCOUNT.card, toAccountId: ACCOUNT.bank, amountCents: 2001 })).toThrow(/Saldo insuficiente/)
    expect(() => transferBetweenAccounts(ctx, { personId: OWNER, fromAccountId: ACCOUNT.bank, toAccountId: ACCOUNT.bank, amountCents: 1 })).toThrow(/diferentes/)
    expect(rep.dre(ctx, R).totals.expensesCents).toBe(0)
  })
  it('categoria de despesa personalizada entra na DRE; nome duplicado é recusado', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 9000 }, 5)
    finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'pix', amountCents: 9000 }] })
    const cat = createExpenseCategory(ctx, { personId: OWNER, name: 'Marketing' })
    expect(() => createExpenseCategory(ctx, { personId: OWNER, name: 'marketing' })).toThrow(/Já existe/)
    registerExpense(ctx, { personId: OWNER, categoryId: cat, amountCents: 1000, method: 'pix' })
    expect(rep.dre(ctx, R).lines.find((l) => l.label === '(−) Marketing')?.cents).toBe(-1000)
  })
})

describe('CSV', () => {
  it('formata dinheiro em pt-BR, usa ; e escapa aspas e quebras', () => {
    const csv = toCsv([{ key: 'a', label: 'Nome' }, { key: 'b', label: 'Valor', type: 'money' }], [{ a: 'Pneu "aro 17"; novo', b: 123456 }, { a: 'x', b: -50 }])
    expect(csv).toBe('Nome;Valor\r\n"Pneu ""aro 17""; novo";1234,56\r\nx;-0,50\r\n')
  })
  it('neutraliza fórmulas em texto', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`)
    expect(csvCell('+55 85 9999')).toBe("'+55 85 9999")
    expect(csvCell(-5, 'int')).toBe('-5')
  })
})
