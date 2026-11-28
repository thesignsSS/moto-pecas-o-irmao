import { openMemoryDatabase } from '../src/database/connection'
import { migrate } from '../src/database/migrator'
import { createCtx, type Ctx } from '../src/application/context'
import { createProduct } from '../src/application/products'
import { registerPurchase } from '../src/application/purchases'
import { manualStockMovement } from '../src/application/inventory'
import { openCash } from '../src/application/cash'

export const OWNER = 'person_owner'

/** Por padrão já abre o caixa (regra: nada de venda/serviço/pagamento com caixa fechado). */
export function makeCtx(startIso = '2026-11-27T15:00:00.000Z', opts: { cash?: boolean } = {}) {
  const db = openMemoryDatabase()
  migrate(db)
  let n = 0
  const clock = { t: new Date(startIso) }
  const ctx: Ctx = createCtx(db, { now: () => new Date(clock.t), newId: () => `id-${String(++n).padStart(6, '0')}` })
  if (opts.cash !== false) openCash(ctx, { personId: OWNER, openingCents: 0 })
  return { ctx, db, clock }
}

export function addProduct(ctx: Ctx, over: Record<string, unknown> = {}, stock = 0, unitCost?: number) {
  const id = createProduct(ctx, { name: 'Pastilha de freio', priceCents: 5000, costCents: 2000, ...over })
  if (stock > 0) manualStockMovement(ctx, { productId: id, type: 'inventario_inicial', quantity: stock, unitCostCents: unitCost ?? (over.costCents as number | undefined) ?? 2000, personId: OWNER })
  return id
}

export const count = (db: ReturnType<typeof makeCtx>['db'], table: string) =>
  (db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n

export { registerPurchase }
