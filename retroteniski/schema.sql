-- Retro Teniski schema v8 (prices in EUR cents)
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- User profile (editable by the customer in their account panel)
-- Kept separate from users so older DB volumes upgrade safely.
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT,
  phone TEXT,
  city TEXT,
  address TEXT,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  sku TEXT UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  -- price in EUR cents
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  short_desc TEXT,
  description TEXT,
  brand TEXT,
  color TEXT,
  material TEXT,
  condition TEXT,
  tags TEXT[],
  sizes TEXT[] NOT NULL DEFAULT ARRAY['S','M','L','XL']::TEXT[],
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  image_url TEXT,
  image_urls TEXT[],
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  start_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  end_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_email TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  buyer_is_company BOOLEAN NOT NULL DEFAULT FALSE,
  buyer_company_name TEXT,
  buyer_company_eik TEXT,
  buyer_company_vat TEXT,
  buyer_company_address TEXT,
  courier TEXT NOT NULL DEFAULT 'econt',
  shipping_method TEXT NOT NULL DEFAULT 'office',
  shipping_address TEXT NOT NULL,
  shipping_fee_cents INTEGER NOT NULL DEFAULT 0,
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING',
  paid BOOLEAN NOT NULL DEFAULT FALSE,
  payment_method TEXT NOT NULL DEFAULT 'cod',
  stripe_session_id TEXT,
  tracking_number TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS promo_code TEXT;

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  sku TEXT,
  size TEXT,
  qty INTEGER NOT NULL CHECK (qty>0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents>=0)
);

CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_updated ON products;
CREATE TRIGGER trg_products_updated
BEFORE UPDATE ON products
FOR EACH ROW EXECUTE PROCEDURE touch_updated_at();


-- Некоректни поръчки (маркирани от админ)
CREATE TABLE IF NOT EXISTS incorrect_orders (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS incorrect_orders_order_id_uq ON incorrect_orders(order_id);

-- CMS pages (editable content)
CREATE TABLE IF NOT EXISTS pages (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_pages_updated ON pages;
CREATE TRIGGER trg_pages_updated
BEFORE UPDATE ON pages
FOR EACH ROW EXECUTE PROCEDURE touch_updated_at();


-- v124: categories + subcategories (admin editable)
CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subcategories (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(category_id, name)
);

ALTER TABLE products ADD COLUMN IF NOT EXISTS subcategory TEXT;


-- Category promotions (automatic discounts per category or all)
CREATE TABLE IF NOT EXISTS category_promotions (
  id SERIAL PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('all','category','subcategory')),
  category TEXT, -- required when scope IN ('category','subcategory')
  subcategory TEXT, -- required when scope='subcategory'
  percent INTEGER NOT NULL CHECK (percent >= 0 AND percent <= 90),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE category_promotions ADD COLUMN IF NOT EXISTS start_at TIMESTAMPTZ;
ALTER TABLE category_promotions ADD COLUMN IF NOT EXISTS end_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_category_promotions_active ON category_promotions(is_active);
CREATE INDEX IF NOT EXISTS idx_category_promotions_scope_cat ON category_promotions(scope, category);


-- === Email marketing / subscribers (v138) ===
CREATE TABLE IF NOT EXISTS email_subscribers (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  is_subscribed BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unsubscribed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS email_campaigns (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL, -- manual | new_product | promotion
  subject TEXT NOT NULL,
  body_html TEXT NOT NULL,
  body_text TEXT,
  target_scope TEXT NOT NULL DEFAULT 'all', -- for future
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_queue (
  id SERIAL PRIMARY KEY,
  campaign_id INTEGER REFERENCES email_campaigns(id) ON DELETE CASCADE,
  subscriber_id INTEGER REFERENCES email_subscribers(id) ON DELETE SET NULL,
  to_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | sending | sent | failed | skipped
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_email_queue_status_created ON email_queue(status, created_at);
CREATE INDEX IF NOT EXISTS idx_email_subscribers_is_subscribed ON email_subscribers(is_subscribed);

CREATE TABLE IF NOT EXISTS email_automations (
  id INTEGER PRIMARY KEY DEFAULT 1,
  enable_new_product BOOLEAN NOT NULL DEFAULT false,
  enable_promotion BOOLEAN NOT NULL DEFAULT false,
  target_scope TEXT NOT NULL DEFAULT 'all', -- currently only 'all'
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO email_automations(id) VALUES(1)
ON CONFLICT (id) DO NOTHING;


-- === Abandoned carts (v140) ===
-- Used for cart reminder emails (sent only to subscribed users).
CREATE TABLE IF NOT EXISTS abandoned_carts (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  cart_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | sending | reminded | converted
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reminded_at TIMESTAMPTZ,
  converted_order_id INT
);

CREATE INDEX IF NOT EXISTS idx_abandoned_carts_status_seen ON abandoned_carts(status, last_seen_at);
