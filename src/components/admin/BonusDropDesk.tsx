import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { useApp } from '../../context/AppContext.tsx';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

const fmt = (n: number | string) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const formatCountdown = (ms: number): string => {
  if (ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
};

const CRM_SEGMENTS = [
  { id: 'all', label: 'All Real Players' },
  { id: 'active_24h', label: 'Active Last 24 Hours' },
  { id: 'active_7d', label: 'Active Last 7 Days' },
  { id: 'depositors', label: 'Verified Depositors (≥ 1 Deposit)' },
  { id: 'deposit_streak_2d', label: '2+ Consecutive Days Depositors' },
  { id: 'deposit_streak_3d', label: '3+ Consecutive Days VIP Depositors' },
  { id: 'high_rollers_7d', label: '7-Day High Rollers (≥ 500 ETB)' },
  { id: 'winback_inactive_7d', label: 'Win-Back Dormant Depositors (7d+)' },
  { id: 'no_deposit_yet', label: 'Registered, Never Deposited' }
];

export const BonusDropDesk: React.FC = () => {
  const { showToast } = useApp();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [distributing, setDistributing] = useState(false);
  const [announcing, setAnnouncing] = useState(false);

  const [title, setTitle] = useState('10 ETB All-Games Bonus Drop');
  const [amount, setAmount] = useState<number>(10);
  const [isActive, setIsActive] = useState<boolean>(false);
  const [claimIntervalHours, setClaimIntervalHours] = useState<number>(24);
  const [windowStart, setWindowStart] = useState<string>('');
  const [windowEnd, setWindowEnd] = useState<string>('');
  const [minGamesRequired, setMinGamesRequired] = useState<number>(0);
  const [bannerImageUrl, setBannerImageUrl] = useState<string>('');
  const [stats, setStats] = useState({ totalClaims: 0, totalDistributed: 0, realPlayersCount: 0 });
  const [recentClaims, setRecentClaims] = useState<any[]>([]);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Instant CRM Segment distribution controls
  const [instantSegment, setInstantSegment] = useState<string>('all');
  const [segmentCount, setSegmentCount] = useState<number>(0);
  const [instantAmount, setInstantAmount] = useState<number>(10);
  const [notifyInBot, setNotifyInBot] = useState<boolean>(true);

  // Telegram Drop Ad Broadcaster state
  const [adTarget, setAdTarget] = useState<'both' | 'channel' | 'bot'>('both');
  const [adHeadline, setAdHeadline] = useState('🎁 10 ETB ALL-GAMES BONUS DROP!');
  const [adMessage, setAdMessage] = useState('');
  const [adButtonText, setAdButtonText] = useState('🎁 Open Live Countdown & Claim');
  const [adPin, setAdPin] = useState(false);

  const buildSyncedAdText = useCallback(
    (
      campTitle: string,
      amt: number,
      wStart: string,
      wEnd: string,
      claims: number,
      minGames: number
    ) => {
      const now = Date.now();
      const sMs = wStart ? new Date(wStart).getTime() : 0;
      const eMs = wEnd ? new Date(wEnd).getTime() : 0;
      const isUpcoming = sMs > 0 && now < sMs;
      const statusBadge = isUpcoming ? '⏳ <b>UPCOMING BONUS DROP</b>' : '🔥 <b>BONUS DROP LIVE NOW!</b>';
      const countdownLine = isUpcoming
        ? `⏱️ <b>Drops In:</b> <code>${formatCountdown(sMs - now)}</code> (Starts ${new Date(sMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})\n`
        : eMs > now
        ? `⏱️ <b>Ends In:</b> <code>${formatCountdown(eMs - now)}</code> (Closes ${new Date(eMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})\n`
        : '';
      const unlockLine =
        minGames > 0
          ? `🎯 <b>Unlock Rule:</b> Play ${minGames} game(s) in Bingo or Fast Keno\n`
          : `✨ <b>Free Instant Claim</b> — Tap &amp; Claim!\n`;
      const socialLine = claims > 0 ? `⚡ <b>${claims.toLocaleString('en-US')}+ players claimed!</b>\n` : '';

      return (
        `${statusBadge} 🍋🎱\n\n` +
        `🎁 <b>${campTitle}</b> (+${amt.toFixed(0)} ETB)\n` +
        countdownLine +
        socialLine +
        unlockLine +
        `🎮 <b>Usable Across ALL GAMES:</b> 75-Ball Bingo &amp; 80-Ball Fast Keno!\n\n` +
        `<i>አሁኑኑ ይግቡና ነፃ ${amt.toFixed(0)} ብር ቦነስዎን ይውሰዱ!</i> 👇`
      );
    },
    []
  );

  const loadDrop = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.admin.rewards.getDrop();
      if (res?.success && res.campaign) {
        const c = res.campaign;
        const t = c.title || '10 ETB All-Games Bonus Drop';
        const a = Number(c.amount ?? 10);
        const ws = toLocalInput(c.windowStart);
        const we = toLocalInput(c.windowEnd);
        const mg = Number(c.minGamesRequired ?? 0);
        const tc = Number(c.totalClaims || 0);

        setTitle(t);
        setAmount(a);
        setInstantAmount(a);
        setIsActive(Boolean(c.isActive));
        setClaimIntervalHours(Number(c.claimIntervalHours ?? 24));
        setWindowStart(ws);
        setWindowEnd(we);
        setMinGamesRequired(mg);
        setBannerImageUrl(c.bannerImageUrl || '');
        setStats({
          totalClaims: tc,
          totalDistributed: Number(c.totalDistributed || 0),
          realPlayersCount: Number(res.realPlayersCount || 0)
        });
        setRecentClaims(res.recentClaims || []);
        setAdHeadline(`🎁 ${t}`);
        setAdMessage(prev => prev || buildSyncedAdText(t, a, ws, we, tc, mg));
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to load bonus drop'}`);
    } finally {
      setLoading(false);
    }
  }, [showToast, buildSyncedAdText]);

  useEffect(() => {
    void loadDrop();
  }, [loadDrop]);

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    apiClient.admin.rewards
      .getDropSegmentCount(instantSegment)
      .then(res => {
        if (res?.success) setSegmentCount(res.count || 0);
      })
      .catch(() => {});
  }, [instantSegment]);

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      const res = await apiClient.admin.rewards.saveDropConfig({
        title,
        amount,
        isActive,
        claimIntervalHours,
        windowStart: windowStart ? new Date(windowStart).toISOString() : null,
        windowEnd: windowEnd ? new Date(windowEnd).toISOString() : null,
        minGamesRequired,
        bannerImageUrl
      });
      if (res?.success) {
        showToast('✅ Bonus drop schedule & countdown saved!');
        setAdMessage(buildSyncedAdText(title, amount, windowStart, windowEnd, stats.totalClaims, minGamesRequired));
        await loadDrop();
      } else {
        showToast(`❌ ${res?.error || 'Failed to save schedule'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to save schedule'}`);
    } finally {
      setSaving(false);
    }
  };

  const handleInstantDistribute = async () => {
    if (distributing) return;
    const segLabel = CRM_SEGMENTS.find(s => s.id === instantSegment)?.label || instantSegment;
    if (
      !window.confirm(
        `Distribute ${fmt(instantAmount)} ETB bonus immediately to ${segmentCount.toLocaleString('en-US')} qualifying players (${segLabel})?${
          notifyInBot ? ' Only those qualifying players will receive a Telegram Bot notification.' : ''
        }`
      )
    ) {
      return;
    }
    try {
      setDistributing(true);
      const res = await apiClient.admin.rewards.distributeDrop({
        amount: instantAmount,
        segment: instantSegment,
        title,
        notifyInBot
      });
      if (res?.success) {
        showToast(res.message || '🎉 Bonus drop distributed!');
        await loadDrop();
      } else {
        showToast(`❌ ${res?.error || 'Distribution failed'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Distribution failed'}`);
    } finally {
      setDistributing(false);
    }
  };

  const handleAnnounceToTelegram = async () => {
    if (!adMessage.trim()) {
      showToast('⚠️ Please enter an announcement message');
      return;
    }
    try {
      setAnnouncing(true);
      const res = await apiClient.admin.rewards.announceDrop({
        target: adTarget,
        title: adHeadline.trim() || title,
        messageText: adMessage.trim(),
        photoUrl: bannerImageUrl.trim() || undefined,
        buttonText: adButtonText.trim() || '🎁 Open Live Countdown & Claim',
        pinMessage: adPin
      });
      if (res?.success) {
        showToast(`🚀 ${res.message || 'Bonus drop posted to Telegram!'}`);
      } else {
        showToast(`❌ ${res?.error || 'Failed to post bonus drop'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to post bonus drop'}`);
    } finally {
      setAnnouncing(false);
    }
  };

  // Live preview countdown calculation
  const previewStartMs = windowStart ? new Date(windowStart).getTime() : 0;
  const previewEndMs = windowEnd ? new Date(windowEnd).getTime() : 0;
  const previewUpcoming = previewStartMs > 0 && nowTick < previewStartMs;
  const previewRemaining = previewUpcoming
    ? Math.max(0, previewStartMs - nowTick)
    : previewEndMs > 0
    ? Math.max(0, previewEndMs - nowTick)
    : 0;

  return (
    <div className="enqu-dashboard-main">
      <EnquDeskHeader
        title="All-Users Bonus Drop"
        subtitle="Schedule FOMO countdown drops, target iGaming CRM segments with Bot DM alerts, and post live ads"
        badge="All Games"
      />

      <div className="top" style={{ marginBottom: '16px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: 'var(--ink)' }}>
            🎁 All-Users Bonus Drop &amp; FOMO Broadcaster
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: 'var(--mute)' }}>
            Usable across all games (75-Ball Bingo + 80-Ball Fast Keno). Bots &amp; Synthetic accounts are strictly excluded.
          </p>
        </div>
        <span className="pillbox">
          <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: isActive ? '#10b981' : '#f59e0b', display: 'inline-block', marginRight: '6px' }} />
          {isActive ? 'Claim Window Live' : 'Scheduled / Standby'}
        </span>
      </div>

      {/* 3 Top KPI Cards */}
      <div className="grid g3" style={{ marginBottom: '16px' }}>
        <div className="card d">
          <div className="lab">Configured Drop Amount</div>
          <div className="val">ETB {fmt(amount)}</div>
          <div className="tr">
            <span className="up">All Games</span> {minGamesRequired > 0 ? `Unlock: Play ${minGamesRequired} game(s)` : 'Free Instant Claim'}
          </div>
        </div>
        <div className="card">
          <div className="lab">Total Drops Distributed</div>
          <div className="val">ETB {fmt(stats.totalDistributed)}</div>
          <div className="tr">{stats.totalClaims.toLocaleString('en-US')} total claims &amp; drops</div>
        </div>
        <div className="card">
          <div className="lab">Eligible Real Players</div>
          <div className="val">{stats.realPlayersCount.toLocaleString('en-US')}</div>
          <div className="tr">Cooldown: {claimIntervalHours === 0 ? 'One-time' : `Every ${claimIntervalHours}h`}</div>
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid g2" style={{ marginBottom: '16px' }}>
        {/* Left: Schedule & Unlock Configuration */}
        <div className="card">
          <h3 style={{ margin: '0 0 14px' }}>Scheduled Claim Window, Countdown &amp; Unlock Rules</h3>
          <form onSubmit={handleSaveSchedule} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', background: 'var(--panel)', borderRadius: '14px' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '14.5px' }}>Enable Player FOMO Countdown Banner</div>
                <div style={{ fontSize: '12px', color: 'var(--mute)' }}>
                  Shows live ticking HH:MM:SS countdown &amp; &ldquo;Claim {fmt(amount)} ETB&rdquo; in Games Lobby.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsActive(v => !v)}
                style={{
                  width: '46px',
                  height: '25px',
                  borderRadius: '13px',
                  border: 0,
                  background: isActive ? '#10b981' : '#cbd5e1',
                  position: 'relative',
                  cursor: 'pointer',
                  flexShrink: 0
                }}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: '3px',
                    left: isActive ? '24px' : '3px',
                    width: '19px',
                    height: '19px',
                    borderRadius: '50%',
                    background: '#fff',
                    transition: 'left 0.18s ease'
                  }}
                />
              </button>
            </div>

            <div>
              <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '4px' }}>
                Campaign Title
              </label>
              <input
                type="text"
                className="enqu-panel-input"
                style={{ width: '100%', boxSizing: 'border-box' }}
                value={title}
                onChange={e => setTitle(e.target.value)}
                required
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '4px' }}>
                  Bonus Amount (ETB)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  className="enqu-panel-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  value={amount}
                  onChange={e => setAmount(Math.max(0, parseFloat(e.target.value) || 0))}
                  required
                />
                <div className="row" style={{ gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                  {[5, 10, 20, 50].map(preset => (
                    <button
                      key={preset}
                      type="button"
                      className="enqu-btn-secondary"
                      style={{ padding: '3px 8px', fontSize: '11px', background: amount === preset ? 'var(--ink)' : undefined, color: amount === preset ? '#fff' : undefined }}
                      onClick={() => setAmount(preset)}
                    >
                      {preset} ETB
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '4px' }}>
                  Claim Interval / Cooldown (Hours)
                </label>
                <input
                  type="number"
                  min="0"
                  className="enqu-panel-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  value={claimIntervalHours}
                  onChange={e => setClaimIntervalHours(Math.max(0, parseInt(e.target.value, 10) || 0))}
                />
                <div className="row" style={{ gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                  {[
                    { h: 0, lbl: 'Once' },
                    { h: 1, lbl: '1h' },
                    { h: 6, lbl: '6h' },
                    { h: 12, lbl: '12h' },
                    { h: 24, lbl: '24h' }
                  ].map(opt => (
                    <button
                      key={opt.h}
                      type="button"
                      className="enqu-btn-secondary"
                      style={{ padding: '3px 8px', fontSize: '11px', background: claimIntervalHours === opt.h ? 'var(--ink)' : undefined, color: claimIntervalHours === opt.h ? '#fff' : undefined }}
                      onClick={() => setClaimIntervalHours(opt.h)}
                    >
                      {opt.lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '4px' }}>
                  Window Start (Upcoming Countdown)
                </label>
                <input
                  type="datetime-local"
                  className="enqu-panel-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  value={windowStart}
                  onChange={e => setWindowStart(e.target.value)}
                />
              </div>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '4px' }}>
                  Window End (Closing Countdown)
                </label>
                <input
                  type="datetime-local"
                  className="enqu-panel-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  value={windowEnd}
                  onChange={e => setWindowEnd(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '4px' }}>
                  Games Required to Unlock (0 = Free)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  className="enqu-panel-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  value={minGamesRequired}
                  onChange={e => setMinGamesRequired(Math.max(0, parseInt(e.target.value, 10) || 0))}
                />
                <div className="row" style={{ gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                  {[0, 1, 2, 3, 5].map(g => (
                    <button
                      key={g}
                      type="button"
                      className="enqu-btn-secondary"
                      style={{ padding: '3px 8px', fontSize: '11px', background: minGamesRequired === g ? 'var(--ink)' : undefined, color: minGamesRequired === g ? '#fff' : undefined }}
                      onClick={() => setMinGamesRequired(g)}
                    >
                      {g === 0 ? 'Free' : `${g}g`}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '4px' }}>
                  Ad Photo Banner URL (Optional)
                </label>
                <input
                  type="text"
                  placeholder="https://..."
                  className="enqu-panel-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  value={bannerImageUrl}
                  onChange={e => setBannerImageUrl(e.target.value)}
                />
              </div>
            </div>

            <div className="row" style={{ justifyContent: 'flex-end', paddingTop: '8px', borderTop: '1px solid var(--line)' }}>
              <button type="submit" className="enqu-btn-primary" disabled={saving || loading}>
                {saving ? 'Saving...' : 'Save Drop Schedule'}
              </button>
            </div>
          </form>
        </div>

        {/* Right: Live FOMO Card Preview + Telegram Ad Broadcaster + CRM Instant Distribution */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Live FOMO Player Banner Preview (matches GamesPage) */}
          <div
            style={{
              background: 'linear-gradient(135deg, #0b1120 0%, #1e293b 50%, #064e3b 100%)',
              borderRadius: '18px',
              padding: '14px 16px',
              border: '1.5px solid rgba(250, 204, 21, 0.45)',
              color: '#ffffff'
            }}
          >
            <div style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 700, marginBottom: '6px' }}>
              LIVE PLAYER FOMO BANNER PREVIEW
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <span style={{ fontSize: '10px', fontWeight: 900, padding: '2px 7px', borderRadius: '999px', background: previewUpcoming ? 'rgba(250,204,21,0.18)' : '#ef4444', color: previewUpcoming ? '#facc15' : '#fff' }}>
                    {previewUpcoming ? '⏳ UPCOMING DROP' : '🔥 LIVE NOW'}
                  </span>
                  <span style={{ fontSize: '11px', color: '#86efac', fontWeight: 700 }}>
                    ⚡ {stats.totalClaims.toLocaleString('en-US')}+ claimed
                  </span>
                </div>
                <div style={{ fontSize: '15px', fontWeight: 800, color: '#facc15', marginTop: '4px' }}>🎁 {title}</div>
                <div style={{ fontSize: '11.5px', color: '#e2e8f0' }}>
                  Usable across all games · Bingo &amp; Fast Keno
                  {minGamesRequired > 0 ? ` · Play ${minGamesRequired} game(s)` : ''}
                </div>
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: '12.5px', fontWeight: 800, color: '#fef08a', background: 'rgba(0,0,0,0.4)', padding: '5px 10px', borderRadius: '8px', border: '1px solid rgba(250,204,21,0.35)' }}>
                {previewRemaining > 0
                  ? `${previewUpcoming ? 'DROPS IN' : 'ENDS'} ${formatCountdown(previewRemaining)}`
                  : 'READY TO CLAIM'}
              </div>
            </div>
          </div>

          {/* In-Page Bonus Drop Ad & Telegram Group/Bot Broadcaster */}
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>📢 Post Bonus Drop Ad to Group &amp; Bot</h3>
              <button
                type="button"
                className="enqu-btn-secondary"
                style={{ fontSize: '11.5px', padding: '4px 10px' }}
                onClick={() =>
                  setAdMessage(buildSyncedAdText(title, amount, windowStart, windowEnd, stats.totalClaims, minGamesRequired))
                }
              >
                🔄 Sync Countdown into Ad
              </button>
            </div>

            <div className="row" style={{ gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
              {[
                { id: 'both', label: '🔥 Both (Group + Bot)' },
                { id: 'channel', label: '📢 Channel / Group' },
                { id: 'bot', label: '🤖 Bot Subscribers' }
              ].map(t => (
                <button
                  key={t.id}
                  type="button"
                  className="enqu-btn-secondary"
                  style={{
                    fontSize: '12px',
                    background: adTarget === t.id ? 'var(--ink)' : undefined,
                    color: adTarget === t.id ? '#fff' : undefined
                  }}
                  onClick={() => setAdTarget(t.id as any)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Interactive Visual Banner Picker & URL */}
            <div style={{ marginBottom: '10px', padding: '10px', background: 'var(--panel)', borderRadius: '12px' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--mute)', marginBottom: '6px' }}>
                🖼️ Interactive Promo Banner Image
              </div>
              <div className="row" style={{ gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                {[
                  { label: '🎁 10 ETB Gift', url: '/assets/images/auth-gift.jpg' },
                  { label: '🍋 Bingo Hero', url: '/assets/images/bingo-hero-banner.png' },
                  { label: '🎱 Fast Keno', url: '/assets/images/fast-keno-hero-exact.png' },
                  { label: '👑 VIP Casino', url: '/assets/images/auth-hero.jpg' },
                  { label: '🚫 Text Only', url: '' }
                ].map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    className="enqu-btn-secondary"
                    style={{
                      padding: '4px 9px',
                      fontSize: '11.5px',
                      background: bannerImageUrl === preset.url ? 'var(--ink)' : undefined,
                      color: bannerImageUrl === preset.url ? '#fff' : undefined
                    }}
                    onClick={() => setBannerImageUrl(preset.url)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                className="enqu-panel-input"
                style={{ width: '100%', boxSizing: 'border-box', fontSize: '12px' }}
                value={bannerImageUrl}
                onChange={e => setBannerImageUrl(e.target.value)}
                placeholder="Custom Banner Image URL (https://... or /assets/images/...)"
              />
              {bannerImageUrl.trim() && (
                <div style={{ marginTop: '8px', borderRadius: '10px', overflow: 'hidden', maxHeight: '110px', border: '1px solid var(--line)' }}>
                  <img
                    src={bannerImageUrl}
                    alt="Promo banner preview"
                    style={{ width: '100%', height: '110px', objectFit: 'cover', display: 'block' }}
                  />
                </div>
              )}
            </div>

            <input
              type="text"
              className="enqu-panel-input"
              style={{ width: '100%', boxSizing: 'border-box', marginBottom: '8px' }}
              value={adHeadline}
              onChange={e => setAdHeadline(e.target.value)}
              placeholder="Ad Headline..."
            />

            <textarea
              rows={5}
              className="enqu-panel-input"
              style={{ width: '100%', boxSizing: 'border-box', marginBottom: '8px', fontFamily: 'inherit', fontSize: '12.5px' }}
              value={adMessage}
              onChange={e => setAdMessage(e.target.value)}
            />

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <label style={{ fontSize: '12px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={adPin} onChange={e => setAdPin(e.target.checked)} />
                Pin in Group/Channel
              </label>
              <button
                type="button"
                className="enqu-btn-primary"
                onClick={() => void handleAnnounceToTelegram()}
                disabled={announcing}
              >
                {announcing ? 'Posting...' : '🚀 Post Drop Ad Now'}
              </button>
            </div>
          </div>

          {/* Instant CRM Segment Distribution Card */}
          <div className="card d">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>⚡ Instant CRM Segment Distribution</h3>
              <span style={{ fontSize: '12px', fontWeight: 800, color: '#34d399', background: 'rgba(16,185,129,0.16)', padding: '3px 9px', borderRadius: '999px' }}>
                🎯 {segmentCount.toLocaleString('en-US')} qualifying
              </span>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: '12px', color: '#cbd5e1' }}>
              Push bonus immediately to qualifying players only. Non-qualifying users get zero bonus &amp; zero DM.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 0.65fr', gap: '8px', marginBottom: '10px' }}>
              <select
                value={instantSegment}
                onChange={e => setInstantSegment(e.target.value)}
                style={{
                  padding: '8px 10px',
                  borderRadius: '10px',
                  background: 'rgba(255,255,255,0.12)',
                  color: '#ffffff',
                  border: '1px solid rgba(255,255,255,0.2)',
                  fontWeight: 600
                }}
              >
                {CRM_SEGMENTS.map(seg => (
                  <option key={seg.id} value={seg.id} style={{ color: '#111' }}>
                    {seg.label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                min="1"
                value={instantAmount}
                onChange={e => setInstantAmount(Math.max(1, parseFloat(e.target.value) || 10))}
                style={{
                  padding: '8px 10px',
                  borderRadius: '10px',
                  background: 'rgba(255,255,255,0.12)',
                  color: '#ffffff',
                  border: '1px solid rgba(255,255,255,0.2)',
                  fontWeight: 700
                }}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', color: '#e2e8f0', marginBottom: '10px', cursor: 'pointer' }}>
              <input type="checkbox" checked={notifyInBot} onChange={e => setNotifyInBot(e.target.checked)} />
              <span>📨 Notify ONLY qualifying recipients in Telegram Bot</span>
            </label>

            <button
              type="button"
              onClick={() => void handleInstantDistribute()}
              disabled={distributing}
              style={{
                width: '100%',
                padding: '10px 14px',
                borderRadius: '12px',
                border: 0,
                background: '#10b981',
                color: '#ffffff',
                fontWeight: 800,
                cursor: 'pointer'
              }}
            >
              {distributing ? 'Distributing...' : `🚀 Distribute ${fmt(instantAmount)} ETB to ${segmentCount.toLocaleString('en-US')} Players`}
            </button>
          </div>
        </div>
      </div>

      {/* Recent Self-Claims Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)' }}>
          <h3 style={{ margin: 0 }}>Recent Scheduled Drop Claims</h3>
        </div>
        <div className="wrap">
          <table className="enqu-table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Contact</th>
                <th>Bonus Credited</th>
                <th>Games Scope</th>
                <th>Claimed At</th>
              </tr>
            </thead>
            <tbody>
              {recentClaims.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: '28px', color: 'var(--mute)' }}>
                    No self-claims recorded yet.
                  </td>
                </tr>
              ) : (
                recentClaims.map(c => (
                  <tr key={c.id}>
                    <td style={{ fontWeight: 700 }}>{c.playerName}</td>
                    <td style={{ color: 'var(--mute)' }}>{c.phone}</td>
                    <td style={{ color: '#059669', fontWeight: 800 }}>+{fmt(c.amount)} ETB</td>
                    <td><span className="b ok">Bingo + Fast Keno</span></td>
                    <td style={{ color: 'var(--mute)', fontSize: '12px' }}>{new Date(c.claimedAt).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
