import { ZodError } from 'zod'
import type { Ctx } from '../application/context'
import { DomainError } from '../application/errors'
import { CHANNELS, type Channel, type IpcResult } from '../shared/channels'
import { dbHandlers } from './handlers'

export function isChannel(c: unknown): c is Channel {
  return typeof c === 'string' && (CHANNELS as readonly string[]).includes(c)
}

/** Valida canal e payload (Zod) e converte exceções em resultado seguro para o renderer. */
export function dispatch(ctx: Ctx, channel: unknown, payload: unknown): IpcResult {
  if (!isChannel(channel)) return { ok: false, error: { code: 'forbidden_channel', message: 'Operação não permitida' } }
  const h = dbHandlers[channel]
  if (!h) return { ok: false, error: { code: 'not_implemented', message: 'Operação indisponível' } }
  try {
    const input = h.schema.parse(payload)
    return { ok: true, data: h.run(ctx, input) }
  } catch (e) {
    if (e instanceof DomainError) return { ok: false, error: { code: e.code, message: e.message } }
    if (e instanceof ZodError) return { ok: false, error: { code: 'invalid_input', message: e.issues[0]?.message ?? 'Dados inválidos' } }
    const msg = (e as Error).message ?? ''
    if (/UNIQUE constraint failed/.test(msg)) return { ok: false, error: { code: 'duplicate', message: 'Já existe um registro com esses dados' } }
    console.error('[ipc]', channel, e)
    return { ok: false, error: { code: 'internal', message: 'Erro inesperado. Seus dados não foram alterados.' } }
  }
}
