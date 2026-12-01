#!/usr/bin/env bash
# Publica a API na VPS: compila o servidor, envia só o necessário e sobe com docker compose.
set -euo pipefail
HOST=${VELOMAC_SSH_HOST:-thesigns-vps}
DIR=apps/velomac
cd "$(dirname "$0")/.."
npm run build:server
ssh "$HOST" "mkdir -p $DIR/out/server"
scp -q deploy/Dockerfile deploy/compose.yml package.json package-lock.json "$HOST:$DIR/"
scp -q out/server/index.cjs "$HOST:$DIR/out/server/index.cjs"
ssh "$HOST" "cd $DIR && docker compose up -d --build && docker compose ps"
