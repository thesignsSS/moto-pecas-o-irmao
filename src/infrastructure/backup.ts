import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { Db } from '../database/migrator'

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

export type IntegrityResult = { ok: boolean; messages: string[] }

/** integrity_check + foreign_key_check de um arquivo SQLite (aberto somente-leitura). */
export function verifyIntegrity(file: string): IntegrityResult {
  let db: Database.Database | undefined
  try {
    db = new Database(file, { readonly: true, fileMustExist: true })
    const rows = db.pragma('integrity_check') as Array<{ integrity_check: string }>
    const fk = db.pragma('foreign_key_check') as unknown[]
    const messages = rows.map((r) => r.integrity_check).filter((m) => m !== 'ok')
    if (fk.length) messages.push(`${fk.length} violação(ões) de chave estrangeira`)
    return { ok: messages.length === 0, messages }
  } catch (e) {
    return { ok: false, messages: [(e as Error).message] }
  } finally {
    db?.close()
  }
}

/**
 * Backup consistente (inclusive com WAL) via `VACUUM INTO`: snapshot transacional, síncrono.
 * Grava em arquivo temporário, verifica e só então renomeia — nunca deixa backup pela metade.
 */
export function createBackup(db: Db, dir: string, label = 'manual', now = new Date()): string {
  fs.mkdirSync(dir, { recursive: true })
  const final = path.join(dir, `mpoi-${stamp(now)}-${label}.db`)
  const tmp = final + '.tmp'
  if (fs.existsSync(tmp)) fs.rmSync(tmp)
  db.prepare('VACUUM INTO ?').run(tmp)
  const check = verifyIntegrity(tmp)
  if (!check.ok) { fs.rmSync(tmp, { force: true }); throw new Error('Backup falhou na verificação: ' + check.messages.join('; ')) }
  fs.renameSync(tmp, final)
  return final
}

export type BackupInfo = { file: string; name: string; sizeBytes: number; modifiedAt: string }
export function listBackups(dir: string): BackupInfo[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((f) => /^mpoi-.*\.db$/.test(f)).map((name) => {
    const file = path.join(dir, name); const st = fs.statSync(file)
    return { file, name, sizeBytes: st.size, modifiedAt: st.mtime.toISOString() }
  }).sort((a, b) => b.name.localeCompare(a.name))
}

/** Apaga backups mais antigos que `days`, mas sempre mantém ao menos `keepMin` recentes. */
export function applyRetention(dir: string, days: number, keepMin = 5, now = new Date()): string[] {
  const all = listBackups(dir)
  const cutoff = now.getTime() - days * 86_400_000
  const removed: string[] = []
  all.forEach((b, i) => {
    if (i >= keepMin && new Date(b.modifiedAt).getTime() < cutoff) { fs.rmSync(b.file); removed.push(b.name) }
  })
  return removed
}

/** Faz o backup diário uma única vez por dia (considera o dia local). */
export function dailyBackupIfNeeded(db: Db, dir: string, now = new Date()): string | null {
  const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const exists = listBackups(dir).some((b) => b.name.includes(`-${day}-`) && b.name.endsWith('-diario.db'))
  // nomes usam UTC; compara também pela data de modificação local
  const todayLocal = listBackups(dir).some((b) => b.name.endsWith('-diario.db') && new Date(b.modifiedAt).toDateString() === now.toDateString())
  if (exists || todayLocal) return null
  return createBackup(db, dir, 'diario', now)
}

/** Copia o backup para outro diretório (ex.: pendrive/HD externo) e confere o resultado. */
export function copyToExternal(backupFile: string, externalDir: string): string {
  fs.mkdirSync(externalDir, { recursive: true })
  const dest = path.join(externalDir, path.basename(backupFile))
  fs.copyFileSync(backupFile, dest)
  if (!verifyIntegrity(dest).ok) { fs.rmSync(dest, { force: true }); throw new Error('Cópia externa corrompida') }
  return dest
}

/**
 * Restaura um backup sobre o arquivo do banco. O chamador DEVE ter fechado a conexão aberta.
 * Valida o backup antes; guarda cópia de segurança do banco atual; remove -wal/-shm antigos.
 */
/** Confirma que o arquivo é um banco do Moto Peças O Irmão (e não um SQLite qualquer). */
export function assertMpoiDatabase(file: string): void {
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    const version = db.pragma('user_version', { simple: true }) as number
    const names = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>).map((r) => r.name))
    const required = ['people', 'products', 'sales', 'stock_movements', 'financial_transactions', 'audit_events']
    if (version < 1 || required.some((t) => !names.has(t))) throw new Error('Este arquivo não é um backup do Moto Peças O Irmão.')
  } finally { db.close() }
}

export function backupSchemaVersion(file: string): number {
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try { return db.pragma('user_version', { simple: true }) as number } finally { db.close() }
}

export function restoreBackup(backupFile: string, dbFile: string, safetyDir: string, now = new Date(), maxVersion = Infinity): { safetyCopy: string | null } {
  const check = verifyIntegrity(backupFile)
  if (!check.ok) throw new Error('Backup inválido: ' + check.messages.join('; '))
  assertMpoiDatabase(backupFile)
  if (backupSchemaVersion(backupFile) > maxVersion) throw new Error('Este backup é de uma versão mais nova do programa. Atualize o programa antes de restaurar.')
  fs.mkdirSync(safetyDir, { recursive: true })
  let safetyCopy: string | null = null
  if (fs.existsSync(dbFile)) {
    safetyCopy = path.join(safetyDir, `mpoi-${stamp(now)}-antes-da-restauracao.db`)
    const tmp = new Database(dbFile)
    try { tmp.prepare('VACUUM INTO ?').run(safetyCopy) } finally { tmp.close() }
  }
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true })
  fs.copyFileSync(backupFile, dbFile + '.restoring')
  fs.renameSync(dbFile + '.restoring', dbFile)
  return { safetyCopy }
}
