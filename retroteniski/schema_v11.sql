-- INVOICES
CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY,
  order_id INT UNIQUE REFERENCES orders(id),
  invoice_number VARCHAR(50),
  company_name TEXT,
  company_bulstat TEXT,
  company_address TEXT,
  vat_percent INT DEFAULT 20,
  created_at TIMESTAMP DEFAULT NOW()
);

-- STORE SETTINGS
CREATE TABLE IF NOT EXISTS store_settings (
  id SERIAL PRIMARY KEY,
  store_name TEXT,
  owner_name TEXT,
  bulstat TEXT,
  address TEXT,
  email TEXT,
  phone TEXT,
  vat_percent INT DEFAULT 20
);