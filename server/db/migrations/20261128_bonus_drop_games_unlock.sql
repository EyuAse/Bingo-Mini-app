-- Add games-played unlock requirement (replaces money wager unlock)
ALTER TABLE bonus_drop_campaigns
  ADD COLUMN IF NOT EXISTS min_games_required INTEGER NOT NULL DEFAULT 0;
