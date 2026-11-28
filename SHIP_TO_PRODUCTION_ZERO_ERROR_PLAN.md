================================================================================
FULL 1-BY-1 DATABASE & CODEBASE AUDIT + ZERO-ERROR PRODUCTION SHIPPING PLAN
================================================================================

1. LIVE NEON DB AUDIT RESULTS (STAGING vs PRODUCTION — VERIFIED 1-BY-1)
--------------------------------------------------------------------------------
Production Host: ep-billowing-math-b4rewozh-pooler.c-6.us-east-2.aws.neon.tech
Staging Host:    ep-twilight-darkness-b49vvqvw-pooler.c-6.us-east-2.aws.neon.tech
Prod Data Check: 8,278 users | 8,278 wallets | 1,290 deposits (CBE, Telebirr)

Missing Tables on Prod (13 / 13 covered 1-to-1 by server/db/migrations/*.sql):
  1. keno_rounds, keno_tickets, game_feature_flags -> 20261125_production_keno_schema.sql
  2. bonus_drop_campaigns, bonus_drop_claims       -> 20261128_bonus_drops_and_grants.sql
     (+ min_games_required, min_bet_etb, banner_image_url)
     -> 20261128_bonus_drop_games_unlock.sql, 20261128_bonus_drop_tension_fields.sql
  3. bonus_reward_settings, bonus_rule_audit_logs  -> 20261128_bonus_reward_settings.sql
  4. payment_accounts, payment_account_audit_logs  -> 20261128_official_accounts_and_cashflow.sql
  5. player_notes, player_audit_logs               -> 20261128_player_compliance_tables.sql
  6. aviator_rounds, aviator_bets                  -> 20261128_staging_aviator_schema.sql

Missing Columns on Existing Prod Tables (4 / 4 covered 1-to-1):
  - deposit_requests.target_account_id (uuid)      -> 20261128_official_accounts_and_cashflow.sql
  - deposit_requests.target_account_number (varchar)-> 20261128_official_accounts_and_cashflow.sql
  - users.suspend_reason (text)                    -> 20261128_player_compliance_tables.sql
  - users.suspended_at (timestamptz)               -> 20261128_player_compliance_tables.sql

Extra Tables / Columns on Prod Only: NONE ([]).
Runtime Staging-URL Leaks in src/** or server/routes|game|services|sockets: NONE (0).


2. PHASE 1 — CREATE PRODUCTION MIGRATION SCRIPT & PRE-SHIP VERIFICATION
--------------------------------------------------------------------------------
- Create server/scripts/migrate_production_all.ts:
  * Strictly locks to Production host `ep-billowing-math-b4rewozh` (.env).
  * Applies all 8 additive SQL migrations in exact chronological order inside
    transactions (zero changes to Bingo tables/wallets).
  * Ensures `fast-keno` & `aviator` flags start safely in `disabled` (0%)
    during deployment until Cloudflare build finishes and you toggle Live.
  * Verifies all 13 tables & 4 columns exist via information_schema.
- Run npx tsc --noEmit, npm run build, and all 6 automated test suites.
- Commit migrate_production_all.ts cleanly to staging.


3. PHASE 2 — BACKUP PROD DB, MIGRATE, & PROMOTE STAGING -> MAIN
--------------------------------------------------------------------------------
- Backup Production Neon DB: `npm run db:backup` (.env).
- Migrate Production Neon DB: `npx tsx server/scripts/migrate_production_all.ts`.
- Promote code without touching staging:
  `git checkout main && git merge staging --no-ff && git push origin main && git checkout staging`
- Verify Render Production (`https://lomi-bingo.onrender.com/api/health`,
  `/api/aviator/state`, `/api/keno/feature-flag`, `/api/aviator/feature-flag`).


4. PHASE 3 — DEPLOY CLOUDFLARE FRONTEND & LIVE VERIFICATION
--------------------------------------------------------------------------------
- Run `npm run build` and `npx wrangler deploy --config wrangler.json`
  (`https://bingo-mini-app.asefaeyob962.workers.dev`).
- Verify frontend & static assets (`/assets/images/aviator.png`,
  `/assets/images/fast-keno-hero-exact.png`) return HTTP 200 on Cloudflare.
- Verify Official Accounts, test Canary round in Keno & Aviator Admin Desks,
  then flip Enabled (10% -> 50% -> 100%).
  Staging (`staging` branch, ep-twilight-darkness, lomi-bingo-staging.onrender.com,
  @LomibingoTestBot) stays 100% untouched for future client games!
================================================================================
