import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { useApp } from '../../context/AppContext.tsx';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

const fmt = (n: number | string) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const PRESET_RATES = [5, 10, 15, 20, 25, 50, 100];

export const BonusGrantDesk: React.FC = () => {
  const { showToast } = useApp();

  const [ratePercent, setRatePercent] = useState<number>(20);
  const [basis, setBasis] = useState<'last_deposit' | 'custom_base' | 'cash_balance'>('last_deposit');
  const [customBaseAmount, setCustomBaseAmount] = useState<number>(100);
  const [maxCapEtb, setMaxCapEtb] = useState<number>(500);
  const [targetMode, setTargetMode] = useState<'single' | 'depositors' | 'active_7d' | 'all'>('single');
  const [note, setNote] = useState<string>('VIP Percentage Reload Bonus');

  // Single player search
  const [playerSearch, setPlayerSearch] = useState('');
  const [playerResults, setPlayerResults] = useState<any[]>([]);
  const [selectedPlayer, setSelectedPlayer] = useState<any | null>(null);

  // Preview & execution state
  const [previewData, setPreviewData] = useState<{ recipientCount: number; totalBonusEtb: number; sample: any[] } | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isGranting, setIsGranting] = useState(false);

  const searchPlayers = useCallback(async (q: string) => {
    try {
      const res = await apiClient.admin.rewards.getBonusWallets({ page: 1, limit: 8, search: q });
      if (res?.success) {
        setPlayerResults(res.players || []);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (targetMode === 'single') {
      void searchPlayers(playerSearch);
    }
  }, [targetMode, playerSearch, searchPlayers]);

  const handlePreview = async () => {
    if (targetMode === 'single' && !selectedPlayer) {
      showToast('⚠️ Please select a player first');
      return;
    }
    try {
      setIsPreviewing(true);
      const res = await apiClient.admin.rewards.grantPercent({
        preview: true,
        ratePercent,
        basis,
        customBaseAmount,
        maxCapEtb,
        targetMode,
        userId: selectedPlayer?.id,
        note
      });
      if (res?.success && res.preview) {
        setPreviewData(res.preview);
      } else {
        showToast(`❌ ${res?.error || 'Preview failed'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Preview failed'}`);
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleExecuteGrant = async () => {
    if (targetMode === 'single' && !selectedPlayer) {
      showToast('⚠️ Please select a player first');
      return;
    }
    if (!window.confirm(`Confirm granting ${ratePercent}% bonus (${basis.replace('_', ' ')})?`)) {
      return;
    }
    try {
      setIsGranting(true);
      const res = await apiClient.admin.rewards.grantPercent({
        preview: false,
        ratePercent,
        basis,
        customBaseAmount,
        maxCapEtb,
        targetMode,
        userId: selectedPlayer?.id,
        note
      });
      if (res?.success) {
        showToast(res.message || '✅ Percentage bonus granted!');
        setPreviewData(null);
      } else {
        showToast(`❌ ${res?.error || 'Grant failed'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Grant failed'}`);
    } finally {
      setIsGranting(false);
    }
  };

  return (
    <div className="enqu-dashboard-main">
      <EnquDeskHeader
        title="Grant Bonus (%)"
        subtitle="Issue targeted percentage-rate bonuses across all games (Bingo + Fast Keno) with live ETB preview"
        badge="% Engine"
      />

      <div className="top" style={{ marginBottom: '16px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: 'var(--ink)' }}>
            📊 Percentage-Rate Bonus Granting
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: 'var(--mute)' }}>
            Grant bonuses at custom percentage rates based on last deposit, custom base amount, or cash balance.
          </p>
        </div>
        <span className="pillbox">All Games Eligible</span>
      </div>

      <div className="grid g2">
        {/* Left: Percentage Builder */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <h3 style={{ margin: 0 }}>Configure Percentage Grant</h3>

          <div>
            <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '6px' }}>
              Percentage Rate (%)
            </label>
            <div className="row" style={{ gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
              {PRESET_RATES.map(r => (
                <button
                  key={r}
                  type="button"
                  className="enqu-btn-secondary"
                  style={{
                    padding: '6px 12px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    background: ratePercent === r ? 'var(--ink)' : undefined,
                    color: ratePercent === r ? '#fff' : undefined
                  }}
                  onClick={() => setRatePercent(r)}
                >
                  {r}%
                </button>
              ))}
            </div>
            <input
              type="number"
              step="0.5"
              min="0.1"
              max="500"
              className="enqu-panel-input"
              style={{ width: '100%', boxSizing: 'border-box' }}
              value={ratePercent}
              onChange={e => setRatePercent(Math.max(0.1, parseFloat(e.target.value) || 0))}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '5px' }}>
                Calculation Basis
              </label>
              <select
                className="enqu-panel-input"
                style={{ width: '100%', boxSizing: 'border-box' }}
                value={basis}
                onChange={e => setBasis(e.target.value as any)}
              >
                <option value="last_deposit">Last Approved Deposit</option>
                <option value="custom_base">Custom Base Amount (ETB)</option>
                <option value="cash_balance">Current Cash Balance</option>
              </select>
            </div>

            <div>
              <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '5px' }}>
                Max Bonus Cap per Player (ETB)
              </label>
              <input
                type="number"
                min="1"
                className="enqu-panel-input"
                style={{ width: '100%', boxSizing: 'border-box' }}
                value={maxCapEtb}
                onChange={e => setMaxCapEtb(Math.max(1, parseFloat(e.target.value) || 500))}
              />
            </div>
          </div>

          {basis === 'custom_base' && (
            <div>
              <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '5px' }}>
                Custom Base Amount (ETB) — Grant = {fmt(Math.min(maxCapEtb, (customBaseAmount * ratePercent) / 100))} ETB
              </label>
              <input
                type="number"
                min="1"
                className="enqu-panel-input"
                style={{ width: '100%', boxSizing: 'border-box' }}
                value={customBaseAmount}
                onChange={e => setCustomBaseAmount(Math.max(1, parseFloat(e.target.value) || 100))}
              />
            </div>
          )}

          <div>
            <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '5px' }}>
              Target Audience
            </label>
            <div className="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
              {[
                { id: 'single', label: 'Single Player' },
                { id: 'depositors', label: 'Depositors Only' },
                { id: 'active_7d', label: 'Active Last 7 Days' },
                { id: 'all', label: 'All Real Players' }
              ].map(t => (
                <button
                  key={t.id}
                  type="button"
                  className="enqu-btn-secondary"
                  style={{
                    background: targetMode === t.id ? 'var(--ink)' : undefined,
                    color: targetMode === t.id ? '#fff' : undefined
                  }}
                  onClick={() => {
                    setTargetMode(t.id as any);
                    setPreviewData(null);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {targetMode === 'single' && (
            <div style={{ background: 'var(--panel)', padding: '12px', borderRadius: '14px' }}>
              <input
                type="text"
                placeholder="Search player name, phone, @username..."
                className="enqu-panel-input"
                style={{ width: '100%', boxSizing: 'border-box', marginBottom: '8px' }}
                value={playerSearch}
                onChange={e => setPlayerSearch(e.target.value)}
              />
              <div style={{ maxHeight: '170px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {playerResults.map(p => {
                  const isSel = selectedPlayer?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedPlayer(p)}
                      style={{
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: '10px',
                        border: isSel ? '1.5px solid #10b981' : '1px solid var(--line)',
                        background: isSel ? '#ecfdf5' : '#ffffff',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <span>
                        <strong>{p.name}</strong>{' '}
                        <span style={{ fontSize: '12px', color: 'var(--mute)' }}>{p.username || p.phone}</span>
                      </span>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#059669' }}>
                        Cash {fmt(p.wallet)} · Bonus {fmt(p.bonus)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mute)', display: 'block', marginBottom: '5px' }}>
              Audit Note
            </label>
            <input
              type="text"
              className="enqu-panel-input"
              style={{ width: '100%', boxSizing: 'border-box' }}
              value={note}
              onChange={e => setNote(e.target.value)}
            />
          </div>

          <div className="row" style={{ justifyContent: 'space-between', gap: '10px', paddingTop: '8px', borderTop: '1px solid var(--line)' }}>
            <button type="button" className="enqu-btn-secondary" onClick={() => void handlePreview()} disabled={isPreviewing}>
              {isPreviewing ? 'Calculating...' : '🔍 Preview Grant'}
            </button>
            <button type="button" className="enqu-btn-primary" onClick={() => void handleExecuteGrant()} disabled={isGranting}>
              {isGranting ? 'Granting...' : `✅ Grant ${ratePercent}% Bonus`}
            </button>
          </div>
        </div>

        {/* Right: Live Calculation Preview */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="card d">
            <h3 style={{ margin: '0 0 12px' }}>Live Percentage Grant Preview</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13.5px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#cbd5e1' }}>Rate Applied</span>
                <strong>{ratePercent}%</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#cbd5e1' }}>Basis</span>
                <strong>{basis.replace('_', ' ')}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#cbd5e1' }}>Max Cap per Player</span>
                <strong>ETB {fmt(maxCapEtb)}</strong>
              </div>
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.15)', paddingTop: '10px', display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#cbd5e1' }}>Eligible Recipients</span>
                <strong>{previewData ? previewData.recipientCount.toLocaleString('en-US') : 'Click Preview'}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#cbd5e1' }}>Total Bonus Credit</span>
                <strong style={{ color: '#34d399', fontSize: '17px' }}>
                  {previewData ? `ETB ${fmt(previewData.totalBonusEtb)}` : '—'}
                </strong>
              </div>
            </div>
          </div>

          {previewData && previewData.sample.length > 0 && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
                <h3 style={{ margin: 0 }}>Sample Recipients</h3>
              </div>
              <div className="wrap">
                <table className="enqu-table">
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th>Calculated Grant</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.sample.map(s => (
                      <tr key={s.userId}>
                        <td>
                          <strong>{s.name}</strong>{' '}
                          <span style={{ fontSize: '11.5px', color: 'var(--mute)' }}>{s.phone}</span>
                        </td>
                        <td style={{ color: '#059669', fontWeight: 800 }}>+{fmt(s.grantAmount)} ETB</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
