# Velomac — guia para agentes
Sistema para oficina e loja de peças de moto. App Electron (React+TS) com login, cliente de uma API Node (`src/server`) que roda a mesma camada de aplicação com SQLite (better-sqlite3) na VPS da thesigns. Prioridade: confiabilidade dos dados e simplicidade de uso (usuário leigo, 50+). Leia `docs/` antes de mexer.

## Comandos
- `npm test` — Vitest sob o Electron em modo node (`ELECTRON_RUN_AS_NODE=1`). better-sqlite3 usa binários prontos (N-API).
- `npm run typecheck` · `npm run build` (app + `out/server/index.cjs`) · `npm run test:e2e` (precisa de build; cada teste sobe um servidor de demonstração próprio).
- Desenvolvimento: `npm run dev:server:demo` (API em :8787, usuário `demo` / `demo12345`) e, em outro terminal, `npm run dev`.
- Conta de produção: `ssh -t thesigns-vps 'docker exec -it velomac-api-1 node server.cjs create-user <usuario>'` (pede a senha; nunca por argumento).
- Deploy da API: `deploy/deploy.sh`. Instaladores e página: docs/INSTALACAO.md (nome do pacote deve ficar ASCII).

## Regras
- Dinheiro = centavos inteiros. Códigos de barras = texto.
- Estoque só via `recordMovement`. Financeiro só via `postTx`; append-only, estorno por `reverses_id`.
- Operações que mexem em estoque/financeiro: uma `db.transaction` + `recordAudit`. Sem DELETE de vendas/estoque/financeiro.
- Venda, serviço e pagamentos exigem caixa aberto (`requireOpenCash`).
- Novo canal = `shared/channels.ts` + `api/handlers.ts` (Zod) + teste. Canais que mexem no computador (arquivos, impressora, login) ficam em `LOCAL_CHANNELS` e são tratados em `main/index.ts`.
- Nunca colocar senha, token ou credencial no repositório (ele é público). Senha só como hash scrypt no banco.
- Textos de UI em pt-BR. Mantenha os docs atualizados; não declare módulo pronto sem testes.
