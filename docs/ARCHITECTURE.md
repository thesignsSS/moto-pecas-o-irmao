# Arquitetura

## Camadas (dependem apenas "para dentro")
```
renderer (React) ──IPC──> preload ──> main (ipc handlers) ──> application ──> domain
                                                      │            └────────> database (SQL)
                                                      └─> infrastructure (backup, arquivos, impressão)
shared: tipos, schemas Zod, utilitários de dinheiro (usado por todos)
```
| Pasta | Papel |
|-------|-------|
| `src/shared` | Money (centavos), schemas Zod, contratos IPC, tipos. Sem Node/Electron. |
| `src/domain` | Regras puras, testáveis sem banco: custo médio, EAN-13, divisão oficina/mecânico, troco. |
| `src/database` | Conexão better-sqlite3, migrator versionado, migrations. |
| `src/application` | Casos de uso (um arquivo por área). Recebem `Db`, abrem transação, gravam auditoria. |
| `src/infrastructure` | Backup/restauração, caminhos de dados, relógio e IDs injetáveis. |
| `src/main` | Janela, ciclo de vida, registro de handlers IPC (valida payload com Zod). |
| `src/preload` | `contextBridge` expondo apenas `window.api.invoke(canal, payload)` para canais permitidos. |
| `src/renderer` | UI. Nunca acessa banco/filesystem. |

## Decisões
- **SQLite + better-sqlite3** (síncrono, transações simples, API de backup online). WAL + `foreign_keys=ON`.
- **Testes sob ABI do Electron**: `better-sqlite3` é compilado para Electron; Vitest roda via `ELECTRON_RUN_AS_NODE=1` para usar o mesmo binário nativo (evita recompilar toda hora).
- **Use cases com `Db` injetado** e `Clock`/`newId` injetáveis → testes determinísticos.
- **Sem repositórios genéricos**: SQL direto nos use cases; extrair só quando houver repetição real.
- **Estoque derivado**: `stock_movements.quantity` assinada; `SUM` por produto. Sem coluna de saldo editável.
- **Financeiro append-only**: `financial_transactions` nunca é editada/apagada; correção = lançamento de estorno (`reverses_id`).
- **Dinheiro**: INTEGER centavos. Quantidades: INTEGER (unidades).
- **Sync futura**: UUID v4 como PK, `created_at/updated_at` ISO-8601 UTC, sem DELETE físico; nada de sync agora.
- **Segurança Electron**: sandbox, CSP no HTML, allow-list de canais, Zod no main, queries parametrizadas, navegação externa bloqueada.

## Fluxo de uma venda (exemplo)
UI → `window.api.invoke('sales:finalize', payload)` → main valida (Zod) → `finalizeSale(db, input)` → `db.transaction`: venda, itens (custo histórico), movimentos de saída, transações financeiras, recebível, auditoria → retorna resumo.
