# Instalação e distribuição

## Para o usuário final
A landing page (`site/`, publicada no GitHub Pages) tem os botões de download para Windows e Mac e o passo a passo, inclusive os avisos de "editor desconhecido". Os instaladores **não são assinados**: não há certificado de código nem conta de desenvolvedor Apple.

## Estado atual da publicação (28/11/2026)
- Repositório público: https://github.com/thesignsSS/moto-pecas-o-irmao · página: https://thesignsss.github.io/moto-pecas-o-irmao/ · Release `v0.1.0` com os 3 instaladores (enviados manualmente com `gh release create`).
- A página é servida pela branch `gh-pages` (cópia da pasta `site/`). Para atualizar: copie `site/` para a branch `gh-pages` e faça push.
- Os workflows em `.github/workflows/` (ci, release, pages) estão no disco mas **não foram enviados**: o token do `gh` não tem o escopo `workflow`. Para liberar: `gh auth refresh -h github.com -u thesignssoftwaresolution-hash -s workflow`, depois `git add .github && git commit && git push`. Com eles, trocar a origem do Pages para "GitHub Actions".

## Como os instaladores são gerados
O SQLite (`better-sqlite3`) traz binários prontos para Windows, macOS e Linux, então **não há compilação nativa** e tudo pode ser empacotado de qualquer sistema:
```
npm ci
npm run build
npx electron-builder --mac --arm64 --x64 --win --x64 --publish never
```
Saída em `dist/`: `MotoPecasOIrmao-Windows-Setup.exe`, `MotoPecasOIrmao-Mac-arm64.dmg`, `MotoPecasOIrmao-Mac-x64.dmg`. Os nomes são fixos porque a landing page aponta para `releases/latest/download/<nome>`.

Pelo GitHub: `git tag v0.1.1 && git push origin v0.1.1` dispara `.github/workflows/release.yml`, que gera os 3 arquivos e cria a Release. O `ci.yml` roda typecheck, testes e e2e em Windows e macOS a cada push.

Detalhes que já deram problema:
- **O nome do pacote precisa ser ASCII** (`productName: MotoPecasOIrmao`). Com "ç/ã" no nome do executável, o app empacotado no macOS fecha ao abrir (SIGTRAP no dyld). O nome bonito aparece por `CFBundleDisplayName` (Mac) e `shortcutName` (Windows). A pasta de dados continua `Moto Peças O Irmão`, porque vem do `productName` do `package.json`.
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
Windows: `%APPDATA%\Moto Peças O Irmão\data\mpoi.db` (backups em `...\backups\`). Mac: `~/Library/Application Support/Moto Peças O Irmão/`. Para trocar de computador: copie um backup e use Ajustes → "Restaurar de um arquivo".
