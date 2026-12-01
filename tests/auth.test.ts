import { describe, it, expect } from 'vitest'
import { makeCtx } from './helpers'
import { createUser, login, sessionUser, logout, setPassword, hashPassword, verifyPassword } from '../src/application/auth'

describe('login', () => {
  it('hash scrypt com sal: mesma senha gera hashes diferentes e confere', () => {
    const a = hashPassword('senha-forte-1'), b = hashPassword('senha-forte-1')
    expect(a).not.toBe(b); expect(a.startsWith('scrypt$')).toBe(true)
    expect(verifyPassword('senha-forte-1', a)).toBe(true)
    expect(verifyPassword('senha-errada', a)).toBe(false)
  })
  it('cria usuário, entra, usa a sessão e sai', () => {
    const { ctx, db } = makeCtx()
    createUser(ctx, { username: 'Velomac', password: 'uma-senha-boa' })
    expect(() => createUser(ctx, { username: 'velomac', password: 'outra-senha-boa' })).toThrow(/Já existe/)
    const s = login(ctx, { username: ' VELOMAC ', password: 'uma-senha-boa' })
    expect(s.user.username).toBe('velomac')
    expect(sessionUser(ctx, s.token)).toEqual({ id: s.user.id, username: 'velomac' })
    // o token não fica no banco, só o hash
    expect(JSON.stringify(db.prepare(`SELECT * FROM sessions`).all())).not.toContain(s.token)
    logout(ctx, s.token)
    expect(sessionUser(ctx, s.token)).toBeNull()
  })
  it('senha errada e usuário inexistente dão a mesma mensagem', () => {
    const { ctx } = makeCtx()
    createUser(ctx, { username: 'velomac', password: 'uma-senha-boa' })
    expect(() => login(ctx, { username: 'velomac', password: 'errada' })).toThrow('Usuário ou senha incorretos')
    expect(() => login(ctx, { username: 'ninguem', password: 'errada' })).toThrow('Usuário ou senha incorretos')
  })
  it('senha curta e nome inválido são recusados', () => {
    const { ctx } = makeCtx()
    expect(() => createUser(ctx, { username: 'velomac', password: '1234567' })).toThrow(/8 caracteres/)
    expect(() => createUser(ctx, { username: 'a b', password: 'uma-senha-boa' })).toThrow(/Usuário/)
  })
  it('sessão expira em 30 dias sem uso e troca de senha derruba as sessões', () => {
    const { ctx, clock } = makeCtx()
    createUser(ctx, { username: 'velomac', password: 'uma-senha-boa' })
    const s = login(ctx, { username: 'velomac', password: 'uma-senha-boa' })
    clock.t = new Date(clock.t.getTime() + 31 * 86_400_000)
    expect(sessionUser(ctx, s.token)).toBeNull()
    const s2 = login(ctx, { username: 'velomac', password: 'uma-senha-boa' })
    setPassword(ctx, { username: 'velomac', password: 'nova-senha-boa' })
    expect(sessionUser(ctx, s2.token)).toBeNull()
    expect(() => login(ctx, { username: 'velomac', password: 'uma-senha-boa' })).toThrow()
    expect(login(ctx, { username: 'velomac', password: 'nova-senha-boa' }).token).toBeTruthy()
  })
})
