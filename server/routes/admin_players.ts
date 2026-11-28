import { Router, Response } from 'express';
import { query, withTransaction } from '../db.ts';
import { requireAdmin, AuthenticatedRequest, markUserSuspended, markUserActive } from '../middleware/auth.ts';
import { telegramBotService } from '../services/telegramBotService.ts';
import { io } from '../io.ts';

export const adminPlayersRouter = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val: string): boolean {
  return UUID_REGEX.test(val);
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatRelativeTime(date: Date | string | null): string {
  if (!date) return 'Just now';
  const now = new Date();
  const d = new Date(date);
  const diffMs = now.getTime() - d.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  if (diffMins < 2) return 'Just now';
  if (diffMins < 60) return `${diffMins} min ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} d ago`;
}

function emitToPlayerTargets(
  userId: string,
  tgId: string | null,
  phone: string | null,
  event: string,
  payload: Record<string, any>
) {
  const targets = new Set<string>([userId]);
  if (tgId) targets.add(tgId);
  if (phone) targets.add(phone);
  for (const t of targets) {
    io.to(`user_${t}`).emit(event, payload);
    io.to(`user:${t}`).emit(event, payload);
  }
}

/**
 * 1. GET /api/admin/players/stats
 * Real-time KPI Card Metrics
 */
adminPlayersRouter.get('/stats', requireAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const statsRes = await query(`
      SELECT
        COUNT(*) as total_players,
        COUNT(*) FILTER (WHERE status = 'active' OR status IS NULL) as active_players,
        COUNT(*) FILTER (WHERE status IN ('suspended', 'banned')) as suspended_players,
        COUNT(*) FILTER (WHERE status IN ('under_review', 'review')) as review_players,
        COUNT(*) FILTER (WHERE last_login_at >= NOW() - INTERVAL '30 minutes') as online_now,
        COALESCE((
          SELECT SUM(w.balance)
          FROM wallets w
          JOIN users u2 ON w.user_id = u2.id
          WHERE u2.role = 'player' AND (u2.is_bot IS NULL OR u2.is_bot = false)
        ), 0) as total_wallet_balance,
        COALESCE((
          SELECT SUM(w.bonus)
          FROM wallets w
          JOIN users u2 ON w.user_id = u2.id
          WHERE u2.role = 'player' AND (u2.is_bot IS NULL OR u2.is_bot = false)
        ), 0) as total_bonus_balance
      FROM users
      WHERE role = 'player'
        AND (is_bot IS NULL OR is_bot = false)
        AND full_name NOT LIKE 'Synthetic%'
    `);

    const r = statsRes.rows[0] || {};
    const totalPlayers = parseInt(r.total_players || '0', 10);
    const activePlayers = parseInt(r.active_players || '0', 10);
    const suspendedPlayers = parseInt(r.suspended_players || '0', 10);
    const reviewPlayers = parseInt(r.review_players || '0', 10);
    const onlineNow = parseInt(r.online_now || '0', 10);
    const totalWalletBalance = parseFloat(r.total_wallet_balance || '0');
    const totalBonusBalance = parseFloat(r.total_bonus_balance || '0');

    return res.json({
      success: true,
      stats: {
        totalPlayers,
        activePlayers,
        suspendedPlayers,
        reviewPlayers,
        needsAttentionCount: suspendedPlayers + reviewPlayers,
        onlineNow,
        totalWalletBalance,
        totalBonusBalance
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Players Stats Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve player stats' });
  }
});

/**
 * 2. GET /api/admin/players/export-csv
 * Stream Clean Filtered CSV Export
 */
adminPlayersRouter.get('/export-csv', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : 'All';
    const source = typeof req.query.source === 'string' ? req.query.source.trim() : 'All';

    const conditions: string[] = [
      "u.role = 'player'",
      "(u.is_bot IS NULL OR u.is_bot = false)",
      "u.full_name NOT LIKE 'Synthetic%'"
    ];
    const params: any[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(
        u.full_name ILIKE $${idx} OR
        u.phone ILIKE $${idx} OR
        u.telegram_username ILIKE $${idx} OR
        CAST(u.telegram_id AS TEXT) ILIKE $${idx} OR
        CAST(u.id AS TEXT) ILIKE $${idx}
      )`);
    }

    if (status && status !== 'All') {
      if (status.toLowerCase() === 'active') conditions.push("(u.status = 'active' OR u.status IS NULL)");
      else if (status.toLowerCase() === 'suspended') conditions.push("u.status IN ('suspended', 'banned')");
      else if (status.toLowerCase().includes('review')) conditions.push("u.status IN ('under_review', 'review')");
    }

    if (source && source !== 'All') {
      if (source.toLowerCase() === 'referral') conditions.push("u.referred_by IS NOT NULL");
      else if (source.toLowerCase() === 'direct') conditions.push("u.referred_by IS NULL");
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const exportQuery = `
      SELECT
        u.id,
        u.full_name as name,
        COALESCE(u.phone, '') as phone,
        COALESCE(u.telegram_username, '') as telegram_username,
        COALESCE(u.status, 'active') as status,
        COALESCE(w.balance, 0.00) as wallet,
        COALESCE(w.bonus, 0.00) as bonus,
        u.created_at as joined_at,
        (
          COALESCE((SELECT COUNT(*) FROM game_tickets WHERE user_id = u.id), 0) +
          COALESCE((SELECT COUNT(*) FROM keno_tickets WHERE user_id = u.id), 0)
        ) as games_count
      FROM users u
      LEFT JOIN wallets w ON u.id = w.user_id
      ${whereClause}
      ORDER BY u.created_at DESC
      LIMIT 1000
    `;

    const exportRes = await query(exportQuery, params);

    const csvRows: string[] = [
      'Player ID,Full Name,Phone Number,Telegram Handle,Status,Wallet (ETB),Bonus (ETB),Games Played,Joined Date'
    ];

    exportRes.rows.forEach(r => {
      csvRows.push([
        `"${r.id}"`,
        `"${String(r.name || 'Player').replace(/"/g, '""')}"`,
        `"${String(r.phone || '').replace(/"/g, '""')}"`,
        `"${r.telegram_username ? '@' + String(r.telegram_username).replace(/"/g, '""') : ''}"`,
        `"${r.status}"`,
        r.wallet,
        r.bonus,
        r.games_count,
        `"${new Date(r.joined_at).toISOString().split('T')[0]}"`
      ].join(','));
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="lomi_players_${Date.now()}.csv"`);
    return res.send(csvRows.join('\n'));
  } catch (error: any) {
    console.error('❌ [Admin Export CSV Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to export players CSV' });
  }
});

/**
 * 3. GET /api/admin/players
 * Filtered, Searchable & Paginated Players Directory Table
 */
adminPlayersRouter.get('/', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 8, 1), 50);
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : 'All';
    const source = typeof req.query.source === 'string' ? req.query.source.trim() : 'All';
    const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'new';

    const conditions: string[] = [
      "u.role = 'player'",
      "(u.is_bot IS NULL OR u.is_bot = false)",
      "u.full_name NOT LIKE 'Synthetic%'"
    ];
    const params: any[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(
        u.full_name ILIKE $${idx} OR
        u.phone ILIKE $${idx} OR
        u.telegram_username ILIKE $${idx} OR
        CAST(u.telegram_id AS TEXT) ILIKE $${idx} OR
        CAST(u.id AS TEXT) ILIKE $${idx}
      )`);
    }

    if (status && status !== 'All') {
      if (status.toLowerCase() === 'active') {
        conditions.push("(u.status = 'active' OR u.status IS NULL)");
      } else if (status.toLowerCase() === 'suspended') {
        conditions.push("u.status IN ('suspended', 'banned')");
      } else if (status.toLowerCase().includes('review')) {
        conditions.push("u.status IN ('under_review', 'review')");
      }
    }

    if (source && source !== 'All') {
      if (source.toLowerCase() === 'referral') {
        conditions.push("u.referred_by IS NOT NULL");
      } else if (source.toLowerCase() === 'direct') {
        conditions.push("u.referred_by IS NULL");
      }
    }

    let orderClause = 'u.created_at DESC';
    if (sort === 'bal') {
      orderClause = 'COALESCE(w.balance, 0) DESC, u.created_at DESC';
    } else if (sort === 'act') {
      orderClause = '"gamesCount" DESC, u.created_at DESC';
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countQuery = `
      SELECT COUNT(*) as filtered_count
      FROM users u
      LEFT JOIN wallets w ON u.id = w.user_id
      ${whereClause}
    `;
    const countRes = await query(countQuery, params);
    const totalCount = parseInt(countRes.rows[0]?.filtered_count || '0', 10);

    const playersQuery = `
      SELECT
        u.id,
        u.full_name as name,
        u.phone as phone,
        u.telegram_username,
        u.telegram_id,
        COALESCE(u.status, 'active') as status,
        COALESCE(w.balance, 0.00) as wallet,
        COALESCE(w.bonus, 0.00) as bonus,
        u.created_at as joined_at,
        COALESCE(u.last_login_at, u.created_at) as last_active_at,
        (
          COALESCE((SELECT COUNT(*) FROM game_tickets WHERE user_id = u.id), 0) +
          COALESCE((SELECT COUNT(*) FROM keno_tickets WHERE user_id = u.id), 0)
        ) as "gamesCount",
        COALESCE((SELECT COUNT(*) FROM game_tickets WHERE user_id = u.id), 0) as "bingoGamesCount",
        COALESCE((SELECT COUNT(*) FROM keno_tickets WHERE user_id = u.id), 0) as "kenoGamesCount",
        CASE
          WHEN u.referred_by IS NOT NULL THEN 'Referral'
          ELSE 'Direct'
        END as source
      FROM users u
      LEFT JOIN wallets w ON u.id = w.user_id
      ${whereClause}
      ORDER BY ${orderClause}
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const playersRes = await query(playersQuery, [...params, limit, offset]);

    const formatted = playersRes.rows.map((p, i) => {
      const codeNum = 1001 + offset + i;
      const statusNormalized =
        p.status === 'suspended' || p.status === 'banned'
          ? 'Suspended'
          : p.status === 'under_review' || p.status === 'review'
            ? 'Under review'
            : 'Active';

      return {
        id: p.id,
        playerCode: `P-${codeNum}`,
        name: p.name,
        phone: p.phone,
        telegramUsername: p.telegram_username,
        telegramId: p.telegram_id ? String(p.telegram_id) : null,
        status: statusNormalized,
        wallet: parseFloat(p.wallet || '0'),
        bonus: parseFloat(p.bonus || '0'),
        games: parseInt(p.gamesCount || '0', 10),
        bingoGames: parseInt(p.bingoGamesCount || '0', 10),
        kenoGames: parseInt(p.kenoGamesCount || '0', 10),
        source: p.source,
        joinedAt: new Date(p.joined_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
        lastActive: formatRelativeTime(p.last_active_at)
      };
    });

    return res.json({
      success: true,
      players: formatted,
      totalCount,
      page,
      limit,
      totalPages: Math.ceil(totalCount / limit) || 1
    });
  } catch (error: any) {
    console.error('❌ [Admin Players Directory Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve players' });
  }
});

/**
 * 4. GET /api/admin/players/:id/details
 * Deep-Dive Dossier (Overview, Transactions, Games [Bingo + Keno], Notes, Audit Logs)
 */
adminPlayersRouter.get('/:id/details', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!isValidUuid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid player UUID' });
    }

    const userRes = await query(`
      SELECT
        u.id,
        u.full_name as name,
        u.phone as phone,
        u.telegram_username,
        u.telegram_id,
        COALESCE(u.status, 'active') as status,
        u.suspend_reason,
        COALESCE(w.balance, 0.00) as wallet,
        COALESCE(w.bonus, 0.00) as bonus,
        u.created_at as joined_at,
        COALESCE(u.last_login_at, u.created_at) as last_active_at,
        u.referral_code,
        CASE
          WHEN u.referred_by IS NOT NULL THEN 'Referral'
          ELSE 'Direct'
        END as source,
        ref_u.full_name as referred_by_name
      FROM users u
      LEFT JOIN wallets w ON u.id = w.user_id
      LEFT JOIN users ref_u ON u.referred_by = ref_u.id
      WHERE u.id = $1
    `, [id]);

    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Player not found' });
    }
    const user = userRes.rows[0];

    const [
      depRes,
      wdRes,
      stakeRes,
      bingoWinRes,
      kenoStatsRes,
      notesRes,
      logsRes,
      txsRes,
      gamesRes,
      kenoGamesRes,
      refCountRes
    ] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(amount), 0) as total_dep FROM deposit_requests WHERE user_id = $1 AND status = 'approved'`,
        [id]
      ),
      query(
        `SELECT COALESCE(SUM(amount), 0) as total_wd FROM withdrawal_requests WHERE user_id = $1 AND status = 'approved'`,
        [id]
      ),
      query(`
        SELECT
          COALESCE(SUM(bet_amount), 0) as total_stk,
          COUNT(*) as games_count,
          COUNT(*) FILTER (WHERE status = 'won') as bingo_ticket_wins
        FROM game_tickets
        WHERE user_id = $1
      `, [id]),
      query(`
        SELECT COALESCE(SUM(amount), 0) as total_won, COUNT(*) as wins_count
        FROM wallet_transactions
        WHERE user_id = $1 AND type = 'win' AND COALESCE(reference_code, '') NOT LIKE 'KENO_WIN_%'
      `, [id]),
      query(`
        SELECT
          COALESCE(SUM(bet_amount), 0) as keno_stk,
          COALESCE(SUM(payout_amount), 0) as keno_won,
          COUNT(*) as keno_count,
          COUNT(*) FILTER (WHERE status = 'won') as keno_wins
        FROM keno_tickets
        WHERE user_id = $1
      `, [id]),
      query(`
        SELECT id, note, created_by, created_at
        FROM player_notes
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT 20
      `, [id]),
      query(`
        SELECT id, action, details, performed_by, created_at
        FROM player_audit_logs
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT 30
      `, [id]),
      query(`
        SELECT
          created_at,
          type,
          CASE WHEN type = 'bonus' THEN 'Bonus' ELSE 'Withdrawable' END as wallet,
          amount,
          status
        FROM wallet_transactions
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT 15
      `, [id]),
      query(`
        SELECT
          gt.id,
          gt.created_at,
          COALESCE(gr.room_id, 'room-10') as room_id,
          gt.bet_amount as stake,
          gt.cartela_id,
          gt.status
        FROM game_tickets gt
        LEFT JOIN game_rounds gr ON gt.round_id = gr.id
        WHERE gt.user_id = $1
        ORDER BY gt.created_at DESC
        LIMIT 15
      `, [id]),
      query(`
        SELECT
          id,
          created_at,
          round_number,
          selected_numbers,
          spot_count,
          bet_amount,
          is_bonus,
          hit_count,
          multiplier,
          payout_amount,
          status
        FROM keno_tickets
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT 15
      `, [id]),
      query(`SELECT COUNT(*) as refs FROM referrals WHERE referrer_id = $1`, [id])
    ]);

    const totalDep = parseFloat(depRes.rows[0]?.total_dep || '0');
    const totalWd = parseFloat(wdRes.rows[0]?.total_wd || '0');

    const bingoTotalStk = parseFloat(stakeRes.rows[0]?.total_stk || '0');
    const bingoTotalWon = parseFloat(bingoWinRes.rows[0]?.total_won || '0');
    const bingoGamesCount = parseInt(stakeRes.rows[0]?.games_count || '0', 10);
    const bingoWinsCount = Math.max(
      parseInt(bingoWinRes.rows[0]?.wins_count || '0', 10),
      parseInt(stakeRes.rows[0]?.bingo_ticket_wins || '0', 10)
    );

    const kenoTotalStk = parseFloat(kenoStatsRes.rows[0]?.keno_stk || '0');
    const kenoTotalWon = parseFloat(kenoStatsRes.rows[0]?.keno_won || '0');
    const kenoGamesCount = parseInt(kenoStatsRes.rows[0]?.keno_count || '0', 10);
    const kenoWinsCount = parseInt(kenoStatsRes.rows[0]?.keno_wins || '0', 10);

    const totalStk = Number((bingoTotalStk + kenoTotalStk).toFixed(2));
    const totalWon = Number((bingoTotalWon + kenoTotalWon).toFixed(2));
    const gamesCount = bingoGamesCount + kenoGamesCount;
    const winsCount = bingoWinsCount + kenoWinsCount;
    const netResult = Number((totalWon - totalStk).toFixed(2));
    const refCount = parseInt(refCountRes.rows[0]?.refs || '0', 10);

    const formattedTxs = txsRes.rows.map(tx => {
      const d = new Date(tx.created_at);
      const amt = parseFloat(tx.amount || '0');
      const isPositive = ['deposit', 'win', 'bonus'].includes(tx.type) ? amt >= 0 : amt > 0;
      return [
        d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        tx.type.charAt(0).toUpperCase() + tx.type.slice(1).replace(/_/g, ' '),
        tx.wallet,
        `${isPositive ? '+' : '-'}${Math.abs(amt).toFixed(2)}`,
        tx.status ? (tx.status.charAt(0).toUpperCase() + tx.status.slice(1)) : 'Completed'
      ];
    });

    const formattedGames = gamesRes.rows.map(g => {
      const d = new Date(g.created_at);
      const roomLabel = String(g.room_id || 'room-10').replace('room-', 'Room ');
      return [
        d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        roomLabel,
        `ETB ${parseFloat(g.stake || '0').toFixed(0)}`,
        `Cartela #${g.cartela_id}`,
        g.status === 'won' ? 'Won' : 'Lost'
      ];
    });

    const unifiedGameHistory = [
      ...gamesRes.rows.map(g => {
        const d = new Date(g.created_at);
        const roomLabel = String(g.room_id || 'room-10').replace('room-', 'Room ');
        return {
          id: `bingo-${g.id}`,
          gameType: 'Bingo' as const,
          date: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
          createdAtMs: d.getTime(),
          roomOrRound: roomLabel,
          stake: parseFloat(g.stake || '0'),
          entryDetail: `Cartela #${g.cartela_id}`,
          resultLabel: g.status === 'won' ? 'Won' : 'Lost',
          payoutAmount: 0,
          status: g.status === 'won' ? 'won' : 'lost',
          isBonus: false
        };
      }),
      ...kenoGamesRes.rows.map(k => {
        const d = new Date(k.created_at);
        const payout = parseFloat(k.payout_amount || '0');
        const mult = parseFloat(k.multiplier || '0');
        const spots = parseInt(k.spot_count || '0', 10);
        const hits = parseInt(k.hit_count || '0', 10);
        const statusStr = k.status === 'won' ? 'Won' : (k.status === 'active' ? 'Live' : 'Lost');
        return {
          id: `keno-${k.id}`,
          gameType: 'Keno' as const,
          date: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
          createdAtMs: d.getTime(),
          roomOrRound: `Round #${k.round_number}`,
          stake: parseFloat(k.bet_amount || '0'),
          entryDetail: `${spots} picks · ${hits} hits${mult > 0 ? ` (${mult}x)` : ''}`,
          resultLabel: k.status === 'won' ? `Won +${payout.toFixed(0)}` : statusStr,
          payoutAmount: payout,
          status: k.status,
          isBonus: Boolean(k.is_bonus)
        };
      })
    ]
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 20);

    const formattedLogs = logsRes.rows.map(l => {
      const d = new Date(l.created_at);
      const dateStr =
        d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) +
        ' ' +
        ('0' + d.getHours()).slice(-2) +
        ':' +
        ('0' + d.getMinutes()).slice(-2);
      return {
        id: l.id,
        t: dateStr,
        a: l.action,
        d: l.details || ''
      };
    });

    const statusNormalized =
      user.status === 'suspended' || user.status === 'banned'
        ? 'Suspended'
        : user.status === 'under_review' || user.status === 'review'
          ? 'Under review'
          : 'Active';

    return res.json({
      success: true,
      player: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        telegramUsername: user.telegram_username,
        telegramId: user.telegram_id ? String(user.telegram_id) : null,
        status: statusNormalized,
        suspendReason: user.suspend_reason || null,
        city: 'Addis Ababa',
        source: user.source,
        referredBy: user.referred_by_name || '-',
        referralCode: user.referral_code || ('LOMI-' + String(user.phone || user.id).slice(-4).toUpperCase()),
        referralCount: refCount,
        joinedAt: new Date(user.joined_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
        lastActive: formatRelativeTime(user.last_active_at),
        kycStatus: 'Verified',
        wallet: parseFloat(user.wallet || '0'),
        bonus: parseFloat(user.bonus || '0'),
        totalDeposits: totalDep,
        totalWithdrawals: totalWd,
        totalStaked: totalStk,
        totalWon: totalWon,
        netResult,
        gamesCount,
        winsCount,
        bingoStats: {
          gamesCount: bingoGamesCount,
          winsCount: bingoWinsCount,
          totalStaked: bingoTotalStk,
          totalWon: bingoTotalWon,
          netResult: Number((bingoTotalWon - bingoTotalStk).toFixed(2))
        },
        kenoStats: {
          gamesCount: kenoGamesCount,
          winsCount: kenoWinsCount,
          totalStaked: kenoTotalStk,
          totalWon: kenoTotalWon,
          netResult: Number((kenoTotalWon - kenoTotalStk).toFixed(2))
        },
        notes: notesRes.rows.map(n => ({
          id: n.id,
          note: n.note,
          createdBy: n.created_by,
          createdAt: new Date(n.created_at).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit'
          })
        })),
        txs: formattedTxs,
        gms: formattedGames,
        gameHistory: unifiedGameHistory,
        logs: formattedLogs
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Player Details Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve player dossier' });
  }
});

/**
 * 5. POST /api/admin/players/:id/status
 * Suspend, Put Under Review, or Activate Player with Audit Log + Real-time Socket Lock
 */
adminPlayersRouter.post('/:id/status', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!isValidUuid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid player UUID' });
    }

    const { status, reason, note, notify } = req.body;
    const newStatus =
      status === 'suspended' ? 'suspended' : status === 'under_review' ? 'under_review' : 'active';

    const userRes = await query(`SELECT id, full_name, phone, telegram_id FROM users WHERE id = $1`, [id]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Player not found' });
    }
    const u = userRes.rows[0];
    const strId = String(u.id);
    const tgId = u.telegram_id ? String(u.telegram_id) : null;
    const phone = u.phone ? String(u.phone) : null;

    if (newStatus === 'suspended') {
      const suspendReason = String(reason || 'Suspicious activity or terms violation').trim();
      await query(
        `UPDATE users SET status = 'suspended', suspend_reason = $1, suspended_at = NOW() WHERE id = $2`,
        [suspendReason, id]
      );
      markUserSuspended(strId, suspendReason, tgId, phone);

      const suspendPayload = {
        userId: strId,
        telegramId: tgId,
        phone,
        reason: suspendReason
      };
      emitToPlayerTargets(strId, tgId, phone, 'user_account_suspended', suspendPayload);
      io.emit(`user_${strId}_suspended`, { suspended: true, reason: suspendReason });
      if (tgId) io.emit(`user_${tgId}_suspended`, { suspended: true, reason: suspendReason });
      if (phone) io.emit(`user_${phone}_suspended`, { suspended: true, reason: suspendReason });
      io.emit('user_account_status_changed', {
        userId: strId,
        telegramId: tgId,
        phone,
        status: 'suspended',
        reason: suspendReason
      });
    } else if (newStatus === 'under_review') {
      await query(
        `UPDATE users SET status = 'under_review', suspend_reason = $1, suspended_at = NULL WHERE id = $2`,
        [reason ? String(reason).trim() : null, id]
      );
      markUserActive(strId, tgId, phone);
      emitToPlayerTargets(strId, tgId, phone, 'user_account_activated', {
        userId: strId,
        telegramId: tgId,
        phone,
        status: 'under_review'
      });
      io.emit('user_account_status_changed', { userId: strId, telegramId: tgId, phone, status: 'under_review' });
    } else {
      await query(
        `UPDATE users SET status = 'active', suspend_reason = NULL, suspended_at = NULL WHERE id = $1`,
        [id]
      );
      markUserActive(strId, tgId, phone);

      const activatePayload = {
        userId: strId,
        telegramId: tgId,
        phone,
        message: 'Your account has been reactivated.'
      };
      emitToPlayerTargets(strId, tgId, phone, 'user_account_activated', activatePayload);
      io.emit(`user_${strId}_suspended`, { suspended: false });
      if (tgId) io.emit(`user_${tgId}_suspended`, { suspended: false });
      if (phone) io.emit(`user_${phone}_suspended`, { suspended: false });
      io.emit('user_account_status_changed', { userId: strId, telegramId: tgId, phone, status: 'active' });
    }

    const action =
      newStatus === 'suspended' ? 'Suspended' : newStatus === 'under_review' ? 'Under review' : 'Activated';
    const detailParts: string[] = [];
    if (reason) detailParts.push(String(reason).trim());
    if (note && String(note).trim()) detailParts.push(String(note).trim());
    if (notify) detailParts.push('(player notified via bot)');
    const details = detailParts.length > 0 ? detailParts.join(': ') : `Account ${newStatus} by admin`;

    await query(
      `INSERT INTO player_audit_logs (user_id, action, details, performed_by)
       VALUES ($1, $2, $3, $4)`,
      [id, action, details, req.user?.fullName || 'Admin']
    );

    if (notify && tgId && (newStatus === 'suspended' || newStatus === 'active')) {
      const reasonSafe = escapeHtml(String(reason || 'Account review'));
      const msg =
        newStatus === 'suspended'
          ? `⚠️ <b>Your Lomi Bingo account has been suspended</b>\n\n<b>Reason:</b> ${reasonSafe}\n\nSuspending blocks play, deposits, and withdrawals. If you believe this was done in error, please contact official support.\n\n<i>Action recorded in compliance ledger.</i>`
          : `✅ <b>Your Lomi Bingo account has been reactivated</b>\n\nYou may now resume playing, deposits, and withdrawals! Welcome back.`;
      try {
        await telegramBotService.sendMessage(tgId, msg);
      } catch (tgErr) {
        console.warn('Telegram status notify notice:', tgErr);
      }
    }

    const statusLabel =
      newStatus === 'suspended' ? 'Suspended' : newStatus === 'under_review' ? 'Under review' : 'Active';

    return res.json({
      success: true,
      message: `Player ${u.full_name} has been updated (${statusLabel})!`,
      status: statusLabel
    });
  } catch (error: any) {
    console.error('❌ [Admin Player Status Update Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to update player status' });
  }
});

/**
 * 6. POST /api/admin/players/:id/adjust-balance
 * ACID Credit or Debit Player Withdrawable or Bonus Wallet
 */
adminPlayersRouter.post('/:id/adjust-balance', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!isValidUuid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid player UUID' });
    }

    const { wallet = 'wal', type = 'Credit', amount, reason = 'Correction', note } = req.body;
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      return res.status(400).json({ success: false, error: 'A positive amount is required' });
    }
    if (!note || !String(note).trim()) {
      return res.status(400).json({ success: false, error: 'An explanatory note is required for all balance adjustments' });
    }

    const isBonus = wallet === 'bon';
    const isCredit = type === 'Credit';
    const delta = isCredit ? Number(numAmount.toFixed(2)) : -Number(numAmount.toFixed(2));
    const wlLabel = isBonus ? 'Bonus' : 'Withdrawable';
    const cleanNote = String(note).trim();
    const cleanReason = String(reason || 'Correction').trim();

    const txOutcome = await withTransaction(async (client) => {
      const walRes = await client.query(
        `SELECT balance, bonus FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [id]
      );
      if (walRes.rows.length === 0) {
        throw Object.assign(new Error('Player wallet not found'), { status: 404 });
      }
      const currentWal = parseFloat(walRes.rows[0].balance || '0');
      const currentBon = parseFloat(walRes.rows[0].bonus || '0');

      if (!isCredit) {
        if (isBonus && numAmount > currentBon) {
          throw Object.assign(new Error('Debit amount exceeds bonus wallet balance'), { status: 400 });
        }
        if (!isBonus && numAmount > currentWal) {
          throw Object.assign(new Error('Debit amount exceeds withdrawable wallet balance'), { status: 400 });
        }
      }

      let newBal = currentWal;
      let newBon = currentBon;

      if (isBonus) {
        newBon = Math.max(0, Number((currentBon + delta).toFixed(2)));
        await client.query(`UPDATE wallets SET bonus = $1, updated_at = NOW() WHERE user_id = $2`, [newBon, id]);
      } else {
        newBal = Math.max(0, Number((currentWal + delta).toFixed(2)));
        await client.query(`UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2`, [newBal, id]);
      }

      const refCode = `ADJ-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      await client.query(
        `INSERT INTO wallet_transactions
           (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
         VALUES
           ($1, 'admin_adjustment', $2, $3, $4, 'completed', 'admin_adjustment', $5)`,
        [
          id,
          delta,
          isBonus ? newBon : newBal,
          refCode,
          `Manual admin ${isCredit ? 'credit' : 'debit'} (${wlLabel}): ${cleanReason}. ${cleanNote}`
        ]
      );

      await client.query(
        `INSERT INTO player_audit_logs (user_id, action, details, performed_by)
         VALUES ($1, $2, $3, $4)`,
        [
          id,
          'Balance adjusted',
          `${isCredit ? 'Credit' : 'Debit'} ${numAmount.toFixed(2)} ETB (${wlLabel}): ${cleanReason}. ${cleanNote}`,
          req.user?.fullName || 'Admin'
        ]
      );

      const userRow = await client.query(`SELECT telegram_id, phone, full_name FROM users WHERE id = $1`, [id]);
      return {
        newBal,
        newBon,
        tgId: userRow.rows[0]?.telegram_id ? String(userRow.rows[0].telegram_id) : null,
        phone: userRow.rows[0]?.phone ? String(userRow.rows[0].phone) : null,
        playerName: userRow.rows[0]?.full_name || 'Player'
      };
    });

    const strId = String(id);
    const { newBal, newBon, tgId, phone, playerName } = txOutcome;

    const balancePayload = {
      userId: strId,
      telegramId: tgId,
      balance: newBal,
      bonus: newBon,
      newBalance: newBal,
      delta,
      reason: cleanReason,
      type: 'admin_adjustment'
    };

    emitToPlayerTargets(strId, tgId, phone, 'user_balance_updated', balancePayload);
    io.emit(`user_${strId}_balance`, balancePayload);
    if (tgId) io.emit(`user_${tgId}_balance`, balancePayload);

    if (tgId) {
      try {
        const actionIcon = isCredit ? '➕' : '➖';
        const actionLabel = isCredit ? 'Credit (ተቀማጭ)' : 'Debit (ተቀናሽ)';
        const safeName = escapeHtml(playerName);
        const safeReason = escapeHtml(cleanReason);
        const updatedStr = (isBonus ? newBon : newBal).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
        const msg =
          `💰 <b>Lomi Bingo Wallet Update</b>\n\n` +
          `Hello <b>${safeName}</b>, your account balance has been updated by administration:\n` +
          `• <b>Action:</b> ${actionLabel} ${actionIcon}\n` +
          `• <b>Amount:</b> ${numAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB\n` +
          `• <b>Wallet:</b> ${wlLabel} Wallet\n` +
          `• <b>Reason:</b> ${safeReason}\n` +
          `• <b>Updated Balance:</b> ${updatedStr} ETB\n\n` +
          `<i>Thank you for playing Lomi Bingo!</i>`;
        await telegramBotService.sendMessage(tgId, msg);
      } catch (tgErr) {
        console.warn('Telegram balance adjust notify notice:', tgErr);
      }
    }

    return res.json({
      success: true,
      message: `Successfully adjusted balance by ${isCredit ? '+' : '-'}${numAmount.toFixed(2)} ETB!`,
      wallet: newBal,
      bonus: newBon
    });
  } catch (error: any) {
    if (error?.status) {
      return res.status(error.status).json({ success: false, error: error.message });
    }
    console.error('❌ [Admin Balance Adjustment Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to adjust balance' });
  }
});

/**
 * 7. POST /api/admin/players/:id/notes
 * Add Persistent Internal Note
 */
adminPlayersRouter.post('/:id/notes', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!isValidUuid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid player UUID' });
    }

    const { note } = req.body;
    if (!note || !String(note).trim()) {
      return res.status(400).json({ success: false, error: 'Note text cannot be empty' });
    }

    const cleanNote = String(note).trim();
    const author = req.user?.fullName || 'Admin';

    const insertRes = await query(
      `INSERT INTO player_notes (user_id, note, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, note, created_by, created_at`,
      [id, cleanNote, author]
    );

    const newNote = insertRes.rows[0];

    await query(
      `INSERT INTO player_audit_logs (user_id, action, details, performed_by)
       VALUES ($1, 'Note added', $2, $3)`,
      [id, cleanNote, author]
    );

    return res.json({
      success: true,
      message: 'Note added successfully',
      note: {
        id: newNote.id,
        note: newNote.note,
        createdBy: newNote.created_by,
        createdAt: new Date(newNote.created_at).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit'
        })
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Add Note Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to add internal note' });
  }
});

/**
 * 8. POST /api/admin/players/:id/message
 * Send Direct Telegram Bot Message to Player
 */
adminPlayersRouter.post('/:id/message', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!isValidUuid(id)) {
      return res.status(400).json({ success: false, error: 'Invalid player UUID' });
    }

    const { message } = req.body;
    if (!message || !String(message).trim()) {
      return res.status(400).json({ success: false, error: 'Message content cannot be empty' });
    }

    const userRes = await query(`SELECT telegram_id, full_name FROM users WHERE id = $1`, [id]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Player not found' });
    }
    const user = userRes.rows[0];

    if (!user.telegram_id) {
      return res.status(400).json({ success: false, error: 'This player does not have an attached Telegram account' });
    }

    const safeContent = escapeHtml(String(message).trim());
    const botUsername = (process.env.TELEGRAM_BOT_USERNAME || 'LomiBingobot').replace(/^@/, '');
    const formattedMsg = `📩 <b>Official Notice from Lomi Bingo Administration</b>\n\n${safeContent}\n\n<i>This is a direct message sent via @${botUsername}. For help, contact support.</i>`;

    const sendResult = await telegramBotService.sendMessage(String(user.telegram_id), formattedMsg);
    if (sendResult && sendResult.ok === false) {
      return res.status(502).json({
        success: false,
        error: sendResult.description || 'Telegram API rejected direct message delivery'
      });
    }

    await query(
      `INSERT INTO player_audit_logs (user_id, action, details, performed_by)
       VALUES ($1, 'Message sent', $2, $3)`,
      [id, `Telegram message dispatched: "${String(message).trim().slice(0, 60)}"`, req.user?.fullName || 'Admin']
    );

    return res.json({
      success: true,
      message: `Message dispatched successfully to ${user.full_name} via Telegram!`
    });
  } catch (error: any) {
    console.error('❌ [Admin Send Player Message Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to dispatch Telegram message' });
  }
});
