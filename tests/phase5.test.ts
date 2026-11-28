import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { makeCtx, addProduct, OWNER } from './helpers'
import { listAudit } from '../src/application/audit'
import { finalizeSale, cancelSale } from '../src/application/sales'
import { buildLabelsHtml, escapeHtml, safeSvg } from '../src/shared/labels'
import { openDatabase } from '../src/database/connection'
import { migrate, migrations } from '../src/database/migrator'
import { createBackup, restoreBackup, backupSchemaVersion } from '../src/infrastructure/backup'
import { createCtx } from '../src/application/context'
import { createProduct, searchProducts } from '../src/application/products'

const dirs: string[] = []
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-')); dirs.push(d); return d }
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

describe('auditoria (consulta)', () => {
  it('filtra por período e texto, mais recentes primeiro, com nome do responsável', () => {
    const { ctx, clock } = makeCtx(); const p = addProduct(ctx, { priceCents: 1000 }, 5)
    const s = finalizeSale(ctx, { personId: OWNER, items: [{ productId: p, quantity: 1 }], payments: [{ method: 'pix', amountCents: 1000 }] })
    clock.t = new Date('2026-11-27T16:00:00.000Z')
    cancelSale(ctx, { saleId: s.saleId, personId: OWNER, reason: 'Cliente desistiu' })
    const all = listAudit(ctx, { from: '2026-11-27T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z' })
    expect(all[0]).toMatchObject({ action: 'sale.cancel', person_name: 'Proprietário', reason: 'Cliente desistiu' })
    expect(listAudit(ctx, { from: '2026-11-27T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z', text: 'desistiu' })).toHaveLength(1)
    expect(listAudit(ctx, { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' })).toHaveLength(0)
    expect(listAudit(ctx, { from: '2026-11-27T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z', text: '100%' })).toHaveLength(0) // % não vira curinga
  })
})

describe('etiquetas', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'
  it('escapa o nome do produto e monta uma etiqueta por unidade', () => {
    const html = buildLabelsHtml([{ name: '<img src=x onerror=alert(1)> "Pneu"', priceCents: 12345, code: '1', svg }, { name: 'B', priceCents: 100, code: '2', svg }], '50x30')
    expect(html).not.toContain('<img'); expect(html).toContain('&lt;img')
    expect(html.match(/class="label"/g)).toHaveLength(2)
    expect(html).toContain('size: 50mm 30mm'); expect(html).toMatch(/R\$\s?123,45/)
  })
  it('folha A4 usa grade de 3 colunas', () => expect(buildLabelsHtml([{ name: 'A', priceCents: 1, code: '1', svg }], 'a4')).toContain('repeat(3,1fr)'))
  it('recusa SVG com script, evento ou link externo', () => {
    for (const bad of ['<svg><script>x</script></svg>', '<svg onload="x()"></svg>', '<svg><a href="http://x"/></svg>', '<div></div>']) expect(() => safeSvg(bad)).toThrow()
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })
})

describe('restauração', () => {
  it('recusa backup de versão mais nova do que o programa conhece', () => {
    const dir = tmp(); const file = path.join(dir, 'a.db'); const db = openDatabase(file); migrate(db)
    const bk = createBackup(db, path.join(dir, 'bk')); db.pragma('user_version = 99'); const future = createBackup(db, path.join(dir, 'bk'), 'futuro'); db.close()
    expect(backupSchemaVersion(bk)).toBe(Math.max(...migrations.map((m) => m.version)))
    expect(() => restoreBackup(future, file, path.join(dir, 'safe'), new Date(), 2)).toThrow(/versão mais nova/)
    expect(fs.existsSync(path.join(dir, 'safe'))).toBe(false) // nada foi tocado
  })
  it('restaura, desfaz o que veio depois, migra sozinho e preserva cópia de segurança', () => {
    const dir = tmp(); const file = path.join(dir, 'a.db'); const db = openDatabase(file); migrate(db); const ctx = createCtx(db)
    createProduct(ctx, { name: 'Antes do backup' })
    const bk = createBackup(db, path.join(dir, 'bk'))
    createProduct(ctx, { name: 'Depois do backup' }); db.close()
    const { safetyCopy } = restoreBackup(bk, file, path.join(dir, 'bk'))
    const db2 = openDatabase(file); migrate(db2); const c2 = createCtx(db2)
    expect((searchProducts(c2, '') as Array<{ name: string }>).map((p) => p.name)).toEqual(['Antes do backup'])
    const old = openDatabase(safetyCopy!); expect((searchProducts(createCtx(old), '') as unknown[]).length).toBe(2); old.close(); db2.close()
  })
})

describe('restauração: só aceita banco do app', () => {
  it('recusa SQLite qualquer (sem tabelas do app) e não toca no banco atual', async () => {
    const dir = tmp(); const file = path.join(dir, 'a.db'); const db = openDatabase(file); migrate(db); createProduct(createCtx(db), { name: 'Meu produto' }); db.close()
    const Database = (await import('better-sqlite3')).default
    const other = path.join(dir, 'outro.db'); const o = new Database(other); o.exec('CREATE TABLE x (id INTEGER); INSERT INTO x VALUES (1)'); o.close()
    const alien = path.join(dir, 'alien.db'); const a = new Database(alien); a.exec('CREATE TABLE people (id TEXT); PRAGMA user_version = 1'); a.close()
    for (const bad of [other, alien]) expect(() => restoreBackup(bad, file, path.join(dir, 'safe'))).toThrow(/não é um backup/)
    const db2 = openDatabase(file); expect((searchProducts(createCtx(db2), '') as unknown[]).length).toBe(1); db2.close()
    expect(fs.existsSync(path.join(dir, 'safe'))).toBe(false)
  })
})
