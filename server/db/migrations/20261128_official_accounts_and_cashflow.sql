-- Phase 1: Official Deposit Accounts & Cashflow Readiness Migration (Lomi Bingo)
-- Safe & Idempotent: Preserves all existing deposit/withdrawal/game records.

CREATE TABLE IF NOT EXISTS payment_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(50) NOT NULL CHECK (provider IN ('Telebirr', 'CBE', 'M-Pesa')),
  account_title VARCHAR(150) NOT NULL,
  account_number VARCHAR(100) NOT NULL,
  account_name VARCHAR(150) NOT NULL,
  owner_label VARCHAR(120) NOT NULL DEFAULT 'Platform Treasury',
  badge VARCHAR(80) DEFAULT 'Verified Rail',
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  is_verified BOOLEAN NOT NULL DEFAULT true,
  status VARCHAR(20) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Paused', 'Pending', 'Deactivated')),
  daily_limit NUMERIC(12, 2) NOT NULL DEFAULT 100000.00,
  max_per_deposit NUMERIC(12, 2) NOT NULL DEFAULT 10000.00,
  auto_pause_at_daily_limit BOOLEAN NOT NULL DEFAULT true,
  deactivation_reason TEXT,
  display_order INT NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_payment_accounts_provider ON payment_accounts(provider);
CREATE INDEX IF NOT EXISTS idx_payment_accounts_status ON payment_accounts(status, is_active);

CREATE TABLE IF NOT EXISTS payment_account_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_account_id UUID NOT NULL REFERENCES payment_accounts(id) ON DELETE CASCADE,
  actor_name VARCHAR(100) NOT NULL,
  action TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_pa_audit_account ON payment_account_audit_logs(payment_account_id);
CREATE INDEX IF NOT EXISTS idx_pa_audit_created ON payment_account_audit_logs(created_at DESC);

ALTER TABLE deposit_requests
  ADD COLUMN IF NOT EXISTS target_account_id UUID REFERENCES payment_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_account_number VARCHAR(100);

ALTER TABLE deposit_requests
  DROP CONSTRAINT IF EXISTS deposit_requests_payment_method_check;

ALTER TABLE deposit_requests
  ADD CONSTRAINT deposit_requests_payment_method_check
  CHECK (payment_method IN ('Telebirr', 'CBE', 'M-Pesa'));

CREATE INDEX IF NOT EXISTS idx_deposit_requests_target_account
  ON deposit_requests(target_account_id, status, created_at DESC);

-- Idempotent seed from existing Lomi Bingo production receivers if empty
INSERT INTO payment_accounts (
  provider, account_title, account_number, account_name, owner_label, badge,
  is_active, is_primary, is_verified, status, daily_limit, max_per_deposit,
  auto_pause_at_daily_limit, display_order
)
SELECT * FROM (
  VALUES
    ('Telebirr', 'TELEBIRR OFFICIAL • ACCOUNT 1', '0952013863', 'Abduurehim Sheycho', 'Platform Treasury', 'Account 1', true, true, true, 'Active', 100000.00, 10000.00, true, 1),
    ('Telebirr', 'TELEBIRR OFFICIAL • ACCOUNT 2', '0998983344', 'Mekonen Woldekidane', 'Platform Treasury', 'Account 2', true, false, true, 'Active', 100000.00, 10000.00, true, 2),
    ('CBE', 'CBE BIRR OFFICIAL', '0998983344', 'Yenegeta atalay', 'Platform Treasury', 'CBE Birr', true, true, true, 'Active', 200000.00, 25000.00, true, 1)
) AS seed(
  provider, account_title, account_number, account_name, owner_label, badge,
  is_active, is_primary, is_verified, status, daily_limit, max_per_deposit,
  auto_pause_at_daily_limit, display_order
)
WHERE NOT EXISTS (SELECT 1 FROM payment_accounts);

INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
SELECT id, 'System', 'Initial official receiving account registered and verified'
FROM payment_accounts pa
WHERE NOT EXISTS (
  SELECT 1 FROM payment_account_audit_logs pal WHERE pal.payment_account_id = pa.id
);
