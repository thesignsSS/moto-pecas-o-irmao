// Migration 001 — núcleo: cadastros, estoque, financeiro, vendas, compras, caixa, auditoria.
// Valores monetários: INTEGER em centavos. Datas: ISO-8601 UTC (TEXT).
export default {
  version: 1,
  name: 'core',
  sql: `
CREATE TABLE settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('proprietario','mecanico','funcionario')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE product_categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT, note TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, note TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_customers_name ON customers(name COLLATE NOCASE);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT UNIQUE,                       -- TEXT: preserva zeros à esquerda
  name TEXT NOT NULL,
  category_id TEXT REFERENCES product_categories(id),
  brand TEXT,
  compatible_models TEXT,
  avg_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (avg_cost_cents >= 0), -- custo médio ponderado (cache mantido pelos movimentos)
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  location TEXT,
  supplier_id TEXT REFERENCES suppliers(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_products_name ON products(name COLLATE NOCASE);

-- Estoque = SUM(quantity). Quantidade assinada (+entrada / -saída). Nunca editar nem apagar.
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  type TEXT NOT NULL CHECK (type IN ('inventario_inicial','compra','venda','consumo_servico','devolucao','perda','avaria','ajuste','cancelamento')),
  quantity INTEGER NOT NULL CHECK (quantity <> 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0),
  occurred_at TEXT NOT NULL,
  person_id TEXT REFERENCES people(id),
  note TEXT,
  ref_type TEXT, ref_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_stock_mov_product ON stock_movements(product_id, occurred_at);
CREATE INDEX idx_stock_mov_ref ON stock_movements(ref_type, ref_id);

CREATE TABLE stock_counts (
  id TEXT PRIMARY KEY, counted_at TEXT NOT NULL, person_id TEXT REFERENCES people(id), note TEXT, created_at TEXT NOT NULL
);
CREATE TABLE stock_count_items (
  id TEXT PRIMARY KEY,
  count_id TEXT NOT NULL REFERENCES stock_counts(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  expected_qty INTEGER NOT NULL, counted_qty INTEGER NOT NULL CHECK (counted_qty >= 0),
  difference INTEGER NOT NULL, movement_id TEXT REFERENCES stock_movements(id)
);

CREATE TABLE financial_accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('caixa','banco','cartao','outra')),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE financial_categories (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE,                          -- só para categorias do sistema
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('receita','despesa','estoque','retirada','aporte','neutra','pagamento_mecanico')),
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

-- Livro financeiro append-only. Correção = estorno (reverses_id).
CREATE TABLE financial_transactions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES financial_accounts(id),
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  category_id TEXT NOT NULL REFERENCES financial_categories(id),
  occurred_at TEXT NOT NULL,
  description TEXT,
  payment_method TEXT,
  person_id TEXT REFERENCES people(id),
  ref_type TEXT, ref_id TEXT,
  transfer_id TEXT,
  reverses_id TEXT REFERENCES financial_transactions(id),
  cash_session_id TEXT REFERENCES cash_sessions(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_fin_tx_date ON financial_transactions(occurred_at);
CREATE INDEX idx_fin_tx_ref ON financial_transactions(ref_type, ref_id);
CREATE INDEX idx_fin_tx_account ON financial_transactions(account_id, occurred_at);
CREATE UNIQUE INDEX uq_fin_tx_reverses ON financial_transactions(reverses_id) WHERE reverses_id IS NOT NULL;

CREATE TABLE cash_sessions (
  id TEXT PRIMARY KEY,
  opened_at TEXT NOT NULL, opening_cents INTEGER NOT NULL CHECK (opening_cents >= 0), opened_by TEXT REFERENCES people(id),
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','fechado')),
  closed_at TEXT, closed_by TEXT REFERENCES people(id),
  expected_cents INTEGER, counted_cents INTEGER, difference_cents INTEGER, difference_note TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_cash_single_open ON cash_sessions(status) WHERE status = 'aberto';

CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES cash_sessions(id),
  kind TEXT NOT NULL CHECK (kind IN ('suprimento','sangria')),
  counterpart TEXT NOT NULL CHECK (counterpart IN ('proprietario','banco')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason TEXT, person_id TEXT REFERENCES people(id), occurred_at TEXT NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'concluida' CHECK (status IN ('concluida','cancelada')),
  customer_id TEXT REFERENCES customers(id),
  subtotal_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL CHECK (total_cents > 0),
  person_id TEXT REFERENCES people(id),
  occurred_at TEXT NOT NULL, note TEXT,
  cancelled_at TEXT, cancel_reason TEXT, cancelled_by TEXT REFERENCES people(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_sales_date ON sales(occurred_at);

CREATE TABLE sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents >= 0),   -- custo histórico no momento da venda
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0)            -- líquido (já com descontos)
);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_sale_items_product ON sale_items(product_id);

CREATE TABLE sale_payments (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  method TEXT NOT NULL CHECK (method IN ('pix','dinheiro','debito','credito','fiado')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),   -- valor aplicado à venda
  tendered_cents INTEGER, change_cents INTEGER               -- só dinheiro
);

CREATE TABLE sale_returns (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  occurred_at TEXT NOT NULL, reason TEXT NOT NULL, person_id TEXT REFERENCES people(id),
  refund_cents INTEGER NOT NULL, refund_method TEXT, credited_receivable_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE sale_return_items (
  id TEXT PRIMARY KEY,
  return_id TEXT NOT NULL REFERENCES sale_returns(id),
  sale_item_id TEXT NOT NULL REFERENCES sale_items(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  refund_cents INTEGER NOT NULL CHECK (refund_cents >= 0)
);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  supplier_id TEXT REFERENCES suppliers(id),
  purchase_date TEXT NOT NULL, invoice_number TEXT,
  total_cents INTEGER NOT NULL CHECK (total_cents > 0),
  paid_cents INTEGER NOT NULL CHECK (paid_cents >= 0),
  pending_cents INTEGER NOT NULL CHECK (pending_cents >= 0),
  payment_method TEXT, due_date TEXT, note TEXT, person_id TEXT REFERENCES people(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (paid_cents + pending_cents = total_cents)
);
CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents >= 0),
  total_cents INTEGER NOT NULL
);

CREATE TABLE receivables (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES customers(id),
  origin_type TEXT NOT NULL, origin_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_cents INTEGER NOT NULL DEFAULT 0, credited_cents INTEGER NOT NULL DEFAULT 0,
  due_date TEXT, note TEXT,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','paga','cancelada')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (paid_cents + credited_cents <= amount_cents)
);
CREATE INDEX idx_receivables_status ON receivables(status);

CREATE TABLE payables (
  id TEXT PRIMARY KEY,
  supplier_id TEXT REFERENCES suppliers(id),
  origin_type TEXT NOT NULL, origin_id TEXT,
  description TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_cents INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','paga','cancelada')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (paid_cents <= amount_cents)
);
CREATE INDEX idx_payables_status ON payables(status);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT,
  person_id TEXT REFERENCES people(id),
  before_json TEXT, after_json TEXT, reason TEXT
);
CREATE INDEX idx_audit_entity ON audit_events(entity, entity_id);
CREATE INDEX idx_audit_date ON audit_events(occurred_at);

-- Dados do sistema (não são dados fictícios): contas, categorias, configurações.
INSERT INTO financial_accounts (id,name,kind,created_at,updated_at) VALUES
 ('acc_cash','Caixa físico','caixa',datetime('now'),datetime('now')),
 ('acc_bank','Conta bancária da oficina','banco',datetime('now'),datetime('now')),
 ('acc_card','Recebíveis de cartão','cartao',datetime('now'),datetime('now'));

INSERT INTO financial_categories (id,code,name,kind,is_system,created_at,updated_at) VALUES
 ('cat_sale_parts','sale_parts','Venda de peças','receita',1,datetime('now'),datetime('now')),
 ('cat_service_income','service_income','Recebimento de serviços','receita',1,datetime('now'),datetime('now')),
 ('cat_mechanic_contribution','mechanic_contribution','Contribuição de mecânicos','receita',1,datetime('now'),datetime('now')),
 ('cat_merchandise','merchandise_purchase','Compra de mercadorias','estoque',1,datetime('now'),datetime('now')),
 ('cat_rent','rent','Aluguel','despesa',1,datetime('now'),datetime('now')),
 ('cat_energy','energy','Energia','despesa',1,datetime('now'),datetime('now')),
 ('cat_water','water','Água','despesa',1,datetime('now'),datetime('now')),
 ('cat_internet','internet','Internet','despesa',1,datetime('now'),datetime('now')),
 ('cat_tools','tools','Ferramentas','despesa',1,datetime('now'),datetime('now')),
 ('cat_maintenance','maintenance','Manutenção','despesa',1,datetime('now'),datetime('now')),
 ('cat_mechanic_payout','mechanic_payout','Pagamento de mecânicos','pagamento_mecanico',1,datetime('now'),datetime('now')),
 ('cat_taxes','taxes','Impostos','despesa',1,datetime('now'),datetime('now')),
 ('cat_debt','debt_payment','Pagamento de dívidas','despesa',1,datetime('now'),datetime('now')),
 ('cat_owner_withdrawal','owner_withdrawal','Retirada do proprietário','retirada',1,datetime('now'),datetime('now')),
 ('cat_capital','capital_contribution','Aporte de capital','aporte',1,datetime('now'),datetime('now')),
 ('cat_other','other','Outras movimentações','despesa',1,datetime('now'),datetime('now')),
 ('cat_transfer','transfer','Transferência entre contas','neutra',1,datetime('now'),datetime('now'));

INSERT INTO settings (key,value,updated_at) VALUES
 ('allow_negative_stock','0',datetime('now')),
 ('sound_enabled','1',datetime('now')),
 ('backup_retention_days','30',datetime('now'));

INSERT INTO people (id,name,role,created_at,updated_at) VALUES
 ('person_owner','Proprietário','proprietario',datetime('now'),datetime('now'));
`
}
