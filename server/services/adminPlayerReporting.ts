// Read-only reporting functions; no database, route, engine or bot-service imports.
export type PlayerGame = 'Bingo' | 'Keno' | 'Aviator';
export type GameFilter = 'all' | PlayerGame;
export type ReportQuery = (sql: string, params?: any[]) => Promise<{ rows: any[] }>;
export const PLAYER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const games: PlayerGame[] = ['Bingo', 'Keno', 'Aviator'];
export const ACCEPTED_TICKETS = "('active','won','lost')";
export const ACCEPTED_AVIATOR = "('active','cashed_out','lost')";
export class InvalidHistoryRequest extends Error {}
interface HistoryCursor { v: 1; userId: string; filter: GameFilter; at: string; game: PlayerGame; id: string }
export interface HistoryOptions { filter: GameFilter; limit: number; cursor: HistoryCursor | null }
export function parseHistoryOptions(userId: string, input: Record<string, unknown>): HistoryOptions {
  if (!PLAYER_UUID.test(userId)) throw new InvalidHistoryRequest('Invalid player UUID');
  const filter = input.gameType ?? 'all';
  if (typeof filter !== 'string' || !['all', ...games].includes(filter)) throw new InvalidHistoryRequest('Invalid game filter');
  const rawLimit = input.limit ?? '20';
  if (typeof rawLimit !== 'string' || !/^\d{1,2}$/.test(rawLimit) || Number(rawLimit)<1 || Number(rawLimit)>50) {
    throw new InvalidHistoryRequest('Limit must be an integer from 1 to 50');
  }
  let cursor: HistoryCursor | null = null;
  if (input.cursor !== undefined) {
    const raw = input.cursor;
    try {
      if (typeof raw !== 'string' || raw.length>1024 || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error();
      const decoded = JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
      if (decoded.v!==1 || decoded.userId!==userId || decoded.filter!==filter
        || !games.includes(decoded.game) || (filter!=='all' && decoded.game!==filter)
        || typeof decoded.id!=='string' || !PLAYER_UUID.test(decoded.id)
        || typeof decoded.at!=='string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/.test(decoded.at)
        || !Number.isFinite(Date.parse(decoded.at))
        || new Date(decoded.at).toISOString().slice(0,19)!==decoded.at.slice(0,19)) throw new Error();
      cursor=decoded;
    } catch { throw new InvalidHistoryRequest('Invalid history cursor'); }
  }
  return {filter:filter as GameFilter,limit:Number(rawLimit),cursor};
}

export const PLAYER_GAME_STATS_SQL = `WITH entries AS (
  SELECT 'Bingo' AS game,COUNT(*) AS history_count,
    COUNT(*) FILTER (WHERE status IN ${ACCEPTED_TICKETS}) AS games_count,
    COUNT(*) FILTER (WHERE status='won') AS wins_count,
    COALESCE(SUM(bet_amount) FILTER (WHERE status IN ${ACCEPTED_TICKETS}),0) AS stakes
  FROM game_tickets WHERE user_id=$1
  UNION ALL SELECT 'Keno',COUNT(*),COUNT(*) FILTER (WHERE status IN ${ACCEPTED_TICKETS}),
    COUNT(*) FILTER (WHERE status='won'),COALESCE(SUM(bet_amount) FILTER (WHERE status IN ${ACCEPTED_TICKETS}),0)
  FROM keno_tickets WHERE user_id=$1
  UNION ALL SELECT 'Aviator',COUNT(*),COUNT(*) FILTER (WHERE status IN ${ACCEPTED_AVIATOR}),
    COUNT(*) FILTER (WHERE status='cashed_out' AND payout_amount>0),
    COALESCE(SUM(bet_amount) FILTER (WHERE status IN ${ACCEPTED_AVIATOR}),0)
  FROM aviator_bets WHERE user_id=$1
), credits AS (
  SELECT CASE WHEN starts_with(reference_code,'WIN-ARENA-') THEN 'Bingo'
    WHEN starts_with(reference_code,'KENO_WIN_') THEN 'Keno'
    WHEN starts_with(reference_code,'AVIATOR_WIN_') THEN 'Aviator' ELSE 'Unclassified' END AS game,
    COUNT(*) AS credit_count,COALESCE(SUM(amount),0) AS won
  FROM wallet_transactions WHERE user_id=$1 AND type='win' AND status='completed' GROUP BY 1
) SELECT COALESCE(e.game,c.game) AS game,COALESCE(e.history_count,0)::text AS history_count,
  COALESCE(e.games_count,0)::text AS games_count,COALESCE(e.wins_count,0)::text AS wins_count,
  COALESCE(e.stakes,0)::text AS stakes,COALESCE(c.credit_count,0)::text AS credit_count,
  COALESCE(c.won,0)::text AS won,(COALESCE(c.won,0)-COALESCE(e.stakes,0))::text AS net
  FROM entries e FULL OUTER JOIN credits c ON c.game=e.game`;

export async function getPlayerGameStats(query: ReportQuery,userId:string) {
  const rows=(await query(PLAYER_GAME_STATS_SQL,[userId])).rows;
  const breakdown=(game:string)=>{
    const r=rows.find(row=>row.game===game);
    if(!r && game!=='Unclassified')throw new Error('Incomplete game statistics');
    return {gamesCount:Number(r?.games_count||0),historyCount:Number(r?.history_count||0),
      winsCount:Number(r?.wins_count||0),winCreditsCount:Number(r?.credit_count||0),
      totalStaked:Number(r?.stakes||0),totalWon:Number(r?.won||0),netResult:Number(r?.net||0)};
  };
  const bingoStats=breakdown('Bingo'),kenoStats=breakdown('Keno'),aviatorStats=breakdown('Aviator');
  const unclassified=breakdown('Unclassified');
  const all=[bingoStats,kenoStats,aviatorStats];
  const totalStaked=Number(all.reduce((n,r)=>n+r.totalStaked,0).toFixed(2));
  const totalWon=Number((all.reduce((n,r)=>n+r.totalWon,0)+unclassified.totalWon).toFixed(2));
  return {bingoStats,kenoStats,aviatorStats,totalStaked,totalWon,netResult:Number((totalWon-totalStaked).toFixed(2)),
    gamesCount:all.reduce((n,r)=>n+r.gamesCount,0),winsCount:all.reduce((n,r)=>n+r.winsCount,0),
    unclassifiedWinAmount:unclassified.totalWon,unclassifiedWinCreditsCount:unclassified.winCreditsCount};
}

// Only explicit safe columns; no seeds or account payment information.
export function historySource(filter: GameFilter): string {
  const branches: Record<PlayerGame,string>={
    Bingo:`SELECT 'Bingo'::text AS game,gt.id AS source_id,gt.created_at,gt.bet_amount AS stake,gt.status,
      gr.room_id,NULL::bigint AS round_number,gt.cartela_id,NULL::int AS slot_index,
      NULL::numeric AS multiplier,NULL::numeric AS payout,NULL::boolean AS is_bonus,
      NULL::numeric AS real_deducted,NULL::numeric AS bonus_deducted,NULL::timestamptz AS cashed_out_at,
      NULL::int AS spots,NULL::int AS hits FROM game_tickets gt LEFT JOIN game_rounds gr ON gr.id=gt.round_id WHERE gt.user_id=$1`,
    Keno:`SELECT 'Keno'::text,id,created_at,bet_amount,status,NULL::text,round_number,NULL::int,NULL::int,
      multiplier,payout_amount,is_bonus,NULL::numeric,NULL::numeric,NULL::timestamptz,spot_count,hit_count FROM keno_tickets WHERE user_id=$1`,
    Aviator:`SELECT 'Aviator'::text,id,created_at,bet_amount,status,NULL::text,round_number,NULL::int,slot_index::int,
      cashout_multiplier,payout_amount,is_bonus,real_deducted,bonus_deducted,cashed_out_at,NULL::int,NULL::int
      FROM aviator_bets WHERE user_id=$1`
  };
  const union=(filter==='all'?games:[filter]).map(game=>branches[game]).join('\nUNION ALL\n');
  return `SELECT * FROM (${union}) normalized(game,source_id,created_at,stake,status,room_id,round_number,
    cartela_id,slot_index,multiplier,payout,is_bonus,real_deducted,bonus_deducted,cashed_out_at,spots,hits)`;
}

export function formatHistoryRow(row:any) {
  const payout=row.payout==null?null:Number(row.payout), multiplier=row.multiplier==null?null:Number(row.multiplier);
  const real=row.real_deducted==null?null:Number(row.real_deducted),bonus=row.bonus_deducted==null?null:Number(row.bonus_deducted);
  let funding:'cash'|'bonus'|'mixed'|'unknown'='unknown';
  if(row.game==='Aviator' && real!==null && bonus!==null && Math.abs(real+bonus-Number(row.stake))<0.005) {
    funding=real>0&&bonus>0?'mixed':bonus>0?'bonus':'cash';
  } else if(row.game==='Keno' && row.is_bonus===false)funding='cash';
  const states:Record<string,string>={active:'Live',won:'Won',lost:'Lost',cashed_out:'Cashed out',refunded:'Refunded',cancelled:'Cancelled'};
  const resultLabel=(states[row.status]||'Unknown')+(payout!==null&&payout>0?` +${payout.toFixed(2)}`:'');
  const slot=row.slot_index==null?null:Number(row.slot_index);
  return {id:`${row.game.toLowerCase()}-${row.source_id}`,sourceId:row.source_id,gameType:row.game,
    date:new Date(row.created_at).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'Africa/Addis_Ababa'}),
    createdAtMs:new Date(row.created_at).getTime(),createdAt:row.cursor_at,roomOrRound:row.game==='Bingo'
      ? String(row.room_id||'Unknown room').replace('room-','Room '):`Round #${row.round_number}`,
    stake:Number(row.stake),entryDetail:row.game==='Bingo'?`Cartela #${row.cartela_id}`:row.game==='Keno'
      ?`${row.spots} picks · ${row.hits??0} hits${multiplier?` (${multiplier}x)`:''}`
      :`Slot ${slot===null?'?':slot+1}${multiplier!==null?` · Cashout ${multiplier.toFixed(2)}x`:''}`,
    resultLabel,payoutAmount:payout??0,payoutKnown:payout!==null,status:row.status,isBonus:funding==='bonus',
    hasBonusFunding:row.is_bonus===true||(bonus!==null&&bonus>0),funding,
    roundNumber:row.round_number==null?null:String(row.round_number),slotIndex:slot,cashoutMultiplier:multiplier,
    cashedOutAt:row.cashed_out_at,realDeducted:real,bonusDeducted:bonus};
}

export async function getPlayerGameHistory(query:ReportQuery,userId:string,options:HistoryOptions) {
  const source=historySource(options.filter);
  const totalCount=Number((await query(`SELECT COUNT(*)::text AS count FROM (${source}) h`,[userId])).rows[0].count);
  const cursor=options.cursor;
  const pageSql=`SELECT h.*,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
    FROM (${source}) h ${cursor?`WHERE created_at<$2::timestamptz OR (created_at=$2::timestamptz
      AND (game COLLATE "C">$3::text COLLATE "C" OR (game=$3 AND source_id<$4::uuid)))`:''}
    ORDER BY created_at DESC,game COLLATE "C" ASC,source_id DESC LIMIT $${cursor?5:2}`;
  const params=cursor?[userId,cursor.at,cursor.game,cursor.id,options.limit+1]:[userId,options.limit+1];
  const rows=(await query(pageSql,params)).rows;
  const visible=rows.slice(0,options.limit),last=visible[visible.length-1];
  const nextCursor=rows.length>options.limit&&last?Buffer.from(JSON.stringify({v:1,userId,filter:options.filter,
    at:last.cursor_at,game:last.game,id:last.source_id} satisfies HistoryCursor)).toString('base64url'):null;
  return {items:visible.map(formatHistoryRow),totalCount,nextCursor};
}
