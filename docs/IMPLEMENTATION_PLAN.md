# Plano de implementação e status (27/11/2026)

| Fase | Escopo | Status |
|---|---|---|
| 1 Fundação | Electron+Vite+React+Tailwind, SQLite, migrations, navegação, IPC seguro | **Feita** (build ok, e2e ok) |
| 2 Comercial | Produtos, CSV, estoque, custo médio, entrada, PDV, leitor, cancelamento/devolução | **Feita** (etiquetas Code128/EAN-13/UPC com PDF/impressão; impressora real não testada) |
| 3 Oficina | OS, serviços recorrentes, mecânicos, divisão, repasses, consumo de peças | **Concluída** (migration 002, regras, telas, 18 testes unit + e2e). Não testado com uso real |
| 4 Financeiro | Caixa, contas a pagar/receber, transferências, categorias de despesa, DRE, consolidado 30 dias, relatórios (vendas, produtos, mecânicos, extrato, diferenças) e exportação CSV | **Concluída** (11 testes novos + e2e). Não testado com dados reais |
| 5 Confiabilidade | Backup diário/manual/pré-migração, verificação de integridade, retenção, cópia externa, restauração (com confirmação e cópia de segurança), histórico de ações, preferências (abrir com o Windows etc.), ícone | **Concluída** no código e testada no Electron do macOS. **Instalador Windows: não gerado** (ver `docs/INSTALACAO.md`; workflow de CI escrito, não executado) |

Verificação (macOS): `npm test` (101 testes), `npm run typecheck`, `npm run build && npm run test:e2e` (9 testes: venda com leitor, oficina, relatórios, backup/restauração, etiquetas em PDF, ajustes, layout 1366×768 sem rolagem horizontal).

Pendências reais (exigem Windows/hardware): gerar e instalar o `.exe`; leitor USB físico; impressora de etiquetas física; zoom 125% do Windows; assinatura do instalador (não feita).
