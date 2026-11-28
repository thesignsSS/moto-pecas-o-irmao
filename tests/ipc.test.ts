import { describe, it, expect } from 'vitest'
import { makeCtx, addProduct, OWNER } from './helpers'
import { dispatch } from '../src/main/dispatch'
import { dbHandlers } from '../src/main/handlers'
import { CHANNELS } from '../src/shared/channels'

describe('IPC', () => {
  it('recusa canais fora da allow-list', () => {
    const { ctx } = makeCtx()
    expect(dispatch(ctx, 'fs:readFile', {})).toMatchObject({ ok: false, error: { code: 'forbidden_channel' } })
    expect(dispatch(ctx, undefined, {})).toMatchObject({ ok: false })
  })
  it('valida payload no main e devolve mensagem em português', () => {
    const { ctx } = makeCtx()
    expect(dispatch(ctx, 'products:search', { query: 123 })).toMatchObject({ ok: false, error: { code: 'invalid_input' } })
    expect(dispatch(ctx, 'sales:finalize', { personId: OWNER, items: [], payments: [] })).toMatchObject({ ok: false, error: { message: expect.stringContaining('item') } })
  })
  it('fluxo de venda ponta a ponta via dispatch', () => {
    const { ctx } = makeCtx(); const p = addProduct(ctx, { priceCents: 1000, barcode: '0001' }, 3)
    const found = dispatch(ctx, 'products:findByCode', { code: '0001\n' })
    expect(found).toMatchObject({ ok: true })
    const r = dispatch(ctx, 'sales:finalize', { personId: OWNER, items: [{ productId: p, quantity: 4 }], payments: [{ method: 'pix', amountCents: 4000 }] })
    expect(r).toMatchObject({ ok: false, error: { code: 'negative_stock' } })
  })
  it('todo canal de banco declarado tem handler; allow-list e handlers estão em sincronia', () => {
    const system = ['app:info', 'app:setAutostart', 'app:pickCsv', 'app:saveCsv', 'app:printLabels', 'backup:list', 'backup:create', 'backup:verify', 'backup:restore', 'backup:pickExternal', 'backup:export']
    const missing = CHANNELS.filter((c) => !system.includes(c) && !(c in dbHandlers))
    expect(missing).toEqual([])
    expect(Object.keys(dbHandlers).filter((k) => !(CHANNELS as readonly string[]).includes(k))).toEqual([])
  })
})
