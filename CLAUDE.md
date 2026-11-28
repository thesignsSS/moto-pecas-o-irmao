# Moto Peças O Irmão — guia para agentes
App Electron offline (React+TS, SQLite/better-sqlite3) para oficina de motos. Prioridade: confiabilidade dos dados e simplicidade de uso (usuário leigo). Leia `docs/` antes de mexer.

## Comandos
- `npm test` — Vitest sob o ABI do Electron (`ELECTRON_RUN_AS_NODE=1`), para usar o mesmo SQLite do app. O better-sqlite3 usa binários prontos (N-API): não há compilação; `npm run rebuild` só se precisar.
- `npm run typecheck` · `npm run build` · `npm run test:e2e` (precisa de build) · `npm run dev` · `npm run dev:demo` · `npm run icon` · instaladores/landing: docs/INSTALACAO.md (`site/` = landing page; o nome do pacote deve ficar ASCII).

## Regras
- Dinheiro = centavos inteiros. Códigos de barras = texto.
- Estoque só via `recordMovement` (application/inventory.ts). Financeiro só via `postTx`; append-only, estorno por `reverses_id`.
- Operações que mexem em estoque/financeiro: uma `db.transaction` + `recordAudit`. Sem DELETE de vendas/estoque/financeiro.
- Renderer nunca toca banco/fs: novo canal = `shared/channels.ts` + `main/handlers.ts` (Zod) + teste.
- Textos de UI em pt-BR. Sem login. Não implementar itens fora de escopo (REQUIREMENTS §4).
- Mantenha os docs atualizados; não declare módulo pronto sem testes.
