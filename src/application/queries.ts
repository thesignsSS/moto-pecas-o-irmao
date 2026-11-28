import type { Ctx } from './context'
import { z } from 'zod'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { iso } from './context'

export const listPeople = (ctx: Ctx) => ctx.db.prepare(`SELECT id,name,role FROM people WHERE active=1 ORDER BY (role='proprietario') DESC, name`).all()
export const listCategories = (ctx: Ctx) => ctx.db.prepare(`SELECT id,name FROM product_categories ORDER BY name`).all()
export const listSuppliers = (ctx: Ctx) => ctx.db.prepare(`SELECT id,name,phone FROM suppliers WHERE active=1 ORDER BY name COLLATE NOCASE`).all()
export const listFinancialCategories = (ctx: Ctx) => ctx.db.prepare(`SELECT id,code,name,kind FROM financial_categories ORDER BY is_system DESC, name`).all()
export const searchCustomers = (ctx: Ctx, q: string) =>
  ctx.db.prepare(`SELECT id,name,phone FROM customers WHERE name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 20`).all(`%${q.replace(/[\\%_]/g, '\\$&')}%`)

export function createSupplier(ctx: Ctx, name: string, phone?: string | null): string {
  const n = z.string().trim().min(2, 'Informe o nome do fornecedor').parse(name)
  const dup = ctx.db.prepare(`SELECT id FROM suppliers WHERE name=?`).get(n) as { id: string } | undefined
  if (dup) return dup.id
  const id = ctx.newId()
  ctx.db.prepare(`INSERT INTO suppliers (id,name,phone,created_at,updated_at) VALUES (?,?,?,?,?)`).run(id, n, phone ?? null, iso(ctx), iso(ctx))
  recordAudit(ctx, { action: 'supplier.create', entity: 'supplier', entityId: id, after: { name: n } })
  return id
}

export function createPerson(ctx: Ctx, name: string, role: 'mecanico' | 'funcionario'): string {
  const n = z.string().trim().min(2, 'Informe o nome').parse(name)
  const id = ctx.newId()
  ctx.db.prepare(`INSERT INTO people (id,name,role,created_at,updated_at) VALUES (?,?,?,?,?)`).run(id, n, role, iso(ctx), iso(ctx))
  recordAudit(ctx, { action: 'person.create', entity: 'person', entityId: id, after: { name: n, role } })
  return id
}

export const listReceivables = (ctx: Ctx) =>
  ctx.db.prepare(`SELECT r.*, c.name AS customer_name, r.amount_cents - r.paid_cents - r.credited_cents AS pending_cents
                  FROM receivables r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.status='aberta' ORDER BY r.created_at`).all()
export const listPayables = (ctx: Ctx) =>
  ctx.db.prepare(`SELECT p.*, s.name AS supplier_name, p.amount_cents - p.paid_cents AS pending_cents
                  FROM payables p LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE p.status='aberta' ORDER BY COALESCE(p.due_date,'9999'), p.created_at`).all()

export function setSetting(ctx: Ctx, key: string, value: string): void {
  const allowed = ['allow_negative_stock', 'sound_enabled', 'backup_retention_days', 'backup_external_dir']
  if (!allowed.includes(key)) throw new DomainError('invalid_setting', 'Configuração desconhecida')
  ctx.db.prepare(`INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`).run(key, value, iso(ctx))
}
export const getSettings = (ctx: Ctx) =>
  Object.fromEntries((ctx.db.prepare(`SELECT key,value FROM settings`).all() as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]))
