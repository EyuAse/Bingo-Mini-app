import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { useApp } from '../../context/AppContext.tsx';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

type TabType = 'settings' | 'wallets' | 'history';

const fmt = (n: number | string) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const BonusRewardsDesk: React.FC = () => {
  const { showToast } = useApp();
  const [activeTab, setActiveTab] = useState<TabType>('settings');
  const [isLoading, setIsLoading] = useState(true);

  // 1. KPI Metrics (3 Cards matching Sonic Enqu Bonus Desk)
  const [kpis, setKpis] = useState({
    bonusWallets: { totalEtb: 0, playersCount: 0, label: 'Across 0 players' },
    rewardsPaid: { totalEtb: 0, txCount: 0, label: '0 bonus credits issued' },
    referrals: { rewardedCount: 0, pendingCount: 0, rewardedEtb: 0, label: '0 pending first deposit' }
  });

  // 2. Settings State (seeded to Lomi Bingo defaults)
  const [settings, setSettings] = useState({
    regBonusEnabled: true,
    regBonusAmount: 10,
    regBonusExpiresDays: 0,
    refBonusEnabled: true,
    refBonusPercent: 10,
    refMinDeposit: 50,
    refMaxCap: 500
  });
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Live Preview Calculator Input
  const [sampleDeposit, setSampleDeposit] = useState<number>(100);

  // 3. Bonus Wallets State
  const [walletsList, setWalletsList] = useState<any[]>([]);
  const [walletsSearch, setWalletsSearch] = useState('');
  const [walletsPage, setWalletsPage] = useState(1);
  const [walletsTotalPages, setWalletsTotalPages] = useState(1);
  const [isLoadingWallets, setIsLoadingWallets] = useState(false);

  // 4. Bonus History State
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  // 5. Adjust Bonus Modal State
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [adjustType, setAdjustType] = useState<'add' | 'deduct'>('add');
  const [adjustPlayer, setAdjustPlayer] = useState<any | null>(null);
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('Correction');
  const [adjustNote, setAdjustNote] = useState('');
  const [isSubmittingAdjust, setIsSubmittingAdjust] = useState(false);

  const loadInitialData = useCallback(async () => {
    try {
      setIsLoading(true);
      const [kpiRes, setRes] = await Promise.all([
        apiClient.admin.rewards.getKpis(),
        apiClient.admin.rewards.getSettings()
      ]);

      if (kpiRes?.success && kpiRes.kpis) {
        setKpis({
          bonusWallets: kpiRes.kpis.bonusWallets || { totalEtb: 0, playersCount: 0, label: 'Across 0 players' },
          rewardsPaid: kpiRes.kpis.rewardsPaid || { totalEtb: 0, txCount: 0, label: '0 bonus credits issued' },
          referrals: kpiRes.kpis.referrals || { rewardedCount: 0, pendingCount: 0, rewardedEtb: 0, label: '0 pending first deposit' }
        });
      }
      if (setRes?.success) {
        if (setRes.settings) setSettings(setRes.settings);
        if (setRes.auditLogs) setAuditLogs(setRes.auditLogs);
      }
    } catch (err: any) {
      console.error('Failed to load bonus rewards data:', err);
      showToast(`❌ ${err.message || 'Failed to load bonus settings'}`);
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const fetchBonusWallets = useCallback(
    async (page = walletsPage, search = walletsSearch) => {
      try {
        setIsLoadingWallets(true);
        const res = await apiClient.admin.rewards.getBonusWallets({ page, limit: 10, search });
        if (res?.success) {
          setWalletsList(res.players || []);
          if (res.pagination) {
            setWalletsTotalPages(res.pagination.totalPages || 1);
          }
        }
      } catch (err) {
        console.error('Error fetching bonus wallets:', err);
      } finally {
        setIsLoadingWallets(false);
      }
    },
    [walletsPage, walletsSearch]
  );

  const fetchHistory = useCallback(async () => {
    try {
      setIsLoadingHistory(true);
      const res = await apiClient.admin.rewards.getHistory();
      if (res?.success) {
        setHistoryList(res.history || []);
      }
    } catch (err) {
      console.error('Error fetching bonus history:', err);
    } finally {
      setIsLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'wallets') {
      fetchBonusWallets();
    } else if (activeTab === 'history') {
      fetchHistory();
    }
  }, [activeTab, fetchBonusWallets, fetchHistory]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSettings(true);
    try {
      const res = await apiClient.admin.rewards.saveSettings(settings);
      if (res?.success) {
        showToast('✅ Bonus & referral rules updated!');
        await loadInitialData();
      } else {
        showToast(`❌ ${res?.error || 'Failed to save settings'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to save settings'}`);
    } finally {
      setIsSavingSettings(false);
    }
  };

  const openAdjust = (player: any) => {
    setAdjustPlayer(player);
    setAdjustType('add');
    setAdjustAmount('');
    setAdjustReason('Correction');
    setAdjustNote('');
    setShowAdjustModal(true);
  };

  const handleSubmitAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseFloat(adjustAmount);
    if (!adjustPlayer || isNaN(num) || num <= 0) {
      showToast('❌ Please enter a valid positive amount');
      return;
    }
    if (!adjustNote.trim()) {
      showToast('❌ An audit trail note is required');
      return;
    }

    setIsSubmittingAdjust(true);
    try {
      const res = await apiClient.admin.rewards.adjustBonus({
        type: adjustType,
        userId: adjustPlayer.id,
        amount: num,
        reason: adjustReason,
        note: adjustNote.trim()
      });

      if (res?.success) {
        showToast(`✅ ${res.message || 'Bonus wallet updated!'}`);
        setShowAdjustModal(false);
        await Promise.all([fetchBonusWallets(), loadInitialData()]);
      } else {
        showToast(`❌ ${res?.error || 'Adjustment failed'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Adjustment failed'}`);
    } finally {
      setIsSubmittingAdjust(false);
    }
  };

  const calculatedRefBonus =
    settings.refBonusEnabled && sampleDeposit >= settings.refMinDeposit
      ? Math.min(settings.refMaxCap, (sampleDeposit * settings.refBonusPercent) / 100).toFixed(2)
      : '0.00';

  return (
    <div className="enqu-rewards-desk">
      <style>{`
        .enqu-rewards-desk {
          width: 100%;
          max-width: 100%;
          min-width: 0;
          box-sizing: border-box;
          padding: 22px 24px;
          background: var(--panel, #e8e6e9);
          min-height: 100vh;
          overflow-x: hidden;
          font-family: Urbanist, "Helvetica Neue", Arial, sans-serif;
          color: #1b1b1b;
        }
        .enqu-rewards-container {
          max-width: 1400px;
          margin: 0 auto;
          width: 100%;
          min-width: 0;
        }
        .enqu-top { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; flex-wrap: wrap; }
        .enqu-top h1 { font-size: 26px; font-weight: 700; letter-spacing: -0.3px; flex: 1; color: #1b1b1b; margin: 0; }
        .enqu-pillbox { background: #ffffff; border-radius: 20px; padding: 7px 15px; font-size: 13px; font-weight: 600; color: #707070; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
        .enqu-grid { display: grid; gap: 16px; margin-bottom: 20px; }
        .enqu-g3 { grid-template-columns: repeat(3, 1fr); }
        .enqu-g2 { grid-template-columns: 1.65fr 1fr; }
        .enqu-card { background: #ffffff; border-radius: 20px; padding: 20px 22px; min-width: 0; max-width: 100%; box-shadow: 0 2px 6px rgba(0,0,0,0.03); border: 1px solid #e9e9ea; }
        .enqu-card.dark { background: linear-gradient(135deg, #1c1e1d, #2a2d2b 55%, #1a1c1b); color: #ffffff; border: 0; }
        .enqu-card h3 { font-size: 17px; font-weight: 700; margin: 0 0 16px; display: flex; align-items: center; gap: 8px; }
        .enqu-lab { font-size: 13px; color: #707070; font-weight: 600; }
        .enqu-card.dark .enqu-lab { color: #e5e5e5; }
        .enqu-val { font-size: 26px; font-weight: 800; margin: 8px 0 6px; letter-spacing: -0.5px; }
        .enqu-tr { font-size: 12.5px; color: #707070; font-weight: 500; }
        .enqu-card.dark .enqu-tr { color: #b3b3b3; }
        .enqu-tabs { display: flex; gap: 8px; overflow-x: auto; margin-bottom: 20px; padding-bottom: 4px; }
        .enqu-tabs button { background: #ffffff; border: 1px solid #e9e9ea; padding: 9px 18px; font-size: 13.5px; font-weight: 700; border-radius: 20px; color: #1b1b1b; cursor: pointer; white-space: nowrap; transition: all 0.15s ease; }
        .enqu-tabs button:hover { background: #f4f4f5; }
        .enqu-tabs button.on { background: #1f2220; color: #ffffff; border-color: #1f2220; box-shadow: 0 4px 12px rgba(0,0,0,0.15); }
        .enqu-input { width: 100%; box-sizing: border-box; background: #e9e9ea; border: 0; border-radius: 12px; padding: 10px 14px; font: inherit; font-weight: 600; color: #1b1b1b; outline: none; }
        .enqu-input:focus { box-shadow: 0 0 0 2px #1f2220; }
        .enqu-select { width: 100%; box-sizing: border-box; background: #e9e9ea; border: 0; border-radius: 12px; padding: 10px 14px; font: inherit; font-weight: 600; color: #1b1b1b; outline: none; cursor: pointer; }
        .enqu-btn { font: inherit; font-size: 13.5px; font-weight: 700; border: 0; border-radius: 14px; padding: 9px 18px; cursor: pointer; transition: all 0.15s ease; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
        .enqu-btn.dark { background: #1f2220; color: #ffffff; }
        .enqu-btn.dark:hover { background: #333835; }
        .enqu-btn.grey { background: #e9e9ea; color: #1b1b1b; }
        .enqu-btn.grey:hover { background: #dedede; }
        .enqu-btn.danger { background: #ef4444; color: #ffffff; }
        .enqu-toggle { width: 44px; height: 24px; border-radius: 12px; background: #e9e9ea; position: relative; cursor: pointer; border: 0; padding: 0; transition: background 0.2s ease; flex-shrink: 0; }
        .enqu-toggle::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #ffffff; box-shadow: 0 1px 3px rgba(0,0,0,0.3); transition: transform 0.2s ease; }
        .enqu-toggle.on { background: #1f2220; }
        .enqu-toggle.on::after { transform: translateX(20px); }
        .enqu-table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
        .enqu-table th { text-align: left; color: #707070; font-weight: 600; font-size: 12.5px; padding: 10px; border-bottom: 1px solid #d9d9db; }
        .enqu-table td { padding: 11px 10px; font-weight: 600; border-bottom: 1px solid #f1f1f2; white-space: nowrap; vertical-align: middle; }
        .enqu-table tr:hover td { background: #f9f9fa; }
        .enqu-tag { display: inline-block; font-size: 11.5px; font-weight: 700; padding: 3px 10px; border-radius: 10px; }
        .enqu-tag.ok { background: #e4f1e8; color: #1f6a37; }
        .enqu-tag.warn { background: #fef3c7; color: #92400e; }
        .enqu-tag.bad { background: #fee2e2; color: #991b1b; }
        .enqu-form-2col { display: grid; grid-template-columns: 1.2fr 1fr; gap: 12px; }
        .enqu-form-3col { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
        @media (max-width: 960px) {
          .enqu-g3 { grid-template-columns: 1fr; }
          .enqu-g2 { grid-template-columns: 1fr; }
        }
        @media (max-width: 640px) {
          .enqu-rewards-desk { padding: 14px 12px !important; }
          .enqu-form-2col, .enqu-form-3col { grid-template-columns: 1fr; }
          .enqu-val { font-size: 21px; }
        }
      `}</style>

      <div className="enqu-rewards-container">
        <EnquDeskHeader
          title="Bonus & Rewards"
          subtitle="Configure registration & referral bonus rules, audit player bonus wallets, and issue manual adjustments"
          badge="Live Rules"
        />

        <div className="enqu-top">
          <h1>🎁 Bonus &amp; Reward Management</h1>
          <div className="enqu-pillbox">
            <span style={{ color: '#10b981', marginRight: '6px' }}>●</span>
            {isLoading ? 'Syncing...' : 'Live Neon Rules'}
          </div>
        </div>

        {/* 3 Top KPI Cards */}
        <div className="enqu-grid enqu-g3">
          <div className="enqu-card dark">
            <div className="enqu-lab">Active Bonus Wallets</div>
            <div className="enqu-val">ETB {fmt(kpis.bonusWallets.totalEtb)}</div>
            <div className="enqu-tr">{kpis.bonusWallets.label}</div>
          </div>

          <div className="enqu-card">
            <div className="enqu-lab">Total Bonuses Credited</div>
            <div className="enqu-val">ETB {fmt(kpis.rewardsPaid.totalEtb)}</div>
            <div className="enqu-tr">{kpis.rewardsPaid.label}</div>
          </div>

          <div className="enqu-card">
            <div className="enqu-lab">Rewarded Referrals</div>
            <div className="enqu-val">{kpis.referrals.rewardedCount.toLocaleString('en-US')}</div>
            <div className="enqu-tr">
              ETB {fmt(kpis.referrals.rewardedEtb)} paid · {kpis.referrals.label}
            </div>
          </div>
        </div>

        {/* 3 Navigation Tabs */}
        <div className="enqu-tabs">
          <button type="button" className={activeTab === 'settings' ? 'on' : ''} onClick={() => setActiveTab('settings')}>
            Bonus Settings
          </button>
          <button type="button" className={activeTab === 'wallets' ? 'on' : ''} onClick={() => setActiveTab('wallets')}>
            Bonus Wallets
          </button>
          <button type="button" className={activeTab === 'history' ? 'on' : ''} onClick={() => setActiveTab('history')}>
            Bonus History
          </button>
        </div>

        {/* TAB 1: BONUS SETTINGS & LIVE PREVIEW CALCULATOR */}
        {activeTab === 'settings' && (
          <div className="enqu-grid enqu-g2">
            <div className="enqu-card">
              <h3>Bonus Rules Configuration</h3>
              <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
                {/* Registration Bonus */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '12px' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '15px' }}>Registration Welcome Bonus</div>
                      <div style={{ fontSize: '12.5px', color: '#707070' }}>
                        Credited automatically on Telegram &amp; Web signup to the player&apos;s bonus wallet (playable, non-withdrawable).
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`enqu-toggle ${settings.regBonusEnabled ? 'on' : ''}`}
                      onClick={() => setSettings(s => ({ ...s, regBonusEnabled: !s.regBonusEnabled }))}
                      aria-label="Toggle registration bonus"
                    />
                  </div>
                  <div className="enqu-form-2col">
                    <div>
                      <label style={{ fontSize: '12px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Bonus per new player (ETB)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        className="enqu-input"
                        value={settings.regBonusAmount}
                        onChange={e => setSettings(s => ({ ...s, regBonusAmount: Math.max(0, parseFloat(e.target.value) || 0) }))}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '12px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Expires after (days, 0 = never)
                      </label>
                      <input
                        type="number"
                        min="0"
                        className="enqu-input"
                        value={settings.regBonusExpiresDays}
                        onChange={e => setSettings(s => ({ ...s, regBonusExpiresDays: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                      />
                    </div>
                  </div>
                </div>

                {/* Referral Bonus */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '12px' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '15px' }}>Referral First-Deposit Bonus</div>
                      <div style={{ fontSize: '12.5px', color: '#707070' }}>
                        Credited to the referrer&apos;s bonus wallet when their invited friend&apos;s first deposit is approved.
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`enqu-toggle ${settings.refBonusEnabled ? 'on' : ''}`}
                      onClick={() => setSettings(s => ({ ...s, refBonusEnabled: !s.refBonusEnabled }))}
                      aria-label="Toggle referral bonus"
                    />
                  </div>
                  <div className="enqu-form-3col">
                    <div>
                      <label style={{ fontSize: '12px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Percent of 1st deposit (%)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        max="100"
                        className="enqu-input"
                        value={settings.refBonusPercent}
                        onChange={e => setSettings(s => ({ ...s, refBonusPercent: Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)) }))}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '12px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Minimum 1st deposit (ETB)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        className="enqu-input"
                        value={settings.refMinDeposit}
                        onChange={e => setSettings(s => ({ ...s, refMinDeposit: Math.max(0, parseFloat(e.target.value) || 0) }))}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '12px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Maximum cap (ETB)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        className="enqu-input"
                        value={settings.refMaxCap}
                        onChange={e => setSettings(s => ({ ...s, refMaxCap: Math.max(0, parseFloat(e.target.value) || 0) }))}
                      />
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '12px', borderTop: '1px solid #f1f1f2', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ fontSize: '12.5px', color: '#707070' }}>Every rule change is logged in the audit trail.</div>
                  <button type="submit" className="enqu-btn dark" disabled={isSavingSettings}>
                    {isSavingSettings ? 'Saving...' : 'Save bonus settings'}
                  </button>
                </div>
              </form>
            </div>

            {/* Right Column: Live Preview & Rule Audit Logs */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
              <div className="enqu-card dark">
                <h3>Live Referral &amp; Welcome Preview</h3>
                <label style={{ fontSize: '12.5px', color: '#e5e5e5', fontWeight: 600, display: 'block', marginBottom: '6px' }}>
                  Sample Friend 1st Deposit (ETB)
                </label>
                <input
                  type="number"
                  value={sampleDeposit}
                  onChange={e => setSampleDeposit(Math.max(0, parseFloat(e.target.value) || 0))}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    background: 'rgba(255, 255, 255, 0.12)',
                    border: '1px solid rgba(255, 255, 255, 0.2)',
                    borderRadius: '12px',
                    padding: '10px 14px',
                    color: '#ffffff',
                    fontWeight: 700,
                    fontSize: '15px',
                    outline: 'none',
                    marginBottom: '16px'
                  }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13.5px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#b3b3b3' }}>● New player signup bonus</span>
                    <span style={{ fontWeight: 700 }}>
                      ETB {settings.regBonusEnabled ? fmt(settings.regBonusAmount) : '0.00'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#b3b3b3' }}>● Referrer reward ({settings.refBonusPercent}%)</span>
                    <span style={{ fontWeight: 700, color: '#34d399' }}>ETB {calculatedRefBonus}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#b3b3b3' }}>● Min qualifying deposit</span>
                    <span style={{ fontWeight: 700 }}>ETB {fmt(settings.refMinDeposit)}</span>
                  </div>
                </div>
              </div>

              <div className="enqu-card">
                <h3>Recent Rule Changes</h3>
                {auditLogs.length === 0 ? (
                  <div style={{ padding: '20px 12px', textAlign: 'center', color: '#707070', fontSize: '13px' }}>
                    No rule changes recorded yet. Updates will appear here.
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="enqu-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>By</th>
                          <th>Change</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.slice(0, 6).map(log => (
                          <tr key={log.id}>
                            <td style={{ color: '#707070', fontSize: '12px' }}>
                              {new Date(log.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                            </td>
                            <td style={{ color: '#1b1b1b', fontSize: '12.5px' }}>{log.by}</td>
                            <td style={{ color: '#475569', fontSize: '12px', whiteSpace: 'normal', minWidth: '180px' }}>{log.change}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: BONUS WALLETS PLAYER DIRECTORY */}
        {activeTab === 'wallets' && (
          <div className="enqu-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <h3 style={{ margin: 0 }}>Player Bonus Wallets</h3>
              <input
                type="text"
                placeholder="Search player name, phone, @username..."
                className="enqu-input"
                style={{ width: '280px', maxWidth: '100%', padding: '8px 12px', fontSize: '13px' }}
                value={walletsSearch}
                onChange={e => {
                  setWalletsSearch(e.target.value);
                  setWalletsPage(1);
                  fetchBonusWallets(1, e.target.value);
                }}
              />
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="enqu-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th>Bonus Wallet</th>
                    <th>Withdrawable</th>
                    <th>Status</th>
                    <th>Joined</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingWallets ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '30px', color: '#707070' }}>
                        Loading player bonus wallets...
                      </td>
                    </tr>
                  ) : walletsList.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '30px', color: '#707070' }}>
                        No players found matching query.
                      </td>
                    </tr>
                  ) : (
                    walletsList.map(player => (
                      <tr key={player.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{ width: '30px', height: '30px', borderRadius: '50%', background: '#e9e9ea', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: '12px', flexShrink: 0 }}>
                              {(player.name || 'P').charAt(0).toUpperCase()}
                            </div>
                            <div>
                              <div style={{ fontWeight: 700 }}>{player.name}</div>
                              <div style={{ fontSize: '12px', color: '#707070' }}>{player.username || player.phone}</div>
                            </div>
                          </div>
                        </td>
                        <td style={{ color: '#059669', fontWeight: 800 }}>ETB {fmt(player.bonus)}</td>
                        <td style={{ color: '#1b1b1b' }}>ETB {fmt(player.wallet)}</td>
                        <td>
                          <span className={`enqu-tag ${player.status === 'Active' ? 'ok' : 'bad'}`}>
                            {player.status}
                          </span>
                        </td>
                        <td style={{ color: '#707070', fontSize: '12px' }}>
                          {new Date(player.joinedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="enqu-btn grey"
                            style={{ padding: '5px 12px', fontSize: '12px' }}
                            onClick={() => openAdjust(player)}
                          >
                            Adjust +/-
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px', alignItems: 'center' }}>
              <button
                type="button"
                className="enqu-btn grey"
                disabled={walletsPage <= 1}
                onClick={() => {
                  const p = Math.max(1, walletsPage - 1);
                  setWalletsPage(p);
                  fetchBonusWallets(p, walletsSearch);
                }}
              >
                Previous
              </button>
              <span style={{ fontSize: '13px', fontWeight: 600, color: '#707070', padding: '0 8px' }}>
                Page {walletsPage} of {walletsTotalPages}
              </span>
              <button
                type="button"
                className="enqu-btn grey"
                disabled={walletsPage >= walletsTotalPages}
                onClick={() => {
                  const p = Math.min(walletsTotalPages, walletsPage + 1);
                  setWalletsPage(p);
                  fetchBonusWallets(p, walletsSearch);
                }}
              >
                Next
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: BONUS HISTORY LEDGER */}
        {activeTab === 'history' && (
          <div className="enqu-card">
            <div style={{ marginBottom: '16px' }}>
              <h3 style={{ margin: 0 }}>Bonus &amp; Referral History</h3>
              <div style={{ fontSize: '12.5px', color: '#707070', marginTop: '2px' }}>
                Live ledger of Welcome Registration, Referral Commission, and Admin Bonus Adjustments.
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="enqu-table">
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Player</th>
                    <th>Reward Type</th>
                    <th>Amount</th>
                    <th>Bonus After</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingHistory ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '30px', color: '#707070' }}>
                        Loading bonus history...
                      </td>
                    </tr>
                  ) : historyList.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '30px', color: '#707070' }}>
                        No bonus transactions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    historyList.map(h => (
                      <tr key={h.id}>
                        <td style={{ fontFamily: 'monospace', fontSize: '12px', color: '#707070' }}>
                          {h.referenceCode || `#${String(h.id).slice(-6)}`}
                        </td>
                        <td>
                          <div style={{ fontWeight: 700 }}>{h.playerName}</div>
                          <div style={{ fontSize: '12px', color: '#707070' }}>{h.phone}</div>
                        </td>
                        <td style={{ fontWeight: 600 }}>{h.rewardType}</td>
                        <td style={{ fontWeight: 800, color: h.amount >= 0 ? '#059669' : '#dc2626' }}>
                          {h.amount >= 0 ? `+${fmt(h.amount)}` : fmt(h.amount)} ETB
                        </td>
                        <td style={{ color: '#1b1b1b' }}>ETB {fmt(h.balanceAfter)}</td>
                        <td style={{ color: '#707070', fontSize: '12px' }}>
                          {new Date(h.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ADJUST BONUS MODAL */}
        {showAdjustModal && adjustPlayer && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 99999,
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              backdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px'
            }}
            onClick={() => setShowAdjustModal(false)}
          >
            <div
              style={{
                maxWidth: '460px',
                width: '100%',
                background: '#ffffff',
                borderRadius: '24px',
                padding: '26px 24px',
                boxShadow: '0 25px 60px -15px rgba(0,0,0,0.4)',
                border: '1px solid #e2e8f0'
              }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>Adjust Bonus Wallet</h3>
                <button
                  type="button"
                  onClick={() => setShowAdjustModal(false)}
                  style={{ background: 'transparent', border: 0, fontSize: '20px', cursor: 'pointer', color: '#707070' }}
                >
                  ✕
                </button>
              </div>

              <div style={{ background: '#f8fafc', padding: '10px 14px', borderRadius: '12px', marginBottom: '16px', fontSize: '13px' }}>
                <div style={{ fontWeight: 700, color: '#1e293b' }}>{adjustPlayer.name}</div>
                <div style={{ color: '#64748b', fontSize: '12px' }}>
                  Current Bonus: <strong style={{ color: '#059669' }}>ETB {fmt(adjustPlayer.bonus)}</strong> · Cash: ETB {fmt(adjustPlayer.wallet)}
                </div>
              </div>

              <form onSubmit={handleSubmitAdjust} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <button
                    type="button"
                    className={`enqu-btn ${adjustType === 'add' ? 'dark' : 'grey'}`}
                    onClick={() => setAdjustType('add')}
                  >
                    ➕ Credit Bonus
                  </button>
                  <button
                    type="button"
                    className={`enqu-btn ${adjustType === 'deduct' ? 'danger' : 'grey'}`}
                    onClick={() => setAdjustType('deduct')}
                  >
                    ➖ Deduct Bonus
                  </button>
                </div>

                <div>
                  <label style={{ fontSize: '12.5px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                    Amount (ETB)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="enqu-input"
                    placeholder="e.g. 25.00"
                    value={adjustAmount}
                    onChange={e => setAdjustAmount(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label style={{ fontSize: '12.5px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                    Reason Category
                  </label>
                  <select className="enqu-select" value={adjustReason} onChange={e => setAdjustReason(e.target.value)}>
                    <option value="Correction">Administrative Correction</option>
                    <option value="Promotion">Promotional Reward</option>
                    <option value="Contest">Contest / Tournament Prize</option>
                    <option value="Loyalty">VIP Loyalty Compensation</option>
                    <option value="Compliance">Security / Compliance Adjustment</option>
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '12.5px', color: '#707070', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                    Audit Trail Note (Required)
                  </label>
                  <textarea
                    className="enqu-input"
                    style={{ minHeight: '70px', resize: 'vertical' }}
                    placeholder="Explain why this bonus adjustment is being made..."
                    value={adjustNote}
                    onChange={e => setAdjustNote(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                  <button type="button" className="enqu-btn grey" style={{ flex: 1 }} onClick={() => setShowAdjustModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="enqu-btn dark" style={{ flex: 1.5 }} disabled={isSubmittingAdjust}>
                    {isSubmittingAdjust ? 'Applying...' : 'Confirm Adjustment'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
