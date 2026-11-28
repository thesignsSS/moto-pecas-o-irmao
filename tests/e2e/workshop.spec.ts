import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openCash } from './open-cash'

test('oficina: cadastra mecânico, registra serviço feito e paga o repasse', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-e2e-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MPOI_DEMO: '1', MPOI_USER_DATA: userData } })
  const win = await app.firstWindow()
  await expect(win.getByText('MODO DEMONSTRAÇÃO')).toBeVisible()
  await openCash(win)
  await win.keyboard.press('F3')
  await expect(win.getByRole('heading', { name: 'Serviços' })).toBeVisible()

  await win.getByRole('tab', { name: 'Mecânicos e repasses' }).click()
  await win.getByRole('button', { name: /Novo mecânico/ }).click()
  await win.getByLabel('Nome').fill('João Mecânico')
  await win.getByRole('button', { name: 'Salvar' }).click()
  await expect(win.getByText('Recebe 40% da mão de obra')).toBeVisible()

  await win.getByRole('tab', { name: 'Ordens de serviço' }).click()
  await win.getByRole('button', { name: /Novo serviço/ }).click()
  await win.getByLabel('O que será feito').fill('Revisão completa')
  await win.getByLabel('Mecânico').selectOption({ label: 'João Mecânico' })
  await win.locator('input[placeholder="0,00"]').first().fill('100')
  await win.getByLabel('Este serviço já foi feito', { exact: false }).check()
  await win.getByLabel('Cliente já pagou agora').uncheck()
  await win.getByRole('button', { name: 'Registrar serviço feito' }).click()

  await expect(win.getByText(/Divisão da mão de obra: mecânico R\$\s?40,00 · oficina R\$\s?60,00/)).toBeVisible()
  await expect(win.getByText('Falta receber')).toBeVisible()
  await win.screenshot({ path: 'tests/e2e/servico-concluido.png' })
  // repasse bloqueado enquanto o cliente não pagou
  await win.getByRole('button', { name: 'Fechar' }).click()
  await win.getByRole('tab', { name: 'Mecânicos e repasses' }).click()
  await expect(win.getByRole('button', { name: 'Pagar repasse' }).nth(1)).toBeDisabled()

  // cliente paga em dinheiro → repasse libera
  await win.getByRole('tab', { name: 'Ordens de serviço' }).click()
  await win.getByText('Revisão completa').click()
  await win.getByRole('button', { name: 'Receber pagamento' }).click()
  await win.getByRole('button', { name: 'Confirmar recebimento' }).click()
  await expect(win.getByText('Pagamento registrado')).toBeVisible()
  await win.getByRole('button', { name: 'Fechar' }).click()
  await win.getByRole('tab', { name: 'Mecânicos e repasses' }).click()
  const row = win.getByRole('row', { name: /João Mecânico/ })
  await expect(row.getByText(/R\$\s?40,00/).first()).toBeVisible()
  await row.getByRole('button', { name: 'Pagar repasse' }).click()
  await win.getByLabel('Pago em').selectOption('pix') // dinheiro exigiria caixa aberto
  await win.getByRole('button', { name: /Confirmar pagamento de/ }).click()
  await expect(win.getByText('Repasse registrado')).toBeVisible()
  await app.close()
})

test('oficina: alterar a mão de obra de um serviço aberto grava e conclui com o novo valor', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-e2e-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MPOI_DEMO: '1', MPOI_USER_DATA: userData } })
  const win = await app.firstWindow()
  await expect(win.getByText('MODO DEMONSTRAÇÃO')).toBeVisible()
  await openCash(win)
  await win.keyboard.press('F3')
  await win.getByRole('button', { name: /Novo serviço/ }).first().click()
  await win.getByLabel('O que será feito').fill('Troca de corrente')
  await win.getByRole('button', { name: 'Abrir serviço' }).click()
  await expect(win.getByRole('dialog', { name: /Serviço nº 1/ })).toBeVisible() // espera o modal novo (o de cadastro também tem campo de valor)
  const labor = win.getByRole('dialog', { name: /Serviço nº 1/ }).locator('input[placeholder="0,00"]')
  await labor.fill('120')
  await labor.blur()
  await expect(win.getByText('Mão de obra atualizada')).toBeVisible()
  await win.getByRole('button', { name: 'Fechar' }).click()
  await win.getByText('Troca de corrente').click()
  await expect(win.getByRole('dialog').locator('input[placeholder="0,00"]')).toHaveValue('120,00')
  await win.getByRole('button', { name: 'Concluir serviço' }).click()
  await expect(win.getByText(/Divisão da mão de obra: mecânico R\$\s?0,00 · oficina R\$\s?120,00/)).toBeVisible()
  await app.close()
})
