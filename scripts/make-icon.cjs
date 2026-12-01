// Gera build/icon.png (512) e build/icon.ico (16–256) usando o próprio Electron para desenhar.
// Uso: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs'), path = require('node:path')
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<rect width="512" height="512" rx="96" fill="#242424"/>
<rect x="28" y="28" width="456" height="456" rx="72" fill="none" stroke="#B91C1C" stroke-width="14"/>
<circle cx="256" cy="210" r="118" fill="#B91C1C"/><circle cx="256" cy="210" r="52" fill="#242424"/>
<g fill="#F4F4F4"><rect x="244" y="70" width="24" height="40" rx="6"/><rect x="244" y="310" width="24" height="40" rx="6" transform="rotate(0)"/>
<rect x="116" y="198" width="40" height="24" rx="6"/><rect x="356" y="198" width="40" height="24" rx="6"/></g>
<text x="256" y="440" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="78" fill="#F4F4F4" letter-spacing="2">VELOMAC</text>
</svg>`
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 512, height: 512, useContentSize: true, transparent: true, frame: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="margin:0;background:transparent">${SVG}</body>`))
  await new Promise((r) => setTimeout(r, 400))
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 })
  const out = path.join(__dirname, '..', 'build'); fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, 'icon.png'), img.toPNG())
  const sizes = [16, 32, 48, 64, 128, 256]
  const pngs = sizes.map((s) => img.resize({ width: s, height: s, quality: 'best' }).toPNG())
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
  let offset = 6 + 16 * sizes.length
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16); e[0] = s === 256 ? 0 : s; e[1] = s === 256 ? 0 : s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6)
    e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12); offset += pngs[i].length; return e
  })
  fs.writeFileSync(path.join(out, 'icon.ico'), Buffer.concat([head, ...entries, ...pngs]))
  console.log('ok', img.getSize())
  app.quit()
})
