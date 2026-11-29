-- ============================================================================
-- Affiliate Payout Schedule v2 Migration (Staging Only, Non-Destructive)
-- Adds monthly_day & one_withdrawal_per_month support cleanly.
-- ============================================================================

ALTER TABLE affiliate_payout_settings
    ADD COLUMN IF NOT EXISTS payout_day INT NOT NULL DEFAULT 30,
    ADD COLUMN IF NOT EXISTS one_withdrawal_per_month BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE affiliate_payout_settings
    DROP CONSTRAINT IF EXISTS affiliate_payout_settings_payout_schedule_mode_check;

ALTER TABLE affiliate_payout_settings
    ADD CONSTRAINT affiliate_payout_settings_payout_schedule_mode_check
    CHECK (payout_schedule_mode IN ('end_of_month', 'monthly_day', 'anytime'));
