import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Requer `npm run build` antes. Usa banco temporário em modo demonstração.
test('abre caixa, vende por código de barras em dinheiro e vê troco', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-e2e-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MPOI_DEMO: '1', MPOI_USER_DATA: userData } })
  const win = await app.firstWindow()
  await expect(win.getByText('MODO DEMONSTRAÇÃO')).toBeVisible()

  // abrir caixa
  await win.getByRole('button', { name: /Caixa/ }).first().click()
  await win.getByRole('button', { name: 'Abrir caixa' }).click()
  await win.getByPlaceholder('0,00').fill('100')
  await win.getByRole('button', { name: 'Abrir caixa' }).last().click()
  await expect(win.getByText('Dinheiro que deve ter na gaveta')).toBeVisible()

  // venda: F2, ler código (leitor = digita + Enter)
  await win.keyboard.press('F2')
  const scan = win.getByLabel('Ler código ou pesquisar produto')
  await scan.fill('7890000000028'); await scan.press('Enter')
  await scan.fill('7890000000028'); await scan.press('Enter') // repetição incrementa
  await expect(win.getByText('Óleo 10W30 1L')).toBeVisible()
  await expect(win.getByLabel('Quantidade')).toHaveValue('2')
  await win.keyboard.press('F10')
  await win.getByRole('button', { name: 'Dinheiro' }).click()
  await win.getByLabel('Recebido do cliente').or(win.locator('input[placeholder="0,00"]').nth(1)).fill('100')
  await win.getByRole('button', { name: 'Finalizar venda' }).click()
  await expect(win.getByText(/Venda #1 concluída/)).toBeVisible()
  await expect(win.getByText(/TROCO/)).toContainText('36,00')
  await win.screenshot({ path: 'tests/e2e/venda-concluida.png' })

  // código desconhecido abre cadastro rápido
  await win.keyboard.press('Enter') // botão "Nova venda" tem foco automático
  const scan2 = win.getByLabel('Ler código ou pesquisar produto')
  await scan2.fill('0000999'); await scan2.press('Enter')
  await expect(win.getByText('Código não cadastrado')).toBeVisible()
  await app.close()
})
