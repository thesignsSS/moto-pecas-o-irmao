# Banco de dados (SQLite)
Arquivo: `<userData>/data/mpoi.db` (demo: `demo.db`). WAL, `foreign_keys=ON`. Migrations versionadas por `PRAGMA user_version` em `src/database/migrations/`. Backup automático antes de migrar.
Convenções: PK UUID (TEXT), `created_at/updated_at` ISO-8601 UTC, dinheiro INTEGER centavos, sem DELETE pela aplicação.

## Migration 001 — núcleo (implementada)
| Tabela | Função |
|---|---|
| settings, people | configurações; responsáveis (proprietário/mecânico/funcionário) |
| products, product_categories, suppliers, customers | cadastros. `products.barcode` TEXT único (zeros à esquerda). `avg_cost_cents` é cache do custo médio mantido por `recordMovement` |
| stock_movements | **fonte do estoque** (`SUM(quantity)`), quantidade assinada, tipo, custo, responsável, referência |
| stock_counts, stock_count_items | conferência física e divergências |
| financial_accounts, financial_categories | contas (caixa/banco/cartão) e categorias (sistema + criadas) |
| financial_transactions | livro **append-only**; estorno via `reverses_id` (único); `transfer_id` liga as duas pernas de uma transferência |
| cash_sessions, cash_movements | abertura/fechamento, suprimento/sangria (um único caixa aberto: índice parcial) |
| sales, sale_items, sale_payments, sale_returns, sale_return_items | vendas; item guarda custo histórico; total do item já líquido de descontos |
| purchases, purchase_items, payables | entradas e contas a pagar (`paid+pending=total` por CHECK) |
| receivables | fiado/contas a receber (`paid+credited<=amount`) |
| audit_events | auditoria (antes/depois JSON, justificativa) |

## Migration 002 — oficina (aplicada)
`mechanic_profiles` (modelo + percentuais, em pontos-base), `service_catalog`, `service_orders` (guarda `split_config_json` congelado), `service_order_parts` (custo histórico no consumo), `service_order_payments`, `service_order_splits` (1 por OS; `mechanic_cents+shop_cents=labor_cents` por CHECK), `mechanic_settlements` (repasses).

## Índices
Datas (`sales`, `financial_transactions`, `audit_events`), refs de origem, produto+data em movimentos, status de contas.
