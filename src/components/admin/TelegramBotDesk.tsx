import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { getApiBase, LIVE_BACKEND_ORIGIN } from '../../config/env.ts';
import { getAdminAuthHeader } from '../../services/apiClient.ts';
import { useAdmin } from '../../context/AdminContext.tsx';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

interface BotStatus {
  isConnected: boolean;
  bot: {
    id: number;
    first_name: string;
    username: string;
  } | null;
  config: {
    hasToken: boolean;
    tokenPreview: string;
    webAppUrl: string;
    channelId: string;
    autoPostMegaWins: boolean;
    megaWinThreshold: number;
    autoPostKenoWins?: boolean;
    kenoWinThreshold?: number;
  };
  metrics: {
    totalTelegramUsers: number;
    activeBotSubscribers: number;
    totalBroadcasts: number;
    channelMembers?: number;
  };
}

interface BroadcastItem {
  id: number;
  title: string;
  message_text: string;
  photo_url?: string;
  button_text?: string;
  button_url?: string;
  target_type: string;
  target_id?: string;
  pin_message: boolean;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  status: string;
  created_at: string;
}

const fmt = (n: number | string) => Number(n || 0).toLocaleString('en-US');

export const TelegramBotDesk: React.FC = () => {
  const { showToast } = useApp();
  const { registerBonus } = useAdmin();

  const [activeTab, setActiveTab] = useState<'ads' | 'chan' | 'start' | 'cfg' | 'hist'>('ads');
  const [targetDest, setTargetDest] = useState<'bot' | 'channel' | 'test'>('channel');

  const [loading, setLoading] = useState<boolean>(true);
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [broadcasts, setBroadcasts] = useState<BroadcastItem[]>([]);
  const [activePromo, setActivePromo] = useState<{
    title: string;
    messageText: string;
    photoUrl: string;
    buttonText: string;
    buttonUrl: string;
  } | null>(null);

  // Campaign Form State
  const [campaignTitle, setCampaignTitle] = useState<string>('Weekend 10,000 ETB Mega Pot Tournament! 🏆');
  const [bannerUrl, setBannerUrl] = useState<string>('/assets/images/bingo-hero-banner.png');
  const [caption, setCaption] = useState<string>(
    '🎉 <b>Weekend Mega Pot Bingo Tournament!</b>\n\n' +
      '💰 Total prize: <b>10,000 ETB!</b>\n' +
      '⚡ Fast deposits by Telebirr and CBE Birr\n' +
      `🎁 New players get <b>${registerBonus} ETB free bonus!</b>\n\n` +
      'ይጫወቱ እና ያሸንፉ! (Play and win!)'
  );
  const [btnText, setBtnText] = useState<string>('🎮 Play Lomi Bingo Now');
  const [btnUrl, setBtnUrl] = useState<string>('https://t.me/LomiBingobot/play');
  const [channelInput, setChannelInput] = useState<string>('@LomiBingoEthiopia');
  const [pinPost, setPinPost] = useState<boolean>(true);

  // Greeting & Profile State
  const [welcomeGreeting, setWelcomeGreeting] = useState<string>(
    '👋 <b>Welcome to Lomi Bingo!</b> 🍋👑\n\n' +
      'Ethiopia’s #1 Live Real-Time Multiplayer Bingo in Telegram.\n' +
      `💰 <b>${registerBonus} ETB Free Welcome Bonus</b> for all new players!\n` +
      '⚡ Instant Cashier Deposits & Withdrawals via Telebirr and CBE.\n\n' +
      'Tap the button below to join live rooms now! 👇'
  );

  // Settings State
  const [webAppUrlInput, setWebAppUrlInput] = useState<string>('');
  const [autoPostMegaWins, setAutoPostMegaWins] = useState<boolean>(false);
  const [megaWinThreshold, setMegaWinThreshold] = useState<string>('500');
  const [autoPostKenoWins, setAutoPostKenoWins] = useState<boolean>(false);
  const [kenoWinThreshold, setKenoWinThreshold] = useState<string>('500');
  const [autoPostAviatorWins, setAutoPostAviatorWins] = useState<boolean>(false);
  const [aviatorWinThreshold, setAviatorWinThreshold] = useState<string>('500');
  const [webhookUrlStatus, setWebhookUrlStatus] = useState<string>('');
  const [campaignMode, setCampaignMode] = useState<'bingo' | 'keno' | 'aviator' | 'dual'>('bingo');
  const [isPostingKenoSpotlight, setIsPostingKenoSpotlight] = useState<boolean>(false);
  const [isPostingAviatorSpotlight, setIsPostingAviatorSpotlight] = useState<boolean>(false);

  // Action Loading States
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [isSavingPromo, setIsSavingPromo] = useState<boolean>(false);
  const [isUpdatingMenu, setIsUpdatingMenu] = useState<boolean>(false);
  const [isSyncingCommands, setIsSyncingCommands] = useState<boolean>(false);
  const [isSavingGreeting, setIsSavingGreeting] = useState<boolean>(false);
  const [isTestingChannel, setIsTestingChannel] = useState<boolean>(false);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
  const [isSyncingWebhook, setIsSyncingWebhook] = useState<boolean>(false);
  const [channelVerified, setChannelVerified] = useState<boolean>(false);
  const [channelStatusNote, setChannelStatusNote] = useState<string>('');

  const TEMPLATES = [
    {
      id: 'welcome',
      icon: '🎁',
      name: `${registerBonus} ETB Welcome Bonus`,
      sub: 'Popular Gift · Amharic & English',
      title: `🎁 ${registerBonus} ETB Welcome Bonus for New Players!`,
      banner: '/assets/images/auth-gift.jpg',
      caption:
        '👋 <b>እንኳን ወደ ሎሚ ቢንጎ በደህና መጡ!</b> 🍋🎁\n' +
        `<b>${registerBonus} ETB Free Welcome Gift!</b>\n\n` +
        `💰 አዲስ ለተመዘገቡ ተጫዋቾች <b>${registerBonus} ETB ነፃ ቦነስ</b> ተዘጋጅቷል!\n` +
        '⚡ ፈጣን ተቀማጭ እና ወጪ ክፍያዎች በቴሌብር እና በሲቢኢ ብር\n' +
        '🎙️ የቀጥታ የድምፅ ጠሪ በአማርኛ እና በእንግሊዝኛ!\n\n' +
        'ካርቴላዎን አሁኑኑ ቆርጠው ይሸለሙ! 👇',
      btn: `🎁 Claim ${registerBonus} ETB Bonus`
    },
    {
      id: 'tournament',
      icon: '🏆',
      name: '10,000 ETB Tournament',
      sub: 'Weekend Mega · Amharic & English',
      title: 'Weekend 10,000 ETB Mega Pot Tournament! 🏆',
      banner: '/assets/images/bingo-hero-banner.png',
      caption:
        '🎉 <b>Weekend Mega Pot Bingo Tournament!</b>\n\n' +
        '💰 Total prize: <b>10,000 ETB!</b>\n' +
        '⚡ Fast deposits by Telebirr and CBE Birr\n' +
        `🎁 New players get <b>${registerBonus} ETB free bonus!</b>\n\n` +
        'ይጫወቱ እና ያሸንፉ! (Play and win!)',
      btn: '🏆 Join Tournament Now'
    },
    {
      id: 'deposit',
      icon: '⚡',
      name: 'Deposit Boost',
      sub: 'Cashier Boost · Amharic & English',
      title: '⚡ Instant Telebirr & CBE Deposit Bonus!',
      banner: '/assets/images/fast-bingo-exact-hero.jpg',
      caption:
        '⚡ <b>ልዩ የተቀማጭ ቦነስ አቅርቦት!</b> 🍋💵\n\n' +
        '💳 በቴሌብር ወይም በሲቢኢ ብር ተቀማጭ ሲያደርጉ <b>ፈጣን ማረጋገጫ</b> ያግኙ!\n' +
        '🎯 ዝቅተኛ ተቀማጭ: 10 ETB ብቻ\n' +
        '⚡ ቅጽበታዊ ራስ-ሰር የሂሳብ ማስተካከያ በካሽየር\n\n' +
        'አሁኑኑ ተቀማጭ ያድርጉ እና የጨዋታ ሚዛንዎን ያሳድጉ! 👇',
      btn: '⚡ Deposit & Play Now'
    },
    {
      id: 'happy_hour',
      mode: 'bingo' as const,
      icon: '🌙',
      name: 'Prime-Time Peak',
      sub: 'Evening Rush · Amharic & English',
      title: '🌙 Prime-Time Peak Arena — 400–500 ETB Pots!',
      banner: '/assets/images/auth-hero.jpg',
      caption:
        '🌙 <b>የምሽቱ ልዩ የቢንጎ እና ኬኖ ሰዓት!</b> 🍋✨\n\n' +
        '🔥 በ10 ብር ክፍል ውስጥ ከ40–50 ተጫዋቾች ጋር <b>ትልቅ ድል</b> ይጠብቅዎታል!\n' +
        '🎲 400 ካርቴላዎች እና 80-ኳስ ፈጣን ኬኖ ዝግጁ ሆነዋል\n' +
        '⚡ የቀጥታ ፈጣን ክፍያዎች\n\n' +
        'እድልዎን አሁኑኑ ይሞክሩ! 👇',
      btn: '🔥 Play Lomi Now'
    },
    {
      id: 'keno_vip_launch',
      mode: 'keno' as const,
      icon: '🎱',
      name: 'Fast Keno VIP Arena',
      sub: '80-Ball Luxury · ?startapp=keno',
      title: '🎱 LOMI FAST KENO — VIP 80-Ball Arena Live!',
      banner: '/assets/images/fast-keno-hero-exact.png',
      caption:
        '🎱 <b>ሎሚ ፈጣን ኬኖ — VIP 80-ኳስ አሬና!</b> ✨💎\n\n' +
        '🎯 ከ1 እስከ 10 እድለኛ ቁጥሮችን ይምረጡ — በየ60 ሰከንዱ አዲስ እጣ!\n' +
        '🏆 እስከ <b>10,000x</b> የሚደርስ ታላቅ የማባዣ ሽልማት\n' +
        '⚡ ፈጣን ገቢ እና ወጪ በቴሌብር፣ ሲቢኢ እና ኤም-ፔሳ\n\n' +
        '<i>Pick 1–10 lucky numbers &amp; win up to 10,000x every 60 seconds!</i> 👇',
      btn: '🎱 Play Fast Keno Now'
    },
    {
      id: 'keno_10spot',
      mode: 'keno' as const,
      icon: '💎',
      name: '10,000x Keno Jackpot',
      sub: 'High-Roller Spotlight · ?startapp=keno',
      title: '💎 10,000x Fast Keno Jackpot Spotlight!',
      banner: '/assets/images/fast-keno-hero-exact.png',
      caption:
        '💎 <b>10,000x የፈጣን ኬኖ ጃክፖት!</b> 🎱🔥\n\n' +
        '💰 10 ብር ብቻ መድበው እስከ <b>100,000 ETB</b> ድረስ ያሸንፉ!\n' +
        '🔐 100% ፍትሃዊ SHA-256 Provably Fair RNG\n' +
        '⚡ ቅጽበታዊ የአሸናፊነት ክፍያ ወደ ዋሌትዎ\n\n' +
        'ቁጥሮችዎን አሁኑኑ ይምረጡ! 👇',
      btn: '💎 Claim 10,000x Keno Shot'
    },
    {
      id: 'aviator_crash_launch',
      mode: 'aviator' as const,
      icon: '✈️',
      name: 'Aviator Crash Arena',
      sub: 'Live Multiplier · ?startapp=aviator',
      title: '✈️ LOMI AVIATOR — Live Crash Multiplier Arena!',
      banner: '/assets/images/aviator.png',
      caption:
        '✈️ <b>ሎሚ አቪዬተር — ቀጥታ የበረራ ጨዋታ!</b> 🚀🔥\n\n' +
        '📈 ከ1 ETB ጀምረው ሁለት ውርርዶችን በአንድ ጊዜ ያስይዙ — <b>አውሮፕላኑ ሳይበር Cash Out ያድርጉ!</b>\n' +
        '🤖 Auto-Bet እና Auto-Cashout አገልግሎት ዝግጁ ነው\n' +
        '⚡ ፈጣን ገቢ እና ወጪ በቴሌብር፣ ሲቢኢ እና ኤም-ፔሳ\n\n' +
        '<i>Watch the curve rise &amp; cash out live at 2x, 10x, 100x+!</i> 👇',
      btn: '✈️ Fly Aviator Now'
    },
    {
      id: 'aviator_100x_flight',
      mode: 'aviator' as const,
      icon: '🚀',
      name: '100x+ High-Flight VIP',
      sub: 'Dual Slot Cashout · ?startapp=aviator',
      title: '🚀 High-Altitude 100x+ Aviator Flight Drops!',
      banner: '/assets/images/aviator.png',
      caption:
        '🚀 <b>100x+ የአቪዬተር ልዩ በረራዎች ተጀምረዋል!</b> ✈️💎\n\n' +
        '🎯 በድርብ ቦታ (Slot 1 &amp; Slot 2) በአንድ በረራ ሁለት ጊዜ ያሸንፉ\n' +
        '🔐 100% ፍትሃዊ SHA-256 Provably Fair Crash Algorithm\n' +
        '💸 ቅጽበታዊ ክፍያ ወደ ዋሌትዎ ያለምንም መዘግየት\n\n' +
        'አሁኑኑ ይሳፈሩ እና ትልቅ ያሸንፉ! 👇',
      btn: '🚀 Board Next Flight'
    },
    {
      id: 'dual_vip',
      mode: 'dual' as const,
      icon: '👑',
      name: 'All-Games VIP Arena',
      sub: 'Bingo + Keno + Aviator Promo',
      title: '👑 Lomi VIP Casino: Bingo, Fast Keno & Aviator Live!',
      banner: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=800&auto=format&fit=crop&q=80',
      caption:
        '👑 <b>ሎሚ VIP ካዚኖ — ቢንጎ፣ ፈጣን ኬኖ እና አቪዬተር በአንድ ላይ!</b> 🍋🎱✈️\n\n' +
        '🎲 <b>Live Bingo:</b> 10, 20, 50 &amp; 100 ETB ክፍሎች በቀጥታ\n' +
        '🎱 <b>Fast Keno:</b> በየ60 ሰከንዱ እስከ <b>10,000x</b> ሽልማት\n' +
        '✈️ <b>Aviator Crash:</b> በየሰከንዱ የሚያድግ የቀጥታ ማባዣ\n' +
        `🎁 አዲስ ተጫዋቾች <b>${registerBonus} ETB ነፃ ቦነስ</b> ያገኛሉ!\n\n` +
        'ዛሬውኑ ይቀላቀሉ እና ያሸንፉ! 👇',
      btn: '👑 Enter Lomi VIP Arena'
    }
  ];

  const apiFetch = useCallback(async (endpoint: string, init?: RequestInit): Promise<Response> => {
    const adminHeaders = await getAdminAuthHeader();
    const headers = {
      ...adminHeaders,
      ...(init?.headers || {})
    };
    const options: RequestInit = { ...init, headers };

    try {
      const res = await fetch(`${getApiBase()}${endpoint}`, options);
      if (res.ok || res.status !== 404) {
        return res;
      }
    } catch {}

    return fetch(`${LIVE_BACKEND_ORIGIN}/api${endpoint}`, options);
  }, []);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [statusRes, historyRes, promoRes, profileRes, webhookRes] = await Promise.all([
        apiFetch('/admin/telegram/status'),
        apiFetch('/admin/telegram/broadcasts'),
        apiFetch('/admin/telegram/active-promo'),
        apiFetch('/admin/telegram/bot-profile'),
        apiFetch('/admin/telegram/webhook-info')
      ]);

      if (statusRes.ok) {
        const sData = await statusRes.json();
        if (sData.success) {
          setStatus(sData);
          if (sData.config?.channelId) {
            setChannelInput(sData.config.channelId);
          }
          if (sData.config?.webAppUrl) {
            setWebAppUrlInput(sData.config.webAppUrl);
          }
          setAutoPostMegaWins(Boolean(sData.config?.autoPostMegaWins));
          setMegaWinThreshold(String(sData.config?.megaWinThreshold ?? 500));
          setAutoPostKenoWins(Boolean(sData.config?.autoPostKenoWins));
          setKenoWinThreshold(String(sData.config?.kenoWinThreshold ?? 500));
          setAutoPostAviatorWins(Boolean(sData.config?.autoPostAviatorWins));
          setAviatorWinThreshold(String(sData.config?.aviatorWinThreshold ?? 500));
          if (sData.bot?.username) {
            setBtnUrl(`https://t.me/${sData.bot.username}/play`);
          }
        }
      }

      if (historyRes.ok) {
        const hData = await historyRes.json();
        if (hData.success && Array.isArray(hData.broadcasts)) {
          setBroadcasts(hData.broadcasts);
        }
      }

      if (promoRes.ok) {
        const prData = await promoRes.json();
        if (prData.success && prData.promo) {
          setActivePromo(prData.promo);
        }
      }

      if (profileRes.ok) {
        const pData = await profileRes.json();
        if (pData.success && pData.welcomeText) {
          setWelcomeGreeting(pData.welcomeText);
        }
      }

      if (webhookRes.ok) {
        const wData = await webhookRes.json();
        if (wData.result?.url) {
          setWebhookUrlStatus(wData.result.url);
        }
      }
    } catch (e) {
      console.warn('Telegram desk data load notice:', e);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const insertFormat = (tag: 'b' | 'i') => {
    const ta = document.getElementById('tf_cap') as HTMLTextAreaElement | null;
    if (!ta) return;
    const s = ta.selectionStart;
    const en = ta.selectionEnd;
    const val = ta.value;
    const selected = val.substring(s, en) || (tag === 'b' ? 'bold text' : 'italic text');
    const nextVal = val.slice(0, s) + `<${tag}>` + selected + `</${tag}>` + val.slice(en);
    setCaption(nextVal);
    setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(s + tag.length + 2, en + tag.length + 2);
    }, 0);
  };

  const formatPreviewHtml = (text: string) => {
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return escaped
      .replace(/&lt;(\/?)(b|i)&gt;/g, '<$1$2>')
      .replace(/\n/g, '<br/>');
  };

  const handleApplyTemplate = (tpl: any) => {
    setCampaignTitle(tpl.title);
    setCaption(tpl.caption);
    setBannerUrl(tpl.banner);
    setBtnText(tpl.btn);
    const botUsernameClean = (status?.bot?.username || 'LomiBingobot').replace(/^@/, '');
    setBtnUrl(
      tpl.mode === 'keno'
        ? `https://t.me/${botUsernameClean}/play?startapp=keno`
        : tpl.mode === 'aviator'
          ? `https://t.me/${botUsernameClean}/play?startapp=aviator`
          : `https://t.me/${botUsernameClean}/play`
    );
    showToast(`✨ Loaded template: ${tpl.name}`);
  };

  const handlePostAviatorSpotlight = async () => {
    setIsPostingAviatorSpotlight(true);
    try {
      const targetType = targetDest === 'channel' ? 'channel' : targetDest === 'test' ? 'test' : 'all_users';
      const targetId = targetDest === 'channel' ? channelInput.trim() : undefined;
      const res = await apiFetch('/admin/telegram/aviator-spotlight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType, targetId, pinMessage: false })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`✈️ ${data.message || 'Live Aviator Spotlight posted!'}`);
        void loadData();
      } else {
        showToast(`❌ ${data.error || data.message || 'Failed to post Aviator spotlight'}`);
      }
    } catch {
      showToast('❌ Network error posting Aviator spotlight');
    } finally {
      setIsPostingAviatorSpotlight(false);
    }
  };

  const handlePostKenoSpotlight = async () => {
    setIsPostingKenoSpotlight(true);
    try {
      const targetType = targetDest === 'channel' ? 'channel' : targetDest === 'test' ? 'test' : 'all_users';
      const targetId = targetDest === 'channel' ? channelInput.trim() : undefined;
      const res = await apiFetch('/admin/telegram/keno-spotlight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType, targetId, pinMessage: false })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`🎱 ${data.message || 'Live Keno VIP Spotlight posted!'}`);
        void loadData();
      } else {
        showToast(`❌ ${data.error || data.message || 'Failed to post Keno spotlight'}`);
      }
    } catch {
      showToast('❌ Network error posting Keno spotlight');
    } finally {
      setIsPostingKenoSpotlight(false);
    }
  };

  const handleTestChannel = async () => {
    const ch = channelInput.trim();
    if (!ch) {
      showToast('⚠️ Please enter a channel username');
      return;
    }
    setIsTestingChannel(true);
    try {
      const res = await apiFetch(`/admin/telegram/channel-health?channel=${encodeURIComponent(ch)}`);
      const data = await res.json();
      setChannelStatusNote(data.description || '');
      if (res.ok && data.ok && data.canPost) {
        setChannelVerified(true);
        showToast(`✓ Bot is an administrator in ${ch} and can post messages.`);
      } else {
        setChannelVerified(false);
        showToast(`⚠️ ${data.description || `Bot cannot post to ${ch}. Check admin permissions.`}`);
      }
    } catch {
      setChannelVerified(false);
      showToast('❌ Network error verifying channel');
    } finally {
      setIsTestingChannel(false);
    }
  };

  const handleSetMenuButton = async () => {
    setIsUpdatingMenu(true);
    try {
      const url = webAppUrlInput.trim() || status?.config?.webAppUrl || window.location.origin;
      const res = await apiFetch('/admin/telegram/set-menu-button', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webAppUrl: url, buttonType: 'web_app' })
      });
      const data = await res.json();
      if (data.success) {
        showToast('🎉 Mini App "Play Lomi" menu button synced!');
      } else {
        showToast(`❌ ${data.error || 'Failed to update menu button'}`);
      }
    } catch {
      showToast('❌ Error updating menu button');
    } finally {
      setIsUpdatingMenu(false);
    }
  };

  const handleSyncCommands = async () => {
    setIsSyncingCommands(true);
    try {
      const res = await apiFetch('/admin/telegram/set-commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (data.success) {
        showToast('🎉 Telegram commands (/play, /start, /promo, /help) synced!');
      } else {
        showToast(`❌ ${data.error || 'Failed to sync commands'}`);
      }
    } catch {
      showToast('❌ Failed to sync commands');
    } finally {
      setIsSyncingCommands(false);
    }
  };

  const handleSaveGreeting = async () => {
    if (!welcomeGreeting.trim()) {
      showToast('⚠️ Welcome greeting cannot be empty');
      return;
    }
    setIsSavingGreeting(true);
    try {
      const res = await apiFetch('/admin/telegram/welcome-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ welcomeText: welcomeGreeting.trim() })
      });
      const data = await res.json();
      if (data.success) {
        showToast('🎉 Bot /start welcome greeting saved!');
      } else {
        showToast(`❌ ${data.error || 'Failed to save welcome greeting'}`);
      }
    } catch {
      showToast('❌ Error saving welcome greeting');
    } finally {
      setIsSavingGreeting(false);
    }
  };

  const handleSaveActivePromo = async () => {
    if (!campaignTitle.trim() || !caption.trim()) {
      showToast('⚠️ Title and caption are required for /promo');
      return;
    }
    setIsSavingPromo(true);
    try {
      const res = await apiFetch('/admin/telegram/active-promo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: campaignTitle.trim(),
          messageText: caption.trim(),
          photoUrl: bannerUrl.trim(),
          buttonText: btnText.trim() || '🎮 Play Lomi Bingo',
          buttonUrl: btnUrl.trim()
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast('✓ Saved as active /promo offer inside the bot!');
        void loadData();
      } else {
        showToast(`❌ ${data.error || 'Failed to save active promo'}`);
      }
    } catch {
      showToast('❌ Error saving /promo offer');
    } finally {
      setIsSavingPromo(false);
    }
  };

  const handlePublish = async () => {
    if (!caption.trim()) {
      showToast('⚠️ Please write a caption before publishing');
      return;
    }

    setIsPublishing(true);
    try {
      const targetType = targetDest === 'channel' ? 'channel' : targetDest === 'test' ? 'test' : 'all_users';
      const targetId = targetDest === 'channel' ? channelInput.trim() : undefined;

      const rawBanner = bannerUrl.trim();
      const resolvedPhoto = rawBanner
        ? rawBanner.startsWith('/')
          ? `${(webAppUrlInput.trim() || window.location.origin).replace(/\/$/, '')}${rawBanner}`
          : rawBanner
        : undefined;

      const res = await apiFetch('/admin/telegram/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: campaignTitle.trim() || 'Lomi Bingo Promotion',
          messageText: caption.trim(),
          photoUrl: resolvedPhoto,
          buttonText: btnText.trim() || '🎮 Play Lomi Bingo',
          buttonUrl: btnUrl.trim() || undefined,
          targetType,
          targetId,
          pinMessage: pinPost && targetDest === 'channel'
        })
      });

      const data = await res.json();
      if (data.success) {
        showToast(`🚀 ${data.message || 'Published successfully!'}`);
        void loadData();
      } else {
        showToast(`❌ ${data.error || data.message || 'Broadcast failed'}`);
      }
    } catch {
      showToast('❌ Network error dispatching broadcast');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSaveConfig = async () => {
    setIsSavingConfig(true);
    try {
      const thresholdNum = Number(megaWinThreshold);
      const kenoThresholdNum = Number(kenoWinThreshold);
      const aviatorThresholdNum = Number(aviatorWinThreshold);
      const res = await apiFetch('/admin/telegram/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webAppUrl: webAppUrlInput.trim(),
          channelId: channelInput.trim(),
          autoPostMegaWins,
          megaWinThreshold: Number.isFinite(thresholdNum) && thresholdNum > 0 ? thresholdNum : 500,
          autoPostKenoWins,
          kenoWinThreshold: Number.isFinite(kenoThresholdNum) && kenoThresholdNum > 0 ? kenoThresholdNum : 500,
          autoPostAviatorWins,
          aviatorWinThreshold: Number.isFinite(aviatorThresholdNum) && aviatorThresholdNum > 0 ? aviatorThresholdNum : 500
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast('✓ Bot & channel settings saved cleanly');
        void loadData();
      } else {
        showToast(`❌ ${data.error || 'Failed to save configuration'}`);
      }
    } catch {
      showToast('❌ Network error saving configuration');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSyncWebhook = async () => {
    setIsSyncingWebhook(true);
    try {
      const res = await apiFetch('/admin/telegram/set-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (data.success) {
        showToast(`✓ ${data.message || 'Telegram webhook synchronized'}`);
        void loadData();
      } else {
        showToast(`❌ ${data.error || 'Failed to sync webhook'}`);
      }
    } catch {
      showToast('❌ Error synchronizing webhook');
    } finally {
      setIsSyncingWebhook(false);
    }
  };

  const botSubscribers = status?.metrics?.activeBotSubscribers ?? 0;
  const totalTgUsers = status?.metrics?.totalTelegramUsers ?? 0;
  const campaignsSentCount = broadcasts.length;
  const botName = status?.bot?.first_name || 'Lomi Bingo';
  const botUsername = status?.bot?.username ? `@${status.bot.username}` : '@LomiBingobot';
  const isOnline = Boolean(status?.isConnected);

  return (
    <div className="enqu-desk-shell">
      <EnquDeskHeader
        title="Telegram Bot & Ads"
        subtitle="Broadcast studio, live preview simulator, /start greeting & channel health"
        badge={loading ? 'Syncing...' : isOnline ? `${botUsername} Online` : 'Offline'}
      />

      <div className="tgp">
        {/* 1. Top 4 Metric Cards */}
        <div className="tg-stat-grid">
          <div className="card" style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <span
              className="tg-logo"
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '16px',
                background: '#1679ad',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0
              }}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 4L3 11l6 2 2 6 3-4 4 3z" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div
                  style={{
                    fontSize: '17px',
                    fontWeight: 800,
                    color: 'var(--ink)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {botName}
                </div>
                <span
                  className="b ok"
                  style={{
                    fontSize: '11.5px',
                    padding: '2px 8px',
                    borderRadius: '8px',
                    background: isOnline ? '#e4f1e8' : '#fee2e2',
                    color: isOnline ? '#1f6a37' : '#b0302f',
                    fontWeight: 700,
                    whiteSpace: 'nowrap'
                  }}
                >
                  {isOnline ? '● Online' : '○ Offline'}
                </span>
              </div>
              <div style={{ fontSize: '13px', color: 'var(--mute)', fontWeight: 500 }}>
                {botUsername}
              </div>
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: '13px', color: 'var(--mute)', fontWeight: 600 }}>Bot Subscribers</div>
            <div style={{ fontSize: '26px', fontWeight: 800, color: 'var(--ink)', marginTop: '4px' }}>
              {fmt(botSubscribers)}
            </div>
            <div style={{ fontSize: '12px', color: '#2e9e4f', fontWeight: 600, marginTop: '2px' }}>
              {fmt(totalTgUsers)} total TG players
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: '13px', color: 'var(--mute)', fontWeight: 600 }}>Channel Connection</div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ink)', marginTop: '8px', wordBreak: 'break-word' }}>
              {channelInput || 'Not configured'}
            </div>
            <div style={{ fontSize: '12px', color: channelVerified ? '#2e9e4f' : 'var(--mute)', fontWeight: 600, marginTop: '4px' }}>
              {channelVerified ? '✓ Verified admin post access' : 'Use Test Connection in Promotions'}
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: '13px', color: 'var(--mute)', fontWeight: 600 }}>Campaigns Sent</div>
            <div style={{ fontSize: '26px', fontWeight: 800, color: 'var(--ink)', marginTop: '4px' }}>
              {fmt(campaignsSentCount)}
            </div>
            <div style={{ fontSize: '12px', color: 'var(--mute)', fontWeight: 500, marginTop: '2px' }}>
              Total broadcasts dispatched
            </div>
          </div>
        </div>

        {/* 2. Mini App Controls Strip */}
        <div className="tg-control-strip">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '18px' }}>🍋</span>
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>
                Mini App &ldquo;Play Lomi&rdquo; Menu &amp; Commands
              </div>
              <div style={{ fontSize: '12.5px', color: 'var(--mute)' }}>
                Sync bottom-left Mini App button &amp; slash commands with Telegram Bot API
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="tg-btn k"
              onClick={() => void handleSetMenuButton()}
              disabled={isUpdatingMenu}
            >
              {isUpdatingMenu ? 'Updating...' : 'Update menu button'}
            </button>
            <button
              type="button"
              className="tg-btn"
              onClick={() => void handleSyncCommands()}
              disabled={isSyncingCommands}
            >
              {isSyncingCommands ? 'Syncing...' : 'Sync commands'}
            </button>
          </div>
        </div>

        {/* 3. Sub-Tabs Bar */}
        <div className="tg-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ads'}
            className={activeTab === 'ads' ? 'on' : ''}
            onClick={() => setActiveTab('ads')}
          >
            Promotions
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chan'}
            className={activeTab === 'chan' ? 'on' : ''}
            onClick={() => setActiveTab('chan')}
          >
            Channel
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'start'}
            className={activeTab === 'start' ? 'on' : ''}
            onClick={() => setActiveTab('start')}
          >
            Greeting
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'cfg'}
            className={activeTab === 'cfg' ? 'on' : ''}
            onClick={() => setActiveTab('cfg')}
          >
            Settings
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'hist'}
            className={activeTab === 'hist' ? 'on' : ''}
            onClick={() => setActiveTab('hist')}
          >
            History <span className="tg-c">{broadcasts.length}</span>
          </button>
        </div>

        {/* TAB 1: PROMOTIONS */}
        {activeTab === 'ads' && (
          <>
            <div className="tg-live">
              <span className="tg-dot" />
              <div style={{ flex: 1, minWidth: '200px' }}>
                <div className="tg-lt">Live in the bot&rsquo;s /promo menu</div>
                <div className="tg-lv">
                  {activePromo?.title || 'Weekend 10,000 ETB Mega Pot Tournament! 🏆'}
                </div>
                <div className="tr" style={{ fontSize: '13px', color: 'var(--mute)' }}>
                  Button: {activePromo?.buttonText || `🎮 Play Lomi Now & Get ${registerBonus} ETB`}
                </div>
              </div>
              <button
                type="button"
                className="tg-btn"
                onClick={() => {
                  if (activePromo) {
                    setCampaignTitle(activePromo.title);
                    setCaption(activePromo.messageText);
                    setBannerUrl(activePromo.photoUrl);
                    setBtnText(activePromo.buttonText);
                    setBtnUrl(activePromo.buttonUrl);
                    showToast('📋 Loaded active /promo offer into editor');
                  } else {
                    handleApplyTemplate(TEMPLATES[1]);
                  }
                }}
              >
                Edit this offer
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
              <div className="tg-sh" style={{ margin: 0 }}>Start from a template</div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                {([
                  { id: 'bingo', label: '🍋 Bingo' },
                  { id: 'keno', label: '🎱 Fast Keno' },
                  { id: 'aviator', label: '✈️ Aviator' },
                  { id: 'dual', label: '👑 VIP All' }
                ] as const).map(m => (
                  <button
                    key={m.id}
                    type="button"
                    className={`tg-btn ${campaignMode === m.id ? 'k' : ''}`}
                    style={{ padding: '5px 12px', fontSize: '12px' }}
                    onClick={() => setCampaignMode(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="tg-btn"
                  style={{
                    padding: '5px 12px',
                    fontSize: '12px',
                    background: '#111827',
                    color: '#facc15',
                    borderColor: '#facc15'
                  }}
                  onClick={() => void handlePostKenoSpotlight()}
                  disabled={isPostingKenoSpotlight}
                >
                  {isPostingKenoSpotlight ? 'Posting Keno...' : '⚡ 1-Click Keno Spotlight'}
                </button>
                <button
                  type="button"
                  className="tg-btn"
                  style={{
                    padding: '5px 12px',
                    fontSize: '12px',
                    background: '#7f1d1d',
                    color: '#fef2f2',
                    borderColor: '#ef4444'
                  }}
                  onClick={() => void handlePostAviatorSpotlight()}
                  disabled={isPostingAviatorSpotlight}
                >
                  {isPostingAviatorSpotlight ? 'Posting Aviator...' : '✈️ 1-Click Aviator Spotlight'}
                </button>
              </div>
            </div>
            <div className="tg-tpls">
              {TEMPLATES.filter(t => ((t as any).mode || 'bingo') === campaignMode).map(tpl => {
                const isSelected = campaignTitle === tpl.title;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`tg-tpl ${isSelected ? 'on' : ''}`}
                    onClick={() => handleApplyTemplate(tpl)}
                  >
                    <i>{tpl.icon}</i>
                    <span>
                      <b>{tpl.name}</b>
                      <small>{tpl.sub}</small>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="tg-cols">
              <div className="card">
                <div className="tg-sec">
                  <h4>Send to</h4>
                  <p>Choose who receives this promotion.</p>
                  <div className="tg-seg">
                    <button
                      type="button"
                      className={targetDest === 'bot' ? 'on' : ''}
                      onClick={() => setTargetDest('bot')}
                    >
                      In the bot
                      <small>{fmt(botSubscribers)} active players</small>
                    </button>
                    <button
                      type="button"
                      className={targetDest === 'channel' ? 'on' : ''}
                      onClick={() => setTargetDest('channel')}
                    >
                      Channel
                      <small>{channelInput || '@Channel'}</small>
                    </button>
                    <button
                      type="button"
                      className={targetDest === 'test' ? 'on' : ''}
                      onClick={() => setTargetDest('test')}
                    >
                      Test
                      <small>Sent to test chat</small>
                    </button>
                  </div>
                </div>

                {targetDest === 'channel' && (
                  <div className="tg-sec">
                    <h4>Channel</h4>
                    <p>Posts are published by {botUsername}.</p>
                    <label htmlFor="tf_ch" style={{ marginTop: 0 }}>
                      Channel username, link or chat ID
                    </label>
                    <div className="tg-inrow">
                      <input
                        type="text"
                        id="tf_ch"
                        value={channelInput}
                        onChange={e => setChannelInput(e.target.value)}
                      />
                      <button
                        type="button"
                        className="tg-btn"
                        onClick={() => void handleTestChannel()}
                        disabled={isTestingChannel}
                      >
                        {isTestingChannel ? 'Testing...' : 'Test connection'}
                      </button>
                    </div>

                    {channelVerified ? (
                      <div className="tg-ok">✓ The bot is an admin here and can post messages.</div>
                    ) : (
                      <div
                        style={{
                          fontSize: '13px',
                          fontWeight: 600,
                          color: '#991b1b',
                          background: '#fee2e2',
                          borderRadius: '12px',
                          padding: '10px 14px',
                          marginTop: '12px'
                        }}
                      >
                        {channelStatusNote || `Tap "Test connection" to verify ${botUsername} has Post Messages admin permission.`}
                      </div>
                    )}

                    <details className="tg-how">
                      <summary>How to connect a channel</summary>
                      <ol>
                        <li>Open your channel in Telegram.</li>
                        <li>Tap the channel title, then Administrators, then Add Administrator.</li>
                        <li>Search for {botUsername} and turn on &ldquo;Post Messages&rdquo;.</li>
                        <li>Enter the channel username above and click Test connection.</li>
                      </ol>
                    </details>
                  </div>
                )}

                <div className="tg-sec">
                  <h4>Message</h4>
                  <p>
                    {targetDest === 'bot'
                      ? 'Players receive this campaign directly in Telegram.'
                      : targetDest === 'test'
                        ? 'Sends a safe preview without broadcasting to all users.'
                        : 'This post will appear inside your official Telegram channel.'}
                  </p>

                  <label htmlFor="tf_title" style={{ marginTop: 0 }}>
                    Campaign name <span className="tg-hint">Only admins see this</span>
                  </label>
                  <input
                    type="text"
                    id="tf_title"
                    value={campaignTitle}
                    onChange={e => setCampaignTitle(e.target.value)}
                  />

                  <label htmlFor="tf_banner">
                    Banner image URL <span className="tg-hint">Optional</span>
                  </label>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
                    {[
                      { label: '🎁 Gift', url: '/assets/images/auth-gift.jpg' },
                      { label: '🍋 Bingo', url: '/assets/images/bingo-hero-banner.png' },
                      { label: '🎱 Keno', url: '/assets/images/fast-keno-hero-exact.png' },
                      { label: '✈️ Aviator', url: '/assets/images/aviator.png' },
                      { label: '👑 VIP', url: '/assets/images/auth-hero.jpg' },
                      { label: '🚫 None', url: '' }
                    ].map(b => (
                      <button
                        key={b.label}
                        type="button"
                        className={`tg-btn ${bannerUrl === b.url ? 'k' : ''}`}
                        style={{ padding: '4px 10px', fontSize: '11.5px' }}
                        onClick={() => setBannerUrl(b.url)}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    id="tf_banner"
                    placeholder="https://... or /assets/images/..."
                    value={bannerUrl}
                    onChange={e => setBannerUrl(e.target.value)}
                  />

                  <div className="tg-lr">
                    <label htmlFor="tf_cap">Caption</label>
                    <span className="tg-tb">
                      <button
                        type="button"
                        className="tg-fm"
                        onClick={() => insertFormat('b')}
                        aria-label="Bold"
                        title="Bold"
                      >
                        <b>B</b>
                      </button>
                      <button
                        type="button"
                        className="tg-fm"
                        onClick={() => insertFormat('i')}
                        aria-label="Italic"
                        title="Italic"
                      >
                        <i>I</i>
                      </button>
                      <span className="tg-cnt">{caption.length} / 1024</span>
                    </span>
                  </div>
                  <textarea
                    id="tf_cap"
                    value={caption}
                    onChange={e => setCaption(e.target.value)}
                  />
                  <div className="tr" style={{ marginTop: '6px', color: 'var(--mute)', fontSize: '12px' }}>
                    Supports &lt;b&gt;, &lt;i&gt; and emojis.
                  </div>
                </div>

                <div className="tg-sec">
                  <h4>Button</h4>
                  <p>Opens Lomi Bingo directly inside Telegram when tapped.</p>
                  <div className="tg-2c">
                    <div>
                      <label htmlFor="tf_btn" style={{ marginTop: 0 }}>Button text</label>
                      <input
                        type="text"
                        id="tf_btn"
                        value={btnText}
                        onChange={e => setBtnText(e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="tf_url" style={{ marginTop: 0 }}>Button link</label>
                      <input
                        type="text"
                        id="tf_url"
                        value={btnUrl}
                        onChange={e => setBtnUrl(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className="tg-foot" style={{ flexWrap: 'wrap', gap: '10px' }}>
                  {targetDest === 'channel' ? (
                    <label className="tg-pin">
                      <input
                        type="checkbox"
                        id="tf_pin"
                        checked={pinPost}
                        onChange={e => setPinPost(e.target.checked)}
                      />
                      Pin the post after publishing
                    </label>
                  ) : (
                    <span />
                  )}

                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="tg-btn"
                      onClick={() => void handleSaveActivePromo()}
                      disabled={isSavingPromo}
                    >
                      {isSavingPromo ? 'Saving...' : 'Save to /promo'}
                    </button>
                    <button
                      type="button"
                      className="tg-pub"
                      onClick={() => void handlePublish()}
                      disabled={isPublishing}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M21 4L3 11l6 2 2 6 3-4 4 3z" />
                      </svg>
                      {isPublishing
                        ? 'Publishing...'
                        : targetDest === 'bot'
                          ? 'Publish to all players'
                          : targetDest === 'test'
                            ? 'Send test message'
                            : 'Publish to channel'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Sticky Phone Preview */}
              <div className="tg-pvw">
                <div className="tg-phone">
                  <div className="tg-ph">
                    <span className="tg-pa">L</span>
                    <div>
                      <div className="tg-pn">
                        {targetDest === 'channel' ? 'Lomi Bingo Ethiopia' : botName} <i>bot</i>
                      </div>
                      <div className="tg-ps">
                        {targetDest === 'channel' ? channelInput : botUsername}
                      </div>
                    </div>
                  </div>

                  <div className="tg-wall">
                    <div className="tg-bub">
                      <div className="tg-img" style={{ overflow: 'hidden' }}>
                        {bannerUrl.trim() && (
                          <img
                            src={bannerUrl}
                            alt="Campaign banner preview"
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                          />
                        )}
                      </div>
                      <div
                        className="tg-bc"
                        dangerouslySetInnerHTML={{ __html: formatPreviewHtml(caption) }}
                      />
                      <div className="tg-bt">Live Preview ✓✓</div>
                    </div>
                    <div className="tg-ib">{btnText || '🎮 Play Lomi Bingo Now'}</div>
                  </div>
                </div>
                <div className="tr" style={{ textAlign: 'center', marginTop: '10px', color: 'var(--mute)', fontSize: '12px' }}>
                  Live preview in Telegram
                </div>
              </div>
            </div>
          </>
        )}

        {/* TAB 2: CHANNEL */}
        {activeTab === 'chan' && (
          <>
            <div className="card">
              <div className="tg-kpis" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div>
                  <b>{channelInput || 'Unset'}</b>
                  <span>Configured Channel</span>
                </div>
                <div>
                  <b>{fmt(broadcasts.filter(b => b.target_type === 'channel').length)}</b>
                  <span>Channel Campaigns</span>
                  <em>Real DB History</em>
                </div>
                <div>
                  <b>{channelVerified ? 'Admin Verified' : 'Pending Check'}</b>
                  <span>Post Permissions</span>
                  <button
                    type="button"
                    className="tg-btn"
                    style={{ marginTop: '8px', padding: '5px 12px', fontSize: '12px' }}
                    onClick={() => void handleTestChannel()}
                    disabled={isTestingChannel}
                  >
                    {isTestingChannel ? 'Checking...' : 'Verify Channel'}
                  </button>
                </div>
              </div>
            </div>

            <div style={{ height: '16px' }} />

            <div className="card">
              <h3>Recent channel posts</h3>
              <div className="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Campaign</th>
                      <th>Target</th>
                      <th>Reach</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {broadcasts.filter(b => b.target_type === 'channel').length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: 'var(--mute)', padding: '24px 0' }}>
                          No channel posts published yet. Use the Promotions tab to create your first announcement!
                        </td>
                      </tr>
                    ) : (
                      broadcasts
                        .filter(b => b.target_type === 'channel')
                        .map(b => (
                          <tr key={b.id}>
                            <td>{new Date(b.created_at).toLocaleDateString([], { day: 'numeric', month: 'short' })}</td>
                            <td>{b.title}</td>
                            <td><span className="tg-chip ch">Channel</span></td>
                            <td>{fmt(b.sent_count || 1)}</td>
                            <td><span className="b ok">{b.status === 'completed' ? 'Sent' : b.status}</span></td>
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* TAB 3: GREETING */}
        {activeTab === 'start' && (
          <div className="tg-cols">
            <div className="card">
              <div className="tg-sec" style={{ border: 0, padding: 0, margin: 0 }}>
                <h4>Welcome message (/start)</h4>
                <p>Shown when someone opens {botUsername} or sends /start. Supports &lt;b&gt; and &lt;i&gt;.</p>
                <textarea
                  aria-label="Welcome message"
                  value={welcomeGreeting}
                  onChange={e => setWelcomeGreeting(e.target.value)}
                  style={{ minHeight: '220px' }}
                />
                <div className="tg-foot" style={{ marginTop: '18px' }}>
                  <span />
                  <button
                    type="button"
                    className="tg-btn k"
                    onClick={() => void handleSaveGreeting()}
                    disabled={isSavingGreeting}
                  >
                    {isSavingGreeting ? 'Saving...' : 'Save greeting'}
                  </button>
                </div>
              </div>
            </div>

            <div className="tg-pvw">
              <div className="tg-phone">
                <div className="tg-ph">
                  <span className="tg-pa">L</span>
                  <div>
                    <div className="tg-pn">{botName} <i>bot</i></div>
                    <div className="tg-ps">{botUsername}</div>
                  </div>
                </div>

                <div className="tg-wall">
                  <div className="tg-bub">
                    <div
                      className="tg-bc"
                      dangerouslySetInnerHTML={{ __html: formatPreviewHtml(welcomeGreeting) }}
                    />
                    <div className="tg-bt">/start preview</div>
                  </div>
                  <div className="tg-ib">🎮 Play Lomi Bingo</div>
                </div>
              </div>
              <div className="tr" style={{ textAlign: 'center', marginTop: '10px', color: 'var(--mute)', fontSize: '12px' }}>
                Live preview in Telegram
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: SETTINGS */}
        {activeTab === 'cfg' && (
          <div className="card">
            <div className="tg-sec">
              <h4>Bot, Channel &amp; Mini App Configuration</h4>
              <p>Persisted in Neon DB admin_settings with environment fallback.</p>
              <div className="tg-2c">
                <div>
                  <label style={{ marginTop: 0 }}>Bot username</label>
                  <input type="text" readOnly value={botUsername} />
                </div>
                <div>
                  <label style={{ marginTop: 0 }}>Official channel</label>
                  <input
                    type="text"
                    value={channelInput}
                    onChange={e => setChannelInput(e.target.value)}
                  />
                </div>
              </div>

              <div className="tg-2c" style={{ marginTop: '12px' }}>
                <div>
                  <label style={{ marginTop: 0 }}>Mini App WebApp URL</label>
                  <input
                    type="text"
                    value={webAppUrlInput}
                    onChange={e => setWebAppUrlInput(e.target.value)}
                    placeholder="https://..."
                  />
                </div>
                <div>
                  <label style={{ marginTop: 0 }}>Mega Win Auto-Post Threshold (ETB)</label>
                  <input
                    type="text"
                    value={megaWinThreshold}
                    onChange={e => setMegaWinThreshold(e.target.value)}
                  />
                </div>
              </div>

              <label className="tg-pin" style={{ marginTop: '14px' }}>
                <input
                  type="checkbox"
                  checked={autoPostMegaWins}
                  onChange={e => setAutoPostMegaWins(e.target.checked)}
                />
                Automatically announce Bingo Mega Wins in the official Telegram channel
              </label>

              <div className="tg-2c" style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--line)' }}>
                <div>
                  <label style={{ marginTop: 0 }}>Fast Keno Big-Win Auto-Post Threshold (ETB)</label>
                  <input
                    type="text"
                    value={kenoWinThreshold}
                    onChange={e => setKenoWinThreshold(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                  <label className="tg-pin" style={{ margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={autoPostKenoWins}
                      onChange={e => setAutoPostKenoWins(e.target.checked)}
                    />
                    🎱 Auto-post Fast Keno Big Wins (?startapp=keno)
                  </label>
                </div>
              </div>

              <div className="tg-2c" style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--line)' }}>
                <div>
                  <label style={{ marginTop: 0 }}>Aviator Big-Win Auto-Post Threshold (ETB)</label>
                  <input
                    type="text"
                    value={aviatorWinThreshold}
                    onChange={e => setAviatorWinThreshold(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                  <label className="tg-pin" style={{ margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={autoPostAviatorWins}
                      onChange={e => setAutoPostAviatorWins(e.target.checked)}
                    />
                    ✈️ Auto-post Aviator Big Wins (?startapp=aviator)
                  </label>
                </div>
              </div>

              <div className="tg-foot" style={{ marginTop: '18px', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="tg-btn"
                  onClick={() => void handleSyncWebhook()}
                  disabled={isSyncingWebhook}
                >
                  {isSyncingWebhook ? 'Syncing Webhook...' : 'Sync Webhook'}
                </button>
                <button
                  type="button"
                  className="tg-btn k"
                  onClick={() => void handleSaveConfig()}
                  disabled={isSavingConfig}
                >
                  {isSavingConfig ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </div>

            <div className="tg-sec" style={{ border: 0, padding: 0, margin: 0 }}>
              <div className="row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h4 style={{ margin: 0 }}>Webhook &amp; Token Security</h4>
                  <div className="tr" style={{ marginTop: '4px', color: 'var(--mute)', fontSize: '13px' }}>
                    {webhookUrlStatus ? `Active webhook: ${webhookUrlStatus}` : 'Bot token is stored securely on the backend server.'}
                  </div>
                </div>
                <span className="b k">{status?.config?.hasToken ? 'Token Active' : 'No Token'}</span>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: HISTORY */}
        {activeTab === 'hist' && (
          <div className="card">
            <h3>Campaign history</h3>
            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Campaign</th>
                    <th>Sent to</th>
                    <th>Reach</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {broadcasts.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--mute)', padding: '24px 0' }}>
                        No campaigns published yet.
                      </td>
                    </tr>
                  ) : (
                    broadcasts.map(b => {
                      const isChannel = b.target_type === 'channel';
                      const isTest = b.target_type === 'test';
                      const chipClass = isChannel ? 'ch' : isTest ? 'ts' : 'bt';
                      const targetLabel = isChannel ? 'Channel' : isTest ? 'Test' : 'Bot Players';

                      return (
                        <tr key={b.id}>
                          <td>{new Date(b.created_at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                          <td><strong>{b.title}</strong></td>
                          <td><span className={`tg-chip ${chipClass}`}>{targetLabel}</span></td>
                          <td>{fmt(b.sent_count || 0)}</td>
                          <td><span className="b ok">{b.status === 'completed' ? 'Sent' : b.status}</span></td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default TelegramBotDesk;
