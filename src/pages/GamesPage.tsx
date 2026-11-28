import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiClient } from '../services/apiClient.ts';
import { BigBingoCard } from '../components/games/BigBingoCard.tsx';
import { FastKenoHeroCard } from '../components/games/FastKenoHeroCard.tsx';
import { GameModeSwitcher, LobbyGameMode } from '../components/games/GameModeSwitcher.tsx';
import { MoreGamesGrid } from '../components/games/MoreGamesGrid.tsx';
import { TreasureRewardBanner } from '../components/games/TreasureRewardBanner.tsx';

export const GamesPage: React.FC = () => {
  const { t } = useLanguage();
  const { isAuthenticated, user } = useAuth();
  const [canShowKeno, setCanShowKeno] = useState<boolean>(false);
  const [activeGameMode, setActiveGameMode] = useState<LobbyGameMode>('bingo');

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

        {/* 2. Hero Feature Card (Bingo 75-Ball or Feature-Gated Fast Keno 80-Ball) */}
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
