import { test, expect } from '@playwright/test'
import { launchApp, DEMO_USER, DEMO_PASSWORD } from './app'

test('login: senha errada avisa, certa entra, Sair volta para a tela de entrada', async () => {
  const { win, close } = await launchApp({ login: false })
  await expect(win.getByRole('heading', { name: 'Velomac' })).toBeVisible()
  await win.getByLabel('Usuário').fill(DEMO_USER)
  await win.getByLabel('Senha').fill('senha-errada')
  await win.getByRole('button', { name: 'Entrar' }).click()
  await expect(win.getByText('Usuário ou senha incorretos')).toBeVisible()
  await win.getByLabel('Senha').fill(DEMO_PASSWORD)
  await win.getByLabel('Senha').press('Enter')
  await expect(win.getByRole('heading', { name: 'O que você quer fazer?' })).toBeVisible()
  await expect(win.getByText('VELOMAC', { exact: true })).toBeVisible()
  await win.getByRole('button', { name: 'Sair' }).click()
  await expect(win.getByRole('button', { name: 'Entrar' })).toBeVisible()
  await win.screenshot({ path: 'tests/e2e/login.png' })
  await close()
})
