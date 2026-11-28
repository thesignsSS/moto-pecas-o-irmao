import type { Ctx } from './context'
import { iso } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { weightedAverageCost } from '../domain/inventory'
import { manualStockInput, stockCountInput, type MovementType } from '../shared/schemas'

export function getStock(ctx: Ctx, productId: string): number {
  const r = ctx.db.prepare(`SELECT COALESCE(SUM(quantity),0) AS q FROM stock_movements WHERE product_id=?`).get(productId) as { q: number }
  return r.q
}
export function allowNegativeStock(ctx: Ctx): boolean {
  const r = ctx.db.prepare(`SELECT value FROM settings WHERE key='allow_negative_stock'`).get() as { value: string } | undefined
  return r?.value === '1'
}

/** Tipos de entrada que entram na média ponderada com o custo informado. */
const COSTED_IN: MovementType[] = ['inventario_inicial', 'compra', 'devolucao', 'cancelamento']

export type MovementArgs = {
  productId: string
  type: MovementType
  quantity: number // assinada
  unitCostCents?: number
  personId?: string | null
  note?: string | null
  refType?: string | null
  refId?: string | null
  occurredAt?: string
}

/**
 * ÚNICO ponto de escrita em stock_movements. Deve rodar dentro de transação.
 * Bloqueia estoque negativo (salvo configuração) e mantém o custo médio.
 */
export function recordMovement(ctx: Ctx, m: MovementArgs): string {
  if (!Number.isInteger(m.quantity) || m.quantity === 0) throw new DomainError('invalid_qty', 'Quantidade inválida')
  const p = ctx.db.prepare(`SELECT id,name,avg_cost_cents FROM products WHERE id=?`).get(m.productId) as
    | { id: string; name: string; avg_cost_cents: number } | undefined
  if (!p) throw new DomainError('not_found', 'Produto não encontrado')
  const current = getStock(ctx, m.productId)
  if (m.quantity < 0 && current + m.quantity < 0 && !allowNegativeStock(ctx)) {
    throw new DomainError('negative_stock', `Estoque insuficiente de "${p.name}": disponível ${current}, solicitado ${-m.quantity}`)
  }
  let unitCost = m.unitCostCents ?? p.avg_cost_cents
  if (m.quantity > 0 && COSTED_IN.includes(m.type)) {
    const avg = weightedAverageCost(current, p.avg_cost_cents, m.quantity, unitCost)
    ctx.db.prepare(`UPDATE products SET avg_cost_cents=?, updated_at=? WHERE id=?`).run(avg, iso(ctx), m.productId)
  } else if (m.quantity < 0) {
    unitCost = m.unitCostCents ?? p.avg_cost_cents // saída valorizada ao custo médio vigente
  }
  const id = ctx.newId()
  ctx.db
    .prepare(
      `INSERT INTO stock_movements (id,product_id,type,quantity,unit_cost_cents,occurred_at,person_id,note,ref_type,ref_id,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(id, m.productId, m.type, m.quantity, unitCost, m.occurredAt ?? iso(ctx), m.personId ?? null, m.note ?? null, m.refType ?? null, m.refId ?? null, iso(ctx))
  return id
}

/** Inventário inicial, perda, avaria e ajuste manual. Perda/avaria sempre reduzem o estoque. */
export function manualStockMovement(ctx: Ctx, raw: unknown): string {
  const input = manualStockInput.parse(raw)
  return ctx.db.transaction(() => {
    let q = input.quantity
    if (input.type === 'perda' || input.type === 'avaria') q = -Math.abs(q)
    if (input.type === 'inventario_inicial') q = Math.abs(q)
    if (input.type === 'ajuste' && !input.note) throw new DomainError('reason_required', 'Informe o motivo do ajuste')
    const id = recordMovement(ctx, {
      productId: input.productId, type: input.type, quantity: q, unitCostCents: input.unitCostCents,
      personId: input.personId, note: input.note, refType: 'manual'
    })
    recordAudit(ctx, { action: `stock.${input.type}`, entity: 'stock_movement', entityId: id, personId: input.personId,
      after: { productId: input.productId, quantity: q }, reason: input.note })
    return id
  })()
}

/** Conferência física: registra divergências e gera ajustes compensatórios. */
export function applyStockCount(ctx: Ctx, raw: unknown) {
  const input = stockCountInput.parse(raw)
  return ctx.db.transaction(() => {
    const countId = ctx.newId()
    ctx.db.prepare(`INSERT INTO stock_counts (id,counted_at,person_id,note,created_at) VALUES (?,?,?,?,?)`)
      .run(countId, iso(ctx), input.personId, input.note ?? null, iso(ctx))
    const divergences: Array<{ productId: string; expected: number; counted: number; difference: number }> = []
    for (const it of input.items) {
      const expected = getStock(ctx, it.productId)
      const diff = it.countedQty - expected
      let movId: string | null = null
      if (diff !== 0) {
        movId = recordMovement(ctx, {
          productId: it.productId, type: 'ajuste', quantity: diff, personId: input.personId,
          note: `Conferência física (esperado ${expected}, contado ${it.countedQty})`, refType: 'stock_count', refId: countId
        })
        divergences.push({ productId: it.productId, expected, counted: it.countedQty, difference: diff })
      }
      ctx.db.prepare(`INSERT INTO stock_count_items (id,count_id,product_id,expected_qty,counted_qty,difference,movement_id) VALUES (?,?,?,?,?,?,?)`)
        .run(ctx.newId(), countId, it.productId, expected, it.countedQty, diff, movId)
    }
    recordAudit(ctx, { action: 'stock.count', entity: 'stock_count', entityId: countId, personId: input.personId,
      after: { items: input.items.length, divergences: divergences.length } })
    return { countId, divergences }
  })()
}

export function movementHistory(ctx: Ctx, productId: string) {
  return ctx.db.prepare(
    `SELECT m.*, p.name AS person_name FROM stock_movements m LEFT JOIN people p ON p.id=m.person_id
     WHERE product_id=? ORDER BY occurred_at DESC, created_at DESC`).all(productId)
}

export function stockSummary(ctx: Ctx) {
  const totals = ctx.db.prepare(
    `SELECT COALESCE(SUM(s.q * p.avg_cost_cents),0) AS cost_value, COALESCE(SUM(s.q * p.price_cents),0) AS sale_value
     FROM products p JOIN (SELECT product_id, SUM(quantity) q FROM stock_movements GROUP BY product_id) s ON s.product_id=p.id
     WHERE s.q > 0 AND p.active=1`).get() as { cost_value: number; sale_value: number }
  const low = lowStock(ctx)
  return { costValueCents: totals.cost_value, saleValueCents: totals.sale_value, lowStockCount: low.length }
}

export function lowStock(ctx: Ctx) {
  return ctx.db.prepare(
    `SELECT p.id, p.name, p.sku, p.min_stock, COALESCE(s.q,0) AS stock
     FROM products p LEFT JOIN (SELECT product_id, SUM(quantity) q FROM stock_movements GROUP BY product_id) s ON s.product_id=p.id
     WHERE p.active=1 AND p.min_stock > 0 AND COALESCE(s.q,0) <= p.min_stock ORDER BY (COALESCE(s.q,0) - p.min_stock)`).all() as
    Array<{ id: string; name: string; sku: string; min_stock: number; stock: number }>
}

export function topSellers(ctx: Ctx, fromIso: string, toIso: string, limit = 10) {
  return ctx.db.prepare(
    `SELECT p.id, p.name, -SUM(m.quantity) AS sold FROM stock_movements m JOIN products p ON p.id=m.product_id
     WHERE m.type IN ('venda','consumo_servico','devolucao','cancelamento') AND m.occurred_at>=? AND m.occurred_at<?
     GROUP BY p.id HAVING sold > 0 ORDER BY sold DESC LIMIT ?`).all(fromIso, toIso, limit)
}

export function productsWithoutMovement(ctx: Ctx, sinceIso: string) {
  return ctx.db.prepare(
    `SELECT p.id, p.name FROM products p WHERE p.active=1 AND NOT EXISTS
     (SELECT 1 FROM stock_movements m WHERE m.product_id=p.id AND m.occurred_at>=? AND m.type IN ('venda','consumo_servico'))`).all(sinceIso)
}
