import type Database from 'better-sqlite3'
import m001 from './migrations/001_core'
import m002 from './migrations/002_workshop'
import m003 from './migrations/003_auth'

export type Migration = { version: number; name: string; sql: string }
export const migrations: Migration[] = [m001, m002, m003]

export type Db = Database.Database

export function currentVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number
}
export function pendingMigrations(db: Db, list = migrations): Migration[] {
  const v = currentVersion(db)
  return list.filter((m) => m.version > v)
}

/**
 * Aplica migrations pendentes, cada uma em transação.
 * `beforeMigrate` é chamado (ex.: para backup) apenas se existirem pendentes E o banco já tiver dados (versão > 0).
 */
export function migrate(db: Db, opts: { list?: Migration[]; beforeMigrate?: (pending: Migration[]) => void } = {}): number {
  const list = opts.list ?? migrations
  const pending = pendingMigrations(db, list)
  if (pending.length === 0) return currentVersion(db)
  if (currentVersion(db) > 0) opts.beforeMigrate?.(pending)
  for (const m of pending.sort((a, b) => a.version - b.version)) {
    const run = db.transaction(() => {
      db.exec(m.sql)
      db.pragma(`user_version = ${m.version}`)
    })
    run()
  }
  return currentVersion(db)
}
