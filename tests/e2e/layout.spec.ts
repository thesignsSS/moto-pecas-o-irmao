import { test, expect } from '@playwright/test'
import { launchApp } from './app'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openCash } from './open-cash'

// Notebook simples da oficina: 1366x768. Nenhuma tela pode estourar na horizontal nem esconder o botão principal.
test('todas as telas cabem em 1366x768 sem rolagem horizontal', async () => {
  const { app, win, close } = await launchApp()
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
  await close()
})
