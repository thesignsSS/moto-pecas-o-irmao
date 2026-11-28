import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron'
import { z } from 'zod'
import path from 'node:path'
import fs from 'node:fs'
import { openDatabase } from '../database/connection'
import { migrate, migrations } from '../database/migrator'
import { createCtx, type Ctx } from '../application/context'
import { dispatch, isChannel } from './dispatch'
import { createBackup, dailyBackupIfNeeded, applyRetention, listBackups, verifyIntegrity, copyToExternal, restoreBackup, assertMpoiDatabase } from '../infrastructure/backup'
import { seedDemo } from '../infrastructure/demo'
import { setSetting } from '../application/queries'
import type { IpcResult } from '../shared/channels'

const DEMO = process.env.MPOI_DEMO === '1'
if (process.env.MPOI_USER_DATA) app.setPath('userData', process.env.MPOI_USER_DATA)

let win: BrowserWindow | null = null
let ctx: Ctx
const dataDir = () => path.join(app.getPath('userData'), 'data')
const backupDir = () => path.join(app.getPath('userData'), 'backups')
const dbFile = () => path.join(dataDir(), DEMO ? 'demo.db' : 'mpoi.db')

function setting(key: string): string | undefined {
  return (ctx.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined)?.value
}

function startDatabase() {
  fs.mkdirSync(dataDir(), { recursive: true })
  const existed = fs.existsSync(dbFile())
  const db = openDatabase(dbFile())
  // Backup automático ANTES de qualquer migration em banco existente.
  migrate(db, { beforeMigrate: () => createBackup(db, backupDir(), 'pre-migracao') })
  ctx = createCtx(db)
  if (DEMO && !existed) seedDemo(ctx)
  try {
    const made = dailyBackupIfNeeded(db, backupDir())
    const ext = setting('backup_external_dir')
    if (made && ext) { try { copyToExternal(made, ext) } catch (e) { console.error('[backup externo]', e) } }
    applyRetention(backupDir(), Number(setting('backup_retention_days') ?? 30))
  } catch (e) { console.error('[backup diário]', e) }
}

function sysHandler(channel: string, payload: any): IpcResult | undefined {
  const ok = (data: unknown): IpcResult => ({ ok: true, data })
  switch (channel) {
    case 'app:info': return ok({ demo: DEMO, version: app.getVersion(), dbFile: dbFile(), backupDir: backupDir(), platform: process.platform, autostart: app.getLoginItemSettings().openAtLogin })
    case 'app:setAutostart': app.setLoginItemSettings({ openAtLogin: !!payload?.enabled }); return ok(true)
    case 'backup:list': return ok(listBackups(backupDir()))
    case 'backup:create': {
      const f = createBackup(ctx.db, backupDir(), 'manual')
      const ext = setting('backup_external_dir')
      let external = false, externalError: string | null = null
      if (ext) { try { copyToExternal(f, ext); external = true } catch (e) { externalError = (e as Error).message } }
      return ok({ file: f, external, externalError })
    }
    case 'backup:verify': return ok(verifyIntegrity(dbFile()))
  }
  return undefined
}

/** Só aceita arquivos dentro da pasta de backups (o renderer nunca escolhe caminhos arbitrários). */
function resolveBackupFile(file: unknown): string {
  if (typeof file !== 'string') throw new Error('Backup não informado')
  const resolved = path.resolve(file)
  if (path.dirname(resolved) !== path.resolve(backupDir()) || !/^mpoi-.*\.db$/.test(path.basename(resolved)) || !fs.existsSync(resolved)) throw new Error('Backup não encontrado')
  return resolved
}

/** Restaura um backup: confirma em diálogo nativo, guarda cópia de segurança, reabre o banco e recarrega a tela. */
async function restoreFlow(payload: any): Promise<IpcResult> {
  let file: string
  if (payload?.file) file = resolveBackupFile(payload.file)
  else {
    const r = await dialog.showOpenDialog(win!, { title: 'Escolha o arquivo de backup (.db)', filters: [{ name: 'Backup', extensions: ['db'] }], properties: ['openFile'] })
    if (r.canceled || !r.filePaths[0]) return { ok: true, data: null }
    file = r.filePaths[0]
  }
  const check = verifyIntegrity(file)
  if (!check.ok) return { ok: false, error: { code: 'invalid_backup', message: 'Este arquivo de backup está com problema e não pode ser usado: ' + check.messages.join('; ') } }
  try { assertMpoiDatabase(file) } catch (e) { return { ok: false, error: { code: 'invalid_backup', message: (e as Error).message } } }
  const answer = await dialog.showMessageBox(win!, {
    type: 'warning', title: 'Restaurar backup', buttons: ['Cancelar', 'Restaurar este backup'], defaultId: 0, cancelId: 0,
    message: 'Restaurar este backup?',
    detail: `Tudo o que foi feito DEPOIS desse backup será desfeito.\n\nArquivo: ${path.basename(file)}\n\nO banco atual será guardado numa cópia de segurança antes de restaurar.`
  })
  if (answer.response !== 1) return { ok: true, data: null }
  ctx.db.close()
  try {
    const { safetyCopy } = restoreBackup(file, dbFile(), backupDir(), new Date(), Math.max(...migrations.map((m) => m.version)))
    try { startDatabase() } catch (e) {
      // O backup restaurado não abriu: volta o banco que estava em uso antes.
      try { ctx?.db.close() } catch { /* já fechado */ }
      if (safetyCopy) { for (const x of ['-wal', '-shm']) fs.rmSync(dbFile() + x, { force: true }); fs.copyFileSync(safetyCopy, dbFile()) }
      startDatabase(); win?.webContents.reload()
      return { ok: false, error: { code: 'restore_failed', message: 'O backup não pôde ser aberto; o banco anterior foi mantido. ' + (e as Error).message } }
    }
    win?.webContents.reload()
    return { ok: true, data: { safetyCopy } }
  } catch (e) {
    startDatabase() // restauração falhou antes de trocar o arquivo: reabre o banco atual
    win?.webContents.reload()
    return { ok: false, error: { code: 'restore_failed', message: (e as Error).message } }
  }
}

/** Imprime etiquetas (diálogo de impressão do Windows) ou salva PDF. HTML roda sem JavaScript e sem rede. */
async function printLabels(payload: unknown): Promise<IpcResult> {
  const p = z.object({ html: z.string().max(3_000_000), mode: z.enum(['print', 'pdf']) }).safeParse(payload)
  if (!p.success) return { ok: false, error: { code: 'invalid_input', message: 'Etiquetas inválidas' } }
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  const tmpDir = fs.mkdtempSync(path.join(app.getPath('temp'), 'mpoi-etiquetas-'))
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
    width: 1366, height: 768, show: false, backgroundColor: '#242424', title: 'Moto Peças O Irmão', icon: path.join(__dirname, '../../build/icon.png'),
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
    startDatabase()
    ipcMain.handle('mpoi:invoke', async (e, channel: unknown, payload: unknown): Promise<IpcResult> => {
      if (e.sender !== win?.webContents) return { ok: false, error: { code: 'forbidden_sender', message: 'Origem não autorizada' } }
      if (!isChannel(channel)) return { ok: false, error: { code: 'forbidden_channel', message: 'Operação não permitida' } }
      try {
        if (channel === 'app:pickCsv') {
          const r = await dialog.showOpenDialog(win!, { title: 'Escolha o arquivo CSV', filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }], properties: ['openFile'] })
          if (r.canceled || !r.filePaths[0]) return { ok: true, data: null }
          const st = fs.statSync(r.filePaths[0])
          if (st.size > 5_000_000) return { ok: false, error: { code: 'too_big', message: 'Arquivo muito grande (máx. 5 MB)' } }
          return { ok: true, data: fs.readFileSync(r.filePaths[0], 'utf8') }
        }
        if (channel === 'app:saveCsv') {
          const p = z.object({ filename: z.string().max(100), content: z.string().max(10_000_000) }).safeParse(payload)
          if (!p.success) return { ok: false, error: { code: 'invalid_input', message: 'Relatório inválido' } }
          const safe = p.data.filename.replace(/[^\w.\- ]+/g, '_').replace(/\.csv$/i, '') + '.csv'
          const r = await dialog.showSaveDialog(win!, { title: 'Salvar relatório', defaultPath: path.join(app.getPath('documents'), safe), filters: [{ name: 'Planilha CSV', extensions: ['csv'] }] })
          if (r.canceled || !r.filePath) return { ok: true, data: null }
          fs.writeFileSync(r.filePath, '\uFEFF' + p.data.content, 'utf8') // BOM: Excel abre acentos corretamente
          return { ok: true, data: r.filePath }
        }
        if (channel === 'app:printLabels') return await printLabels(payload)
        if (channel === 'backup:restore') return await restoreFlow(payload)
        if (channel === 'backup:pickExternal') {
          const r = await dialog.showOpenDialog(win!, { title: 'Escolha a pasta de cópia (pendrive, HD externo ou pasta sincronizada)', properties: ['openDirectory', 'createDirectory'] })
          if (r.canceled || !r.filePaths[0]) return { ok: true, data: null }
          setSetting(ctx, 'backup_external_dir', r.filePaths[0])
          return { ok: true, data: r.filePaths[0] }
        }
        if (channel === 'backup:export') {
          const file = resolveBackupFile((payload as { file?: unknown } | undefined)?.file)
          const r = await dialog.showOpenDialog(win!, { title: 'Copiar o backup para qual pasta?', properties: ['openDirectory', 'createDirectory'] })
          if (r.canceled || !r.filePaths[0]) return { ok: true, data: null }
          return { ok: true, data: copyToExternal(file, r.filePaths[0]) }
        }
        const sys = sysHandler(channel, payload)
        if (sys) return sys
      } catch (err) {
        console.error('[sys]', channel, err)
        return { ok: false, error: { code: 'internal', message: (err as Error).message } }
      }
      return dispatch(ctx, channel, payload)
    })
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('before-quit', () => { try { ctx?.db.close() } catch { /* já fechado */ } })
}
