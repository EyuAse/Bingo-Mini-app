-- ============================================================
-- Bonus & Reward Settings + Rule Audit Logs (Staging Migration)
-- Seeded with Lomi Bingo live defaults: 10.00 ETB Reg Bonus, 10% Referral
-- ============================================================

CREATE TABLE IF NOT EXISTS bonus_reward_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  reg_bonus_enabled BOOLEAN NOT NULL DEFAULT true,
  reg_bonus_amount NUMERIC(12, 2) NOT NULL DEFAULT 10.00,
  reg_bonus_expires_days INTEGER NOT NULL DEFAULT 0,
  ref_bonus_enabled BOOLEAN NOT NULL DEFAULT true,
  ref_bonus_percent NUMERIC(5, 2) NOT NULL DEFAULT 10.00,
  ref_min_deposit NUMERIC(12, 2) NOT NULL DEFAULT 50.00,
  ref_max_cap NUMERIC(12, 2) NOT NULL DEFAULT 500.00,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT bonus_reward_settings_singleton CHECK (id = 1)
);

INSERT INTO bonus_reward_settings (
  id,
  reg_bonus_enabled,
  reg_bonus_amount,
  reg_bonus_expires_days,
  ref_bonus_enabled,
  ref_bonus_percent,
  ref_min_deposit,
  ref_max_cap
)
VALUES (1, true, 10.00, 0, true, 10.00, 50.00, 500.00)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS bonus_rule_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  admin_username TEXT NOT NULL DEFAULT 'Admin',
  change_description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bonus_rule_audit_logs_created_at
  ON bonus_rule_audit_logs (created_at DESC);
