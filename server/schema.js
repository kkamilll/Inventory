'use strict';
// Migracje schematu. SQL jest przenośny między SQLite i PostgreSQL
// (słowo REAL jest zamieniane na DOUBLE PRECISION dla PostgreSQL).
// Nowe zmiany dodawaj jako kolejne migracje — nigdy nie edytuj już wdrożonych.

module.exports = [
  {
    id: 1,
    name: 'initial',
    sql: `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE branches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT,
  city TEXT,
  address TEXT,
  phone TEXT,
  is_hq INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  active INTEGER NOT NULL DEFAULT 1,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  created_at TEXT,
  last_login_at TEXT
);

CREATE TABLE locations (
  id TEXT PRIMARY KEY,
  branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  floor TEXT,
  notes TEXT,
  created_at TEXT
);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT,
  icon TEXT,
  color TEXT,
  fields TEXT,
  depreciation_months INTEGER,
  notes TEXT,
  created_at TEXT
);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT,
  tax_id TEXT,
  contact_person TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  website TEXT,
  notes TEXT,
  created_at TEXT
);

CREATE TABLE employees (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  department TEXT,
  job_title TEXT,
  employee_no TEXT,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  tag TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  manufacturer TEXT,
  model TEXT,
  serial TEXT,
  status TEXT NOT NULL DEFAULT 'available',
  prev_status TEXT,
  condition_state TEXT DEFAULT 'good',
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  purchase_date TEXT,
  purchase_price REAL,
  invoice_no TEXT,
  warranty_until TEXT,
  ownership TEXT NOT NULL DEFAULT 'owned',
  lessor_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  lease_start TEXT,
  lease_end TEXT,
  lease_monthly REAL,
  lease_contract TEXT,
  custom TEXT,
  notes TEXT,
  last_audit_at TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX idx_assets_status ON assets(status);
CREATE INDEX idx_assets_branch ON assets(branch_id);
CREATE INDEX idx_assets_category ON assets(category_id);
CREATE INDEX idx_assets_employee ON assets(employee_id);
CREATE INDEX idx_assets_serial ON assets(serial);

CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  issued_at TEXT NOT NULL,
  due_at TEXT,
  returned_at TEXT,
  condition_out TEXT,
  condition_in TEXT,
  notes_out TEXT,
  notes_in TEXT,
  issued_by TEXT,
  returned_by TEXT,
  created_at TEXT
);
CREATE INDEX idx_assignments_asset ON assignments(asset_id);
CREATE INDEX idx_assignments_employee ON assignments(employee_id);

CREATE TABLE transfers (
  id TEXT PRIMARY KEY,
  batch_no TEXT,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  from_branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  to_branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  to_location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'in_transit',
  prev_status TEXT,
  carrier TEXT,
  tracking_no TEXT,
  notes TEXT,
  sent_at TEXT,
  received_at TEXT,
  created_by TEXT,
  received_by TEXT
);
CREATE INDEX idx_transfers_asset ON transfers(asset_id);

CREATE TABLE maintenance (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'repair',
  title TEXT NOT NULL,
  description TEXT,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  cost REAL,
  status TEXT NOT NULL DEFAULT 'open',
  prev_status TEXT,
  opened_at TEXT,
  closed_at TEXT,
  resolution TEXT,
  created_by TEXT,
  created_at TEXT
);
CREATE INDEX idx_maintenance_asset ON maintenance(asset_id);

CREATE TABLE audits (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT,
  created_by TEXT,
  created_at TEXT,
  closed_at TEXT,
  closed_by TEXT,
  applied INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE audit_items (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
  expected INTEGER NOT NULL DEFAULT 1,
  found INTEGER NOT NULL DEFAULT 0,
  scanned_code TEXT,
  scanned_at TEXT,
  scanned_by TEXT,
  condition_state TEXT,
  note TEXT
);
CREATE INDEX idx_audit_items_audit ON audit_items(audit_id);

CREATE TABLE consumables (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT,
  group_name TEXT,
  unit TEXT,
  quantity REAL NOT NULL DEFAULT 0,
  min_quantity REAL,
  unit_price REAL,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TEXT
);

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  consumable_id TEXT NOT NULL REFERENCES consumables(id) ON DELETE CASCADE,
  delta REAL NOT NULL,
  kind TEXT NOT NULL,
  quantity_after REAL,
  employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  note TEXT,
  created_by TEXT,
  created_at TEXT
);
CREATE INDEX idx_stock_consumable ON stock_movements(consumable_id);

CREATE TABLE licenses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  license_key TEXT,
  seats INTEGER,
  seats_used INTEGER,
  valid_from TEXT,
  valid_until TEXT,
  cost REAL,
  billing TEXT,
  notes TEXT,
  created_at TEXT
);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  created_by TEXT,
  created_at TEXT
);
CREATE INDEX idx_attachments_entity ON attachments(entity, entity_id);

CREATE TABLE activity (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  summary TEXT
);
CREATE INDEX idx_activity_entity ON activity(entity, entity_id);
CREATE INDEX idx_activity_at ON activity(at);
`,
  },
];

module.exports.push({
  id: 2,
  name: 'sessions-signatures-license-assignments',
  sql: `
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE assignments ADD COLUMN signature_out TEXT;
ALTER TABLE assignments ADD COLUMN signature_in TEXT;
CREATE TABLE license_assignments (
  id TEXT PRIMARY KEY,
  license_id TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES employees(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
  assigned_at TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT
);
CREATE INDEX idx_license_assignments_license ON license_assignments(license_id);
`,
});

// Kolejność tabel zgodna z kluczami obcymi (używana przy kopii zapasowej / przywracaniu / czyszczeniu).
module.exports.TABLES = [
  'settings', 'branches', 'users', 'locations', 'categories', 'suppliers', 'employees',
  'assets', 'assignments', 'transfers', 'maintenance', 'audits', 'audit_items',
  'consumables', 'stock_movements', 'licenses', 'license_assignments', 'attachments', 'activity',
];
