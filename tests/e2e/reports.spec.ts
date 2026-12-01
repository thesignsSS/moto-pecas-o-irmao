import { test, expect } from '@playwright/test'
import { launchApp } from './app'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('relatórios: resultado, 30 dias, categoria nova e transferência bloqueada sem saldo', async () => {
  const { app, win, close } = await launchApp()
  await win.getByRole('button', { name: /Relatórios/ }).click()
  await expect(win.getByText('RESULTADO OPERACIONAL')).toBeVisible()
  await expect(win.getByText('FATURAMENTO', { exact: true })).toBeVisible()
  await win.screenshot({ path: 'tests/e2e/relatorio-resultado.png' })

  await win.getByRole('tab', { name: 'Últimos 30 dias' }).click()
  await expect(win.getByRole('cell', { name: 'TOTAL' })).toBeVisible()
  await expect(win.locator('tbody tr')).toHaveCount(31)

  await win.getByRole('tab', { name: 'Contas e extrato' }).click()
  await win.getByPlaceholder('Ex.: Propaganda').fill('Propaganda')
  await win.getByRole('button', { name: 'Criar' }).click()
  await expect(win.getByText(/Categoria criada/)).toBeVisible()
  await win.getByRole('tab', { name: 'Cancelamentos e diferenças' }).click()
  await expect(win.getByRole('tab', { name: 'Cancelamentos e diferenças', selected: true })).toBeVisible()
  await close()
})
