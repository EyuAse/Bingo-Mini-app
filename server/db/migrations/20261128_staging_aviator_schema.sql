-- ============================================================================
-- Aviator Staging Schema Migration (100% Additive)
-- Touches ZERO existing Bingo, Keno, or Wallet tables.
-- ============================================================================

-- 1. Standalone Aviator Rounds Table (Provably Fair seeds & crash history)
CREATE TABLE IF NOT EXISTS aviator_rounds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_number BIGSERIAL UNIQUE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'flying', 'crashed', 'cancelled')),
    crash_point NUMERIC(10, 2) NOT NULL CHECK (crash_point >= 1.00),
    server_seed VARCHAR(128) NOT NULL,
    server_seed_hash VARCHAR(64) NOT NULL,
    client_seed VARCHAR(64) NOT NULL DEFAULT 'lomi-aviator-public',
    nonce BIGINT NOT NULL,
    total_bets_count INT NOT NULL DEFAULT 0,
    total_wagered NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_payout NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    crashed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_aviator_rounds_round_number ON aviator_rounds(round_number DESC);
CREATE INDEX IF NOT EXISTS idx_aviator_rounds_status ON aviator_rounds(status);
CREATE INDEX IF NOT EXISTS idx_aviator_rounds_crashed_at ON aviator_rounds(crashed_at DESC);

-- 2. Standalone Aviator Bets Table (Dual-slot bets, auto-cashout & settlements)
CREATE TABLE IF NOT EXISTS aviator_bets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_id UUID NOT NULL REFERENCES aviator_rounds(id) ON DELETE CASCADE,
    round_number BIGINT NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slot_index SMALLINT NOT NULL DEFAULT 0 CHECK (slot_index IN (0, 1)),
    bet_amount NUMERIC(12, 2) NOT NULL CHECK (bet_amount >= 1.00 AND bet_amount <= 10000.00),
    auto_cashout NUMERIC(10, 2),
    cashout_multiplier NUMERIC(10, 2),
    payout_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    real_deducted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    bonus_deducted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    reference_code VARCHAR(100) NOT NULL DEFAULT '',
    is_bonus BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cashed_out', 'lost', 'refunded', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cashed_out_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_aviator_bets_round_id ON aviator_bets(round_id);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_round_number ON aviator_bets(round_number DESC);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_user_id ON aviator_bets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_status ON aviator_bets(status);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_payout ON aviator_bets(payout_amount DESC) WHERE status = 'cashed_out';

-- 3. Seed Aviator Feature Flag in existing game_feature_flags table (Enabled on Staging)
INSERT INTO game_feature_flags (game_key, status, rollout_percent, allowed_user_ids, min_bet, max_bet, max_payout_per_ticket)
VALUES ('aviator', 'enabled', 100, '[]'::jsonb, 1.00, 10000.00, 100000.00)
ON CONFLICT (game_key) DO NOTHING;
