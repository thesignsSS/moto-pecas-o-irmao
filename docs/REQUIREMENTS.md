# Requisitos — Moto Peças O Irmão

> Documento vivo. Última revisão: 27/11/2026.

## 1. Contexto
Sistema desktop (Windows, offline) para a oficina e loja de peças **Moto Peças O Irmão** (Horizonte, CE).
Negócio familiar, sem controle informatizado. Usuário principal: proprietário (52 anos, pouca familiaridade com tecnologia).
Meta inicial: registrar **30 dias** de movimentações para apurar faturamento real, despesas, rentabilidade, estoque e produção por mecânico.

Não é um ERP genérico. Não há emissão fiscal; **a ferramenta é de controle interno e não dispensa obrigações legais**.

## 2. Requisitos não funcionais
| ID | Requisito |
|----|-----------|
| RNF-01 | Funciona 100% offline. Sem Docker, sem servidor externo. |
| RNF-02 | Venda simples em ~15 s (leitor de código → pagamento → finalizar). |
| RNF-03 | Botões grandes, alto contraste, poucos campos obrigatórios, pt-BR, BRL, datas dd/mm/aaaa. |
| RNF-04 | Otimizado para 1366x768 e 1920x1080. |
| RNF-05 | Sem login. Responsável selecionável **sem senha** — isso **não é autenticação**. |
| RNF-06 | Dinheiro em centavos inteiros. Nunca ponto flutuante. |
| RNF-07 | Operações financeiras/estoque atômicas (transação SQLite). |
| RNF-08 | Sem exclusão física de vendas, estoque ou financeiro pela interface. |
| RNF-09 | Banco no diretório de dados do usuário (`userData`), separado da instalação. |
| RNF-10 | IDs UUID e `created_at/updated_at` em todas as tabelas (preparo para sync futura, sem implementá-la). |
| RNF-11 | `contextIsolation: true`, `nodeIntegration: false`, IPC com allow-list e validação Zod no main. |

## 3. Requisitos funcionais (módulos)
Cada módulo lista o status atual em `IMPLEMENTATION_PLAN.md`.

- **RF-1 Tela inicial** — atalhos (Nova venda F2, Novo serviço F3, Entrada F4, Despesa F5, Estoque, Caixa) e indicadores do dia (vendas de peças, recebimentos de serviços, despesas, saldo esperado em dinheiro, serviços em andamento, estoque baixo). Visão operacional separada da administrativa.
- **RF-2 Produtos** — nome, SKU, código de barras (texto, preserva zeros à esquerda), categoria, marca, modelos compatíveis, custo, venda, mínimo, localização, fornecedor, ativo. Busca por nome/SKU/barras. Importação CSV com validação e prévia. Geração de código interno EAN-13 (prefixo 2). Estoque **derivado** das movimentações.
- **RF-3 PDV** — fluxo: abrir → ler/pesquisar → carrinho → quantidade → pagamento → finalizar. PIX, dinheiro (troco), débito, crédito, fiado (cliente obrigatório), misto. Transação atômica. Sem estoque negativo (padrão). Cancelamento e devolução com justificativa e movimentações compensatórias.
- **RF-4 Leitor de código de barras** — USB HID (teclado + Enter), foco automático, incremento em leituras repetidas, desconhecido → cadastro rápido, EAN-13/EAN-8/UPC/Code 128, etiquetas via impressão do Windows.
- **RF-5 Estoque** — tipos: inventário inicial, compra, venda, consumo em serviço, devolução, perda, avaria, ajuste, cancelamento. Conferência física com divergências. Custo médio ponderado. Indicadores (atual, mínimo, maior saída, sem movimento, valor a custo, valor potencial, histórico).
- **RF-6 Entrada de mercadorias** — fornecedor, itens, custos, pagamento parcial, vencimento, nota. Atualiza estoque e custo médio; saída financeira só do valor pago; contas a pagar pelo saldo.
- **RF-7 Serviços / OS** — fluxo simplificado, status (aguardando diagnóstico/aprovação/peças, em execução, pronto, entregue, cancelado), serviços recorrentes, registro rápido, baixa de peças única, receita de peças × mão de obra, conclusão ≠ recebimento.
- **RF-8 Mecânicos** — modelos: proprietário, percentual remunerado, independente com contribuição %, independente com contribuição fixa. Configuração congelada por serviço. Relatório individual.
- **RF-9 Financeiro** — entradas/saídas, categorias (extensíveis), contas (caixa físico, banco, recebíveis de cartão, outras), transferências neutras, contas a pagar/receber, DRE simples (faturamento, CMV, lucro bruto, resultado operacional, retiradas).
- **RF-10 Caixa** — abertura, suprimento, sangria, contagem, divergência com justificativa, fechamento, histórico. PIX/cartão fora do saldo físico. Não bloquear vendas por burocracia, apenas alertar.
- **RF-11 Relatórios** — filtros por período, CSV, consolidado de 30 dias.
- **RF-12 Auditoria** — evento por operação (tipo, entidade, id, data, responsável, antes/depois, justificativa). Não é prova inviolável de autoria.
- **RF-13 Backup** — diário automático, manual, exportar, restaurar com confirmação, integridade, retenção, antes de migrations, diretório externo. API de backup do SQLite (consistente com WAL).
- **RF-14 Distribuição** — instalador Windows x64, ícone, atalho, autostart opcional, maximizado.

## 4. Fora de escopo (v1)
Login, multiempresa, mobile, IA, WhatsApp, banco, nota fiscal, marketplaces, microsserviços, nuvem.

## 5. Dados
Sem dados fictícios em produção. Dados demo só com `npm run seed:demo` ou variável `MPOI_DEMO=1` (banco separado, banner "MODO DEMONSTRAÇÃO").
