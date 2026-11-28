import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useApp } from '../context/AppContext.tsx';
import { apiClient } from '../services/apiClient.ts';
import { telegramService } from '../services/telegramService.ts';
import { StakeRoomSelectorModal } from '../components/games/StakeRoomSelectorModal.tsx';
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
  const { lang } = useLanguage();
  const { isAuthenticated, user } = useAuth();
  const { showToast, switchPage } = useApp();
  const [canShowKeno, setCanShowKeno] = useState<boolean>(false);
  const [canShowAviator, setCanShowAviator] = useState<boolean>(false);
  const [showStakeModal, setShowStakeModal] = useState<boolean>(false);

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
    apiClient.keno
      .getFeatureFlag()
      .then(res => {
        if (active && res && typeof res.visible === 'boolean') {
          setCanShowKeno(res.visible);
        }
      })
      .catch(() => {
        if (active) setCanShowKeno(false);
      });
    apiClient.aviator
      .getFeatureFlag()
      .then(res => {
        if (active && res && typeof res.visible === 'boolean') {
          setCanShowAviator(res.visible);
        }
      })
      .catch(() => {
        if (active) setCanShowAviator(false);
      });
    return () => {
      active = false;
    };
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
    return () => {
      active = false;
    };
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

  const handleOpenBingo = () => {
    telegramService.triggerHaptic('medium');
    setShowStakeModal(true);
  };

  const handleOpenKeno = () => {
    telegramService.triggerHaptic('medium');
    if (canShowKeno) {
      switchPage('keno');
    } else {
      showToast('🚀 Fast Keno is coming soon! Instant Play will be unlocked shortly.');
    }
  };

  const handleOpenAviator = () => {
    telegramService.triggerHaptic('medium');
    if (canShowAviator) {
      switchPage('aviator');
    } else {
      showToast('🚀 Aviator is coming soon! Instant Play will be unlocked in the next release.');
    }
  };

  return (
    <div className="page active page-lobby-fresh" id="page-games">
      <main className="lobby-content-scroll-container" style={{ paddingTop: '10px', paddingBottom: '20px' }}>
        {/* 1. Dark-Gold VIP "Choose Your Favorite Game!" Header Bar */}
        <div
          style={{
            background: 'linear-gradient(125deg, #0b1120 0%, #172554 55%, #854d0e 100%)',
            borderRadius: '18px',
            padding: '10px 14px',
            marginBottom: '12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            boxShadow: '0 6px 18px rgba(15, 23, 42, 0.22)',
            border: '1px solid rgba(250, 204, 21, 0.35)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
            <span style={{ fontSize: '22px', lineHeight: 1, flexShrink: 0 }}>👑</span>
            <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#facc15', lineHeight: 1.15 }}>
              {lang === 'am' ? 'የሚወዱትን ጨዋታ ይምረጡ!' : 'Choose Your Favorite Game!'}
            </div>
          </div>
          <div style={{ fontSize: '11px', fontWeight: 700, color: '#fef9c3', whiteSpace: 'nowrap', flexShrink: 0 }}>
            {lang === 'am' ? 'ይጫወቱ • ይደሰቱ • ያሸንፉ' : 'Play • Enjoy • Win Big'}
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
                padding: '12px 14px',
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

                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#facc15', marginTop: '4px' }}>
                    🎁 {camp.title}
                  </div>
                  <div style={{ fontSize: '11px', color: '#e2e8f0', marginTop: '2px' }}>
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
                        fontSize: '12px',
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
                        fontSize: '12px',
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

        {/* 2. 2-Column Side-by-Side Hero Cards: BINGO + KENO */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '12px',
            marginBottom: '12px'
          }}
        >
          {/* Left Card: BINGO */}
          <div
            onClick={handleOpenBingo}
            role="button"
            tabIndex={0}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleOpenBingo();
              }
            }}
            style={{
              background: 'linear-gradient(180deg, #e0f2fe 0%, #ffffff 62%)',
              borderRadius: '20px',
              padding: '10px',
              border: '1.5px solid #bae6fd',
              boxShadow: '0 6px 18px rgba(14, 116, 144, 0.10)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              cursor: 'pointer'
            }}
          >
            <div
              style={{
                width: '100%',
                aspectRatio: '4 / 3',
                borderRadius: '14px',
                overflow: 'hidden',
                marginBottom: '10px',
                boxShadow: '0 4px 10px rgba(2, 132, 199, 0.18)'
              }}
            >
              <img
                src="/assets/images/bingo-75-hero-lobby.jpg"
                alt="75-Ball Bingo"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            </div>

            <div
              style={{
                background: 'linear-gradient(180deg, #fef08a 0%, #facc15 100%)',
                color: '#0f172a',
                fontSize: '11px',
                fontWeight: 800,
                padding: '3px 10px',
                borderRadius: '999px',
                marginBottom: '5px'
              }}
            >
              75-Ball Bingo
            </div>

            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '10px' }}>
              {lang === 'am' ? 'ይምረጡ፣ ይጫወቱ፣ ያሸንፉ!' : 'Mark, Win, Enjoy!'}
            </div>

            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                handleOpenBingo();
              }}
              style={{
                width: '100%',
                border: 0,
                borderRadius: '999px',
                padding: '9px 10px',
                background: 'linear-gradient(180deg, #facc15 0%, #eab308 100%)',
                color: '#0f172a',
                fontWeight: 900,
                fontSize: '13px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                boxShadow: '0 4px 10px rgba(234, 179, 8, 0.35)'
              }}
            >
              <span>{lang === 'am' ? 'ቢንጎ ይጫወቱ' : 'Play Bingo'}</span>
              <span>→</span>
            </button>
          </div>

          {/* Right Card: KENO */}
          <div
            onClick={handleOpenKeno}
            role="button"
            tabIndex={0}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleOpenKeno();
              }
            }}
            style={{
              background: 'linear-gradient(180deg, #f3e8ff 0%, #ffffff 62%)',
              borderRadius: '20px',
              padding: '10px',
              border: '1.5px solid #e9d5ff',
              boxShadow: '0 6px 18px rgba(107, 33, 168, 0.10)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              cursor: 'pointer'
            }}
          >
            <div
              style={{
                width: '100%',
                aspectRatio: '4 / 3',
                borderRadius: '14px',
                overflow: 'hidden',
                marginBottom: '10px',
                boxShadow: '0 4px 10px rgba(126, 34, 206, 0.18)',
                position: 'relative'
              }}
            >
              <img
                src="/assets/images/fast-keno-hero-exact.png"
                alt="Fast Keno"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
              {!canShowKeno && (
                <span
                  style={{
                    position: 'absolute',
                    top: '6px',
                    right: '6px',
                    background: 'rgba(15, 23, 42, 0.85)',
                    color: '#facc15',
                    fontSize: '9.5px',
                    fontWeight: 800,
                    padding: '2px 6px',
                    borderRadius: '999px'
                  }}
                >
                  SOON
                </span>
              )}
            </div>

            <div
              style={{
                background: 'linear-gradient(180deg, #fef08a 0%, #facc15 100%)',
                color: '#0f172a',
                fontSize: '11px',
                fontWeight: 800,
                padding: '3px 10px',
                borderRadius: '999px',
                marginBottom: '5px'
              }}
            >
              {lang === 'am' ? '80-ኳስ ኬኖ' : 'Pick & Win'}
            </div>

            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '10px' }}>
              {lang === 'am' ? 'ቁጥሮችን ይምረጡ!' : 'Select Numbers, Win!'}
            </div>

            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                handleOpenKeno();
              }}
              style={{
                width: '100%',
                border: 0,
                borderRadius: '999px',
                padding: '9px 10px',
                background: 'linear-gradient(180deg, #9333ea 0%, #6b21a8 100%)',
                color: '#ffffff',
                fontWeight: 900,
                fontSize: '13px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                boxShadow: '0 4px 10px rgba(107, 33, 168, 0.35)'
              }}
            >
              <span>{lang === 'am' ? 'አሁን ይጫወቱ' : 'Play Now'}</span>
              <span>→</span>
            </button>
          </div>
        </div>

        {/* 3. Full-Width Aviator Banner Card */}
        <div
          onClick={handleOpenAviator}
          role="button"
          tabIndex={0}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleOpenAviator();
            }
          }}
          style={{
            position: 'relative',
            borderRadius: '20px',
            overflow: 'hidden',
            marginBottom: '12px',
            minHeight: '165px',
            background: 'linear-gradient(135deg, #0f172a 0%, #3b0764 45%, #7f1d1d 100%)',
            boxShadow: '0 8px 22px rgba(15, 23, 42, 0.28)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center'
          }}
        >
          <img
            src="/assets/images/aviator.png"
            alt="Aviator"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              opacity: 0.9
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(90deg, rgba(9, 13, 28, 0.92) 0%, rgba(9, 13, 28, 0.68) 48%, rgba(9, 13, 28, 0.15) 100%)'
            }}
          />

          <div style={{ position: 'relative', zIndex: 2, padding: '16px', flex: 1 }}>
            <div style={{ fontSize: '26px', fontWeight: 900, fontStyle: 'italic', color: '#ffffff', lineHeight: 1.05, marginBottom: '6px' }}>
              Aviator
            </div>
            <div
              style={{
                display: 'inline-block',
                background: 'linear-gradient(90deg, #dc2626 0%, #b91c1c 100%)',
                color: '#ffffff',
                fontSize: '11px',
                fontWeight: 800,
                padding: '3px 10px',
                borderRadius: '999px',
                marginBottom: '5px'
              }}
            >
              Fly Higher, Cash Out!
            </div>
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#e2e8f0', marginBottom: '10px' }}>
              Watch. Bet. Win!
            </div>
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                handleOpenAviator();
              }}
              style={{
                border: 0,
                borderRadius: '999px',
                padding: '8px 18px',
                background: 'linear-gradient(180deg, #ef4444 0%, #b91c1c 100%)',
                color: '#ffffff',
                fontWeight: 900,
                fontSize: '13px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 4px 12px rgba(220, 38, 38, 0.45)'
              }}
            >
              <span>{lang === 'am' ? 'አሁን ይጫወቱ' : 'Play Now'}</span>
              <span>→</span>
            </button>
          </div>

          <div
            style={{
              position: 'relative',
              zIndex: 2,
              alignSelf: 'flex-end',
              margin: '0 14px 14px 0',
              background: 'rgba(15, 23, 42, 0.85)',
              border: '1.5px solid #ef4444',
              borderRadius: '10px',
              padding: '5px 12px',
              color: '#ffffff',
              fontWeight: 900,
              fontSize: '17px',
              transform: 'rotate(-4deg)'
            }}
          >
            1.98x
          </div>
        </div>

        {/* 4. "More Fun, More Wins!" Reward Banner */}
        <TreasureRewardBanner />
      </main>

      {/* Stake Room Selection Modal for Bingo */}
      <StakeRoomSelectorModal isOpen={showStakeModal} onClose={() => setShowStakeModal(false)} />
    </div>
  );
};
