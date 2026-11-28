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
  const [minBetEtb, setMinBetEtb] = useState<number>(0);
  const [bannerImageUrl, setBannerImageUrl] = useState<string>('');
  const [stats, setStats] = useState({ totalClaims: 0, totalDistributed: 0, realPlayersCount: 0 });
  const [recentClaims, setRecentClaims] = useState<any[]>([]);

  // Instant distribution controls
  const [instantSegment, setInstantSegment] = useState<'all' | 'active_7d' | 'depositors'>('all');
  const [instantAmount, setInstantAmount] = useState<number>(10);

  // Telegram Drop Ad Broadcaster state
  const [adTarget, setAdTarget] = useState<'both' | 'channel' | 'bot'>('both');
  const [adHeadline, setAdHeadline] = useState('🎁 10 ETB ALL-GAMES BONUS DROP LIVE!');
  const [adMessage, setAdMessage] = useState(
    '🎁 <b>10 ETB FREE BONUS DROP IS LIVE!</b> 🍋🎱\n\n' +
      '⏳ <b>Limited-Time Claim Window!</b>\n' +
      '🎮 Usable across <b>ALL GAMES</b> — 75-Ball Bingo &amp; 80-Ball Fast Keno!\n' +
      '⚡ Open the Mini-App now to watch the live countdown and claim before time runs out!\n\n' +
      '<i>አሁኑኑ ይግቡና ነፃ 10 ብር ቦነስዎን ይውሰዱ!</i> 👇'
  );
  const [adButtonText, setAdButtonText] = useState('🎁 Claim 10 ETB Bonus Now');
  const [adPin, setAdPin] = useState(false);

  const loadDrop = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.admin.rewards.getDrop();
      if (res?.success && res.campaign) {
        const c = res.campaign;
        setTitle(c.title || '10 ETB All-Games Bonus Drop');
        setAmount(Number(c.amount ?? 10));
        setInstantAmount(Number(c.amount ?? 10));
        setIsActive(Boolean(c.isActive));
        setClaimIntervalHours(Number(c.claimIntervalHours ?? 24));
        setWindowStart(toLocalInput(c.windowStart));
        setWindowEnd(toLocalInput(c.windowEnd));
        setMinBetEtb(Number(c.minBetEtb ?? 0));
        setBannerImageUrl(c.bannerImageUrl || '');
        setStats({
          totalClaims: Number(c.totalClaims || 0),
          totalDistributed: Number(c.totalDistributed || 0),
          realPlayersCount: Number(res.realPlayersCount || 0)
        });
        setRecentClaims(res.recentClaims || []);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to load bonus drop'}`);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadDrop();
  }, [loadDrop]);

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
        minBetEtb,
        bannerImageUrl
      });
      if (res?.success) {
        showToast('✅ Bonus drop schedule & countdown saved!');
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
    if (!window.confirm(`Distribute ${fmt(instantAmount)} ETB bonus to all eligible players (${instantSegment})? Bots are excluded.`)) {
      return;
    }
    try {
      setDistributing(true);
      const res = await apiClient.admin.rewards.distributeDrop({
        amount: instantAmount,
        segment: instantSegment,
        title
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
        buttonText: adButtonText.trim() || `🎁 Claim ${amount} ETB Bonus`,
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

  return (
    <div className="enqu-dashboard-main">
      <EnquDeskHeader
        title="All-Users Bonus Drop"
        subtitle="Schedule FOMO countdown drops, distribute 10 ETB across all games, and post live ads to Telegram Group & Bot"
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
            <span className="up">All Games</span> {minBetEtb > 0 ? `Unlock: Play ${fmt(minBetEtb)} ETB` : 'Free Instant Claim'}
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
        {/* Left: Schedule & Interval Configuration */}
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
                  Play-to-Unlock Requirement (ETB, 0 = Free)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  className="enqu-panel-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  value={minBetEtb}
                  onChange={e => setMinBetEtb(Math.max(0, parseFloat(e.target.value) || 0))}
                />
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

        {/* Right: Telegram Ad Broadcaster + Instant Distribution */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* In-Page Bonus Drop Ad & Telegram Group/Bot Broadcaster */}
          <div className="card">
            <h3 style={{ margin: '0 0 8px' }}>📢 Post Bonus Drop Ad to Group &amp; Bot</h3>
            <p style={{ margin: '0 0 12px', fontSize: '12.5px', color: 'var(--mute)' }}>
              Drive instant FOMO traffic by posting this drop directly to your Telegram Channel/Group and Bot players.
            </p>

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

            <input
              type="text"
              className="enqu-panel-input"
              style={{ width: '100%', boxSizing: 'border-box', marginBottom: '8px' }}
              value={adHeadline}
              onChange={e => setAdHeadline(e.target.value)}
              placeholder="Ad Headline..."
            />

            <textarea
              rows={4}
              className="enqu-panel-input"
              style={{ width: '100%', boxSizing: 'border-box', marginBottom: '8px', fontFamily: 'inherit' }}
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

          {/* Instant All-Users Distribution Card */}
          <div className="card d">
            <h3 style={{ margin: '0 0 6px' }}>⚡ Instant All-Users Distribution</h3>
            <p style={{ margin: '0 0 12px', fontSize: '12px', color: '#cbd5e1' }}>
              Credit every real player&apos;s bonus wallet immediately in one atomic transaction.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '8px', marginBottom: '10px' }}>
              <select
                value={instantSegment}
                onChange={e => setInstantSegment(e.target.value as any)}
                style={{
                  padding: '8px 10px',
                  borderRadius: '10px',
                  background: 'rgba(255,255,255,0.12)',
                  color: '#ffffff',
                  border: '1px solid rgba(255,255,255,0.2)',
                  fontWeight: 600
                }}
              >
                <option value="all" style={{ color: '#111' }}>All Real Players ({stats.realPlayersCount})</option>
                <option value="active_7d" style={{ color: '#111' }}>Active Last 7 Days</option>
                <option value="depositors" style={{ color: '#111' }}>Verified Depositors</option>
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
              {distributing ? 'Distributing...' : `🚀 Distribute ${fmt(instantAmount)} ETB Now`}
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
