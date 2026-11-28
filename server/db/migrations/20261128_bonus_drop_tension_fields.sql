-- Add optional tension & banner fields to bonus_drop_campaigns
ALTER TABLE bonus_drop_campaigns
  ADD COLUMN IF NOT EXISTS min_bet_etb NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS banner_image_url TEXT NULL;
