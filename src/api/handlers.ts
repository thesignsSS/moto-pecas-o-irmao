import { z } from 'zod'
import type { Ctx } from '../application/context'
import { dayRange } from '../application/context'
import type { Channel } from '../shared/channels'
import * as products from '../application/products'
import * as inventory from '../application/inventory'
import * as purchases from '../application/purchases'
import * as sales from '../application/sales'
import * as cash from '../application/cash'
import * as finance from '../application/finance'
import * as w from '../application/workshop'
import { listAudit } from '../application/audit'
import * as rep from '../application/reports'
import * as q from '../application/queries'

const id = z.string().min(1)
const range = z.object({ from: z.string(), to: z.string() })
type Def = { schema: z.ZodTypeAny; run: (ctx: Ctx, input: any) => unknown }
const def = <S extends z.ZodTypeAny>(schema: S, run: (ctx: Ctx, input: z.infer<S>) => unknown): Def => ({ schema, run })
const any = z.any()
const none = z.undefined().or(z.null()).or(z.object({}))

/** Handlers que dependem só do banco. Os de sistema (app:*, backup:*) ficam em index.ts. */
export const dbHandlers: Partial<Record<Channel, Def>> = {
  'people:list': def(none, (c) => q.listPeople(c)),
  'people:create': def(z.object({ name: z.string(), role: z.enum(['mecanico', 'funcionario']) }), (c, i) => q.createPerson(c, i.name, i.role)),
  'settings:get': def(none, (c) => q.getSettings(c)),
  'settings:set': def(z.object({ key: z.string(), value: z.string().max(500) }), (c, i) => q.setSetting(c, i.key, i.value)),
  'dashboard:today': def(none, (c) => cash.dashboardToday(c)),

  'products:search': def(z.object({ query: z.string().max(100), limit: z.number().int().max(200).optional(), includeInactive: z.boolean().optional() }),
    (c, i) => products.searchProducts(c, i.query, i.limit ?? 30, i.includeInactive ?? false)),
  'products:findByCode': def(z.object({ code: z.string().max(100) }), (c, i) => products.findByCode(c, i.code) ?? null),
  'products:create': def(z.object({ product: any, personId: id }), (c, i) => products.createProduct(c, i.product, i.personId)),
  'products:update': def(z.object({ id, product: any, personId: id }), (c, i) => products.updateProduct(c, i.id, i.product, i.personId)),
  'products:generateBarcode': def(z.object({ productId: id, personId: id }), (c, i) => products.generateInternalBarcode(c, i.productId, i.personId)),
  'products:csvPreview': def(z.object({ text: z.string().max(5_000_000) }), (c, i) => products.previewProductCsv(c, i.text)),
  'products:csvCommit': def(z.object({ text: z.string().max(5_000_000), personId: id }), (c, i) => products.commitProductCsv(c, i.text, i.personId)),
  'categories:list': def(none, (c) => q.listCategories(c)),
  'suppliers:list': def(none, (c) => q.listSuppliers(c)),
  'suppliers:create': def(z.object({ name: z.string(), phone: z.string().optional() }), (c, i) => q.createSupplier(c, i.name, i.phone)),

  'stock:manual': def(any, (c, i) => inventory.manualStockMovement(c, i)),
  'stock:count': def(any, (c, i) => inventory.applyStockCount(c, i)),
  'stock:history': def(z.object({ productId: id }), (c, i) => inventory.movementHistory(c, i.productId)),
  'stock:summary': def(none, (c) => inventory.stockSummary(c)),
  'stock:low': def(none, (c) => inventory.lowStock(c)),
  'stock:top': def(range, (c, i) => inventory.topSellers(c, i.from, i.to)),
  'stock:idle': def(z.object({ since: z.string() }), (c, i) => inventory.productsWithoutMovement(c, i.since)),

  'purchases:create': def(any, (c, i) => purchases.registerPurchase(c, i)),
  'payables:list': def(none, (c) => q.listPayables(c)),
  'payables:pay': def(any, (c, i) => purchases.payPayable(c, i)),

  'sales:finalize': def(any, (c, i) => sales.finalizeSale(c, i)),
  'sales:cancel': def(any, (c, i) => sales.cancelSale(c, i)),
  'sales:return': def(any, (c, i) => sales.returnSaleItems(c, i)),
  'sales:get': def(z.object({ saleId: id }), (c, i) => sales.getSale(c, i.saleId)),
  'sales:list': def(z.object({ day: z.string().optional() }), (c, i) => {
    const r = dayRange(i.day ? new Date(i.day) : c.now())
    return sales.listSales(c, r.from, r.to)
  }),
  'customers:search': def(z.object({ query: z.string().max(80) }), (c, i) => q.searchCustomers(c, i.query)),
  'customers:create': def(z.object({ name: z.string(), phone: z.string().optional() }), (c, i) => sales.createCustomer(c, i.name, i.phone)),

  'cash:current': def(none, (c) => cash.currentCash(c)),
  'cash:open': def(any, (c, i) => cash.openCash(c, i)),
  'cash:supply': def(any, (c, i) => cash.addSupply(c, i)),
  'cash:withdraw': def(any, (c, i) => cash.addWithdrawal(c, i)),
  'cash:close': def(any, (c, i) => cash.closeCash(c, i)),
  'cash:history': def(none, (c) => cash.listClosedSessions(c)),
  'finance:categories': def(none, (c) => q.listFinancialCategories(c)),
  'finance:expense': def(any, (c, i) => finance.registerExpense(c, i)),
  'receivables:list': def(none, (c) => q.listReceivables(c)),
  'receivables:receive': def(any, (c, i) => finance.receivePayment(c, i)),

  'audit:list': def(z.object({ from: z.string(), to: z.string(), text: z.string().max(60).optional() }), (c, i) => listAudit(c, i)),
  'finance:accounts': def(none, (c) => finance.listAccounts(c)),
  'finance:transfer': def(any, (c, i) => finance.transferBetweenAccounts(c, i)),
  'finance:categoryCreate': def(any, (c, i) => finance.createExpenseCategory(c, i)),
  'finance:statement': def(z.object({ accountId: id, from: z.string(), to: z.string() }), (c, i) => rep.accountStatement(c, i.accountId, i)),
  'reports:dre': def(range, (c, i) => rep.dre(c, i)),
  'reports:consolidated': def(z.object({ endDay: z.string().optional(), days: z.number().int().min(1).max(366).optional() }), (c, i) => rep.consolidated(c, i.endDay, i.days)),
  'reports:sales': def(range, (c, i) => rep.salesReport(c, i)),
  'reports:products': def(range, (c, i) => rep.productsReport(c, i)),
  'reports:divergences': def(range, (c, i) => rep.divergences(c, i)),
  'reports:balances': def(none, (c) => rep.openBalances(c)),

  'mechanics:list': def(none, (c) => w.listMechanics(c)),
  'mechanics:create': def(any, (c, i) => w.createMechanic(c, i)),
  'mechanics:setProfile': def(any, (c, i) => w.setMechanicProfile(c, i)),
  'mechanics:balance': def(z.object({ mechanicId: id }), (c, i) => w.mechanicBalance(c, i.mechanicId)),
  'mechanics:settle': def(any, (c, i) => w.settleMechanic(c, i)),
  'mechanics:settlements': def(z.object({ mechanicId: id.optional() }), (c, i) => w.listSettlements(c, i.mechanicId)),
  'mechanics:report': def(range, (c, i) => w.mechanicReport(c, i.from, i.to)),
  'catalog:list': def(none, (c) => w.listCatalog(c)),
  'catalog:save': def(any, (c, i) => w.saveCatalogService(c, i)),
  'orders:list': def(z.object({ status: z.enum(['aberta', 'em_andamento', 'concluida', 'cancelada', 'pendentes']).optional() }), (c, i) => w.listOrders(c, i.status)),
  'orders:get': def(z.object({ orderId: id }), (c, i) => w.getOrder(c, i.orderId)),
  'orders:open': def(any, (c, i) => w.openOrder(c, i)),
  'orders:update': def(any, (c, i) => w.updateOrder(c, i)),
  'orders:start': def(any, (c, i) => w.startOrder(c, i)),
  'orders:addPart': def(any, (c, i) => w.addOrderPart(c, i)),
  'orders:removePart': def(z.object({ partId: id, personId: id }), (c, i) => w.removeOrderPart(c, i.partId, i.personId)),
  'orders:complete': def(any, (c, i) => w.completeOrder(c, i)),
  'orders:pay': def(any, (c, i) => w.payOrder(c, i)),
  'orders:cancel': def(any, (c, i) => w.cancelOrder(c, i)),
  'orders:quick': def(any, (c, i) => w.registerQuickService(c, i))
}
