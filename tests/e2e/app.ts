import { expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export const DEMO_USER = 'demo'
export const DEMO_PASSWORD = 'senha-de-teste-e2e'

const freePort = () => new Promise<number>((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)) }) })

/** Sobe um servidor Velomac de demonstração só para este teste (banco novo em pasta temporária). */
export async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velomac-e2e-srv-'))
  const port = await freePort()
  const proc: ChildProcess = spawn(process.execPath, ['out/server/index.cjs'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', VELOMAC_DATA_DIR: dataDir, VELOMAC_DEMO: '1', VELOMAC_DEMO_USER: DEMO_USER, VELOMAC_DEMO_PASSWORD: DEMO_PASSWORD },
    stdio: 'pipe'
  })
  const url = `http://127.0.0.1:${port}`
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url + '/health')).ok) break } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 100))
  }
  return { url, dataDir, stop: () => { proc.kill() } }
}

/** Abre o app apontando para um servidor de teste e (por padrão) entra com o usuário de demonstração. */
export async function launchApp(opts: { login?: boolean } = {}): Promise<{ app: ElectronApplication; win: Page; server: Awaited<ReturnType<typeof startServer>>; close: () => Promise<void> }> {
  const server = await startServer()
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'velomac-e2e-app-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, VELOMAC_API_URL: server.url, VELOMAC_USER_DATA: userData, VELOMAC_NO_PERSIST_SESSION: '1' } })
  const win = await app.firstWindow()
  if (opts.login !== false) {
    await expect(win.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await win.getByLabel('Usuário').fill(DEMO_USER)
    await win.getByLabel('Senha').fill(DEMO_PASSWORD)
    await expect(win.getByLabel('Usuário')).toHaveValue(DEMO_USER)
    await expect(win.getByLabel('Senha')).toHaveValue(DEMO_PASSWORD)
    await win.getByRole('button', { name: 'Entrar' }).click()
    await expect(win.getByText('MODO DEMONSTRAÇÃO')).toBeVisible()
  }
  return { app, win, server, close: async () => { await app.close(); server.stop() } }
}
