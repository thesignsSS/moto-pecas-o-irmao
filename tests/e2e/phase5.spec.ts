import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openCash } from './open-cash'

const launch = async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mpoi-e2e-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MPOI_DEMO: '1', MPOI_USER_DATA: userData } })
  const win = await app.firstWindow()
  await expect(win.getByText('MODO DEMONSTRAÇÃO')).toBeVisible()
  return { app, win, userData }
}

test('backup: restaurar desfaz o que veio depois e guarda cópia de segurança', async () => {
  const { app, win, userData } = await launch()
  // cria um produto DEPOIS do backup diário automático
  await win.getByRole('button', { name: 'Produtos', exact: true }).click()
  await win.getByRole('button', { name: /Novo produto/ }).click()
  await win.getByLabel('Nome *').fill('Produto Temporario XYZ')
  await win.getByRole('button', { name: 'Salvar' }).click()
  await expect(win.getByText('Produto Temporario XYZ')).toBeVisible()

  await win.getByRole('button', { name: /Ajustes e backup/ }).click()
  await win.getByRole('button', { name: 'Fazer backup agora' }).click()
  await expect(win.getByText('Backup feito com sucesso')).toBeVisible()
  await win.getByRole('button', { name: 'Verificar integridade' }).click()
  await expect(win.getByText('Verificação concluída: nenhum problema.')).toBeVisible()

  // confirma o diálogo nativo de restauração (o diálogo real é do sistema; aqui respondemos "Restaurar")
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = (async () => ({ response: 1, checkboxChecked: false })) as never })
  const row = win.getByRole('row', { name: /Automático \(diário\)/ })
  await row.getByRole('button', { name: 'Restaurar' }).click()
  await win.getByRole('button', { name: 'Produtos', exact: true }).click()
  await expect(win.getByText('Pastilha de freio CG 160')).toBeVisible()
  await expect(win.getByText('Produto Temporario XYZ')).toHaveCount(0)
  const safety = fs.readdirSync(path.join(userData, 'backups')).filter((f) => f.includes('antes-da-restauracao'))
  expect(safety).toHaveLength(1)
  await app.close()
})

test('etiquetas: gera PDF com código de barras e dá código interno a peça sem código', async () => {
  const { app, win, userData } = await launch()
  const pdf = path.join(userData, 'etiquetas.pdf')
  await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as never }, pdf)
  await win.getByRole('button', { name: 'Produtos', exact: true }).click()
  await win.getByPlaceholder(/Buscar por nome/).fill('Cabo de acelerador')
  await win.getByRole('button', { name: 'Etiqueta de Cabo de acelerador' }).click()
  await expect(win.getByText('será gerado')).toBeVisible()
  await win.getByLabel('Quantidade de etiquetas de Cabo de acelerador').fill('3')
  await win.getByRole('button', { name: 'Salvar PDF' }).click()
  await expect(win.getByText(/PDF salvo em/)).toBeVisible()
  const bytes = fs.readFileSync(pdf)
  expect(bytes.subarray(0, 4).toString()).toBe('%PDF')
  expect(bytes.length).toBeGreaterThan(1500)
  fs.copyFileSync(pdf, 'tests/e2e/etiquetas.pdf')
  await win.getByPlaceholder(/Buscar por nome/).fill('Cabo de acelerador')
  await expect(win.getByText(/^20\d{11}$/)).toBeVisible() // código interno EAN-13 gravado
  await app.close()
})

test('histórico de ações e preferências abrem; clicar em Nova venda reinicia a venda', async () => {
  const { app, win } = await launch()
  // com o caixa fechado, as telas de dinheiro não abrem
  await win.keyboard.press('F2')
  await expect(win.getByRole('heading', { name: 'O caixa está fechado' })).toBeVisible()
  await win.getByRole('button', { name: 'Início', exact: true }).click()
  await openCash(win)
  await win.getByRole('button', { name: 'Início', exact: true }).click()
  // tela inicial: o botão grande "Novo serviço" já abre o formulário com o mecânico escolhido
  await win.getByRole('main').getByRole('button', { name: /Novo serviço/ }).click()
  await expect(win.getByRole('dialog', { name: 'Novo serviço' })).toBeVisible()
  await expect(win.getByLabel('Mecânico')).toHaveValue('person_owner')
  await win.getByRole('button', { name: 'Cancelar' }).click()
  await win.getByRole('button', { name: /Ajustes e backup/ }).click()
  await win.getByRole('tab', { name: 'Histórico de ações' }).click()
  await expect(win.getByText('Não há senha')).toBeVisible()
  await win.getByRole('tab', { name: 'Preferências' }).click()
  await expect(win.getByText('Abrir o programa junto com o Windows')).toBeVisible()
  await win.keyboard.press('F2')
  const scan = win.getByLabel('Ler código ou pesquisar produto')
  await scan.fill('7890000000028'); await scan.press('Enter')
  await expect(win.getByText('Óleo 10W30 1L')).toBeVisible()
  await win.getByRole('button', { name: /Nova venda/ }).first().click() // clicar de novo no menu começa venda limpa
  await expect(win.getByText('Óleo 10W30 1L')).toHaveCount(0)
  await app.close()
})

test('restaurar de um arquivo que não é backup é recusado e o banco continua funcionando', async () => {
  const { app, win, userData } = await launch()
  const fake = path.join(userData, 'qualquer-coisa.db'); fs.writeFileSync(fake, 'isto não é um banco de dados sqlite')
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; dialog.showMessageBox = (async () => ({ response: 1, checkboxChecked: false })) as never }, fake)
  await win.getByRole('button', { name: /Ajustes e backup/ }).click()
  await win.getByRole('button', { name: /Restaurar de um arquivo/ }).click()
  await expect(win.getByText(/com problema e não pode ser usado/)).toBeVisible()
  await win.getByRole('button', { name: 'Produtos', exact: true }).click()
  await expect(win.getByText('Pastilha de freio CG 160')).toBeVisible()
  await app.close()
})
