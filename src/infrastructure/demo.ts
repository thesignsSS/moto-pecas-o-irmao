import type { Ctx } from '../application/context'
import { createProduct } from '../application/products'
import { registerPurchase } from '../application/purchases'
import { createSupplier } from '../application/queries'
import { openCash, closeCash } from '../application/cash'

/** Dados DEMONSTRATIVOS. Só são usados com MPOI_DEMO=1, em banco separado e com banner visível. */
export function seedDemo(ctx: Ctx): void {
  openCash(ctx, { personId: 'person_owner', openingCents: 0 }) // compras exigem caixa aberto
  const sup = createSupplier(ctx, 'Distribuidora Demo')
  const items: Array<[string, string, string | null, number, number, number, number]> = [
    ['Pastilha de freio CG 160', 'Freios', '7890000000011', 1800, 3500, 5, 12],
    ['Óleo 10W30 1L', 'Lubrificantes', '7890000000028', 2200, 3200, 6, 24],
    ['Corrente 428H 118L', 'Transmissão', '0000000000035', 4500, 8900, 3, 6],
    ['Vela NGK', 'Elétrica', '7890000000042', 900, 1800, 6, 20],
    ['Cabo de acelerador', 'Cabos', null, 1200, 2500, 4, 2]
  ]
  for (const [name, category, barcode, cost, price, min, qty] of items) {
    const id = createProduct(ctx, { name, category, barcode, costCents: cost, priceCents: price, minStock: min }, 'person_owner')
    registerPurchase(ctx, { personId: 'person_owner', supplierId: sup, paymentMethod: 'pix', paidCents: cost * qty, items: [{ productId: id, quantity: qty, unitCostCents: cost }] })
  }
  closeCash(ctx, { personId: 'person_owner', countedCents: 0 })
}
