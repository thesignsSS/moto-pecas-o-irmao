import { randomUUID } from 'node:crypto'
import type { Db } from '../database/migrator'

export type Ctx = { db: Db; now: () => Date; newId: () => string }

export function createCtx(db: Db, overrides: Partial<Omit<Ctx, 'db'>> = {}): Ctx {
  return { db, now: () => new Date(), newId: () => randomUUID(), ...overrides }
}
export const iso = (ctx: Ctx) => ctx.now().toISOString()

/** Intervalo [início, fim) do dia local de `d`, em ISO UTC. */
export function dayRange(d: Date): { from: string; to: string } {
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
  return { from: start.toISOString(), to: end.toISOString() }
}
