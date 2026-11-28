import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { call, errMsg } from './api'
import { beep } from './utils'

export type Person = { id: string; name: string; role: string }
export type Page = 'home' | 'pdv' | 'produtos' | 'entrada' | 'estoque' | 'caixa' | 'servicos' | 'relatorios' | 'ajustes'
type Toast = { id: number; kind: 'ok' | 'error'; text: string }
type Ctx = {
  page: Page; go: (p: Page) => void
  people: Person[]; person: Person | null; setPersonId: (id: string) => void; reloadPeople: () => void
  info: { demo: boolean; version: string; dbFile: string; backupDir: string; autostart?: boolean } | null
  toast: (kind: 'ok' | 'error', text: string) => void; toasts: Toast[]
  soundOn: boolean; setSoundOn: (v: boolean) => void
  cashOpen: boolean | null; refreshCash: () => void
  run: <T>(fn: () => Promise<T>, okMsg?: string) => Promise<T | undefined>
}
const AppCtx = createContext<Ctx>(null as never)
export const useApp = () => useContext(AppCtx)

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [page, go] = useState<Page>('home')
  const [people, setPeople] = useState<Person[]>([])
  const [personId, setPid] = useState<string>(() => { try { return localStorage.getItem('mpoi.person') ?? '' } catch { return '' } })
  const [info, setInfo] = useState<Ctx['info']>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [soundOn, setSoundState] = useState(() => { try { return localStorage.getItem('mpoi.sound') !== '0' } catch { return true } })
  const [cashOpen, setCashOpen] = useState<boolean | null>(null)

  const reloadPeople = useCallback(() => { void call<Person[]>('people:list').then(setPeople) }, [])
  const refreshCash = useCallback(() => { void call('cash:current').then((c) => setCashOpen(!!c)).catch(() => setCashOpen(null)) }, [])
  useEffect(() => { reloadPeople(); refreshCash(); void call('app:info').then(setInfo) }, [reloadPeople, refreshCash])

  const person = useMemo(() => people.find((p) => p.id === personId) ?? people[0] ?? null, [people, personId])
  const setPersonId = (id: string) => { setPid(id); try { localStorage.setItem('mpoi.person', id) } catch { /* ok */ } }
  const setSoundOn = (v: boolean) => { setSoundState(v); try { localStorage.setItem('mpoi.sound', v ? '1' : '0') } catch { /* ok */ } }

  const toast = useCallback((kind: 'ok' | 'error', text: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, kind, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3000)
    if (soundOn) beep(kind)
  }, [soundOn])

  const run = useCallback(async <T,>(fn: () => Promise<T>, okMsg?: string) => {
    try { const r = await fn(); if (okMsg) toast('ok', okMsg); return r } catch (e) { toast('error', errMsg(e)); return undefined }
  }, [toast])

  return (
    <AppCtx.Provider value={{ page, go, people, person, setPersonId, reloadPeople, info, toast, toasts, soundOn, setSoundOn, cashOpen, refreshCash, run }}>
      {children}
    </AppCtx.Provider>
  )
}
