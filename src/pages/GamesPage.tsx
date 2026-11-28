import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useApp } from '../context/AppContext.tsx';
import { apiClient } from '../services/apiClient.ts';
import { BigBingoCard } from '../components/games/BigBingoCard.tsx';
import { FastKenoHeroCard } from '../components/games/FastKenoHeroCard.tsx';
import { GameModeSwitcher, LobbyGameMode } from '../components/games/GameModeSwitcher.tsx';
import { MoreGamesGrid } from '../components/games/MoreGamesGrid.tsx';
import { TreasureRewardBanner } from '../components/games/TreasureRewardBanner.tsx';

const formatCountdown = (ms: number): string => {
  if (ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
};

export const GamesPage: React.FC = () => {
  const { t, lang } = useLanguage();
  const { isAuthenticated, user } = useAuth();
  const { showToast } = useApp();
  const [canShowKeno, setCanShowKeno] = useState<boolean>(false);
  const [activeGameMode, setActiveGameMode] = useState<LobbyGameMode>('bingo');
  const [dropStatus, setDropStatus] = useState<{
    active: boolean;
    state?: 'upcoming' | 'claimable' | 'cooldown' | 'wager_locked';
    canClaim: boolean;
    nextClaimAt?: string | null;
    recentGamesPlayed?: number;
    campaign?: {
      id: number;
      title: string;
      amount: number;
      claimIntervalHours: number;
      eligibleGames: string;
      windowStart?: string | null;
      windowEnd?: string | null;
      totalClaims?: number;
      minGamesRequired?: number;
      bannerImageUrl?: string | null;
    };
  } | null>(null);
  const [isClaimingDrop, setIsClaimingDrop] = useState<boolean>(false);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const lastAutoRefreshAttemptRef = React.useRef<{ key: string; count: number; lastAt: number }>({
    key: '',
    count: 0,
    lastAt: 0
  });

  useEffect(() => {
    let active = true;
    apiClient.keno.getFeatureFlag()
      .then(res => {
        if (active && res && typeof res.visible === 'boolean') {
          setCanShowKeno(res.visible);
          if (!res.visible) setActiveGameMode('bingo');
        }
      })
      .catch(() => {
        if (active) setCanShowKeno(false);
      });
    return () => { active = false; };
  }, [isAuthenticated, user?.id]);

  useEffect(() => {
    let active = true;
    if (!isAuthenticated) {
      setDropStatus(null);
      return;
    }
    apiClient.bonusDrop
      .getStatus()
      .then(res => {
        if (active && res?.success) {
          if (res.serverNow) {
            setServerOffsetMs(new Date(res.serverNow).getTime() - Date.now());
          }
          setDropStatus(res);
        }
      })
      .catch(() => {
        if (active) setDropStatus(null);
      });
    return () => { active = false; };
  }, [isAuthenticated, user?.id]);

  // 1-second live FOMO countdown ticker & server-synced 00:00:00 auto-flip with bounded retry
  useEffect(() => {
    if (!dropStatus?.active || !dropStatus.campaign) return;
    const timer = setInterval(() => {
      const clientNow = Date.now();
      setNowTick(clientNow);
      const syncedNow = clientNow + serverOffsetMs;

      const camp = dropStatus.campaign!;
      const targetStr =
        dropStatus.state === 'upcoming'
          ? camp.windowStart
          : dropStatus.state === 'cooldown'
          ? dropStatus.nextClaimAt
          : camp.windowEnd;
      if (targetStr) {
        const targetMs = new Date(targetStr).getTime();
        if (targetMs > 0 && syncedNow >= targetMs) {
          const transitionKey = `${dropStatus.state}:${targetStr}`;
          const prev = lastAutoRefreshAttemptRef.current;
          const sameKey = prev.key === transitionKey;
          const count = sameKey ? prev.count : 0;
          if (count < 4 && clientNow - prev.lastAt >= 1500) {
            lastAutoRefreshAttemptRef.current = {
              key: transitionKey,
              count: count + 1,
              lastAt: clientNow
            };
            apiClient.bonusDrop
              .getStatus()
              .then(res => {
                if (res?.success) {
                  if (res.serverNow) {
                    setServerOffsetMs(new Date(res.serverNow).getTime() - Date.now());
                  }
                  setDropStatus(res);
                }
              })
              .catch(() => {});
          }
        }
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [dropStatus?.active, dropStatus?.state, dropStatus?.nextClaimAt, dropStatus?.campaign, serverOffsetMs]);

  const handleClaimBonusDrop = async () => {
    if (isClaimingDrop) return;
    try {
      setIsClaimingDrop(true);
      const res = await apiClient.bonusDrop.claim();
      if (res?.success) {
        showToast(res.message || '🎉 Bonus claimed! Usable on Bingo & Fast Keno.');
        const refreshed = await apiClient.bonusDrop.getStatus().catch(() => null);
        if (refreshed?.success) setDropStatus(refreshed);
      } else {
        showToast(`⚠️ ${res?.error || 'Could not claim bonus right now'}`);
      }
    } catch (err: any) {
      showToast(`⚠️ ${err.message || 'Could not claim bonus right now'}`);
    } finally {
      setIsClaimingDrop(false);
    }
  };

  return (
    <div className="page active page-lobby-fresh" id="page-games">
      <main className="lobby-content-scroll-container">
        {/* 1. "Ready to Play?" Mini Banner */}
        <div className="lobby-ready-play-card">
          <div className="ready-lemon-slice-bg"></div>
          <div className="ready-text-group">
            <h2 className="ready-title-bold">{t('games.readyToPlay')}</h2>
            <p className="ready-subtitle-txt">
              {t('games.startWinning')}
            </p>
          </div>

          <div className="ready-balls-cluster">
            <div className="mini-3d-ball ball-y7">
              <span className="ball-digit">7</span>
            </div>
            <div className="mini-3d-ball ball-g3">
              <span className="ball-digit">3</span>
            </div>
            <div className="mini-3d-ball ball-y1">
              <span className="ball-digit">1</span>
            </div>
          </div>
        </div>

        {/* 1b. Scheduled All-Games Bonus Drop FOMO Countdown Banner (Non-blocking) */}
        {isAuthenticated && dropStatus?.active && dropStatus.campaign && (() => {
          const camp = dropStatus.campaign!;
          const targetTimeStr =
            dropStatus.state === 'upcoming'
              ? camp.windowStart
              : dropStatus.state === 'cooldown'
              ? dropStatus.nextClaimAt
              : camp.windowEnd;
          const targetMs = targetTimeStr ? new Date(targetTimeStr).getTime() : 0;
          const remainingMs = targetMs > 0 ? Math.max(0, targetMs - (nowTick + serverOffsetMs)) : 0;
          const countdownText = targetMs > 0 ? formatCountdown(remainingMs) : '';
          const minGames = camp.minGamesRequired || 0;
          const gamesPlayed = dropStatus.recentGamesPlayed || 0;
          const pct = minGames > 0 ? Math.min(100, Math.round((gamesPlayed / minGames) * 100)) : 100;

          return (
            <div
              style={{
                background: 'linear-gradient(135deg, #0b1120 0%, #1e293b 50%, #064e3b 100%)',
                borderRadius: '18px',
                padding: '13px 14px',
                marginBottom: '12px',
                border: '1.5px solid rgba(250, 204, 21, 0.45)',
                boxShadow: '0 8px 24px rgba(15, 23, 42, 0.35)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 900,
                        padding: '2px 7px',
                        borderRadius: '999px',
                        background: dropStatus.canClaim ? '#ef4444' : 'rgba(250, 204, 21, 0.18)',
                        color: dropStatus.canClaim ? '#ffffff' : '#facc15',
                        letterSpacing: '0.4px'
                      }}
                    >
                      {dropStatus.state === 'upcoming'
                        ? '⏳ UPCOMING DROP'
                        : dropStatus.canClaim
                        ? '🔥 LIVE NOW'
                        : dropStatus.state === 'wager_locked'
                        ? '🎯 PLAY TO UNLOCK'
                        : '⏱️ COOLDOWN'}
                    </span>
                    {(camp.totalClaims || 0) > 0 && (
                      <span style={{ fontSize: '10.5px', color: '#86efac', fontWeight: 700 }}>
                        ⚡ {(camp.totalClaims || 0).toLocaleString('en-US')}+ claimed
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: '14px', fontWeight: 800, color: '#facc15', marginTop: '4px' }}>
                    🎁 {camp.title}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#e2e8f0', marginTop: '2px' }}>
                    {lang === 'am'
                      ? 'ለቢንጎ እና ለፈጣን ኬኖ (ሁሉም ጨዋታዎች) የሚውል ነፃ ቦነስ'
                      : 'Usable across all games · Bingo & Fast Keno'}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px', flexShrink: 0 }}>
                  {countdownText && (
                    <div
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '12.5px',
                        fontWeight: 800,
                        color: '#fef08a',
                        background: 'rgba(0,0,0,0.35)',
                        padding: '4px 9px',
                        borderRadius: '8px',
                        border: '1px solid rgba(250, 204, 21, 0.3)'
                      }}
                    >
                      {dropStatus.state === 'upcoming'
                        ? `DROPS IN ${countdownText}`
                        : dropStatus.state === 'cooldown'
                        ? `NEXT ${countdownText}`
                        : `ENDS ${countdownText}`}
                    </div>
                  )}

                  {dropStatus.canClaim ? (
                    <button
                      type="button"
                      onClick={() => void handleClaimBonusDrop()}
                      disabled={isClaimingDrop}
                      style={{
                        background: 'linear-gradient(135deg, #facc15 0%, #f59e0b 100%)',
                        color: '#0f172a',
                        border: 0,
                        borderRadius: '11px',
                        padding: '7px 14px',
                        fontWeight: 900,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        boxShadow: '0 4px 12px rgba(250, 204, 21, 0.35)'
                      }}
                    >
                      {isClaimingDrop ? 'Claiming...' : `Claim ${camp.amount.toFixed(0)} ETB`}
                    </button>
                  ) : dropStatus.state === 'wager_locked' ? (
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#facc15' }}>
                      {gamesPlayed}/{minGames} game(s) played
                    </span>
                  ) : null}
                </div>
              </div>

              {dropStatus.state === 'wager_locked' && minGames > 0 && (
                <div style={{ marginTop: '8px', background: 'rgba(255,255,255,0.12)', height: '6px', borderRadius: '999px', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: 'linear-gradient(90deg, #facc15, #22c55e)' }} />
                </div>
              )}
            </div>
          );
        })()}

        {/* 2. Hero Feature Card (Bingo or Feature-Gated Fast Keno 80-Ball) */}
        {canShowKeno && (
          <GameModeSwitcher
            activeMode={activeGameMode}
            onSelectMode={setActiveGameMode}
          />
        )}
        {canShowKeno && activeGameMode === 'keno' ? (
          <FastKenoHeroCard />
        ) : (
          <BigBingoCard />
        )}

        {/* 3. "More fun, More wins!" Reward Banner with 75-Ball and Golden Treasure Chest */}
        <TreasureRewardBanner />

        {/* 4. "More Games" 2x2 Grid */}
        <MoreGamesGrid canShowKeno={canShowKeno} />
      </main>
    </div>
  );
};
