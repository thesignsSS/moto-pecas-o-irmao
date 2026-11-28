import { z } from 'zod'

export const cents = z.number().int().nonnegative()
export const posCents = z.number().int().positive()
export const qty = z.number().int().positive()
const id = z.string().min(1)
const optText = z.string().trim().max(500).optional().nullable()

export const paymentMethod = z.enum(['pix', 'dinheiro', 'debito', 'credito', 'fiado'])
export type PaymentMethod = z.infer<typeof paymentMethod>

/** Código de barras como TEXTO (preserva zeros à esquerda). */
export const barcodeSchema = z.string().trim().regex(/^[\x21-\x7E]{1,48}$/, 'Código de barras inválido')

export const productInput = z.object({
  name: z.string().trim().min(1, 'Informe o nome do produto').max(200),
  sku: z.string().trim().max(60).optional().nullable(),
  barcode: barcodeSchema.optional().nullable(),
  category: z.string().trim().max(80).optional().nullable(), // nome; criada se não existir
  brand: z.string().trim().max(80).optional().nullable(),
  compatibleModels: optText,
  costCents: cents.default(0),
  priceCents: cents.default(0),
  minStock: z.number().int().nonnegative().default(0),
  location: z.string().trim().max(80).optional().nullable(),
  supplierId: id.optional().nullable(),
  active: z.boolean().default(true)
})
export type ProductInput = z.input<typeof productInput>

export const movementType = z.enum([
  'inventario_inicial', 'compra', 'venda', 'consumo_servico', 'devolucao', 'perda', 'avaria', 'ajuste', 'cancelamento'
])
export type MovementType = z.infer<typeof movementType>

export const manualStockInput = z.object({
  productId: id,
  type: z.enum(['inventario_inicial', 'perda', 'avaria', 'ajuste']),
  quantity: z.number().int().refine((n) => n !== 0, 'Quantidade não pode ser zero'), // ajuste pode ser ±; perda/avaria são sempre saída
  unitCostCents: cents.optional(),
  note: z.string().trim().max(500).optional().nullable(),
  personId: id
})

export const stockCountInput = z.object({
  personId: id,
  note: optText,
  items: z.array(z.object({ productId: id, countedQty: z.number().int().nonnegative() })).min(1)
})

export const saleInput = z.object({
  personId: id,
  customerId: id.optional().nullable(),
  discountCents: cents.default(0),
  note: optText,
  items: z.array(z.object({
    productId: id,
    quantity: qty,
    unitPriceCents: cents.optional(),
    discountCents: cents.default(0)
  })).min(1, 'Adicione ao menos um item'),
  payments: z.array(z.object({
    method: paymentMethod,
    amountCents: posCents,
    tenderedCents: cents.optional()
  })).min(1, 'Informe a forma de pagamento')
})
export type SaleInput = z.input<typeof saleInput>

export const cancelSaleInput = z.object({
  saleId: id, personId: id,
  reason: z.string().trim().min(3, 'Informe a justificativa')
})
export const returnInput = z.object({
  saleId: id, personId: id,
  reason: z.string().trim().min(3, 'Informe a justificativa'),
  refundMethod: z.enum(['dinheiro', 'pix', 'debito', 'credito']).default('dinheiro'),
  items: z.array(z.object({ saleItemId: id, quantity: qty })).min(1)
})

export const purchaseInput = z.object({
  personId: id,
  supplierId: id.optional().nullable(),
  purchaseDate: z.string().optional(),
  invoiceNumber: z.string().trim().max(60).optional().nullable(),
  paymentMethod: z.enum(['pix', 'dinheiro', 'debito', 'credito']).optional(),
  paidCents: cents.default(0),
  dueDate: z.string().optional().nullable(),
  note: optText,
  items: z.array(z.object({ productId: id, quantity: qty, unitCostCents: cents })).min(1)
})
export type PurchaseInput = z.input<typeof purchaseInput>

export const openCashInput = z.object({ personId: id, openingCents: cents })
export const cashMovementInput = z.object({
  personId: id, amountCents: posCents,
  counterpart: z.enum(['proprietario', 'banco']),
  reason: optText
})
export const closeCashInput = z.object({
  personId: id, countedCents: cents, note: optText
})
export const receivePaymentInput = z.object({
  receivableId: id, personId: id, amountCents: posCents,
  method: z.enum(['pix', 'dinheiro', 'debito', 'credito'])
})
export const expenseInput = z.object({
  personId: id, categoryId: id, amountCents: posCents,
  method: z.enum(['pix', 'dinheiro', 'debito', 'credito']),
  description: optText, occurredAt: z.string().optional()
})

// ---- Oficina (Fase 3) ----
const bp = z.number().int().min(0).max(10000)
export const mechanicProfileInput = z.union([
  z.object({ model: z.literal('proprietario') }),
  z.object({ model: z.literal('percentual'), shareBp: bp }),
  z.object({ model: z.literal('independente'), kind: z.literal('percentual'), bp }),
  z.object({ model: z.literal('independente'), kind: z.literal('fixo'), cents })
])
export const createMechanicInput = z.object({ name: z.string().trim().min(2, 'Informe o nome do mecânico').max(80), profile: mechanicProfileInput })
export const setMechanicProfileInput = z.object({ personId: id, profile: mechanicProfileInput, changedBy: id })
export const catalogServiceInput = z.object({
  id: id.optional(), name: z.string().trim().min(2, 'Informe o nome do serviço').max(120), defaultPriceCents: cents, active: z.boolean().default(true)
})
export const openOrderInput = z.object({
  personId: id, mechanicId: id, customerId: id.optional().nullable(), catalogId: id.optional().nullable(),
  vehicle: z.string().trim().max(80).optional().nullable(), plate: z.string().trim().max(10).optional().nullable(),
  description: z.string().trim().min(2, 'Descreva o serviço').max(500), laborCents: cents.default(0)
})
export const updateOrderInput = z.object({
  orderId: id, personId: id, mechanicId: id.optional(), description: z.string().trim().min(2).max(500).optional(),
  laborCents: cents.optional(), vehicle: z.string().trim().max(80).optional().nullable(), plate: z.string().trim().max(10).optional().nullable()
})
export const orderPartInput = z.object({ orderId: id, productId: id, quantity: qty, unitPriceCents: cents.optional(), personId: id })
export const orderIdInput = z.object({ orderId: id, personId: id })
export const orderPaymentsInput = z.object({
  orderId: id, personId: id, customerId: id.optional().nullable(),
  payments: z.array(z.object({ method: paymentMethod, amountCents: posCents })).min(1)
})
export const cancelOrderInput = z.object({ orderId: id, personId: id, reason: z.string().trim().min(3, 'Informe o motivo do cancelamento').max(300) })
export const quickServiceInput = z.object({
  personId: id, mechanicId: id, customerId: id.optional().nullable(), catalogId: id.optional().nullable(),
  vehicle: z.string().trim().max(80).optional().nullable(), plate: z.string().trim().max(10).optional().nullable(),
  description: z.string().trim().min(2, 'Descreva o serviço').max(500), laborCents: cents,
  parts: z.array(z.object({ productId: id, quantity: qty, unitPriceCents: cents.optional() })).default([]),
  payments: z.array(z.object({ method: paymentMethod, amountCents: posCents })).default([])
})
export const settleMechanicInput = z.object({
  mechanicId: id, personId: id, method: z.enum(['dinheiro', 'pix']), orderIds: z.array(id).optional(), note: optText
})

// ---- Financeiro (Fase 4) ----
export const transferInput = z.object({
  personId: id, fromAccountId: id, toAccountId: id, amountCents: posCents, note: optText
})
export const categoryInput = z.object({ personId: id, name: z.string().trim().min(2, 'Informe o nome da categoria').max(60) })
