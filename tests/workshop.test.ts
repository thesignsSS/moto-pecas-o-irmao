import { describe, it, expect } from 'vitest'
import { makeCtx, addProduct, OWNER, count } from './helpers'
import { computeSplit } from '../src/domain/split'
import { getStock } from '../src/application/inventory'
import { accountBalance, ACCOUNT, receivePayment } from '../src/application/finance'
import { createCustomer } from '../src/application/sales'
import { dashboardToday, openCash } from '../src/application/cash'
import { migrate, currentVersion } from '../src/database/migrator'
import { openMemoryDatabase } from '../src/database/connection'
import m001 from '../src/database/migrations/001_core'
import * as w from '../src/application/workshop'

describe('divisão da mão de obra (domínio)', () => {
  it('proprietário: tudo da oficina', () => expect(computeSplit({ model: 'proprietario' }, 10000)).toEqual({ mechanicCents: 0, shopCents: 10000 }))
  it('percentual: arredonda e a soma sempre fecha', () => {
    const s = computeSplit({ model: 'percentual', shareBp: 3333 }, 10001)
    expect(s.mechanicCents + s.shopCents).toBe(10001)
    expect(s.mechanicCents).toBe(3333)
  })
  it('percentual 40%: 5000 → 2000/3000', () => expect(computeSplit({ model: 'percentual', shareBp: 4000 }, 5000)).toEqual({ mechanicCents: 2000, shopCents: 3000 }))
  it('independente com contribuição fixa e percentual; contribuição nunca passa do serviço', () => {
    expect(computeSplit({ model: 'independente', kind: 'fixo', cents: 1500 }, 8000)).toEqual({ mechanicCents: 6500, shopCents: 1500 })
    expect(computeSplit({ model: 'independente', kind: 'percentual', bp: 1000 }, 8000)).toEqual({ mechanicCents: 7200, shopCents: 800 })
    expect(computeSplit({ model: 'independente', kind: 'fixo', cents: 5000 }, 3000)).toEqual({ mechanicCents: 0, shopCents: 3000 })
  })
  it('rejeita mão de obra inválida', () => expect(() => computeSplit({ model: 'proprietario' }, -1)).toThrow())
})

const setup = () => {
  const t = makeCtx()
  const mech = w.createMechanic(t.ctx, { name: 'João', profile: { model: 'percentual', shareBp: 4000 } })
  return { ...t, mech }
}

describe('ordens de serviço', () => {
  it('migration 002 aplica sobre banco já na versão 1 e preserva dados', () => {
    const db = openMemoryDatabase()
    migrate(db, { list: [m001 as never] })
    expect(currentVersion(db)).toBe(1)
    db.prepare(`INSERT INTO people (id,name,role,created_at,updated_at) VALUES ('x','Zé','mecanico','a','a')`).run()
    migrate(db)
    expect(currentVersion(db)).toBe(2)
    expect(db.prepare(`SELECT COUNT(*) n FROM people`).get()).toEqual({ n: 2 })
  })

  it('fluxo completo: abrir, peça, concluir, pagar, repassar', () => {
    const { ctx, db, mech } = setup()
    const part = addProduct(ctx, { priceCents: 5000, costCents: 2000 }, 10, 2000)
    const { orderId, number } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Troca de pastilha', laborCents: 10000, plate: 'abc1d23' })
    expect(number).toBe(1)
    w.addOrderPart(ctx, { orderId, productId: part, quantity: 2, personId: OWNER })
    expect(getStock(ctx, part)).toBe(10) // peça só baixa na conclusão
    w.startOrder(ctx, { orderId, personId: OWNER })
    const done = w.completeOrder(ctx, { orderId, personId: OWNER })
    expect(done).toMatchObject({ laborCents: 10000, partsCents: 10000, totalCents: 20000, mechanicCents: 4000, shopCents: 6000 })
    expect(getStock(ctx, part)).toBe(8)
    expect(db.prepare(`SELECT type,unit_cost_cents FROM stock_movements WHERE ref_type='service_order'`).all()).toEqual([{ type: 'consumo_servico', unit_cost_cents: 2000 }])
    expect(w.orderPaymentSummary(ctx, orderId)).toMatchObject({ pendingCents: 20000 })
    // conclusão ≠ pagamento: nada entrou no financeiro
    expect(accountBalance(ctx, ACCOUNT.cash) + accountBalance(ctx, ACCOUNT.bank)).toBe(0)
    w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'pix', amountCents: 20000 }] })
    expect(accountBalance(ctx, ACCOUNT.bank)).toBe(20000)
    // peças e mão de obra em categorias separadas
    const byCat = db.prepare(`SELECT category_id c, SUM(amount_cents) s FROM financial_transactions GROUP BY category_id ORDER BY c`).all()
    expect(byCat).toEqual([{ c: 'cat_sale_parts', s: 10000 }, { c: 'cat_service_income', s: 10000 }])
    expect(w.mechanicBalance(ctx, mech)).toMatchObject({ payableCents: 4000 })
    const r = w.settleMechanic(ctx, { mechanicId: mech, personId: OWNER, method: 'pix' })
    expect(r.totalCents).toBe(4000)
    expect(accountBalance(ctx, ACCOUNT.bank)).toBe(16000)
    expect(() => w.settleMechanic(ctx, { mechanicId: mech, personId: OWNER, method: 'pix' })).toThrow(/Não há valor/)
  })

  it('peça é consumida uma única vez; concluir de novo é recusado', () => {
    const { ctx, mech } = setup(); const part = addProduct(ctx, {}, 5)
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 1000 })
    w.addOrderPart(ctx, { orderId, productId: part, quantity: 1, personId: OWNER })
    w.completeOrder(ctx, { orderId, personId: OWNER })
    expect(() => w.completeOrder(ctx, { orderId, personId: OWNER })).toThrow(/já foi concluído/)
    expect(getStock(ctx, part)).toBe(4)
    expect(() => w.addOrderPart(ctx, { orderId, productId: part, quantity: 1, personId: OWNER })).toThrow(/concluído/)
  })

  it('estoque insuficiente impede a conclusão e desfaz tudo', () => {
    const { ctx, db, mech } = setup(); const a = addProduct(ctx, { name: 'A' }, 5); const b = addProduct(ctx, { name: 'B' }, 1)
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 1000 })
    w.addOrderPart(ctx, { orderId, productId: a, quantity: 2, personId: OWNER })
    w.addOrderPart(ctx, { orderId, productId: b, quantity: 3, personId: OWNER })
    expect(() => w.completeOrder(ctx, { orderId, personId: OWNER })).toThrow(/Estoque insuficiente/)
    expect(getStock(ctx, a)).toBe(5)
    expect(count(db, 'service_order_splits')).toBe(0)
    expect(db.prepare(`SELECT status FROM service_orders`).get()).toEqual({ status: 'aberta' })
  })

  it('divisão congelada: mudar o perfil depois não altera ordens abertas', () => {
    const { ctx, mech } = setup()
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 10000 })
    w.setMechanicProfile(ctx, { personId: mech, changedBy: OWNER, profile: { model: 'percentual', shareBp: 9000 } })
    expect(w.completeOrder(ctx, { orderId, personId: OWNER })).toMatchObject({ mechanicCents: 4000 })
    const o2 = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço y', laborCents: 10000 })
    expect(w.completeOrder(ctx, { orderId: o2.orderId, personId: OWNER })).toMatchObject({ mechanicCents: 9000 })
  })

  it('pagamento parcial, fiado e bloqueio de repasse até quitar', () => {
    const { ctx, mech } = setup(); const cust = createCustomer(ctx, 'Maria')
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, customerId: cust, description: 'Serviço x', laborCents: 10000 })
    w.completeOrder(ctx, { orderId, personId: OWNER })
    w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'dinheiro', amountCents: 3000 }, { method: 'fiado', amountCents: 7000 }] })
    expect(w.mechanicBalance(ctx, mech)).toMatchObject({ payableCents: 0, awaitingCustomerPaymentCents: 4000 })
    expect(() => w.settleMechanic(ctx, { mechanicId: mech, personId: OWNER, method: 'pix' })).toThrow(/Não há valor/)
    expect(() => w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'pix', amountCents: 1 }] })).toThrow(/maior que o saldo/)
    const rec = (ctx.db.prepare(`SELECT id FROM receivables WHERE origin_type='service'`).get() as { id: string }).id
    receivePayment(ctx, { receivableId: rec, personId: OWNER, amountCents: 7000, method: 'pix' })
    expect(w.mechanicBalance(ctx, mech)).toMatchObject({ payableCents: 4000 })
  })

  it('fiado sem cliente é recusado; pagar antes de concluir é recusado', () => {
    const { ctx, mech } = setup()
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 1000 })
    expect(() => w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'pix', amountCents: 100 }] })).toThrow(/Conclua o serviço/)
    w.completeOrder(ctx, { orderId, personId: OWNER })
    expect(() => w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'fiado', amountCents: 1000 }] })).toThrow(/cliente/)
  })

  it('cancelar serviço concluído estorna recebimento, devolve peça e anula a divisão', () => {
    const { ctx, db, mech } = setup(); const part = addProduct(ctx, { priceCents: 3000 }, 4)
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 5000 })
    w.addOrderPart(ctx, { orderId, productId: part, quantity: 1, personId: OWNER })
    w.completeOrder(ctx, { orderId, personId: OWNER })
    w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'pix', amountCents: 8000 }] })
    expect(() => w.cancelOrder(ctx, { orderId, personId: OWNER, reason: '' })).toThrow(/motivo/)
    w.cancelOrder(ctx, { orderId, personId: OWNER, reason: 'Cliente desistiu' })
    expect(getStock(ctx, part)).toBe(4)
    expect(accountBalance(ctx, ACCOUNT.bank)).toBe(0)
    expect(w.mechanicBalance(ctx, mech)).toMatchObject({ payableCents: 0, awaitingCustomerPaymentCents: 0 })
    expect(count(db, 'financial_transactions')).toBeGreaterThan(0) // nada apagado
    expect(() => w.cancelOrder(ctx, { orderId, personId: OWNER, reason: 'de novo' })).toThrow(/já foi cancelado/)
  })

  it('não cancela serviço cujo repasse já foi pago', () => {
    const { ctx, mech } = setup()
    openCash(ctx, { personId: OWNER, openingCents: 0 }) // repasse em dinheiro exige caixa aberto
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 5000 })
    w.completeOrder(ctx, { orderId, personId: OWNER })
    w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'dinheiro', amountCents: 5000 }] })
    w.settleMechanic(ctx, { mechanicId: mech, personId: OWNER, method: 'dinheiro' })
    expect(() => w.cancelOrder(ctx, { orderId, personId: OWNER, reason: 'erro' })).toThrow(/repasse/)
  })

  it('cadastro rápido: serviço já feito, com peça e pagamento, em uma transação', () => {
    const { ctx, db, mech } = setup(); const part = addProduct(ctx, { priceCents: 2000 }, 3)
    const r = w.registerQuickService(ctx, { personId: OWNER, mechanicId: mech, description: 'Revisão', laborCents: 8000,
      parts: [{ productId: part, quantity: 1 }], payments: [{ method: 'dinheiro', amountCents: 10000 }] })
    expect(r).toMatchObject({ totalCents: 10000, mechanicCents: 3200, payment: { pendingCents: 0 } })
    // falha no meio desfaz tudo
    expect(() => w.registerQuickService(ctx, { personId: OWNER, mechanicId: mech, description: 'Falha', laborCents: 1000,
      parts: [{ productId: part, quantity: 99 }] })).toThrow(/Estoque insuficiente/)
    expect(count(db, 'service_orders')).toBe(1)
  })

  it('proprietário trabalha sem perfil; funcionário não pode ser mecânico; mecânico sem perfil é recusado', () => {
    const { ctx } = makeCtx()
    expect(w.openOrder(ctx, { personId: OWNER, mechanicId: OWNER, description: 'Serviço x', laborCents: 1000 }).number).toBe(1)
    ctx.db.prepare(`INSERT INTO people (id,name,role,created_at,updated_at) VALUES ('f','Ana','funcionario','a','a'),('m','Lia','mecanico','a','a')`).run()
    expect(() => w.openOrder(ctx, { personId: OWNER, mechanicId: 'f', description: 'Serviço x' })).toThrow(/não é mecânico/)
    expect(() => w.openOrder(ctx, { personId: OWNER, mechanicId: 'm', description: 'Serviço x' })).toThrow(/Configure/)
  })

  it('catálogo de serviços recorrentes e relatório por mecânico', () => {
    const { ctx, mech } = setup()
    const cat = w.saveCatalogService(ctx, { name: 'Troca de óleo', defaultPriceCents: 3000 })
    expect(() => w.saveCatalogService(ctx, { name: 'troca de óleo', defaultPriceCents: 1 })).toThrow(/Já existe/)
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, catalogId: cat, description: 'Troca de óleo', laborCents: 3000 })
    w.completeOrder(ctx, { orderId, personId: OWNER })
    const rep = w.mechanicReport(ctx, '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z') as Array<Record<string, number>>
    expect(rep).toHaveLength(1)
    expect(rep[0]).toMatchObject({ services: 1, labor_cents: 3000, mechanic_cents: 1200, shop_cents: 1800, unsettled_cents: 1200 })
  })

  it('painel do dia conta serviços em andamento', () => {
    const { ctx, mech } = setup(); openCash(ctx, { personId: OWNER, openingCents: 0 })
    w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 1000 })
    expect(dashboardToday(ctx).servicesInProgress).toBe(1)
  })
})

describe('correções da revisão', () => {
  it('lista "pendentes" filtra no SQL: pega serviço antigo a receber mesmo com mais de 300 ordens', () => {
    const { ctx, mech } = setup()
    const first = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço antigo', laborCents: 1000 })
    w.completeOrder(ctx, { orderId: first.orderId, personId: OWNER }) // concluído, não pago
    for (let i = 0; i < 305; i++) {
      const o = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: `Serviço ${i}`, laborCents: 100 })
      w.completeOrder(ctx, { orderId: o.orderId, personId: OWNER })
      w.payOrder(ctx, { orderId: o.orderId, personId: OWNER, payments: [{ method: 'pix', amountCents: 100 }] })
    }
    const pend = w.listOrders(ctx, 'pendentes') as Array<{ number: number }>
    expect(pend.map((o) => o.number)).toEqual([1])
    expect(w.listOrders(ctx)).toHaveLength(300)
  })

  it('repasse em dinheiro exige caixa aberto e dinheiro suficiente; PIX não exige', () => {
    const { ctx, mech } = setup()
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 10000 })
    w.completeOrder(ctx, { orderId, personId: OWNER })
    w.payOrder(ctx, { orderId, personId: OWNER, payments: [{ method: 'pix', amountCents: 10000 }] })
    expect(() => w.settleMechanic(ctx, { mechanicId: mech, personId: OWNER, method: 'dinheiro' })).toThrow(/Abra o caixa/)
    openCash(ctx, { personId: OWNER, openingCents: 1000 })
    expect(() => w.settleMechanic(ctx, { mechanicId: mech, personId: OWNER, method: 'dinheiro' })).toThrow(/maior que o dinheiro/)
    expect(w.settleMechanic(ctx, { mechanicId: mech, personId: OWNER, method: 'pix' }).totalCents).toBe(4000)
  })

  it('fiado com cliente inexistente dá mensagem clara', () => {
    const { ctx, mech } = setup()
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 1000 })
    w.completeOrder(ctx, { orderId, personId: OWNER })
    expect(() => w.payOrder(ctx, { orderId, personId: OWNER, customerId: 'nao-existe', payments: [{ method: 'fiado', amountCents: 1000 }] })).toThrow(/Cliente não encontrado/)
  })

  it('placa e moto podem ser limpas; ausência mantém', () => {
    const { ctx, db, mech } = setup()
    const { orderId } = w.openOrder(ctx, { personId: OWNER, mechanicId: mech, description: 'Serviço x', laborCents: 1000, plate: 'abc1d23', vehicle: 'CG 160' })
    w.updateOrder(ctx, { orderId, personId: OWNER, laborCents: 2000 })
    expect(db.prepare(`SELECT plate, vehicle FROM service_orders`).get()).toEqual({ plate: 'ABC1D23', vehicle: 'CG 160' })
    w.updateOrder(ctx, { orderId, personId: OWNER, plate: null, vehicle: '' })
    expect(db.prepare(`SELECT plate, vehicle FROM service_orders`).get()).toEqual({ plate: null, vehicle: null })
  })
})
