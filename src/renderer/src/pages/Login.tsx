import { useState } from 'react'
import { LogIn } from 'lucide-react'
import { call, errMsg } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Field, Input, Notice } from '../components/ui'

/** Tela de entrada: usuário e senha grandes, Enter entra. */
export function LoginPage() {
  const { signedIn } = useApp()
  const [user, setUser] = useState(''); const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return
    setBusy(true); setErr('')
    try { const r = await call<{ username: string }>('auth:login', { username: user, password: pass }); setPass(''); signedIn(r.username) }
    catch (x) { setErr(errMsg(x)) }
    finally { setBusy(false) }
  }
  return (
    <div className="h-full flex items-center justify-center bg-grafite p-6">
      <form onSubmit={submit} className="w-full max-w-md bg-gelo rounded-2xl p-8 space-y-5" aria-labelledby="login-titulo">
        <div className="flex items-center gap-3">
          <img src="./icon.png" alt="" className="w-14 h-14 rounded-xl" />
          <div><h1 id="login-titulo" className="text-3xl font-bold leading-tight">Velomac</h1><p className="text-cinza">Entre para usar o sistema</p></div>
        </div>
        <Field label="Usuário"><Input autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} value={user} onChange={(e) => setUser(e.target.value)} /></Field>
        <Field label="Senha"><Input type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} /></Field>
        {err && <Notice tone="bad">{err}</Notice>}
        <Button type="submit" variant="ok" className="w-full !min-h-[64px] text-xl" disabled={busy || !user.trim() || !pass}><LogIn size={24} aria-hidden />{busy ? 'Entrando…' : 'Entrar'}</Button>
      </form>
    </div>
  )
}
