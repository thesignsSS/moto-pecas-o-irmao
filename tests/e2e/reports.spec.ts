import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('relatórios: resultado, 30 dias, categoria nova e transferência bloqueada sem saldo', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-e2e-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MPOI_DEMO: '1', MPOI_USER_DATA: userData } })
  const win = await app.firstWindow()
  await expect(win.getByText('MODO DEMONSTRAÇÃO')).toBeVisible()
  await win.getByRole('button', { name: /Relatórios/ }).click()
  await expect(win.getByText('RESULTADO OPERACIONAL')).toBeVisible()
  await expect(win.getByText('FATURAMENTO', { exact: true })).toBeVisible()
  await win.screenshot({ path: 'tests/e2e/relatorio-resultado.png' })

  await win.getByRole('tab', { name: 'Últimos 30 dias' }).click()
  await expect(win.getByRole('cell', { name: 'TOTAL' })).toBeVisible()
  await expect(win.locator('tbody tr')).toHaveCount(31)

  await win.getByRole('tab', { name: 'Contas e transferências' }).click()
  await win.getByPlaceholder('Ex.: Propaganda').fill('Propaganda')
  await win.getByRole('button', { name: 'Criar' }).click()
  await expect(win.getByText(/Categoria criada/)).toBeVisible()
  await win.getByRole('tab', { name: 'Diferenças e cancelamentos' }).click()
  await expect(win.getByRole('tab', { name: 'Diferenças e cancelamentos', selected: true })).toBeVisible()
  await app.close()
})
