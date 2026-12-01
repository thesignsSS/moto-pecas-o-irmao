# Instalação e distribuição — Velomac

## Como funciona
- **Servidor (API)**: `src/server`, empacotado em `out/server/index.cjs`, roda em Docker na VPS da thesigns (`~/apps/velomac`, container `velomac-api-1`, volume `velomac_velomac-data` com `velomac.db` e `backups/`). Fica atrás do Traefik do Dokploy em **https://velomac.thesignssolution.com** (certificado Let's Encrypt automático).
- **DNS**: precisa de um registro A `velomac.thesignssolution.com → 159.195.225.65`. Sem ele o app instalado não conecta.
- **App**: Electron; o instalador já aponta para o endereço acima. Para testar contra outro servidor: variável `VELOMAC_API_URL`.
- **Login**: contas na tabela `users` (senha em scrypt). Criar/trocar senha: `ssh -t thesigns-vps 'docker exec -it velomac-api-1 node server.cjs create-user <usuario>'` (ou `set-password`). A senha é pedida sem aparecer na tela.
- **Atualizar a API**: `deploy/deploy.sh` (o banco fica no volume; a migração faz backup antes).
- **Backups**: o servidor faz 1 por dia e antes de cada migração; no app, Ajustes → Backup → "Baixar cópia" salva no computador.

## Publicação
- Repositório público: https://github.com/thesignsSS/velomac · página: https://thesignsss.github.io/velomac/ (branch `gh-pages`, cópia de `site/`).
- Os workflows em `.github/workflows/` ainda não foram enviados: o token do `gh` não tem o escopo `workflow` (`gh auth refresh -h github.com -u thesignssoftwaresolution-hash -s workflow`).

## Como os instaladores são gerados
O app não tem mais banco local; tudo pode ser empacotado a partir do Mac:
```
npm ci
npm run build
npx electron-builder --mac --arm64 --x64 --win --x64 --publish never
```
Saída em `dist/`: `Velomac-Windows-Setup.exe`, `Velomac-Mac-arm64.dmg`, `Velomac-Mac-x64.dmg`. Os nomes são fixos porque a landing page aponta para `releases/latest/download/<nome>`.

Pelo GitHub: `git tag v0.1.1 && git push origin v0.1.1` dispara `.github/workflows/release.yml`, que gera os 3 arquivos e cria a Release. O `ci.yml` roda typecheck, testes e e2e em Windows e macOS a cada push.

Detalhes que já deram problema:
- **O nome do pacote precisa ser ASCII** (`productName: Velomac`). Com "ç/ã" no nome do executável, o app empacotado no macOS fecha ao abrir (SIGTRAP no dyld). O nome bonito aparece por `CFBundleDisplayName` (Mac) e `shortcutName` (Windows). A pasta de dados continua `Moto Peças O Irmão`, porque vem do `productName` do `package.json`.
- **Mac Apple Silicon exige assinatura**, mesmo que ad-hoc (`mac.identity: '-'`, `hardenedRuntime: false`). Sem isso o app fecha na hora.

## O que foi validado
- Mac arm64 empacotado: abre, migra o banco e lê código de barras (teste automatizado com o app empacotado, em 28/11/2026).
- Windows `.exe` e Mac x64: **gerados, mas nunca executados**. A validação é o checklist abaixo, num PC Windows real.

## Checklist de validação no Windows (antes de entregar ao dono)
- [ ] Instalar (aviso do SmartScreen: Mais informações → Executar assim mesmo), abrir pelo atalho, fechar e abrir de novo.
- [ ] Cadastrar um produto, vender, fechar o programa, abrir: os dados continuam.
- [ ] Ler um código com o leitor USB real (ele "digita" e dá Enter), inclusive código com zero à esquerda.
- [ ] Imprimir uma etiqueta na impressora real (tamanho do papel certo no diálogo do Windows).
- [ ] Ajustes → Fazer backup, escolher pasta externa (pendrive), restaurar.
- [ ] Tela 1366×768 e com zoom do Windows em 125%.
- [ ] Atualizar instalando por cima: o banco NÃO pode ser apagado (o backup "antes de atualizar" é feito sozinho).
- [ ] Desinstalar não apaga os dados (`deleteAppDataOnUninstall: false`).

## Onde ficam os dados
No servidor (volume Docker `velomac_velomac-data` na VPS). No computador fica só a sessão de login, criptografada pelo sistema.
