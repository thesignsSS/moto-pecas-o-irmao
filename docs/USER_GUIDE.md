# Guia rápido

**Responsável** (canto superior): só identifica quem fez a ação; **não é senha**. Nada é apagado: erros se corrigem com cancelamento, devolução ou ajuste, sempre com motivo.

## Dia a dia
- **Abrir o caixa (F6)** de manhã com o dinheiro da gaveta. **Sem caixa aberto o programa não deixa vender, registrar serviço, dar entrada em peças nem lançar despesa.** **fechar** no fim contando o dinheiro. PIX e cartão não entram na gaveta.
- **Nova venda (F2)**: leia o código de barras (ou digite o nome); ler de novo soma 1. **F10** ou RECEBER → PIX / Dinheiro / Débito / Crédito / Fiado (várias formas = misto) → Finalizar. Em dinheiro, digite o valor recebido: o troco aparece. Clicar em "Nova venda" no menu sempre começa uma venda limpa.
- **Código novo**: o sistema oferece cadastrar na hora.
- **Entrada de peças (F4)**: leia as peças que chegaram, confira quantidade e custo, informe o pagamento; o restante fica em "A pagar".
- **Despesa (F5)**: aluguel, energia etc. Categorias novas: Relatórios → Contas e transferências.

## Oficina (F3)
- **Mecânicos e repasses → Novo mecânico**: escolha como ele é pago (porcentagem da mão de obra, contribuição à oficina ou dono). A regra vale para serviços novos.
- **Novo serviço**: escolha mecânico, descreva, valor da mão de obra. Marque "já foi feito" para registrar na hora (peças e pagamento incluídos).
- Abra o serviço para colocar as **peças usadas**, **Concluir** (as peças saem do estoque nessa hora) e **Receber pagamento** (pode ser parcial ou fiado).
- **Pagar repasse**: só aparece valor quando o cliente já pagou o serviço inteiro.

## Etiquetas
Produtos → botão da impressora (uma peça) ou **Etiquetas** (várias). Peça sem código ganha um código interno da loja. Escolha o tamanho do papel e **Imprimir** (ou Salvar PDF para testar).

## Relatórios
Resultado (lucro), Últimos 30 dias, Vendas, Produtos, Mecânicos, Contas e transferências (extrato) e Diferenças e cancelamentos. **Exportar para Excel** em cada um.

## Ajustes e backup
- O programa faz **1 backup por dia sozinho** e outro antes de atualizar o banco.
- **Escolha uma pasta de cópia externa** (pendrive/HD): sem isso, se o computador estragar os backups se perdem junto.
- **Restaurar** desfaz tudo o que foi feito depois daquele backup; o banco atual é guardado antes numa cópia de segurança.
- **Histórico de ações** mostra quem mexeu no quê (sem senha, não prova autoria).

## Desenvolvedor
`npm run dev` · demonstração (dados fictícios, banco separado): `npm run dev:demo` · testes: `npm test`, `npm run test:e2e` · ícone: `npm run icon` · instalador: ver `docs/INSTALACAO.md`.
