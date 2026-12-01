# API do Velomac: mesma lógica do app, banco SQLite em /data (volume).
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production VELOMAC_DATA_DIR=/data PORT=8787 VELOMAC_TRUST_PROXY=1
COPY package.json package-lock.json ./
# better-sqlite3 já vem com binário pronto (prebuilds/linux-x64.node): nada é compilado
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY out/server/index.cjs ./server.cjs
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.cjs"]
