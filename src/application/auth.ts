import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto'
import { z } from 'zod'
import type { Ctx } from './context'
import { iso } from './context'
import { DomainError } from './errors'
import { recordAudit } from './audit'

const N = 32768, R = 8, P = 1, KEYLEN = 64
const SESSION_DAYS = 30

/** Hash de senha com scrypt e sal aleatório. Formato: scrypt$N$r$p$sal$hash. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 128 * N * R * 2 })
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$')
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, n, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const got = scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 128 * Number(n) * Number(r) * 2 })
  return got.length === expected.length && timingSafeEqual(got, expected)
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, 'Usuário: 3 a 40 letras, números, ponto, hífen ou sublinhado')
const password = z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres').max(200)

export function createUser(ctx: Ctx, raw: { username: string; password: string }): string {
  const input = z.object({ username, password }).parse(raw)
  return ctx.db.transaction(() => {
    if (ctx.db.prepare(`SELECT 1 FROM users WHERE username=?`).get(input.username)) throw new DomainError('duplicate', 'Já existe esse usuário')
    const id = ctx.newId()
    ctx.db.prepare(`INSERT INTO users (id,username,password_hash,created_at,updated_at) VALUES (?,?,?,?,?)`).run(id, input.username, hashPassword(input.password), iso(ctx), iso(ctx))
    recordAudit(ctx, { action: 'user.create', entity: 'user', entityId: id, after: { username: input.username } })
    return id
  })()
}

export function setPassword(ctx: Ctx, raw: { username: string; password: string }): void {
  const input = z.object({ username, password }).parse(raw)
  ctx.db.transaction(() => {
    const u = ctx.db.prepare(`SELECT id FROM users WHERE username=?`).get(input.username) as { id: string } | undefined
    if (!u) throw new DomainError('not_found', 'Usuário não encontrado')
    ctx.db.prepare(`UPDATE users SET password_hash=?, updated_at=? WHERE id=?`).run(hashPassword(input.password), iso(ctx), u.id)
    ctx.db.prepare(`DELETE FROM sessions WHERE user_id=?`).run(u.id) // troca de senha derruba as sessões abertas
    recordAudit(ctx, { action: 'user.password', entity: 'user', entityId: u.id })
  })()
}

export type SessionUser = { id: string; username: string }

/** Login: devolve o token (só aparece aqui; o banco guarda o hash). Mensagem genérica para não revelar se o usuário existe. */
export function login(ctx: Ctx, raw: unknown): { token: string; user: SessionUser; expiresAt: string } {
  const input = z.object({ username: z.string().max(60), password: z.string().max(200) }).parse(raw)
  const u = ctx.db.prepare(`SELECT id, username, password_hash, active FROM users WHERE username=?`).get(input.username.trim().toLowerCase()) as
    | { id: string; username: string; password_hash: string; active: number } | undefined
  const ok = !!u && u.active === 1 && verifyPassword(input.password, u.password_hash)
  if (!ok) {
    if (!u) verifyPassword(input.password, DUMMY) // mesmo tempo de resposta com ou sem usuário
    throw new DomainError('invalid_login', 'Usuário ou senha incorretos')
  }
  const token = randomBytes(32).toString('base64url')
  const now = ctx.now()
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString()
  ctx.db.transaction(() => {
    ctx.db.prepare(`INSERT INTO sessions (token_hash,user_id,created_at,expires_at,last_seen_at) VALUES (?,?,?,?,?)`).run(sha256(token), u!.id, iso(ctx), expiresAt, iso(ctx))
    ctx.db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(iso(ctx))
    recordAudit(ctx, { action: 'user.login', entity: 'user', entityId: u!.id })
  })()
  return { token, user: { id: u!.id, username: u!.username }, expiresAt }
}
const DUMMY = hashPassword(randomBytes(8).toString('hex'))

/** Valida o token e renova a validade (sessão deslizante de 30 dias). */
export function sessionUser(ctx: Ctx, token: string | undefined | null): SessionUser | null {
  if (!token || token.length > 200) return null
  const row = ctx.db.prepare(
    `SELECT u.id, u.username, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND u.active=1`).get(sha256(token)) as
    | { id: string; username: string; expires_at: string } | undefined
  if (!row || row.expires_at < iso(ctx)) return null
  const expiresAt = new Date(ctx.now().getTime() + SESSION_DAYS * 86_400_000).toISOString()
  ctx.db.prepare(`UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=?`).run(iso(ctx), expiresAt, sha256(token))
  return { id: row.id, username: row.username }
}

export function logout(ctx: Ctx, token: string): void {
  ctx.db.prepare(`DELETE FROM sessions WHERE token_hash=?`).run(sha256(token))
}
