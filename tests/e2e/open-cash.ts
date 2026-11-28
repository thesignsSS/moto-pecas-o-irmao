import { expect, type Page } from '@playwright/test'

/** Abre o caixa pela tela (venda, serviço e entrada exigem caixa aberto). */
export async function openCash(win: Page, amount = '50') {
  await win.getByRole('button', { name: /Caixa fechado/ }).click()
  await win.getByRole('button', { name: 'Abrir caixa' }).click()
  await win.getByPlaceholder('0,00').fill(amount)
  await win.getByRole('button', { name: 'Abrir caixa' }).last().click()
  await expect(win.getByRole('button', { name: /Caixa aberto/ })).toBeVisible()
}
