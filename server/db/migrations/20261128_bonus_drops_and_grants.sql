-- ============================================================
-- All-Users Scheduled Bonus Drop & Claim Interval Tables
-- Target: Neon Staging DB (Zero impact on Bingo/Keno/Wallets)
-- ============================================================

CREATE TABLE IF NOT EXISTS bonus_drop_campaigns (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '10 ETB All-Games Bonus Drop',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 10.00,
  is_active BOOLEAN NOT NULL DEFAULT false,
  claim_interval_hours INTEGER NOT NULL DEFAULT 24,
  window_start TIMESTAMPTZ NULL,
  window_end TIMESTAMPTZ NULL,
  eligible_games TEXT NOT NULL DEFAULT 'all',
  total_claims INTEGER NOT NULL DEFAULT 0,
  total_distributed NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  created_by TEXT NOT NULL DEFAULT 'Admin',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO bonus_drop_campaigns (
  id, title, amount, is_active, claim_interval_hours, eligible_games, created_by
)
VALUES (
  1, '10 ETB All-Games Bonus Drop', 10.00, false, 24, 'all', 'System'
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS bonus_drop_claims (
  id BIGSERIAL PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES bonus_drop_campaigns(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bonus_drop_claims_lookup
  ON bonus_drop_claims (campaign_id, user_id, claimed_at DESC);
