import type { Migration } from '../migrator'

/** Fase 3 — Oficina: perfis de mecânico, catálogo de serviços, ordens de serviço, divisão e repasses. */
const m: Migration = {
  version: 2,
  name: 'workshop',
  sql: `
CREATE TABLE mechanic_profiles (
  person_id TEXT PRIMARY KEY REFERENCES people(id),
  model TEXT NOT NULL CHECK (model IN ('proprietario','percentual','independente')),
  share_bp INTEGER CHECK (share_bp BETWEEN 0 AND 10000),               -- percentual: parte do mecânico (pontos-base)
  contribution_kind TEXT CHECK (contribution_kind IN ('percentual','fixo')), -- independente: contribuição à oficina
  contribution_bp INTEGER CHECK (contribution_bp BETWEEN 0 AND 10000),
  contribution_cents INTEGER CHECK (contribution_cents >= 0),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (model <> 'percentual' OR share_bp IS NOT NULL),
  CHECK (model <> 'independente' OR (contribution_kind = 'percentual' AND contribution_bp IS NOT NULL)
                                 OR (contribution_kind = 'fixo' AND contribution_cents IS NOT NULL))
);

CREATE TABLE service_catalog (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  default_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (default_price_cents >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE service_orders (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','em_andamento','concluida','cancelada')),
  customer_id TEXT REFERENCES customers(id),
  vehicle TEXT, plate TEXT, description TEXT NOT NULL,
  mechanic_id TEXT NOT NULL REFERENCES people(id),
  split_config_json TEXT NOT NULL,                 -- perfil do mecânico CONGELADO na abertura da OS
  labor_cents INTEGER NOT NULL DEFAULT 0 CHECK (labor_cents >= 0),
  parts_cents INTEGER NOT NULL DEFAULT 0 CHECK (parts_cents >= 0),   -- fixado na conclusão
  catalog_id TEXT REFERENCES service_catalog(id),
  opened_at TEXT NOT NULL, opened_by TEXT REFERENCES people(id),
  completed_at TEXT, completed_by TEXT REFERENCES people(id),
  cancelled_at TEXT, cancel_reason TEXT, cancelled_by TEXT REFERENCES people(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_so_status ON service_orders(status);
CREATE INDEX idx_so_mechanic ON service_orders(mechanic_id, completed_at);

CREATE TABLE service_order_parts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  unit_cost_cents INTEGER CHECK (unit_cost_cents >= 0),   -- preenchido no consumo (custo histórico)
  consumed_movement_id TEXT REFERENCES stock_movements(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sop_order ON service_order_parts(order_id);

CREATE TABLE service_order_payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  method TEXT NOT NULL CHECK (method IN ('pix','dinheiro','debito','credito','fiado')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  occurred_at TEXT NOT NULL, person_id TEXT REFERENCES people(id), created_at TEXT NOT NULL
);

-- Divisão calculada na conclusão. mechanic_cents é o que a oficina deve ao mecânico.
CREATE TABLE service_order_splits (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES service_orders(id),
  mechanic_id TEXT NOT NULL REFERENCES people(id),
  model TEXT NOT NULL,
  labor_cents INTEGER NOT NULL, mechanic_cents INTEGER NOT NULL, shop_cents INTEGER NOT NULL,
  settlement_id TEXT REFERENCES mechanic_settlements(id),
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0,1)),
  created_at TEXT NOT NULL,
  CHECK (mechanic_cents + shop_cents = labor_cents)
);
CREATE INDEX idx_sos_mechanic ON service_order_splits(mechanic_id, settlement_id);

CREATE TABLE mechanic_settlements (
  id TEXT PRIMARY KEY,
  mechanic_id TEXT NOT NULL REFERENCES people(id),
  total_cents INTEGER NOT NULL CHECK (total_cents > 0),
  method TEXT NOT NULL, occurred_at TEXT NOT NULL,
  person_id TEXT REFERENCES people(id), note TEXT, created_at TEXT NOT NULL
);
`
}
export default m
