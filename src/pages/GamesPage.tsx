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

export const GamesPage: React.FC = () => {
  const { t, lang } = useLanguage();
  const { isAuthenticated, user } = useAuth();
  const { showToast } = useApp();
  const [canShowKeno, setCanShowKeno] = useState<boolean>(false);
  const [activeGameMode, setActiveGameMode] = useState<LobbyGameMode>('bingo');
  const [dropStatus, setDropStatus] = useState<{
    active: boolean;
    canClaim: boolean;
    nextClaimAt?: string | null;
    campaign?: { id: number; title: string; amount: number; claimIntervalHours: number; eligibleGames: string };
  } | null>(null);
  const [isClaimingDrop, setIsClaimingDrop] = useState<boolean>(false);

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
          setDropStatus(res);
        }
      })
      .catch(() => {
        if (active) setDropStatus(null);
      });
    return () => { active = false; };
  }, [isAuthenticated, user?.id]);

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

        {/* 1b. Scheduled All-Games Bonus Drop Claim Banner (Non-blocking) */}
        {isAuthenticated && dropStatus?.active && dropStatus.campaign && (
          <div
            style={{
              background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #14532d 100%)',
              borderRadius: '16px',
              padding: '12px 14px',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              border: '1px solid rgba(250, 204, 21, 0.35)',
              boxShadow: '0 6px 18px rgba(15, 23, 42, 0.25)'
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#facc15', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>🎁</span>
                <span>{dropStatus.campaign.title}</span>
              </div>
              <div style={{ fontSize: '11.5px', color: '#e2e8f0', marginTop: '2px' }}>
                {lang === 'am'
                  ? 'ለቢንጎ እና ለፈጣን ኬኖ (ሁሉም ጨዋታዎች) የሚውል ነፃ ቦነስ'
                  : 'Usable across all games · Bingo & Fast Keno'}
              </div>
            </div>

            {dropStatus.canClaim ? (
              <button
                type="button"
                onClick={() => void handleClaimBonusDrop()}
                disabled={isClaimingDrop}
                style={{
                  background: 'linear-gradient(135deg, #facc15 0%, #eab308 100%)',
                  color: '#0f172a',
                  border: 0,
                  borderRadius: '12px',
                  padding: '8px 14px',
                  fontWeight: 800,
                  fontSize: '12.5px',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0
                }}
              >
                {isClaimingDrop ? 'Claiming...' : `Claim ${dropStatus.campaign.amount.toFixed(0)} ETB`}
              </button>
            ) : (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#94a3b8',
                  background: 'rgba(255,255,255,0.08)',
                  padding: '6px 10px',
                  borderRadius: '10px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0
                }}
              >
                {dropStatus.nextClaimAt
                  ? `Next: ${new Date(dropStatus.nextClaimAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : 'Claimed ✓'}
              </span>
            )}
          </div>
        )}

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
