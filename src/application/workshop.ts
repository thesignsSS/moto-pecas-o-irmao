import type { Ctx } from './context'
import { iso } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { recordMovement } from './inventory'
import { postTx, accountFor, reverseTxByRef, CAT, requireOpenCash } from './finance'
import { assertCashAvailable } from './cash'
import { computeSplit, type SplitConfig } from '../domain/split'
import {
  createMechanicInput, setMechanicProfileInput, catalogServiceInput, openOrderInput, updateOrderInput, orderPartInput,
  orderIdInput, orderPaymentsInput, cancelOrderInput, quickServiceInput, settleMechanicInput, mechanicProfileInput
} from '../shared/schemas'
import type { z } from 'zod'

type Profile = z.infer<typeof mechanicProfileInput>
type OrderRow = {
  id: string; number: number; status: 'aberta' | 'em_andamento' | 'concluida' | 'cancelada'; customer_id: string | null
  mechanic_id: string; split_config_json: string; labor_cents: number; parts_cents: number; description: string
}

const toConfig = (p: Profile): SplitConfig =>
  p.model === 'proprietario' ? { model: 'proprietario' }
    : p.model === 'percentual' ? { model: 'percentual', shareBp: p.shareBp }
      : p.kind === 'percentual' ? { model: 'independente', kind: 'percentual', bp: p.bp } : { model: 'independente', kind: 'fixo', cents: p.cents }

function writeProfile(ctx: Ctx, personId: string, p: Profile) {
  const share = p.model === 'percentual' ? p.shareBp : null
  const kind = p.model === 'independente' ? p.kind : null
  const cbp = p.model === 'independente' && p.kind === 'percentual' ? p.bp : null
  const cc = p.model === 'independente' && p.kind === 'fixo' ? p.cents : null
  ctx.db.prepare(
    `INSERT INTO mechanic_profiles (person_id,model,share_bp,contribution_kind,contribution_bp,contribution_cents,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(person_id) DO UPDATE SET model=excluded.model, share_bp=excluded.share_bp, contribution_kind=excluded.contribution_kind,
       contribution_bp=excluded.contribution_bp, contribution_cents=excluded.contribution_cents, updated_at=excluded.updated_at`
  ).run(personId, p.model, share, kind, cbp, cc, iso(ctx), iso(ctx))
}

function readProfile(ctx: Ctx, personId: string): Profile {
  const person = ctx.db.prepare(`SELECT role,active,name FROM people WHERE id=?`).get(personId) as { role: string; active: number; name: string } | undefined
  if (!person || !person.active) throw new DomainError('not_found', 'Mecânico não encontrado')
  if (person.role === 'funcionario') throw new DomainError('not_mechanic', `${person.name} não é mecânico`)
  const r = ctx.db.prepare(`SELECT * FROM mechanic_profiles WHERE person_id=?`).get(personId) as
    | { model: string; share_bp: number | null; contribution_kind: string | null; contribution_bp: number | null; contribution_cents: number | null } | undefined
  if (!r) {
    if (person.role === 'proprietario') return { model: 'proprietario' }
    throw new DomainError('no_profile', `Configure como ${person.name} é pago antes de abrir serviços`)
  }
  if (r.model === 'percentual') return { model: 'percentual', shareBp: r.share_bp! }
  if (r.model === 'independente')
    return r.contribution_kind === 'fixo' ? { model: 'independente', kind: 'fixo', cents: r.contribution_cents! } : { model: 'independente', kind: 'percentual', bp: r.contribution_bp! }
  return { model: 'proprietario' }
}

// ---------- Mecânicos ----------
export function createMechanic(ctx: Ctx, raw: unknown): string {
  const input = createMechanicInput.parse(raw)
  return ctx.db.transaction(() => {
    const dup = ctx.db.prepare(`SELECT 1 FROM people WHERE name=? COLLATE NOCASE AND active=1`).get(input.name)
    if (dup) throw new DomainError('duplicate', 'Já existe uma pessoa com esse nome')
    const id = ctx.newId()
    ctx.db.prepare(`INSERT INTO people (id,name,role,created_at,updated_at) VALUES (?,?,?,?,?)`).run(id, input.name, 'mecanico', iso(ctx), iso(ctx))
    writeProfile(ctx, id, input.profile)
    recordAudit(ctx, { action: 'mechanic.create', entity: 'person', entityId: id, after: { name: input.name, profile: input.profile } })
    return id
  })()
}

/** Muda o perfil para serviços FUTUROS. Ordens já abertas mantêm a configuração congelada. */
export function setMechanicProfile(ctx: Ctx, raw: unknown) {
  const input = setMechanicProfileInput.parse(raw)
  return ctx.db.transaction(() => {
    const before = readProfile(ctx, input.personId)
    writeProfile(ctx, input.personId, input.profile)
    recordAudit(ctx, { action: 'mechanic.profile', entity: 'person', entityId: input.personId, personId: input.changedBy, before, after: input.profile })
    return { ok: true }
  })()
}

export function listMechanics(ctx: Ctx) {
  return ctx.db.prepare(
    `SELECT p.id, p.name, p.role, m.model, m.share_bp, m.contribution_kind, m.contribution_bp, m.contribution_cents
     FROM people p LEFT JOIN mechanic_profiles m ON m.person_id=p.id
     WHERE p.active=1 AND p.role IN ('mecanico','proprietario') ORDER BY (p.role='proprietario') DESC, p.name COLLATE NOCASE`).all()
}

// ---------- Catálogo de serviços recorrentes ----------
export function saveCatalogService(ctx: Ctx, raw: unknown): string {
  const input = catalogServiceInput.parse(raw)
  return ctx.db.transaction(() => {
    const dup = ctx.db.prepare(`SELECT id FROM service_catalog WHERE name=? COLLATE NOCASE`).get(input.name) as { id: string } | undefined
    if (dup && dup.id !== input.id) throw new DomainError('duplicate', 'Já existe um serviço com esse nome')
    if (input.id) {
      const r = ctx.db.prepare(`UPDATE service_catalog SET name=?, default_price_cents=?, active=?, updated_at=? WHERE id=?`)
        .run(input.name, input.defaultPriceCents, input.active ? 1 : 0, iso(ctx), input.id)
      if (!r.changes) throw new DomainError('not_found', 'Serviço não encontrado')
      recordAudit(ctx, { action: 'service_catalog.update', entity: 'service_catalog', entityId: input.id, after: input })
      return input.id
    }
    const id = ctx.newId()
    ctx.db.prepare(`INSERT INTO service_catalog (id,name,default_price_cents,active,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run(id, input.name, input.defaultPriceCents, input.active ? 1 : 0, iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'service_catalog.create', entity: 'service_catalog', entityId: id, after: input })
    return id
  })()
}
export const listCatalog = (ctx: Ctx) => ctx.db.prepare(`SELECT id,name,default_price_cents,active FROM service_catalog ORDER BY active DESC, name COLLATE NOCASE`).all()

// ---------- Ordens de serviço ----------
const getOrderRow = (ctx: Ctx, id: string): OrderRow => {
  const o = ctx.db.prepare(`SELECT * FROM service_orders WHERE id=?`).get(id) as OrderRow | undefined
  if (!o) throw new DomainError('not_found', 'Ordem de serviço não encontrada')
  return o
}
const requireEditable = (o: OrderRow) => {
  if (o.status === 'concluida') throw new DomainError('completed', 'Este serviço já foi concluído e não pode mais ser alterado')
  if (o.status === 'cancelada') throw new DomainError('cancelled', 'Este serviço foi cancelado')
}

export function openOrder(ctx: Ctx, raw: unknown) {
  const input = openOrderInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const profile = readProfile(ctx, input.mechanicId)
    if (input.customerId && !ctx.db.prepare(`SELECT 1 FROM customers WHERE id=?`).get(input.customerId)) throw new DomainError('not_found', 'Cliente não encontrado')
    const id = ctx.newId()
    const number = (ctx.db.prepare(`SELECT COALESCE(MAX(number),0)+1 AS n FROM service_orders`).get() as { n: number }).n
    ctx.db.prepare(
      `INSERT INTO service_orders (id,number,status,customer_id,vehicle,plate,description,mechanic_id,split_config_json,labor_cents,catalog_id,opened_at,opened_by,created_at,updated_at)
       VALUES (?,?,'aberta',?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(id, number, input.customerId ?? null, input.vehicle ?? null, input.plate?.toUpperCase() ?? null, input.description, input.mechanicId,
      JSON.stringify(profile), input.laborCents, input.catalogId ?? null, iso(ctx), input.personId, iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'service.open', entity: 'service_order', entityId: id, personId: input.personId, after: { number, mechanicId: input.mechanicId, laborCents: input.laborCents } })
    return { orderId: id, number }
  })()
}

export function updateOrder(ctx: Ctx, raw: unknown) {
  const input = updateOrderInput.parse(raw)
  return ctx.db.transaction(() => {
    const o = getOrderRow(ctx, input.orderId)
    requireEditable(o)
    let cfg = o.split_config_json
    let mech = o.mechanic_id
    if (input.mechanicId && input.mechanicId !== o.mechanic_id) { cfg = JSON.stringify(readProfile(ctx, input.mechanicId)); mech = input.mechanicId }
    const labor = input.laborCents ?? o.labor_cents
    const cur = ctx.db.prepare(`SELECT vehicle, plate FROM service_orders WHERE id=?`).get(o.id) as { vehicle: string | null; plate: string | null }
    const vehicle = input.vehicle === undefined ? cur.vehicle : (input.vehicle || null) // null/"" limpa; ausente mantém
    const plate = input.plate === undefined ? cur.plate : (input.plate ? input.plate.toUpperCase() : null)
    ctx.db.prepare(`UPDATE service_orders SET mechanic_id=?, split_config_json=?, labor_cents=?, description=COALESCE(?,description),
        vehicle=?, plate=?, updated_at=? WHERE id=?`)
      .run(mech, cfg, labor, input.description ?? null, vehicle, plate, iso(ctx), o.id)
    recordAudit(ctx, { action: 'service.update', entity: 'service_order', entityId: o.id, personId: input.personId,
      before: { mechanicId: o.mechanic_id, laborCents: o.labor_cents }, after: { mechanicId: mech, laborCents: labor } })
    return { ok: true }
  })()
}

export function startOrder(ctx: Ctx, raw: unknown) {
  const input = orderIdInput.parse(raw)
  return ctx.db.transaction(() => {
    const o = getOrderRow(ctx, input.orderId)
    if (o.status !== 'aberta') throw new DomainError('bad_status', 'Só serviços abertos podem ser iniciados')
    ctx.db.prepare(`UPDATE service_orders SET status='em_andamento', updated_at=? WHERE id=?`).run(iso(ctx), o.id)
    recordAudit(ctx, { action: 'service.start', entity: 'service_order', entityId: o.id, personId: input.personId })
    return { ok: true }
  })()
}

export function addOrderPart(ctx: Ctx, raw: unknown): string {
  const input = orderPartInput.parse(raw)
  return ctx.db.transaction(() => {
    const o = getOrderRow(ctx, input.orderId)
    requireEditable(o)
    const p = ctx.db.prepare(`SELECT id,name,price_cents,active FROM products WHERE id=?`).get(input.productId) as { id: string; name: string; price_cents: number; active: number } | undefined
    if (!p) throw new DomainError('not_found', 'Peça não encontrada')
    if (!p.active) throw new DomainError('inactive', `Peça "${p.name}" está inativa`)
    const id = ctx.newId()
    ctx.db.prepare(`INSERT INTO service_order_parts (id,order_id,product_id,description,quantity,unit_price_cents,created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(id, o.id, p.id, p.name, input.quantity, input.unitPriceCents ?? p.price_cents, iso(ctx))
    recordAudit(ctx, { action: 'service.part_add', entity: 'service_order', entityId: o.id, personId: input.personId, after: { productId: p.id, quantity: input.quantity } })
    return id
  })()
}

export function removeOrderPart(ctx: Ctx, partId: string, personId: string) {
  return ctx.db.transaction(() => {
    const part = ctx.db.prepare(`SELECT * FROM service_order_parts WHERE id=?`).get(partId) as { id: string; order_id: string; product_id: string; quantity: number } | undefined
    if (!part) throw new DomainError('not_found', 'Peça não encontrada na ordem')
    requireEditable(getOrderRow(ctx, part.order_id)) // estoque só é baixado na conclusão
    ctx.db.prepare(`DELETE FROM service_order_parts WHERE id=?`).run(partId)
    recordAudit(ctx, { action: 'service.part_remove', entity: 'service_order', entityId: part.order_id, personId, before: { productId: part.product_id, quantity: part.quantity } })
    return { ok: true }
  })()
}

/**
 * Conclui o serviço: baixa as peças UMA vez (consumo_servico, custo médio histórico), fixa o valor das peças,
 * calcula a divisão da mão de obra com a configuração congelada na abertura. Não registra pagamento.
 */
export function completeOrder(ctx: Ctx, raw: unknown) {
  const input = orderIdInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const o = getOrderRow(ctx, input.orderId)
    requireEditable(o)
    const parts = ctx.db.prepare(`SELECT * FROM service_order_parts WHERE order_id=?`).all(o.id) as
      Array<{ id: string; product_id: string; quantity: number; unit_price_cents: number }>
    let partsTotal = 0
    for (const p of parts) {
      const movId = recordMovement(ctx, { productId: p.product_id, type: 'consumo_servico', quantity: -p.quantity, personId: input.personId,
        note: `Serviço #${o.number}`, refType: 'service_order', refId: o.id })
      const cost = (ctx.db.prepare(`SELECT unit_cost_cents c FROM stock_movements WHERE id=?`).get(movId) as { c: number }).c
      ctx.db.prepare(`UPDATE service_order_parts SET unit_cost_cents=?, consumed_movement_id=? WHERE id=?`).run(cost, movId, p.id)
      partsTotal += p.quantity * p.unit_price_cents
    }
    if (o.labor_cents + partsTotal <= 0) throw new DomainError('zero_total', 'Informe o valor da mão de obra ou adicione peças antes de concluir')
    const cfg = JSON.parse(o.split_config_json) as Profile
    const split = computeSplit(toConfig(cfg), o.labor_cents)
    ctx.db.prepare(
      `INSERT INTO service_order_splits (id,order_id,mechanic_id,model,labor_cents,mechanic_cents,shop_cents,created_at) VALUES (?,?,?,?,?,?,?,?)`
    ).run(ctx.newId(), o.id, o.mechanic_id, cfg.model, o.labor_cents, split.mechanicCents, split.shopCents, iso(ctx))
    ctx.db.prepare(`UPDATE service_orders SET status='concluida', parts_cents=?, completed_at=?, completed_by=?, updated_at=? WHERE id=?`)
      .run(partsTotal, iso(ctx), input.personId, iso(ctx), o.id)
    recordAudit(ctx, { action: 'service.complete', entity: 'service_order', entityId: o.id, personId: input.personId,
      after: { laborCents: o.labor_cents, partsCents: partsTotal, ...split } })
    return { orderId: o.id, number: o.number, laborCents: o.labor_cents, partsCents: partsTotal, totalCents: o.labor_cents + partsTotal, ...split }
  })()
}

export function orderPaymentSummary(ctx: Ctx, orderId: string) {
  const o = getOrderRow(ctx, orderId)
  const total = o.labor_cents + o.parts_cents
  const covered = (ctx.db.prepare(`SELECT COALESCE(SUM(amount_cents),0) s FROM service_order_payments WHERE order_id=?`).get(orderId) as { s: number }).s
  const openFiado = ctx.db.prepare(`SELECT 1 FROM receivables WHERE origin_type='service' AND origin_id=? AND status='aberta'`).get(orderId) ? 1 : 0
  return { totalCents: total, coveredCents: covered, pendingCents: o.status === 'concluida' ? total - covered : 0, openFiado: !!openFiado }
}

/** Pagamento do cliente (separado da conclusão). Parcial permitido; fiado vira conta a receber. */
export function payOrder(ctx: Ctx, raw: unknown) {
  const input = orderPaymentsInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const o = getOrderRow(ctx, input.orderId)
    if (o.status !== 'concluida') throw new DomainError('not_completed', 'Conclua o serviço antes de receber o pagamento')
    const sum = orderPaymentSummary(ctx, o.id)
    const amount = input.payments.reduce((s, p) => s + p.amountCents, 0)
    if (amount > sum.pendingCents) throw new DomainError('over_payment', 'Valor maior que o saldo a receber deste serviço')
    const fiado = input.payments.filter((p) => p.method === 'fiado')
    if (fiado.length > 1) throw new DomainError('payment_mismatch', 'Informe o fiado em um único pagamento')
    const customerId = input.customerId ?? o.customer_id
    if (customerId && !ctx.db.prepare(`SELECT 1 FROM customers WHERE id=?`).get(customerId)) throw new DomainError('not_found', 'Cliente não encontrado')
    if (fiado.length && !customerId) throw new DomainError('customer_required', 'Fiado exige a identificação do cliente')
    const total = o.labor_cents + o.parts_cents
    for (const p of input.payments) {
      ctx.db.prepare(`INSERT INTO service_order_payments (id,order_id,method,amount_cents,occurred_at,person_id,created_at) VALUES (?,?,?,?,?,?,?)`)
        .run(ctx.newId(), o.id, p.method, p.amountCents, iso(ctx), input.personId, iso(ctx))
      if (p.method === 'fiado') {
        ctx.db.prepare(`INSERT INTO receivables (id,customer_id,origin_type,origin_id,amount_cents,status,created_at,updated_at) VALUES (?,?,?,?,?,'aberta',?,?)`)
          .run(ctx.newId(), customerId, 'service', o.id, p.amountCents, iso(ctx), iso(ctx))
        continue
      }
      const partsShare = total ? Math.round((p.amountCents * o.parts_cents) / total) : 0 // peças x mão de obra, proporcional
      const base = { accountId: accountFor(p.method), direction: 'in' as const, method: p.method, personId: input.personId, refType: 'service_order', refId: o.id }
      if (partsShare > 0) postTx(ctx, { ...base, amountCents: partsShare, categoryId: CAT.salePart, description: `Serviço #${o.number} — peças` })
      if (p.amountCents - partsShare > 0) postTx(ctx, { ...base, amountCents: p.amountCents - partsShare, categoryId: CAT.serviceIncome, description: `Serviço #${o.number} — mão de obra` })
    }
    recordAudit(ctx, { action: 'service.payment', entity: 'service_order', entityId: o.id, personId: input.personId, after: { amount, methods: input.payments.map((p) => p.method) } })
    return orderPaymentSummary(ctx, o.id)
  })()
}

/** Cancela (aberta ou concluída). Concluída: estorna recebimentos, devolve peças ao estoque, anula fiado e a divisão. Bloqueia se o repasse já foi pago. */
export function cancelOrder(ctx: Ctx, raw: unknown) {
  const input = cancelOrderInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // estorno mexe no dinheiro
    const o = getOrderRow(ctx, input.orderId)
    if (o.status === 'cancelada') throw new DomainError('already_cancelled', 'Este serviço já foi cancelado')
    if (o.status === 'concluida') {
      const sp = ctx.db.prepare(`SELECT settlement_id FROM service_order_splits WHERE order_id=?`).get(o.id) as { settlement_id: string | null } | undefined
      if (sp?.settlement_id) throw new DomainError('settled', 'O repasse deste serviço ao mecânico já foi pago e não pode ser cancelado')
      const parts = ctx.db.prepare(`SELECT product_id, quantity, unit_cost_cents FROM service_order_parts WHERE order_id=? AND consumed_movement_id IS NOT NULL`).all(o.id) as
        Array<{ product_id: string; quantity: number; unit_cost_cents: number }>
      for (const p of parts) recordMovement(ctx, { productId: p.product_id, type: 'cancelamento', quantity: p.quantity, unitCostCents: p.unit_cost_cents,
        personId: input.personId, note: `Cancelamento do serviço #${o.number}: ${input.reason}`, refType: 'service_order', refId: o.id })
      const desc = `Estorno do serviço #${o.number}`
      reverseTxByRef(ctx, 'service_order', o.id, input.personId, desc)
      const recs = ctx.db.prepare(`SELECT id FROM receivables WHERE origin_type='service' AND origin_id=?`).all(o.id) as Array<{ id: string }>
      for (const r of recs) {
        reverseTxByRef(ctx, 'receivable', r.id, input.personId, desc)
        ctx.db.prepare(`UPDATE receivables SET status='cancelada', updated_at=? WHERE id=?`).run(iso(ctx), r.id)
      }
      ctx.db.prepare(`UPDATE service_order_splits SET cancelled=1 WHERE order_id=?`).run(o.id)
    }
    ctx.db.prepare(`UPDATE service_orders SET status='cancelada', cancelled_at=?, cancel_reason=?, cancelled_by=?, updated_at=? WHERE id=?`)
      .run(iso(ctx), input.reason, input.personId, iso(ctx), o.id)
    recordAudit(ctx, { action: 'service.cancel', entity: 'service_order', entityId: o.id, personId: input.personId, before: { status: o.status }, after: { status: 'cancelada' }, reason: input.reason })
    return { orderId: o.id }
  })()
}

/** Cadastro rápido de serviço já realizado: abre, lança peças, conclui e (opcional) recebe — tudo numa transação. */
export function registerQuickService(ctx: Ctx, raw: unknown) {
  const input = quickServiceInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    const { orderId } = openOrder(ctx, { ...input, personId: input.personId })
    for (const p of input.parts) addOrderPart(ctx, { orderId, productId: p.productId, quantity: p.quantity, unitPriceCents: p.unitPriceCents, personId: input.personId })
    const done = completeOrder(ctx, { orderId, personId: input.personId })
    const payment = input.payments.length ? payOrder(ctx, { orderId, personId: input.personId, customerId: input.customerId, payments: input.payments }) : orderPaymentSummary(ctx, orderId)
    return { ...done, payment }
  })()
}

/** `status`: aberta | em_andamento | concluida | cancelada | pendentes (em aberto ou a receber) | omitido = todos. */
export function listOrders(ctx: Ctx, status?: string) {
  const rows = ctx.db.prepare(
    `SELECT o.id,o.number,o.status,o.description,o.vehicle,o.plate,o.labor_cents,o.parts_cents,o.opened_at,o.completed_at,
            c.name AS customer_name, m.name AS mechanic_name,
            COALESCE((SELECT SUM(amount_cents) FROM service_order_payments p WHERE p.order_id=o.id),0) AS covered_cents,
            (SELECT COALESCE(SUM(pt.quantity*pt.unit_price_cents),0) FROM service_order_parts pt WHERE pt.order_id=o.id) AS parts_estimate_cents
     FROM service_orders o LEFT JOIN customers c ON c.id=o.customer_id JOIN people m ON m.id=o.mechanic_id
     WHERE CASE WHEN ? = 'pendentes' THEN (o.status IN ('aberta','em_andamento')
             OR (o.status='concluida' AND COALESCE((SELECT SUM(amount_cents) FROM service_order_payments p WHERE p.order_id=o.id),0) < o.labor_cents + o.parts_cents))
           ELSE (? IS NULL OR o.status=?) END
     ORDER BY o.number DESC LIMIT 300`).all(status ?? null, status ?? null, status ?? null)
  return rows
}

export function getOrder(ctx: Ctx, orderId: string) {
  const order = ctx.db.prepare(
    `SELECT o.*, c.name AS customer_name, m.name AS mechanic_name FROM service_orders o
     LEFT JOIN customers c ON c.id=o.customer_id JOIN people m ON m.id=o.mechanic_id WHERE o.id=?`).get(orderId)
  if (!order) throw new DomainError('not_found', 'Ordem de serviço não encontrada')
  const parts = ctx.db.prepare(`SELECT * FROM service_order_parts WHERE order_id=? ORDER BY created_at`).all(orderId)
  const payments = ctx.db.prepare(`SELECT * FROM service_order_payments WHERE order_id=? ORDER BY occurred_at`).all(orderId)
  const split = ctx.db.prepare(`SELECT * FROM service_order_splits WHERE order_id=?`).get(orderId) ?? null
  return { order, parts, payments, split, payment: orderPaymentSummary(ctx, orderId) }
}

// ---------- Repasses ----------
/** Serviços concluídos, quitados (sem fiado em aberto) e ainda não repassados. */
function eligibleSplits(ctx: Ctx, mechanicId: string) {
  return ctx.db.prepare(
    `SELECT s.id AS split_id, o.id AS order_id, o.number, o.description, s.labor_cents, s.mechanic_cents, o.completed_at
     FROM service_order_splits s JOIN service_orders o ON o.id=s.order_id
     WHERE s.mechanic_id=? AND s.settlement_id IS NULL AND s.cancelled=0 AND o.status='concluida' AND s.mechanic_cents>0
       AND (SELECT COALESCE(SUM(amount_cents),0) FROM service_order_payments p WHERE p.order_id=o.id) = o.labor_cents + o.parts_cents
       AND NOT EXISTS (SELECT 1 FROM receivables r WHERE r.origin_type='service' AND r.origin_id=o.id AND r.status='aberta')
     ORDER BY o.completed_at`).all(mechanicId) as Array<{ split_id: string; order_id: string; number: number; description: string; labor_cents: number; mechanic_cents: number; completed_at: string }>
}

export function mechanicBalance(ctx: Ctx, mechanicId: string) {
  const eligible = eligibleSplits(ctx, mechanicId)
  const waiting = ctx.db.prepare(
    `SELECT COALESCE(SUM(s.mechanic_cents),0) AS c FROM service_order_splits s JOIN service_orders o ON o.id=s.order_id
     WHERE s.mechanic_id=? AND s.settlement_id IS NULL AND s.cancelled=0 AND o.status='concluida'`).get(mechanicId) as { c: number }
  const payable = eligible.reduce((s, e) => s + e.mechanic_cents, 0)
  return { eligible, payableCents: payable, awaitingCustomerPaymentCents: waiting.c - payable }
}

export function settleMechanic(ctx: Ctx, raw: unknown) {
  const input = settleMechanicInput.parse(raw)
  return ctx.db.transaction(() => {
    requireOpenCash(ctx) // regra: nada de venda, serviço ou dinheiro com o caixa fechado
    readProfile(ctx, input.mechanicId)
    let list = eligibleSplits(ctx, input.mechanicId)
    if (input.orderIds) {
      const want = new Set(input.orderIds)
      list = list.filter((e) => want.has(e.order_id))
      if (list.length !== want.size) throw new DomainError('not_eligible', 'Algum serviço escolhido ainda não pode ser repassado (não quitado ou já repassado)')
    }
    const total = list.reduce((s, e) => s + e.mechanic_cents, 0)
    if (total <= 0) throw new DomainError('nothing_to_settle', 'Não há valor a repassar para este mecânico')
    if (input.method === 'dinheiro') assertCashAvailable(ctx, total)
    const id = ctx.newId()
    ctx.db.prepare(`INSERT INTO mechanic_settlements (id,mechanic_id,total_cents,method,occurred_at,person_id,note,created_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(id, input.mechanicId, total, input.method, iso(ctx), input.personId, input.note ?? null, iso(ctx))
    for (const e of list) ctx.db.prepare(`UPDATE service_order_splits SET settlement_id=? WHERE id=?`).run(id, e.split_id)
    postTx(ctx, { accountId: accountFor(input.method), direction: 'out', amountCents: total, categoryId: 'cat_mechanic_payout',
      description: 'Repasse a mecânico', method: input.method, personId: input.personId, refType: 'mechanic_settlement', refId: id })
    recordAudit(ctx, { action: 'mechanic.settle', entity: 'mechanic_settlement', entityId: id, personId: input.personId, after: { mechanicId: input.mechanicId, totalCents: total, orders: list.length } })
    return { settlementId: id, totalCents: total, orders: list.length }
  })()
}

export function listSettlements(ctx: Ctx, mechanicId?: string) {
  return ctx.db.prepare(
    `SELECT s.*, p.name AS mechanic_name FROM mechanic_settlements s JOIN people p ON p.id=s.mechanic_id
     WHERE (? IS NULL OR s.mechanic_id=?) ORDER BY s.occurred_at DESC LIMIT 200`).all(mechanicId ?? null, mechanicId ?? null)
}

/** Relatório por mecânico no período (concluídos e não cancelados). */
export function mechanicReport(ctx: Ctx, fromIso: string, toIso: string) {
  return ctx.db.prepare(
    `SELECT p.id AS mechanic_id, p.name, s.model, COUNT(*) AS services, SUM(s.labor_cents) AS labor_cents,
            SUM(s.mechanic_cents) AS mechanic_cents, SUM(s.shop_cents) AS shop_cents,
            SUM(CASE WHEN s.settlement_id IS NOT NULL THEN s.mechanic_cents ELSE 0 END) AS settled_cents,
            SUM(CASE WHEN s.settlement_id IS NULL THEN s.mechanic_cents ELSE 0 END) AS unsettled_cents,
            SUM(o.parts_cents) AS parts_cents
     FROM service_order_splits s JOIN service_orders o ON o.id=s.order_id JOIN people p ON p.id=s.mechanic_id
     WHERE s.cancelled=0 AND o.completed_at>=? AND o.completed_at<? GROUP BY p.id, s.model ORDER BY p.name COLLATE NOCASE`).all(fromIso, toIso)
}
