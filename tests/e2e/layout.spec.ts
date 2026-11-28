import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openCash } from './open-cash'

// Notebook simples da oficina: 1366x768. Nenhuma tela pode estourar na horizontal nem esconder o botão principal.
test('todas as telas cabem em 1366x768 sem rolagem horizontal', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-e2e-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MPOI_DEMO: '1', MPOI_USER_DATA: userData } })
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setContentSize(1366, 768) })
  await expect(win.getByText('MODO DEMONSTRAÇÃO')).toBeVisible()
  await expect.poll(() => win.evaluate(() => window.innerWidth)).toBe(1366)
  await openCash(win) // com caixa fechado as telas de venda mostram só o aviso
  const pages = ['Início', 'Nova venda', 'Serviços', 'Entrada de peças', 'Produtos', 'Estoque', 'Caixa', 'Relatórios', 'Ajustes e backup']
  const overflow: string[] = []
  for (const name of pages) {
    await win.locator('nav').getByRole('button', { name: new RegExp(name) }).click()
    await win.waitForTimeout(250)
    const o = await win.evaluate(() => {
      const main = document.querySelector('main')!
      return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main.scrollWidth - main.clientWidth }
    })
    if (o.page > 0 || o.main > 0) overflow.push(`${name}: página +${o.page}px, conteúdo +${o.main}px`)
    await win.screenshot({ path: `tests/e2e/layout-${name.replace(/\W+/g, '-').toLowerCase()}.png` })
  }
  expect(overflow).toEqual([])
  await app.close()
})
