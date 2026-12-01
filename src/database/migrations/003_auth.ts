import type { Migration } from '../migrator'

/** Login do sistema (Velomac): contas e sessões. Senha nunca é gravada, só o hash scrypt. */
const m: Migration = {
  version: 3,
  name: 'auth',
  sql: `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,           -- scrypt$N$r$p$salt$hash (base64)
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
-- Guarda só o SHA-256 do token: quem lê o banco não consegue usar a sessão.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
`
}
export default m
