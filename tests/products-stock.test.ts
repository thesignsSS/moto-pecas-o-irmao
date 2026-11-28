import { describe, it, expect } from 'vitest'
import { makeCtx, addProduct, OWNER } from './helpers'
import { createProduct, findByCode, searchProducts, generateInternalBarcode, previewProductCsv, commitProductCsv } from '../src/application/products'
import { getStock, manualStockMovement, applyStockCount, recordMovement, stockSummary, lowStock } from '../src/application/inventory'

describe('produtos', () => {
  it('preserva zeros à esquerda e impede código de barras duplicado', () => {
    const { ctx } = makeCtx()
    const id = createProduct(ctx, { name: 'Vela', barcode: '0000123456', priceCents: 1000 })
    expect((findByCode(ctx, '0000123456') as { id: string }).id).toBe(id)
    expect(findByCode(ctx, '123456')).toBeUndefined()
    expect(() => createProduct(ctx, { name: 'Outra', barcode: '0000123456' })).toThrow(/já cadastrado/)
  })
  it('busca por nome, SKU e código de barras', () => {
    const { ctx } = makeCtx()
    const id = addProduct(ctx, { name: 'Corrente 428H', sku: 'COR-428', barcode: '789' })
    for (const q of ['corrente', 'COR-428', '789', 'cor 428']) expect((searchProducts(ctx, q) as Array<{ id: string }>).map((p) => p.id)).toContain(id)
  })
  it('gera código interno EAN-13 único', () => {
    const { ctx } = makeCtx()
    const a = addProduct(ctx, { name: 'A' }), b = addProduct(ctx, { name: 'B' })
    const ca = generateInternalBarcode(ctx, a), cb = generateInternalBarcode(ctx, b)
    expect(ca).not.toBe(cb); expect(generateInternalBarcode(ctx, a)).toBe(ca)
  })
})

describe('estoque', () => {
  it('estoque é derivado das movimentações', () => {
    const { ctx } = makeCtx()
    const id = addProduct(ctx, {}, 10)
    manualStockMovement(ctx, { productId: id, type: 'perda', quantity: 3, personId: OWNER, note: 'caiu' })
    manualStockMovement(ctx, { productId: id, type: 'avaria', quantity: 1, personId: OWNER })
    expect(getStock(ctx, id)).toBe(6)
  })
  it('impede estoque negativo por padrão', () => {
    const { ctx } = makeCtx()
    const id = addProduct(ctx, {}, 2)
    expect(() => manualStockMovement(ctx, { productId: id, type: 'perda', quantity: 3, personId: OWNER })).toThrow(/insuficiente/)
    expect(getStock(ctx, id)).toBe(2)
  })
  it('ajuste exige motivo', () => {
    const { ctx } = makeCtx(); const id = addProduct(ctx, {}, 2)
    expect(() => manualStockMovement(ctx, { productId: id, type: 'ajuste', quantity: 1, personId: OWNER })).toThrow(/motivo/)
  })
  it('conferência física registra divergência e gera ajuste', () => {
    const { ctx, db } = makeCtx()
    const a = addProduct(ctx, { name: 'A' }, 10), b = addProduct(ctx, { name: 'B' }, 5)
    const r = applyStockCount(ctx, { personId: OWNER, items: [{ productId: a, countedQty: 8 }, { productId: b, countedQty: 5 }] })
    expect(r.divergences).toEqual([{ productId: a, expected: 10, counted: 8, difference: -2 }])
    expect(getStock(ctx, a)).toBe(8); expect(getStock(ctx, b)).toBe(5)
    expect((db.prepare(`SELECT COUNT(*) n FROM stock_count_items WHERE difference<>0`).get() as { n: number }).n).toBe(1)
  })
  it('valor do estoque a custo e a preço de venda; estoque baixo', () => {
    const { ctx } = makeCtx()
    const id = addProduct(ctx, { costCents: 1000, priceCents: 2500, minStock: 5 }, 4, 1000)
    expect(stockSummary(ctx)).toMatchObject({ costValueCents: 4000, saleValueCents: 10000, lowStockCount: 1 })
    expect(lowStock(ctx)[0].id).toBe(id)
  })
  it('recordMovement rejeita quantidade zero', () => {
    const { ctx } = makeCtx(); const id = addProduct(ctx)
    expect(() => recordMovement(ctx, { productId: id, type: 'ajuste', quantity: 0 })).toThrow()
  })
})

describe('importação CSV', () => {
  const csv = 'Nome;Código de barras;Custo;Preço;Estoque\nVela;0012;10,00;25,50;4\nSem preço ok;;;;\n;;1;2;1\nVela2;0012;1;2;1\n'
  it('gera prévia com erros por linha', () => {
    const { ctx } = makeCtx()
    const p = previewProductCsv(ctx, csv)
    expect(p.validCount).toBe(2); expect(p.errorCount).toBe(2)
    expect(p.rows[0].data?.priceCents).toBe(2550)
  })
  it('importa só válidos e cria inventário inicial', () => {
    const { ctx } = makeCtx()
    expect(commitProductCsv(ctx, csv, OWNER)).toEqual({ created: 2, skipped: 2 })
    const v = findByCode(ctx, '0012') as { id: string; avg_cost_cents: number }
    expect(getStock(ctx, v.id)).toBe(4); expect(v.avg_cost_cents).toBe(1000)
  })
})
