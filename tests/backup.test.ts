import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/database/connection'
import { migrate, migrations } from '../src/database/migrator'
import { createCtx } from '../src/application/context'
import { createProduct, searchProducts } from '../src/application/products'
import { createBackup, verifyIntegrity, restoreBackup, applyRetention, listBackups, dailyBackupIfNeeded, copyToExternal } from '../src/infrastructure/backup'

const dirs: string[] = []
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-')); dirs.push(d); return d }
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

function fileDb() {
  const dir = tmp(); const file = path.join(dir, 'app.db')
  const db = openDatabase(file); migrate(db)
  return { dir, file, db, ctx: createCtx(db) }
}

describe('backup e restauração', () => {
  it('backup com WAL ativo é consistente e íntegro', () => {
    const { db, ctx, dir } = fileDb()
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
    createProduct(ctx, { name: 'Vela' })
    const b = createBackup(db, path.join(dir, 'bk'))
    expect(verifyIntegrity(b)).toEqual({ ok: true, messages: [] })
    db.close()
  })
  it('restaura o estado do backup e guarda cópia de segurança', () => {
    const { db, ctx, dir, file } = fileDb()
    createProduct(ctx, { name: 'Antes' })
    const b = createBackup(db, path.join(dir, 'bk'))
    createProduct(ctx, { name: 'Depois' })
    db.close()
    const r = restoreBackup(b, file, path.join(dir, 'safety'))
    expect(r.safetyCopy && fs.existsSync(r.safetyCopy)).toBeTruthy()
    const db2 = openDatabase(file); const c2 = createCtx(db2)
    expect(searchProducts(c2, '')).toHaveLength(1)
    expect((searchProducts(c2, '') as Array<{ name: string }>)[0].name).toBe('Antes')
    db2.close()
  })
  it('recusa restaurar arquivo corrompido e não toca no banco atual', () => {
    const { db, dir, file } = fileDb(); db.close()
    const bad = path.join(dir, 'mpoi-bad.db'); fs.writeFileSync(bad, 'isto não é sqlite')
    const before = fs.readFileSync(file)
    expect(() => restoreBackup(bad, file, path.join(dir, 'safety'))).toThrow(/inválido/)
    expect(fs.readFileSync(file).equals(before)).toBe(true)
  })
  it('retenção remove antigos mas mantém o mínimo', () => {
    const { db, dir } = fileDb(); const bk = path.join(dir, 'bk')
    for (let i = 0; i < 8; i++) createBackup(db, bk, 'manual', new Date(Date.UTC(2026, 0, 1 + i)))
    for (const b of listBackups(bk)) fs.utimesSync(b.file, new Date('2026-01-01'), new Date('2026-01-01'))
    const removed = applyRetention(bk, 30, 5, new Date('2026-11-27'))
    expect(removed).toHaveLength(3); expect(listBackups(bk)).toHaveLength(5)
    db.close()
  })
  it('backup diário roda só uma vez por dia; cópia externa é verificada', () => {
    const { db, dir } = fileDb(); const bk = path.join(dir, 'bk'); const now = new Date()
    const first = dailyBackupIfNeeded(db, bk, now)
    expect(first).toBeTruthy(); expect(dailyBackupIfNeeded(db, bk, now)).toBeNull()
    expect(fs.existsSync(copyToExternal(first!, path.join(dir, 'ext')))).toBe(true)
    db.close()
  })
})

describe('migrations', () => {
  it('chama backup antes de migrar apenas em banco existente e é idempotente', () => {
    const { db } = fileDb(); let called = 0
    const extra = [...migrations, { version: 3, name: 'teste', sql: 'CREATE TABLE _t (id INTEGER)' }]
    expect(migrate(db, { list: extra, beforeMigrate: () => called++ })).toBe(3)
    expect(called).toBe(1)
    expect(migrate(db, { list: extra, beforeMigrate: () => called++ })).toBe(3); expect(called).toBe(1)
    db.close()
  })
  it('migration que falha faz rollback e mantém a versão', () => {
    const { db } = fileDb()
    const bad = [...migrations, { version: 3, name: 'ruim', sql: 'CREATE TABLE ok_t (id INTEGER); CREATE TABLE ok_t (id INTEGER);' }]
    expect(() => migrate(db, { list: bad })).toThrow()
    expect(db.pragma('user_version', { simple: true })).toBe(2)
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name='ok_t'`).get()).toBeUndefined()
    db.close()
  })
})
