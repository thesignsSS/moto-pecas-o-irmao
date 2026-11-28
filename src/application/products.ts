import type { Ctx } from './context'
import { iso } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'
import { recordMovement } from './inventory'
import { productInput, barcodeSchema } from '../shared/schemas'
import { internalEan13, normalizeScan } from '../domain/barcode'
import { z } from 'zod'

type ProductRow = {
  id: string; sku: string; barcode: string | null; name: string; category_id: string | null; brand: string | null
  compatible_models: string | null; avg_cost_cents: number; price_cents: number; min_stock: number
  location: string | null; supplier_id: string | null; active: number
}

function categoryId(ctx: Ctx, name?: string | null): string | null {
  const n = name?.trim()
  if (!n) return null
  const f = ctx.db.prepare(`SELECT id FROM product_categories WHERE name=?`).get(n) as { id: string } | undefined
  if (f) return f.id
  const id = ctx.newId()
  ctx.db.prepare(`INSERT INTO product_categories (id,name,created_at,updated_at) VALUES (?,?,?,?)`).run(id, n, iso(ctx), iso(ctx))
  return id
}

function nextSku(ctx: Ctx): string {
  const r = ctx.db.prepare(`SELECT COUNT(*) AS n FROM products`).get() as { n: number }
  let n = r.n + 1
  for (;;) {
    const sku = `MP-${String(n).padStart(5, '0')}`
    if (!ctx.db.prepare(`SELECT 1 FROM products WHERE sku=?`).get(sku)) return sku
    n++
  }
}

function assertUnique(ctx: Ctx, sku: string, barcode: string | null | undefined, exceptId?: string) {
  const s = ctx.db.prepare(`SELECT id FROM products WHERE sku=?`).get(sku) as { id: string } | undefined
  if (s && s.id !== exceptId) throw new DomainError('duplicate_sku', `Já existe produto com o código interno ${sku}`)
  if (barcode) {
    const b = ctx.db.prepare(`SELECT id,name FROM products WHERE barcode=?`).get(barcode) as { id: string; name: string } | undefined
    if (b && b.id !== exceptId) throw new DomainError('duplicate_barcode', `Código de barras já cadastrado em "${b.name}"`)
  }
}

export function createProduct(ctx: Ctx, raw: unknown, personId = 'person_owner'): string {
  const p = productInput.parse(raw)
  return ctx.db.transaction(() => {
    const sku = p.sku?.trim() || nextSku(ctx)
    const barcode = p.barcode ? normalizeScan(p.barcode) : null
    assertUnique(ctx, sku, barcode)
    const id = ctx.newId()
    ctx.db.prepare(
      `INSERT INTO products (id,sku,barcode,name,category_id,brand,compatible_models,avg_cost_cents,price_cents,min_stock,location,supplier_id,active,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(id, sku, barcode, p.name, categoryId(ctx, p.category), p.brand ?? null, p.compatibleModels ?? null, p.costCents, p.priceCents,
      p.minStock, p.location ?? null, p.supplierId ?? null, p.active ? 1 : 0, iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'product.create', entity: 'product', entityId: id, personId, after: { sku, name: p.name } })
    return id
  })()
}

/** Atualiza cadastro. NÃO altera estoque (derivado de movimentações). Custo médio também não é editável aqui. */
export function updateProduct(ctx: Ctx, id: string, raw: unknown, personId = 'person_owner'): void {
  const p = productInput.parse(raw)
  ctx.db.transaction(() => {
    const before = ctx.db.prepare(`SELECT * FROM products WHERE id=?`).get(id) as ProductRow | undefined
    if (!before) throw new DomainError('not_found', 'Produto não encontrado')
    const sku = p.sku?.trim() || before.sku
    const barcode = p.barcode ? normalizeScan(p.barcode) : null
    assertUnique(ctx, sku, barcode, id)
    ctx.db.prepare(
      `UPDATE products SET sku=?,barcode=?,name=?,category_id=?,brand=?,compatible_models=?,price_cents=?,min_stock=?,location=?,supplier_id=?,active=?,updated_at=? WHERE id=?`
    ).run(sku, barcode, p.name, categoryId(ctx, p.category), p.brand ?? null, p.compatibleModels ?? null, p.priceCents, p.minStock,
      p.location ?? null, p.supplierId ?? null, p.active ? 1 : 0, iso(ctx), id)
    recordAudit(ctx, { action: 'product.update', entity: 'product', entityId: id, personId,
      before: { name: before.name, price_cents: before.price_cents, active: before.active },
      after: { name: p.name, price_cents: p.priceCents, active: p.active ? 1 : 0 } })
  })()
}

const SELECT_WITH_STOCK = `
  SELECT p.*, c.name AS category, COALESCE(s.q,0) AS stock
  FROM products p LEFT JOIN product_categories c ON c.id=p.category_id
  LEFT JOIN (SELECT product_id, SUM(quantity) q FROM stock_movements GROUP BY product_id) s ON s.product_id=p.id`

export function findByCode(ctx: Ctx, code: string) {
  const c = normalizeScan(code)
  if (!c) return undefined
  return ctx.db.prepare(`${SELECT_WITH_STOCK} WHERE (p.barcode=? OR p.sku=? COLLATE NOCASE) AND p.active=1`).get(c, c)
}

/** Busca por nome (todas as palavras), SKU ou código de barras. */
export function searchProducts(ctx: Ctx, query: string, limit = 30, includeInactive = false) {
  const words = query.trim().split(/\s+/).filter(Boolean)
  const where: string[] = []
  const params: unknown[] = []
  for (const w of words) {
    where.push(`(p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\' OR p.brand LIKE ? ESCAPE '\\')`)
    const like = `%${w.replace(/[\\%_]/g, '\\$&')}%`
    params.push(like, like, like, like)
  }
  if (!includeInactive) where.push('p.active=1')
  const sql = `${SELECT_WITH_STOCK} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.name COLLATE NOCASE LIMIT ?`
  return ctx.db.prepare(sql).all(...params, limit)
}

/** Gera e atribui código de barras interno EAN-13 (prefixo 20) ao produto, se ainda não tiver. */
export function generateInternalBarcode(ctx: Ctx, productId: string, personId = 'person_owner'): string {
  return ctx.db.transaction(() => {
    const p = ctx.db.prepare(`SELECT barcode FROM products WHERE id=?`).get(productId) as { barcode: string | null } | undefined
    if (!p) throw new DomainError('not_found', 'Produto não encontrado')
    if (p.barcode) return p.barcode
    const last = ctx.db.prepare(`SELECT barcode FROM products WHERE barcode LIKE '20__________' AND length(barcode)=13 ORDER BY barcode DESC LIMIT 1`).get() as { barcode: string } | undefined
    let seq = last ? Number(last.barcode.slice(2, 12)) + 1 : 1
    let code = internalEan13(seq)
    while (ctx.db.prepare(`SELECT 1 FROM products WHERE barcode=?`).get(code)) code = internalEan13(++seq)
    ctx.db.prepare(`UPDATE products SET barcode=?, updated_at=? WHERE id=?`).run(code, iso(ctx), productId)
    recordAudit(ctx, { action: 'product.barcode_generated', entity: 'product', entityId: productId, personId, after: { barcode: code } })
    return code
  })()
}

// ---------- Importação CSV ----------
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '')
  const first = clean.split(/\r?\n/, 1)[0] ?? ''
  const delim = (first.match(/;/g) ?? []).length >= (first.match(/,/g) ?? []).length ? ';' : ','
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (q) {
      if (ch === '"') { if (clean[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += ch
    } else if (ch === '"') q = true
    else if (ch === delim) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

const HEADER_ALIASES: Record<string, string> = {
  nome: 'name', produto: 'name', sku: 'sku', codigo: 'sku', 'codigo interno': 'sku', 'codigo de barras': 'barcode', barras: 'barcode', ean: 'barcode',
  categoria: 'category', marca: 'brand', modelos: 'compatibleModels', custo: 'cost', 'preco de custo': 'cost', preco: 'price', 'preco de venda': 'price',
  venda: 'price', minimo: 'minStock', 'estoque minimo': 'minStock', localizacao: 'location', local: 'location', estoque: 'stock', 'estoque inicial': 'stock'
}
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

function moneyCell(s: string | undefined): number | null {
  if (!s || !s.trim()) return 0
  const t = s.replace(/[^\d,.-]/g, '')
  const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  if (!/^\d+(\.\d{1,2})?$/.test(n)) return null
  return Math.round(Number(n) * 100)
}

export type CsvPreviewRow = { line: number; ok: boolean; errors: string[]; data?: z.input<typeof productInput> & { stock?: number } }

export function previewProductCsv(ctx: Ctx, text: string): { rows: CsvPreviewRow[]; validCount: number; errorCount: number } {
  const table = parseCsv(text)
  if (table.length < 2) throw new DomainError('csv_empty', 'Arquivo vazio ou sem linhas de produtos')
  const cols = table[0].map((h) => HEADER_ALIASES[norm(h)] ?? '')
  if (!cols.includes('name')) throw new DomainError('csv_header', 'A primeira linha precisa ter a coluna "nome"')
  const seenBarcode = new Set<string>(), seenSku = new Set<string>()
  const rows: CsvPreviewRow[] = table.slice(1).map((cells, i) => {
    const errors: string[] = []
    const get = (k: string) => { const idx = cols.indexOf(k); return idx >= 0 ? (cells[idx] ?? '').trim() : '' }
    const cost = moneyCell(get('cost')), price = moneyCell(get('price'))
    if (cost === null) errors.push('Preço de custo inválido')
    if (price === null) errors.push('Preço de venda inválido')
    const stockRaw = get('stock'); const stock = stockRaw ? Number(stockRaw) : 0
    if (stockRaw && (!Number.isInteger(stock) || stock < 0)) errors.push('Estoque inicial inválido')
    const minRaw = get('minStock'); const minStock = minRaw ? Number(minRaw) : 0
    if (minRaw && (!Number.isInteger(minStock) || minStock < 0)) errors.push('Estoque mínimo inválido')
    const data = {
      name: get('name'), sku: get('sku') || null, barcode: get('barcode') || null, category: get('category') || null, brand: get('brand') || null,
      compatibleModels: get('compatibleModels') || null, costCents: cost ?? 0, priceCents: price ?? 0, minStock: minStock || 0,
      location: get('location') || null, stock
    }
    const parsed = productInput.safeParse(data)
    if (!parsed.success) errors.push(...parsed.error.issues.map((x) => x.message))
    if (data.barcode) {
      if (seenBarcode.has(data.barcode)) errors.push('Código de barras repetido no arquivo')
      seenBarcode.add(data.barcode)
      const ex = ctx.db.prepare(`SELECT name FROM products WHERE barcode=?`).get(data.barcode) as { name: string } | undefined
      if (ex) errors.push(`Código de barras já cadastrado em "${ex.name}"`)
    }
    if (data.sku) {
      if (seenSku.has(data.sku)) errors.push('Código interno repetido no arquivo')
      seenSku.add(data.sku)
      if (ctx.db.prepare(`SELECT 1 FROM products WHERE sku=?`).get(data.sku)) errors.push('Código interno já cadastrado')
    }
    return { line: i + 2, ok: errors.length === 0, errors, data }
  })
  return { rows, validCount: rows.filter((r) => r.ok).length, errorCount: rows.filter((r) => !r.ok).length }
}

/** Importa somente as linhas válidas da prévia. Estoque inicial vira movimento "inventário inicial". */
export function commitProductCsv(ctx: Ctx, text: string, personId: string) {
  const prev = previewProductCsv(ctx, text)
  return ctx.db.transaction(() => {
    let created = 0
    for (const r of prev.rows) {
      if (!r.ok || !r.data) continue
      const { stock, ...p } = r.data
      const id = createProduct(ctx, p, personId)
      if (stock && stock > 0) recordMovement(ctx, { productId: id, type: 'inventario_inicial', quantity: stock, unitCostCents: p.costCents, personId, note: 'Importação CSV', refType: 'csv_import' })
      created++
    }
    recordAudit(ctx, { action: 'product.csv_import', entity: 'product', personId, after: { created, skipped: prev.errorCount } })
    return { created, skipped: prev.errorCount }
  })()
}

export { barcodeSchema }
