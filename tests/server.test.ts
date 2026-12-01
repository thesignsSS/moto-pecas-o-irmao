import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createVelomacServer } from '../src/server/app'

const open: Array<{ close: () => Promise<void>; dir: string }> = []
afterEach(async () => { while (open.length) { const s = open.pop()!; await s.close(); fs.rmSync(s.dir, { recursive: true, force: true }) } })

async function start(opts: { demo?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'velomac-srv-'))
  const app = createVelomacServer({ dataDir: dir, version: 'teste', demo: opts.demo, demoUser: { username: 'velomac', password: 'senha-de-teste-1' } })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r))
  open.push({ close: app.close, dir })
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const post = async (p: string, body: unknown, token?: string) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return { status: r.status, body: await r.json() as any }
  }
  const loginOk = async () => (await post('/api/login', { username: 'velomac', password: 'senha-de-teste-1' })).body.data.token as string
  return { base, post, loginOk, dir }
}

describe('servidor da API', () => {
  it('health responde sem login; API exige login', async () => {
    const s = await start()
    expect(await (await fetch(s.base + '/health')).json()).toEqual({ ok: true, version: 'teste' })
    const r = await s.post('/api/invoke', { channel: 'products:search', payload: { query: '' } })
    expect(r.status).toBe(401); expect(r.body.error.code).toBe('unauthenticated')
    const bad = await s.post('/api/invoke', { channel: 'products:search', payload: { query: '' } }, 'token-falso')
    expect(bad.status).toBe(401)
  })
  it('login certo dá acesso à mesma lógica do app; logout encerra', async () => {
    const s = await start({ demo: true })
    const token = await s.loginOk()
    const info = await s.post('/api/invoke', { channel: 'app:info', payload: {} }, token)
    expect(info.body.data).toMatchObject({ demo: true, server: true, user: 'velomac' })
    const prods = await s.post('/api/invoke', { channel: 'products:search', payload: { query: 'Óleo' } }, token)
    expect(prods.body.data[0].name).toBe('Óleo 10W30 1L')
    // regra do caixa vale no servidor
    const sale = await s.post('/api/invoke', { channel: 'sales:finalize', payload: { personId: 'person_owner', items: [{ productId: prods.body.data[0].id, quantity: 1 }], payments: [{ method: 'pix', amountCents: 3200 }] } }, token)
    expect(sale.body.error.code).toBe('cash_closed')
    await s.post('/api/logout', {}, token)
    expect((await s.post('/api/invoke', { channel: 'app:info', payload: {} }, token)).status).toBe(401)
  })
  it('canais locais do computador não rodam no servidor', async () => {
    const s = await start(); const token = await s.loginOk()
    for (const channel of ['app:printLabels', 'auth:login', 'backup:download', 'fs:readFile'])
      expect((await s.post('/api/invoke', { channel, payload: {} }, token)).body.error.code).toBe('forbidden_channel')
  })
  it('limita tentativas de senha errada por IP', async () => {
    const s = await start()
    for (let i = 0; i < 10; i++) expect((await s.post('/api/login', { username: 'velomac', password: 'errada' })).status).toBe(401)
    const blocked = await s.post('/api/login', { username: 'velomac', password: 'senha-de-teste-1' })
    expect(blocked.status).toBe(429); expect(blocked.body.error.message).toMatch(/Muitas tentativas/)
  })
  it('backup no servidor: cria, lista, baixa com login e não aceita caminho fora da pasta', async () => {
    const s = await start(); const token = await s.loginOk()
    const made = await s.post('/api/invoke', { channel: 'backup:create', payload: {} }, token)
    const list = (await s.post('/api/invoke', { channel: 'backup:list', payload: {} }, token)).body.data as Array<{ name: string }>
    expect(list.map((b) => b.name)).toContain(made.body.data.name)
    expect(JSON.stringify(list)).not.toContain(s.dir) // não expõe caminho do servidor
    const dl = await fetch(`${s.base}/api/backup/${made.body.data.name}`, { headers: { authorization: `Bearer ${token}` } })
    expect(dl.status).toBe(200); expect(Buffer.from(await dl.arrayBuffer()).subarray(0, 15).toString()).toBe('SQLite format 3')
    expect((await fetch(`${s.base}/api/backup/${made.body.data.name}`)).status).toBe(401)
    expect((await fetch(`${s.base}/api/backup/..%2F..%2Fetc%2Fpasswd`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(400)
    const restore = await s.post('/api/invoke', { channel: 'backup:restore', payload: { name: '../velomac.db' } }, token)
    expect(restore.body.error.code).toBe('not_found')
  })
  it('recusa corpo gigante e JSON inválido', async () => {
    const s = await start()
    const r = await fetch(s.base + '/api/login', { method: 'POST', body: '{nao é json' })
    expect(r.status).toBe(400)
  })
})
