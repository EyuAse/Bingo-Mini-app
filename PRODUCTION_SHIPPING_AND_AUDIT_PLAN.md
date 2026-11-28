================================================================================
LOMI BINGO / CASINO PLATFORM — PRODUCTION READINESS AUDIT & SHIPPING PLAN
TARGET SCALE: 1,000+ CONCURRENT USERS (ZERO-IMPACT GUARANTEE)
STATUS: UPDATED & AWAITING APPROVAL FOR PHASE 1 HARDENING
================================================================================

1. ZERO-REGRESSION GUARANTEE (WHAT WILL NOT BE TOUCHED)
--------------------------------------------------------------------------------
- Account Suspension / Auth (server/middleware/auth.ts, aviatorSocket.ts,
  kenoSocket.ts, AuthContext.tsx): ZERO EDITS (excluded per user instruction).
- Bingo Engine & Bots (BingoGameEngine.ts, ethiopianBotRoster.ts,
  cartelaGenerator.ts, gameSocket.ts): ZERO EDITS.
- Wallets & Ledgers (PostgresWalletAdapter.ts, AviatorWalletAdapter.ts,
  WalletContext.tsx, server/routes/wallet.ts): ZERO EDITS.
- Game Math & RNG (kenoMath.ts, provablyFair.ts, aviatorMath.ts): ZERO EDITS.
- Admin Dashboards & Telegram Bot (AdminPage.tsx, KenoAdminDesk.tsx,
  AviatorAdminDesk.tsx, AllGamesHistoryDesk.tsx, TelegramBotDesk.tsx, admin*.ts):
  ZERO EDITS.


2. PHASE 1 — STAGING HIGH-CONCURRENCY HARDENING (INTERNAL ONLY)
--------------------------------------------------------------------------------
1) server/game/AviatorGameEngine.ts
   - Coalesce `bets_update` emissions to max 1 per 300ms (with immediate flush on
     round start/crash) and slice broadcast `allBets` array to top 60 entries
     while keeping exact `totalBetsCount` and `totalWin` totals.
   - Bounded parallel batch processing (concurrency = 8) in processAutoCashouts
     using existing cashoutBet() + settlingKeys mutex so 300 simultaneous 2.00x
     auto-cashouts never stall flight ticks or crash settlement.
   - Adjust TICK_INTERVAL_MS from 120ms to 180ms (saves ~33% WS bandwidth while
     client 60fps requestAnimationFrame stays completely smooth).

2) server/game/KenoGameEngine.ts + src/context/KenoContext.tsx
   - Bounded parallel batch settlement (concurrency = 8) inside settleRound()
     using existing wallet.creditWin + balance notification.
   - Cap client `allRoomTickets` state in KenoContext.tsx to latest 60 items so
     1,000-ticket rounds never overload player browser memory while keeping live
     room ticket feed intact.

3) server/db.ts + server/routes/aviator.ts
   - Raise Neon connection pool `max` from 10 -> 20 (300s idle keep-alive intact).
   - Add 5-second RAM cache for GET /api/aviator/previous-bets and
     GET /api/aviator/top-bets so 1,000 tab switches trigger 1 DB query / 5s.


3. PHASE 2 — VERIFICATION ON STAGING
--------------------------------------------------------------------------------
- Run `npx tsc --noEmit` and `npm run build`.
- Run all 6 automated test suites (`test_aviator_guards`, `test_keno_guards`,
  `test_keno_rtp_guard`, `test_night_zero_bot_waiting`,
  `test_room10_hourly_schedule`, `test_phase3_dynamic_probability`).
- Verify `git diff` confirms zero edits to Bingo, Suspension, Wallets, & Admin.


4. PHASE 3 — STEP-BY-STEP PRODUCTION SHIPPING GUIDE (STAGING -> MAIN)
--------------------------------------------------------------------------------
Step 1: Upgrade Production Render Web Service (`lomi-bingo`) above Free Tier
        before 1,000-user public rollout (keep static assets on Cloudflare CDN).
Step 2: Backup Production Neon Database (`npm run db:backup` / Neon Snapshot).
Step 3: Apply all 8 SQL files in `server/db/migrations/` on Production Neon DB,
        then set `fast-keno` & `aviator` flags to `disabled` / `rollout_percent=0`.
Step 4: Merge `staging` -> `main` and push `git push origin main` (Render deploy).
Step 5: Run `npm run build` and `npx wrangler deploy --config wrangler.json`
        (Cloudflare Edge static deploy).
Step 6: Canary Test -> 10% -> 50% -> 100% rollout from Admin Dashboard while
        monitoring `npm run db:status`, Render metrics, and Admin GGR/RTP.
================================================================================
