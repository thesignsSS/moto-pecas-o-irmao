import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { openDatabase } from '../database/connection'
import { migrate, migrations } from '../database/migrator'
import { createCtx, type Ctx } from '../application/context'
import { login, logout, sessionUser, createUser, type SessionUser } from '../application/auth'
import { dispatch, isChannel } from '../api/dispatch'
import { createBackup, dailyBackupIfNeeded, applyRetention, listBackups, verifyIntegrity, restoreBackup } from '../infrastructure/backup'
import { seedDemo } from '../infrastructure/demo'
import { LOCAL_CHANNELS, type IpcResult } from '../shared/channels'
import { DomainError } from '../application/errors'

export type ServerOptions = {
  dataDir: string
  version: string
  demo?: boolean
  /** Só em demonstração/testes: cria esta conta se o banco for novo. */
  demoUser?: { username: string; password: string }
  /** Atrás do Traefik: confiar no X-Forwarded-For para limitar tentativas por IP. */
  trustProxy?: boolean
  now?: () => Date
}

const MAX_BODY = 12 * 1024 * 1024
const LOGIN_WINDOW_MS = 15 * 60_000
const LOGIN_MAX_FAILS = 10
const LOCAL = new Set<string>(LOCAL_CHANNELS)

/**
 * Servidor da API do Velomac. Roda a MESMA camada de aplicação do app (dispatch + Zod),
 * com o banco SQLite no servidor, atrás de login por token.
 */
export function createVelomacServer(opts: ServerOptions) {
  const dbFile = path.join(opts.dataDir, opts.demo ? 'demo.db' : 'velomac.db')
  const backupDir = path.join(opts.dataDir, 'backups')
  fs.mkdirSync(opts.dataDir, { recursive: true })
  let ctx: Ctx

  const open = () => {
    const existed = fs.existsSync(dbFile)
    const db = openDatabase(dbFile)
    migrate(db, { beforeMigrate: () => createBackup(db, backupDir, 'pre-migracao') }) // backup antes de qualquer migration
    ctx = createCtx(db, opts.now ? { now: opts.now } : {})
    if (!existed && opts.demo) seedDemo(ctx)
    if (!existed && opts.demoUser) createUser(ctx, opts.demoUser)
  }
  open()

  const backupTick = () => {
    try { dailyBackupIfNeeded(ctx.db, backupDir); applyRetention(backupDir, Number(setting('backup_retention_days') ?? 30)) }
    catch (e) { console.error('[backup diário]', e) }
  }
  const setting = (key: string) => (ctx.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined)?.value
  backupTick()
  const timer = setInterval(backupTick, 60 * 60_000)
  timer.unref()

  const fails = new Map<string, { n: number; until: number }>()

  const backupFile = (name: unknown) => {
    if (typeof name !== 'string' || !/^mpoi-[\w.-]+\.db$/.test(name)) throw new DomainError('not_found', 'Backup não encontrado')
    const f = path.join(backupDir, name)
    if (!fs.existsSync(f)) throw new DomainError('not_found', 'Backup não encontrado')
    return f
  }

  /** Canais de sistema do servidor (info e backup). Devolve undefined para seguir ao dispatch. */
  const system = (channel: string, payload: any, user: SessionUser): unknown => {
    switch (channel) {
      case 'app:info': return { demo: !!opts.demo, version: opts.version, server: true, user: user.username }
      case 'backup:list': return listBackups(backupDir).map(({ name, sizeBytes, modifiedAt }) => ({ name, sizeBytes, modifiedAt }))
      case 'backup:create': return { name: path.basename(createBackup(ctx.db, backupDir, 'manual')) }
      case 'backup:verify': return verifyIntegrity(dbFile)
      case 'backup:restore': {
        const file = backupFile(payload?.name)
        // Login não volta no tempo: contas e sessões atuais sobrevivem à restauração.
        const users = ctx.db.prepare(`SELECT * FROM users`).all() as Array<Record<string, unknown>>
        const sessions = ctx.db.prepare(`SELECT * FROM sessions`).all() as Array<Record<string, unknown>>
        ctx.db.close()
        try {
          const { safetyCopy } = restoreBackup(file, dbFile, backupDir, new Date(), Math.max(...migrations.map((m) => m.version)))
          open()
          ctx.db.transaction(() => {
            const put = (table: string, rows: Array<Record<string, unknown>>) => {
              for (const r of rows) { const cols = Object.keys(r); ctx.db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => r[c] as never)) }
            }
            put('users', users); put('sessions', sessions)
          })()
          return { safetyCopy: safetyCopy ? path.basename(safetyCopy) : null }
        } catch (e) { open(); throw e }
      }
    }
    return undefined
  }

  const ipOf = (req: http.IncomingMessage) => {
    const fwd = opts.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : ''
    return fwd || req.socket.remoteAddress || '?'
  }
  const tokenOf = (req: http.IncomingMessage) => {
    const h = String(req.headers.authorization ?? '')
    return h.startsWith('Bearer ') ? h.slice(7) : null
  }
  const send = (res: http.ServerResponse, status: number, body: unknown) => {
    const json = JSON.stringify(body)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    res.end(json)
  }
  const fail = (code: string, message: string): IpcResult => ({ ok: false, error: { code, message } })
  const readJson = (req: http.IncomingMessage) => new Promise<any>((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { reject(new DomainError('too_big', 'Envio muito grande')); req.destroy() } else chunks.push(c) })
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch { reject(new DomainError('invalid_input', 'JSON inválido')) } })
    req.on('error', reject)
  })

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x')
    try {
      if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, version: opts.version })

      if (req.method === 'POST' && url.pathname === '/api/login') {
        const ip = ipOf(req); const now = Date.now()
        const f = fails.get(ip)
        if (f && f.until > now && f.n >= LOGIN_MAX_FAILS) return send(res, 429, fail('too_many', 'Muitas tentativas. Espere 15 minutos e tente de novo.'))
        const body = await readJson(req)
        try {
          const r = login(ctx, body)
          fails.delete(ip)
          return send(res, 200, { ok: true, data: r })
        } catch (e) {
          const cur = f && f.until > now ? f : { n: 0, until: now + LOGIN_WINDOW_MS }
          cur.n++; fails.set(ip, cur)
          if (e instanceof DomainError) return send(res, 401, fail(e.code, e.message))
          return send(res, 400, fail('invalid_input', 'Informe usuário e senha'))
        }
      }

      const user = sessionUser(ctx, tokenOf(req))
      if (url.pathname.startsWith('/api/') && !user) return send(res, 401, fail('unauthenticated', 'Sua sessão terminou. Entre de novo.'))

      if (req.method === 'POST' && url.pathname === '/api/logout') { logout(ctx, tokenOf(req)!); return send(res, 200, { ok: true, data: true }) }

      if (req.method === 'GET' && url.pathname.startsWith('/api/backup/')) {
        const file = backupFile(decodeURIComponent(url.pathname.slice('/api/backup/'.length)))
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${path.basename(file)}"`, 'cache-control': 'no-store' })
        return fs.createReadStream(file).pipe(res)
      }

      if (req.method === 'POST' && url.pathname === '/api/invoke') {
        const { channel, payload } = await readJson(req)
        if (!isChannel(channel) || LOCAL.has(channel)) return send(res, 200, fail('forbidden_channel', 'Operação não permitida'))
        const sys = system(channel, payload, user!)
        if (sys !== undefined) return send(res, 200, { ok: true, data: sys })
        return send(res, 200, dispatch(ctx, channel, payload))
      }
      return send(res, 404, fail('not_found', 'Endereço não encontrado'))
    } catch (e) {
      if (e instanceof DomainError) return send(res, e.code === 'too_big' ? 413 : 400, fail(e.code, e.message))
      console.error('[api]', req.method, url.pathname, e)
      return send(res, 500, fail('internal', 'Erro inesperado no servidor. Seus dados não foram alterados.'))
    }
  }

  const server = http.createServer((req, res) => { void handler(req, res) })
  server.requestTimeout = 60_000
  return {
    server,
    get ctx() { return ctx },
    close: () => new Promise<void>((resolve) => { clearInterval(timer); server.close(() => { try { ctx.db.close() } catch { /* já fechado */ } resolve() }) })
  }
}
