import { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } from 'electron'
import { z } from 'zod'
import path from 'node:path'
import fs from 'node:fs'
import { CHANNELS, type Channel, type IpcResult } from '../shared/channels'

const isChannel = (c: unknown): c is Channel => typeof c === 'string' && (CHANNELS as readonly string[]).includes(c)

// O banco fica no servidor (VPS). Este processo só faz login, guarda a sessão e repassa as chamadas.
if (process.env.VELOMAC_USER_DATA) app.setPath('userData', process.env.VELOMAC_USER_DATA)
const API_URL = (process.env.VELOMAC_API_URL ?? (app.isPackaged ? 'https://velomac.thesignssolution.com' : 'http://127.0.0.1:8787')).replace(/\/$/, '')
const PERSIST = process.env.VELOMAC_NO_PERSIST_SESSION !== '1'

let win: BrowserWindow | null = null
let token: string | null = null
let username: string | null = null
const sessionFile = () => path.join(app.getPath('userData'), 'sessao.bin')

/** Sessão guardada criptografada pelo sistema (Keychain/DPAPI). Sem criptografia disponível, fica só na memória. */
function saveSession() {
  if (!PERSIST) return
  try {
    if (!token) { fs.rmSync(sessionFile(), { force: true }); return }
    if (!safeStorage.isEncryptionAvailable()) return
    fs.mkdirSync(path.dirname(sessionFile()), { recursive: true })
    fs.writeFileSync(sessionFile(), safeStorage.encryptString(JSON.stringify({ token, username })))
  } catch (e) { console.error('[sessão]', e) }
}
function loadSession() {
  if (!PERSIST) return
  try {
    if (!fs.existsSync(sessionFile()) || !safeStorage.isEncryptionAvailable()) return
    const s = JSON.parse(safeStorage.decryptString(fs.readFileSync(sessionFile()))) as { token: string; username: string }
    token = s.token; username = s.username
  } catch { token = null; username = null }
}

const OFFLINE: IpcResult = { ok: false, error: { code: 'offline', message: 'Sem conexão com o servidor do Velomac. Confira a internet e tente de novo.' } }

async function api(pathname: string, body: unknown): Promise<IpcResult> {
  let r: Response
  try {
    r = await fetch(API_URL + pathname, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(30_000)
    })
  } catch { return OFFLINE }
  let data: IpcResult
  try { data = await r.json() as IpcResult } catch { return { ok: false, error: { code: 'bad_response', message: `O servidor respondeu de forma inesperada (${r.status}).` } } }
  if (r.status === 401 && pathname !== '/api/login') { token = null; username = null; saveSession() }
  return data
}

async function login(payload: unknown): Promise<IpcResult> {
  const p = z.object({ username: z.string().max(60), password: z.string().max(200) }).safeParse(payload)
  if (!p.success) return { ok: false, error: { code: 'invalid_input', message: 'Informe usuário e senha' } }
  const r = await api('/api/login', p.data)
  if (!r.ok) return r
  const d = r.data as { token: string; user: { username: string } }
  token = d.token; username = d.user.username; saveSession()
  return { ok: true, data: { username } }
}

async function confirmRestore(payload: unknown): Promise<IpcResult> {
  const name = (payload as { name?: unknown } | undefined)?.name
  if (typeof name !== 'string') return { ok: false, error: { code: 'invalid_input', message: 'Escolha um backup' } }
  const answer = await dialog.showMessageBox(win!, {
    type: 'warning', title: 'Restaurar backup', buttons: ['Cancelar', 'Restaurar este backup'], defaultId: 0, cancelId: 0,
    message: 'Restaurar este backup?',
    detail: `Tudo o que foi feito DEPOIS desse backup será desfeito, em todos os computadores.\n\nBackup: ${name}\n\nO banco atual é guardado antes numa cópia de segurança no servidor.`
  })
  if (answer.response !== 1) return { ok: true, data: null }
  const r = await api('/api/invoke', { channel: 'backup:restore', payload: { name } })
  if (r.ok) win?.webContents.reload()
  return r
}

/** Baixa um backup do servidor para este computador (pendrive, HD externo). */
async function downloadBackup(payload: unknown): Promise<IpcResult> {
  const name = (payload as { name?: unknown } | undefined)?.name
  if (typeof name !== 'string' || !/^[\w.-]+\.db$/.test(name)) return { ok: false, error: { code: 'invalid_input', message: 'Backup inválido' } }
  const target = await dialog.showSaveDialog(win!, { title: 'Salvar cópia do backup', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Backup', extensions: ['db'] }] })
  if (target.canceled || !target.filePath) return { ok: true, data: null }
  let r: Response
  try { r = await fetch(`${API_URL}/api/backup/${encodeURIComponent(name)}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(300_000) }) } catch { return OFFLINE }
  if (!r.ok) return await r.json().catch(() => OFFLINE) as IpcResult
  fs.writeFileSync(target.filePath, Buffer.from(await r.arrayBuffer()))
  return { ok: true, data: target.filePath }
}

/** Imprime etiquetas (diálogo de impressão do Windows) ou salva PDF. HTML roda sem JavaScript e sem rede. */
async function printLabels(payload: unknown): Promise<IpcResult> {
  const p = z.object({ html: z.string().max(3_000_000), mode: z.enum(['print', 'pdf']) }).safeParse(payload)
  if (!p.success) return { ok: false, error: { code: 'invalid_input', message: 'Etiquetas inválidas' } }
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  const tmpDir = fs.mkdtempSync(path.join(app.getPath('temp'), 'velomac-etiquetas-'))
  try {
    const htmlFile = path.join(tmpDir, 'etiquetas.html') // arquivo (não data: URL, que tem limite de ~2 MB)
    fs.writeFileSync(htmlFile, csp + p.data.html, 'utf8')
    await w.loadFile(htmlFile)
    if (p.data.mode === 'pdf') {
      const r = await dialog.showSaveDialog(win!, { title: 'Salvar etiquetas em PDF', defaultPath: path.join(app.getPath('documents'), 'etiquetas.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
      if (r.canceled || !r.filePath) return { ok: true, data: null }
      fs.writeFileSync(r.filePath, await w.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }))
      return { ok: true, data: r.filePath }
    }
    const printed = await new Promise<boolean>((resolve) => w.webContents.print({ silent: false, printBackground: true }, (success) => resolve(success)))
    return { ok: true, data: printed ? 'printed' : null }
  } finally { w.destroy(); fs.rmSync(tmpDir, { recursive: true, force: true }) }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 768, show: false, backgroundColor: '#242424', title: 'Velomac', icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  win.setMenuBarVisibility(false)
  win.maximize()
  win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('http://localhost') && !url.startsWith('file://')) { e.preventDefault(); void shell.openExternal(url) } })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

const lock = app.requestSingleInstanceLock()
if (!lock) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(() => {
    loadSession()
    ipcMain.handle('mpoi:invoke', async (e, channel: unknown, payload: unknown): Promise<IpcResult> => {
      if (e.sender !== win?.webContents) return { ok: false, error: { code: 'forbidden_sender', message: 'Origem não autorizada' } }
      if (!isChannel(channel)) return { ok: false, error: { code: 'forbidden_channel', message: 'Operação não permitida' } }
      try {
        switch (channel) {
          case 'auth:status': return { ok: true, data: { loggedIn: !!token, username, server: API_URL } }
          case 'auth:login': return await login(payload)
          case 'auth:logout': { if (token) await api('/api/logout', {}); token = null; username = null; saveSession(); return { ok: true, data: true } }
          case 'app:setAutostart': app.setLoginItemSettings({ openAtLogin: !!(payload as { enabled?: boolean } | undefined)?.enabled }); return { ok: true, data: true }
          case 'app:pickCsv': {
            const r = await dialog.showOpenDialog(win!, { title: 'Escolha o arquivo CSV', filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }], properties: ['openFile'] })
            if (r.canceled || !r.filePaths[0]) return { ok: true, data: null }
            if (fs.statSync(r.filePaths[0]).size > 5_000_000) return { ok: false, error: { code: 'too_big', message: 'Arquivo muito grande (máx. 5 MB)' } }
            return { ok: true, data: fs.readFileSync(r.filePaths[0], 'utf8') }
          }
          case 'app:saveCsv': {
            const p = z.object({ filename: z.string().max(100), content: z.string().max(10_000_000) }).safeParse(payload)
            if (!p.success) return { ok: false, error: { code: 'invalid_input', message: 'Relatório inválido' } }
            const safe = p.data.filename.replace(/[^\w.\- ]+/g, '_').replace(/\.csv$/i, '') + '.csv'
            const r = await dialog.showSaveDialog(win!, { title: 'Salvar relatório', defaultPath: path.join(app.getPath('documents'), safe), filters: [{ name: 'Planilha CSV', extensions: ['csv'] }] })
            if (r.canceled || !r.filePath) return { ok: true, data: null }
            fs.writeFileSync(r.filePath, '\uFEFF' + p.data.content, 'utf8') // BOM: Excel abre acentos corretamente
            return { ok: true, data: r.filePath }
          }
          case 'app:printLabels': return await printLabels(payload)
          case 'backup:download': return await downloadBackup(payload)
          case 'backup:restore': return await confirmRestore(payload)
          case 'app:info': {
            const r = await api('/api/invoke', { channel, payload })
            return r.ok ? { ok: true, data: { ...(r.data as object), autostart: app.getLoginItemSettings().openAtLogin, apiUrl: API_URL, appVersion: app.getVersion() } } : r
          }
        }
        if (!token) return { ok: false, error: { code: 'unauthenticated', message: 'Entre com seu usuário e senha.' } }
        return await api('/api/invoke', { channel, payload })
      } catch (err) {
        console.error('[ipc]', channel, err)
        return { ok: false, error: { code: 'internal', message: 'Erro inesperado. Tente de novo.' } }
      }
    })
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
