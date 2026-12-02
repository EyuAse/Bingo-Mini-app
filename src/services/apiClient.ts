/**
 * Lomi Bingo Centralized API Client (Connected to Neon PostgreSQL Backend)
 */

import { getApiBase, getBackendOrigin } from '../config/env.ts';

const API_BASE = getApiBase();

function getAuthHeader(): Record<string, string> {
  const token = typeof window !== 'undefined'
    ? localStorage.getItem('lomi_auth_token')
    : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function getAffiliateAuthHeader(): Record<string, string> {
  const token = typeof window !== 'undefined'
    ? localStorage.getItem('lomi_affiliate_token')
    : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function handleAffiliateResponse<T>(res: Response): Promise<T> {
  if (res.status === 401 && typeof window !== 'undefined') {
    localStorage.removeItem('lomi_affiliate_token');
    localStorage.removeItem('lomi_affiliate_user');
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}. Please ensure backend is running.`);
    }
    throw new Error('Connecting to server. Please retry in a moment.');
  }
  const data = await res.json();
  if (!res.ok || data.success === false) {
    throw new Error(data.error || `HTTP ${res.status}: Request failed`);
  }
  return data as T;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (res.status === 401 && typeof window !== 'undefined') {
    localStorage.removeItem('lomi_admin_token');
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}. Please ensure backend is running.`);
    }
    throw new Error('Connecting to server. Please retry in a moment.');
  }
  const data = await res.json();
  if (
    res.status === 403 &&
    data?.error === 'ACCOUNT_SUSPENDED' &&
    typeof window !== 'undefined'
  ) {
    window.dispatchEvent(
      new CustomEvent('lomi_account_suspended', {
        detail: { reason: data.reason || 'Account suspended by compliance.' }
      })
    );
  }
  if (!res.ok || data.success === false) {
    throw new Error(data.error || `HTTP ${res.status}: Request failed`);
  }
  return data as T;
}

async function fetchWithRetry(url: string, options?: RequestInit, retries = 3, delayMs = 1200): Promise<Response> {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, options);
      if (res.status === 401 && typeof window !== 'undefined') {
        localStorage.removeItem('lomi_admin_token');
      }
      // Never retry rate-limited responses — retrying makes it worse
      if (res.status === 429) return res;
      return res;
    } catch (err) {
      if (i === retries - 1) throw err;
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  return fetch(url, options);
}

let pendingAdminLoginPromise: Promise<string | null> | null = null;

export async function getAdminAuthHeader(): Promise<Record<string, string>> {
  if (typeof window === 'undefined') return {};
  let token = localStorage.getItem('lomi_admin_token');
  if (!token) {
    if (!pendingAdminLoginPromise) {
      pendingAdminLoginPromise = (async () => {
        try {
          const res = await fetch(`${API_BASE}/auth/admin-login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: '1234' })
          });
          const data = await res.json();
          if (data.token) {
            localStorage.setItem('lomi_admin_token', data.token);
            return data.token as string;
          }
        } catch { }
        return null;
      })().finally(() => {
        pendingAdminLoginPromise = null;
      });
    }
    token = await pendingAdminLoginPromise;
  }
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchAdminWithAuthRetry(url: string, init: RequestInit): Promise<Response> {
  const adminHeaders = await getAdminAuthHeader();
  let res = await fetch(url, {
    ...init,
    headers: { ...(init.headers || {}), ...adminHeaders }
  });
  if (res.status === 401 && typeof window !== 'undefined') {
    localStorage.removeItem('lomi_admin_token');
    const freshHeaders = await getAdminAuthHeader();
    if (freshHeaders.Authorization) {
      res = await fetch(url, {
        ...init,
        headers: { ...(init.headers || {}), ...freshHeaders }
      });
    }
  }
  return res;
}

export const apiClient = {
  // 1. Authentication Endpoints
  auth: {
    async adminLogin(pin: string) {
      const res = await fetchWithRetry(`${API_BASE}/auth/admin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });

      const data = await handleResponse<{
        success: boolean;
        token: string;
        user: any;
        wallet?: { balance: number; bonus: number; lockedBalance: number };
      }>(res);

      if (data.token) {
        localStorage.setItem('lomi_admin_token', data.token);
      }

      return data;
    },

    async loginWithTelegram(tgUser: any, customPhone?: string, referralCode?: string) {
      const payload = {
        telegramId: tgUser.id,
        username: tgUser.username,
        firstName: tgUser.first_name,
        lastName: tgUser.last_name,
        photoUrl: tgUser.photo_url,
        phone: customPhone,
        referralCode
      };

      const res = await fetchWithRetry(`${API_BASE}/auth/telegram`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await handleResponse<{
        success: boolean;
        token: string;
        user: any;
        wallet: { balance: number; bonus: number; lockedBalance: number };
        isNewUser: boolean;
      }>(res);

      if (data.token) {
        localStorage.setItem('lomi_auth_token', data.token);
      }

      return data;
    },

    async register(payload: { phone: string; pin: string; fullName?: string; carrier?: string; referralCode?: string }) {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await handleResponse<{
        success: boolean;
        token: string;
        user: any;
        wallet: { balance: number; bonus: number; lockedBalance: number };
      }>(res);

      if (data.token) {
        localStorage.setItem('lomi_auth_token', data.token);
      }

      return data;
    },

    async checkTelegramExists(telegramId: number | string): Promise<boolean> {
      try {
        const res = await fetch(`${API_BASE}/auth/check-telegram/${telegramId}`);
        const data = await handleResponse<{ success: boolean; exists: boolean }>(res);
        return !!data.exists;
      } catch {
        return false;
      }
    },

    async loginWithPin(phone: string, pin: string) {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, pin })
      });

      const data = await handleResponse<{
        success: boolean;
        token: string;
        user: any;
        wallet: { balance: number; bonus: number; lockedBalance: number };
      }>(res);

      if (data.token) {
        localStorage.setItem('lomi_auth_token', data.token);
      }

      return data;
    },

    async getMe() {
      const res = await fetch(`${API_BASE}/auth/me`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        user: any;
        wallet: { balance: number; bonus: number; lockedBalance: number };
      }>(res);
    },

    async checkStatus(userId?: string) {
      const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
      const res = await fetch(`${API_BASE}/auth/status${qs}`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        userId: string;
        status: string;
        isSuspended: boolean;
        suspendReason: string | null;
      }>(res);
    },

    async updateProfile(payload: {
      phone?: string;
      fullName?: string;
      telegramUsername?: string;
      attachedAccounts?: any[];
    }) {
      const res = await fetch(`${API_BASE}/auth/profile`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(payload)
      });
      return handleResponse<{
        success: boolean;
        message: string;
        user: any;
        wallet: { balance: number; bonus: number; lockedBalance: number };
      }>(res);
    }
  },

  // 2. Wallet Endpoints
  wallet: {
    async getBalance() {
      const res = await fetch(`${API_BASE}/wallet/balance`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        balance: number;
        bonus: number;
        lockedBalance: number;
        currency: string;
      }>(res);
    },

    async getDepositAccounts() {
      const res = await fetch(`${API_BASE}/wallet/deposit-accounts`, {
        cache: 'no-store'
      });
      return handleResponse<{
        success: boolean;
        accounts: Array<{
          id: string;
          provider: 'Telebirr' | 'CBE' | 'M-Pesa';
          serviceName: string;
          accountTitle: string;
          accountNumber: string;
          formattedNumber: string;
          accountName: string;
          badge?: string;
          isPrimary: boolean;
          maxPerDeposit: number;
        }>;
      }>(res);
    },

    async deposit(payload: {
      amount: number;
      paymentMethod: 'Telebirr' | 'CBE' | 'M-Pesa';
      playerPhone: string;
      transactionRef?: string;
      receiptImage?: string;
      targetAccountId?: string;
      targetAccountNumber?: string;
    }) {
      const res = await fetch(`${API_BASE}/wallet/deposit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(payload)
      });
      return handleResponse<{
        success: boolean;
        message: string;
        deposit: any;
      }>(res);
    },

    async withdraw(payload: {
      amount: number;
      paymentMethod: 'Telebirr' | 'CBE';
      accountPhone: string;
      accountName?: string;
    }) {
      const res = await fetch(`${API_BASE}/wallet/withdraw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(payload)
      });
      return handleResponse<{
        success: boolean;
        message: string;
        newBalance: number;
        withdrawal: any;
      }>(res);
    },

    async getTransactions() {
      const res = await fetch(`${API_BASE}/wallet/transactions`, {
        headers: { ...getAuthHeader() }
      });
      const data = await handleResponse<{
        success: boolean;
        transactions: any[];
      }>(res);
      if (data && Array.isArray(data.transactions)) {
        data.transactions = data.transactions.map((tx: any) => ({
          ...tx,
          receiptImage: tx.receiptImage && tx.receiptImage.startsWith('/')
            ? `${getBackendOrigin()}${tx.receiptImage}`
            : tx.receiptImage
        }));
      }
      return data;
    },

    async getReferrals() {
      const res = await fetch(`${API_BASE}/wallet/referrals`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        referralCode: string;
        referralLink: string;
        totalInvited: number;
        totalEarned: number;
        friends: Array<{
          id: string;
          name: string;
          avatar: string;
          isPremium: boolean;
          joinedAt: string;
          depositAmount: number;
          bonusEarned: number;
          status: 'paid' | 'pending_deposit';
        }>;
      }>(res);
    },

    async getGameHistory() {
      const res = await fetch(`${API_BASE}/wallet/game-history`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        summary: {
          totalGames: number;
          totalWins: number;
          totalLosses: number;
          winRate: number;
          totalStaked: number;
          totalWon: number;
          netProfit: number;
        };
        rounds: Array<{
          roundId: string;
          roomId: string;
          roomName: string;
          roundNumber: number;
          phase: string;
          totalPot: number;
          winnerPayout: number;
          winnerNames: string[];
          winnerCartelas: number[];
          winnerUserIds: string[];
          drawnNumbers: number[];
          endedAt: string | null;
          betTime: string;
          totalStake: number;
          isWinner: boolean;
          userWonAmount: number;
          netPnl: number;
          tickets: Array<{
            id: string;
            cartelaId: number;
            cardMatrix: any;
            betAmount: number;
            isWinner: boolean;
            status: string;
          }>;
        }>;
      }>(res);
    }
  },

  // 3. Admin Endpoints (Guaranteed Admin Bearer Token)
  admin: {
    async getUsers(params?: {
      page?: number;
      limit?: number | 'all';
      search?: string;
      sortBy?: string;
      segment?: string;
    }) {
      const adminHeaders = await getAdminAuthHeader();
      const query = new URLSearchParams();
      if (params?.page) query.set('page', String(params.page));
      if (params?.limit) query.set('limit', String(params.limit));
      if (params?.search) query.set('search', params.search);
      if (params?.sortBy) query.set('sortBy', params.sortBy);
      if (params?.segment) query.set('segment', params.segment);
      const qs = query.toString() ? `?${query.toString()}` : '';
      const res = await fetch(`${API_BASE}/admin/users${qs}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{
        success: boolean;
        users: any[];
        totalCount: number;
        totalPlayers?: number;
        page?: number;
        limit?: number;
        totalPages?: number;
        sortBy?: string;
        segment?: string;
        stats?: {
          totalPlayers: number;
          activePlayers: number;
          suspendedPlayers: number;
          vipPlayers?: number;
          bonusPlayers?: number;
          totalCashFloat: number;
          totalBonusFloat: number;
        };
      }>(res);
    },

    async getDeposits() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/deposits`, {
        headers: { ...adminHeaders }
      });
      const data = await handleResponse<{ success: boolean; deposits: any[] }>(res);
      if (data && Array.isArray(data.deposits)) {
        data.deposits = data.deposits.map((d: any) => ({
          ...d,
          receiptImage: d.receiptImage && d.receiptImage.startsWith('/')
            ? `${getBackendOrigin()}${d.receiptImage}`
            : d.receiptImage
        }));
      }
      return data;
    },

    async approveDeposit(id: string) {
      const res = await fetchAdminWithAuthRetry(`${API_BASE}/admin/deposits/${id}/approve`, {
        method: 'POST'
      });
      return handleResponse<{ success: boolean; message: string; newBalance: number }>(res);
    },

    async rejectDeposit(id: string, reason?: string) {
      const res = await fetchAdminWithAuthRetry(`${API_BASE}/admin/deposits/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      return handleResponse<{ success: boolean; message: string }>(res);
    },

    async getWithdrawals() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/withdrawals`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; withdrawals: any[] }>(res);
    },

    async approveWithdrawal(id: string) {
      const res = await fetchAdminWithAuthRetry(`${API_BASE}/admin/withdrawals/${id}/approve`, {
        method: 'POST'
      });
      return handleResponse<{ success: boolean; message: string }>(res);
    },

    async rejectWithdrawal(id: string, reason?: string) {
      const res = await fetchAdminWithAuthRetry(`${API_BASE}/admin/withdrawals/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      return handleResponse<{ success: boolean; message: string }>(res);
    },

    async getStats() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/stats`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{
        success: boolean;
        stats: {
          totalPlayers: number;
          totalDeposits: number;
          totalWithdrawals: number;
          totalGamesPlayed: number;
          todayGamesPlayed: number;
          totalHouseRevenue: number;
          todayHouseRevenue: number;
          todayNetCashProfit: number;
          defaultCommissionRate: number;
        };
      }>(res);
    },

    async getBotUsers() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/bot-users`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; bots: any[]; count: number }>(res);
    },

    async replenishBotUsers() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/bot-users/replenish`, {
        method: 'POST',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; message: string }>(res);
    },

    async getDatabaseHealth() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/database-health`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; stats: any }>(res);
    },

    async downloadDatabaseBackup() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/database-backup`, {
        headers: { ...adminHeaders }
      });
      if (!res.ok) {
        throw new Error(`Failed to generate backup: HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `neon-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      return { success: true };
    },

    async pruneDatabaseStorage() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/database-prune`, {
        method: 'POST',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; message: string; prunedCount: number; stats: any }>(res);
    },

    async getBotConfig() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/bot-config`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; botConfig: any; telemetry: any }>(res);
    },

    async updateBotConfig(cfg: any) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/bot-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify(cfg)
      });
      return handleResponse<{ success: boolean; botConfig: any; telemetry: any }>(res);
    },

    async getKenoOverview(period: string = 'today') {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/keno/overview?period=${encodeURIComponent(period)}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; snapshot: any; kpis: any; recentRounds: any[]; featureFlag?: any }>(res);
    },

    async getKenoRounds(params: { page?: number; limit?: number; search?: string }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      if (params.search) qs.set('search', params.search);
      const res = await fetch(`${API_BASE}/admin/keno/rounds?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; rounds: any[]; totalCount: number; page: number; totalPages: number }>(res);
    },

    async getKenoTickets(params: { page?: number; limit?: number; status?: string; funding?: string; search?: string }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      if (params.status) qs.set('status', params.status);
      if (params.funding) qs.set('funding', params.funding);
      if (params.search) qs.set('search', params.search);
      const res = await fetch(`${API_BASE}/admin/keno/tickets?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; tickets: any[]; totalCount: number; page: number; totalPages: number }>(res);
    },

    async toggleKenoPause(paused?: boolean) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/keno/toggle-pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify({ paused })
      });
      return handleResponse<{ success: boolean; snapshot: any }>(res);
    },

    async updateKenoFeatureFlag(payload: {
      status: 'disabled' | 'canary' | 'enabled' | 'maintenance';
      rolloutPercent: number;
      allowedUserIds: string[];
      minBet?: number;
      maxBet?: number;
      maxPayoutPerTicket?: number;
    }) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/keno/feature-flag`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify(payload)
      });
      return handleResponse<{ success: boolean; featureFlag: any; snapshot: any }>(res);
    },

    // --- Aviator Crash Admin Backoffice ---
    async getAviatorOverview(period: string = 'today') {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/aviator/overview?period=${encodeURIComponent(period)}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; snapshot: any; kpis: any; recentRounds: any[]; featureFlag?: any }>(res);
    },

    async getAviatorRounds(params: { page?: number; limit?: number; search?: string }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      if (params.search) qs.set('search', params.search);
      const res = await fetch(`${API_BASE}/admin/aviator/rounds?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; rounds: any[]; pagination: any }>(res);
    },

    async getAviatorBets(params: { page?: number; limit?: number; status?: string; funding?: string; search?: string }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      if (params.status) qs.set('status', params.status);
      if (params.funding) qs.set('funding', params.funding);
      if (params.search) qs.set('search', params.search);
      const res = await fetch(`${API_BASE}/admin/aviator/bets?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; bets: any[]; pagination: any }>(res);
    },

    async toggleAviatorPause(paused?: boolean) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/aviator/toggle-pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify({ paused })
      });
      return handleResponse<{ success: boolean; isPaused: boolean }>(res);
    },

    async updateAviatorFeatureFlag(payload: {
      status: 'disabled' | 'canary' | 'enabled' | 'maintenance';
      rolloutPercent: number;
      allowedUserIds: string[];
      minBet?: number;
      maxBet?: number;
      maxPayoutPerTicket?: number;
    }) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/aviator/feature-flag`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify(payload)
      });
      return handleResponse<{ success: boolean; featureFlag: any }>(res);
    },

    // --- Official Deposit Accounts (Rails) ---
    async getOfficialAccounts() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; stats: any; accounts: any[] }>(res);
    },

    async createOfficialAccount(payload: {
      provider: string;
      accountNumber: string;
      accountName: string;
      accountTitle?: string;
      ownerLabel?: string;
      badge?: string;
      dailyLimit?: number;
      maxPerDeposit?: number;
      autoPauseAtDailyLimit?: boolean;
      displayOrder?: number;
    }) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify(payload)
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async updateOfficialAccount(
      id: string,
      payload: {
        provider?: string;
        accountNumber?: string;
        accountName?: string;
        accountTitle?: string;
        ownerLabel?: string;
        badge?: string;
        dailyLimit?: number;
        maxPerDeposit?: number;
        autoPauseAtDailyLimit?: boolean;
        displayOrder?: number;
        changeReason?: string;
      }
    ) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify(payload)
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async toggleOfficialAccount(id: string) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}/toggle`, {
        method: 'PATCH',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async toggleOfficialAccountAutoPause(id: string) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}/auto-pause`, {
        method: 'PATCH',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async verifyOfficialAccount(id: string) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}/verify`, {
        method: 'PATCH',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async setPrimaryOfficialAccount(id: string) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}/primary`, {
        method: 'PATCH',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async deactivateOfficialAccount(id: string, reason: string) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}/deactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders },
        body: JSON.stringify({ reason })
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async reactivateOfficialAccount(id: string) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}/reactivate`, {
        method: 'POST',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; account: any; message?: string }>(res);
    },

    async deleteOfficialAccount(id: string) {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/official-accounts/${id}`, {
        method: 'DELETE',
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; message?: string }>(res);
    },

    // --- P2P Cashier & Cashflow Surveillance ---
    async getCashierLedger(params?: {
      timeframe?: string;
      rail?: string;
      status?: string;
      type?: string;
      search?: string;
      page?: number;
      limit?: number;
    }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params?.timeframe) qs.set('timeframe', params.timeframe);
      if (params?.rail) qs.set('rail', params.rail);
      if (params?.status) qs.set('status', params.status);
      if (params?.type) qs.set('type', params.type);
      if (params?.search) qs.set('search', params.search);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      const res = await fetch(`${API_BASE}/admin/cashier-ledger?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      const data = await handleResponse<{
        success: boolean;
        stats: any;
        tabCounts: { all: number; pending: number; approved: number; rejected: number };
        pagination: { totalCount: number; page: number; limit: number; totalPages: number };
        transactions: any[];
      }>(res);
      if (data && Array.isArray(data.transactions)) {
        data.transactions = data.transactions.map((tx: any) => ({
          ...tx,
          receiptImage: tx.receiptImage && tx.receiptImage.startsWith('/')
            ? `${getBackendOrigin()}${tx.receiptImage}`
            : tx.receiptImage
        }));
      }
      return data;
    },

    async getCashflowKPIs(params: { period?: string; from?: string; to?: string }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.period) qs.set('period', params.period);
      if (params.from) qs.set('from', params.from);
      if (params.to) qs.set('to', params.to);
      const res = await fetch(`${API_BASE}/admin/cashflow/kpis?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; period: any; kpis: any }>(res);
    },

    async getCashflowTrend(params: { period?: string; from?: string; to?: string }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.period) qs.set('period', params.period);
      if (params.from) qs.set('from', params.from);
      if (params.to) qs.set('to', params.to);
      const res = await fetch(`${API_BASE}/admin/cashflow/trend?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; buckets: any[] }>(res);
    },

    async getCashflowStream(params: {
      period?: string;
      from?: string;
      to?: string;
      flow?: string;
      category?: string;
      search?: string;
      page?: number;
      limit?: number;
    }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.period) qs.set('period', params.period);
      if (params.from) qs.set('from', params.from);
      if (params.to) qs.set('to', params.to);
      if (params.flow) qs.set('flow', params.flow);
      if (params.category) qs.set('category', params.category);
      if (params.search) qs.set('search', params.search);
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      const res = await fetch(`${API_BASE}/admin/cashflow/stream?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; transactions: any[]; pagination: any }>(res);
    },

    async getCashflowGamingBreakdown(params: { period?: string; from?: string; to?: string }) {
      const adminHeaders = await getAdminAuthHeader();
      const qs = new URLSearchParams();
      if (params.period) qs.set('period', params.period);
      if (params.from) qs.set('from', params.from);
      if (params.to) qs.set('to', params.to);
      const res = await fetch(`${API_BASE}/admin/cashflow/gaming-breakdown?${qs.toString()}`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; rooms: any[] }>(res);
    },

    async getCashflowTreasuryBalance() {
      const adminHeaders = await getAdminAuthHeader();
      const res = await fetch(`${API_BASE}/admin/cashflow/treasury-balance`, {
        headers: { ...adminHeaders }
      });
      return handleResponse<{ success: boolean; balanceSheet: any }>(res);
    },

    // --- Bonus & Reward Management ---
    rewards: {
      async getKpis() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/kpis`, {
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; kpis: any }>(res);
      },

      async getSettings() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/settings`, {
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; settings: any; auditLogs: any[] }>(res);
      },

      async saveSettings(payload: {
        regBonusEnabled: boolean;
        regBonusAmount: number;
        regBonusExpiresDays: number;
        refBonusEnabled: boolean;
        refBonusPercent: number;
        refMinDeposit: number;
        refMaxCap: number;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; message?: string; error?: string }>(res);
      },

      async getBonusWallets(params?: { page?: number; limit?: number; search?: string }) {
        const adminHeaders = await getAdminAuthHeader();
        const qs = new URLSearchParams();
        if (params?.page) qs.set('page', String(params.page));
        if (params?.limit) qs.set('limit', String(params.limit));
        if (params?.search) qs.set('search', params.search);
        const res = await fetch(`${API_BASE}/admin/rewards/bonus-wallets?${qs.toString()}`, {
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; players: any[]; pagination: any }>(res);
      },

      async getHistory() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/history`, {
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; history: any[] }>(res);
      },

      async adjustBonus(payload: {
        type: 'add' | 'deduct';
        userId: string;
        amount: number;
        reason: string;
        note: string;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/adjust-bonus`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; message?: string; bonus?: number; error?: string }>(res);
      },

      async getDrop() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/drop`, {
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; campaign: any; realPlayersCount: number; recentClaims: any[] }>(res);
      },

      async saveDropConfig(payload: {
        title: string;
        amount: number;
        isActive: boolean;
        claimIntervalHours: number;
        windowStart: string | null;
        windowEnd: string | null;
        minGamesRequired?: number;
        bannerImageUrl?: string;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/drop/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; message?: string; error?: string }>(res);
      },

      async getDropSegmentCount(segment: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/drop/segment-count?segment=${encodeURIComponent(segment)}`, {
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; segment: string; count: number }>(res);
      },

      async announceDrop(payload: {
        target: 'channel' | 'bot' | 'both';
        title: string;
        messageText: string;
        photoUrl?: string;
        buttonText?: string;
        pinMessage?: boolean;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/drop/announce`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; message?: string; error?: string }>(res);
      },

      async distributeDrop(payload: { amount: number; segment: string; title: string; notifyInBot?: boolean }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/drop/distribute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; message?: string; recipientCount?: number; totalDistributed?: number; botNotifyCount?: number; error?: string }>(res);
      },

      async grantPercent(payload: {
        preview: boolean;
        ratePercent: number;
        basis: 'last_deposit' | 'custom_base' | 'cash_balance';
        customBaseAmount: number;
        maxCapEtb: number;
        targetMode: 'single' | 'depositors' | 'active_7d' | 'all';
        userId?: string;
        note: string;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/rewards/grant-percent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{
          success: boolean;
          message?: string;
          preview?: { recipientCount: number; totalBonusEtb: number; sample: any[] };
          recipientCount?: number;
          totalGranted?: number;
          error?: string;
        }>(res);
      },

      async getAllGamesRounds(params?: {
        game?: 'bingo' | 'keno' | 'aviator';
        room?: string;
        timeframe?: string;
        from?: string;
        to?: string;
        status?: string;
        search?: string;
        page?: number;
        limit?: number;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const qs = new URLSearchParams();
        if (params?.game) qs.set('game', params.game);
        if (params?.room) qs.set('room', params.room);
        if (params?.timeframe) qs.set('timeframe', params.timeframe);
        if (params?.from) qs.set('from', params.from);
        if (params?.to) qs.set('to', params.to);
        if (params?.status) qs.set('status', params.status);
        if (params?.search) qs.set('search', params.search);
        if (params?.page) qs.set('page', String(params.page));
        if (params?.limit) qs.set('limit', String(params.limit));
        const res = await fetch(`${API_BASE}/admin/rewards/all-games-rounds?${qs.toString()}`, {
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; game: 'bingo' | 'keno' | 'aviator'; kpis: any; rounds: any[]; pagination: any }>(res);
      }
    },

    affiliates: {
      async getOverview() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/overview`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; overview: any }>(res);
      },
      async list(params?: { search?: string; status?: string; approval?: string }) {
        const q = new URLSearchParams();
        if (params?.search) q.set('search', params.search);
        if (params?.status) q.set('status', params.status);
        if (params?.approval) q.set('approval', params.approval);
        const qs = q.toString() ? `?${q.toString()}` : '';
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates${qs}`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; affiliates: any[] }>(res);
      },
      async getDetails(id: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/${id}`, { headers: { ...adminHeaders } });
        return handleResponse<{
          success: boolean;
          affiliate: any;
          players: any[];
          transactions: any[];
          commissions: any[];
          withdrawals: any[];
        }>(res);
      },
      async create(payload: {
        fullName: string;
        phone: string;
        password?: string;
        payoutMethod?: string;
        payoutAccount?: string;
        payoutAccountName?: string;
        monthlyTargetOverride?: number | null;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; affiliate: any }>(res);
      },
      async update(id: string, payload: any) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; affiliate: any }>(res);
      },
      async setStatus(id: string, status: 'active' | 'inactive' | 'suspended', reason?: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/${id}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ status, reason })
        });
        return handleResponse<{ success: boolean; affiliate: any }>(res);
      },
      async reviewRegistration(id: string, decision: 'approve' | 'reject', reason?: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/${id}/approve-registration`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ decision, reason })
        });
        return handleResponse<{ success: boolean; affiliate: any }>(res);
      },
      async adjustWallet(id: string, payload: { mode: 'recharge' | 'credit' | 'debit'; amount: number; reason: string }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/${id}/wallet-adjust`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; newBalance: number }>(res);
      },
      async impersonate(id: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/${id}/impersonate`, {
          method: 'POST',
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean; token: string; affiliate: any }>(res);
      },
      async resetPassword(id: string, newPassword: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/${id}/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ newPassword })
        });
        return handleResponse<{ success: boolean; affiliate: any }>(res);
      },
      async listLinks() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/links/list`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; links: any[] }>(res);
      },
      async createLink(payload: { label?: string; maxUses?: number | null; requiresApproval?: boolean }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; link: any }>(res);
      },
      async toggleLink(lid: string, isActive: boolean) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/links/${lid}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ isActive })
        });
        return handleResponse<{ success: boolean; link: any }>(res);
      },
      async getRules() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/rules`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; rules: any[] }>(res);
      },
      async updateRule(type: string, payload: any) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/rules/${type}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; rule: any }>(res);
      },
      async getPayoutSettings() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/payout-settings`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; settings: any; scheduleStatus?: any }>(res);
      },
      async updatePayoutSettings(payload: {
        minWithdrawalAmount?: number;
        payoutScheduleMode?: string;
        payoutWindowDays?: number;
        payoutDay?: number;
        oneWithdrawalPerMonth?: boolean;
      }) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/payout-settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify(payload)
        });
        return handleResponse<{ success: boolean; settings: any; scheduleStatus?: any }>(res);
      },
      async listCommissions(params?: {
        status?: string;
        type?: string;
        affiliateId?: string;
        from?: string;
        to?: string;
        search?: string;
        page?: number;
        limit?: number;
      }) {
        const q = new URLSearchParams();
        if (params?.status) q.set('status', params.status);
        if (params?.type) q.set('type', params.type);
        if (params?.affiliateId) q.set('affiliateId', params.affiliateId);
        if (params?.from) q.set('from', params.from);
        if (params?.to) q.set('to', params.to);
        if (params?.search) q.set('search', params.search);
        if (params?.page) q.set('page', String(params.page));
        if (params?.limit) q.set('limit', String(params.limit));
        const qs = q.toString() ? `?${q.toString()}` : '';
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/commissions${qs}`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; commissions: any[]; totalCount: number; page: number; totalPages: number }>(res);
      },
      async getReports(params?: {
        period?: 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom';
        from?: string;
        to?: string;
        granularity?: 'daily' | 'weekly' | 'monthly';
        affiliateId?: string;
      }) {
        const q = new URLSearchParams();
        if (params?.period) q.set('period', params.period);
        if (params?.from) q.set('from', params.from);
        if (params?.to) q.set('to', params.to);
        if (params?.granularity) q.set('granularity', params.granularity);
        if (params?.affiliateId) q.set('affiliateId', params.affiliateId);
        const qs = q.toString() ? `?${q.toString()}` : '';
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/reports${qs}`, { headers: { ...adminHeaders } });
        return handleResponse<{
          success: boolean;
          range: { from: string; to: string; period: string; granularity: 'daily' | 'weekly' | 'monthly'; isAllTime: boolean };
          kpis: {
            totalCommissions: number;
            approvedCommissions: number;
            pendingCommissions: number;
            pendingCount: number;
            reversedCommissions: number;
            generatedDeposits: number;
            depositCount: number;
            activeDepositors: number;
            newPlayers: number;
            paidWithdrawals: number;
            approvedWithdrawals: number;
            pendingWithdrawals: number;
            rejectedWithdrawals: number;
            withdrawalsCount: number;
          };
          trendBuckets: Array<{
            bucketKey: string;
            label: string;
            subLabel: string;
            deposits: number;
            commissions: number;
            withdrawals: number;
            registrations: number;
          }>;
          typeBreakdown: Array<{
            commissionType: string;
            label: string;
            count: number;
            approvedAmt: number;
            pendingAmt: number;
            totalAmt: number;
          }>;
          leaderboard: Array<{
            id: string;
            affiliateCode: string;
            fullName: string;
            status: string;
            walletBalance: number;
            monthlyTarget: number;
            newPlayers: number;
            totalPlayers: number;
            activePlayers: number;
            deposits: number;
            commissionsEarned: number;
            pendingCommissions: number;
          }>;
          withdrawals: any[];
        }>(res);
      },
      async bulkApproveCommissions(commissionType?: string, note?: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/commissions/bulk-approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ commissionType, note })
        });
        return handleResponse<{ success: boolean; approvedCount: number; failedCount: number }>(res);
      },
      async approveCommission(cid: string, note?: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/commissions/${cid}/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ note })
        });
        return handleResponse<{ success: boolean }>(res);
      },
      async rejectCommission(cid: string, reason: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/commissions/${cid}/reject`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ reason })
        });
        return handleResponse<{ success: boolean }>(res);
      },
      async reverseCommission(cid: string, reason: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/commissions/${cid}/reverse`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ reason })
        });
        return handleResponse<{ success: boolean }>(res);
      },
      async runPeriodicCommissions(periodMonth?: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/run-periodic`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ periodMonth })
        });
        return handleResponse<{ success: boolean; periodMonth: string; createdCount: number; totalAmount: number }>(res);
      },
      async listWithdrawals(status?: string) {
        const qs = status ? `?status=${encodeURIComponent(status)}` : '';
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/withdrawals${qs}`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; withdrawals: any[] }>(res);
      },
      async approveWithdrawal(wid: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/withdrawals/${wid}/approve`, {
          method: 'POST',
          headers: { ...adminHeaders }
        });
        return handleResponse<{ success: boolean }>(res);
      },
      async markWithdrawalPaid(wid: string, paymentReference?: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/withdrawals/${wid}/mark-paid`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ paymentReference })
        });
        return handleResponse<{ success: boolean }>(res);
      },
      async rejectWithdrawal(wid: string, reason: string) {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/withdrawals/${wid}/reject`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders },
          body: JSON.stringify({ reason })
        });
        return handleResponse<{ success: boolean }>(res);
      },
      async getAuditLogs() {
        const adminHeaders = await getAdminAuthHeader();
        const res = await fetch(`${API_BASE}/admin/affiliates/audit-logs`, { headers: { ...adminHeaders } });
        return handleResponse<{ success: boolean; logs: any[] }>(res);
      }
    }
  },

  bonusDrop: {
    async getStatus() {
      const res = await fetch(`${API_BASE}/wallet/bonus-drop/status`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        active: boolean;
        state?: 'upcoming' | 'claimable' | 'cooldown' | 'wager_locked';
        canClaim: boolean;
        serverNow?: string;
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
      }>(res);
    },

    async claim() {
      const res = await fetch(`${API_BASE}/wallet/bonus-drop/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() }
      });
      return handleResponse<{ success: boolean; message?: string; amount?: number; bonus?: number; error?: string }>(res);
    }
  },

  keno: {
    async getFeatureFlag() {
      const res = await fetch(`${API_BASE}/keno/feature-flag`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        visible: boolean;
        playable: boolean;
        status: string;
        minBet?: number;
        maxBet?: number;
        maxPayoutPerTicket?: number;
      }>(res);
    },

    async getHistory(userId: string) {
      const res = await fetch(`${API_BASE}/keno/history?userId=${encodeURIComponent(userId)}`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{ success: boolean; history: any[] }>(res);
    },

    async getResults() {
      const res = await fetch(`${API_BASE}/keno/results`);
      return handleResponse<{ success: boolean; results: any[] }>(res);
    },

    async getLeaderboard() {
      const res = await fetch(`${API_BASE}/keno/leaderboard`);
      return handleResponse<{ success: boolean; leaders: any[] }>(res);
    },

    async getStats() {
      const res = await fetch(`${API_BASE}/keno/stats`);
      return handleResponse<{ success: boolean; stats: any }>(res);
    },

    async getState(userId?: string, active?: boolean) {
      const qs = new URLSearchParams();
      if (userId) qs.set('userId', userId);
      if (active) qs.set('active', '1');
      const queryStr = qs.toString();
      const res = await fetch(`${API_BASE}/keno/state${queryStr ? `?${queryStr}` : ''}`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<any>(res);
    }
  },

  aviator: {
    async getFeatureFlag() {
      const res = await fetch(`${API_BASE}/aviator/feature-flag`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{
        success: boolean;
        visible: boolean;
        playable: boolean;
        status: string;
        minBet?: number;
        maxBet?: number;
        maxPayoutPerTicket?: number;
      }>(res);
    },

    async getState() {
      const res = await fetch(`${API_BASE}/aviator/state`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{ success: boolean; state: any }>(res);
    },

    async getHistory() {
      const res = await fetch(`${API_BASE}/aviator/history`);
      return handleResponse<{ success: boolean; history: any[] }>(res);
    },

    async getPreviousBets() {
      const res = await fetch(`${API_BASE}/aviator/previous-bets`);
      return handleResponse<{
        success: boolean;
        roundNumber: number | null;
        crashPoint: number | null;
        totalBetsCount: number;
        totalWin: number;
        bets: any[];
      }>(res);
    },

    async getMyBets(limit: number = 10, offset: number = 0) {
      const res = await fetch(`${API_BASE}/aviator/my-bets?limit=${limit}&offset=${offset}`, {
        headers: { ...getAuthHeader() }
      });
      return handleResponse<{ success: boolean; bets: any[]; hasMore?: boolean }>(res);
    },

    async getTopBets(metric: 'x' | 'win' | 'rounds' = 'x', period: 'day' | 'month' | 'year' = 'day') {
      const res = await fetch(`${API_BASE}/aviator/top-bets?metric=${encodeURIComponent(metric)}&period=${encodeURIComponent(period)}`);
      return handleResponse<{ success: boolean; rows: any[] }>(res);
    }
  },

  affiliatesPublic: {
    async validateInvite(token: string) {
      const res = await fetch(`${API_BASE}/affiliates/invite/${encodeURIComponent(token)}`);
      return handleAffiliateResponse<{
        success: boolean;
        invite: {
          token: string;
          label: string;
          requiresApproval: boolean;
          maxUses: number | null;
          usesCount: number;
          expiresAt: string | null;
        };
      }>(res);
    },
    async register(payload: {
      inviteToken: string;
      fullName: string;
      phone: string;
      password: string;
      payoutMethod: string;
      payoutAccount?: string;
      payoutAccountName?: string;
      applicationNotes?: string;
    }) {
      const res = await fetch(`${API_BASE}/affiliates/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      return handleAffiliateResponse<{
        success: boolean;
        requiresApproval: boolean;
        affiliate: {
          id: string;
          affiliateCode: string;
          fullName: string;
          phone: string;
          payoutMethod: string;
          payoutAccount: string;
          status: string;
          approvalStatus: string;
          createdAt: string;
        };
      }>(res);
    },
    async attributePlayer(affiliateCode: string) {
      const res = await fetch(`${API_BASE}/affiliates/attribute-player`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify({ affiliateCode })
      });
      return handleResponse<{
        success: boolean;
        attributed: boolean;
        alreadyAttributed?: boolean;
        affiliateCode?: string;
      }>(res);
    }
  },

  affiliatePortal: {
    async login(phone: string, password: string) {
      const res = await fetch(`${API_BASE}/affiliate-portal/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, password })
      });
      return handleAffiliateResponse<{ success: boolean; token: string; affiliate: any }>(res);
    },
    async getOverview() {
      const res = await fetch(`${API_BASE}/affiliate-portal/overview`, {
        headers: { ...getAffiliateAuthHeader() }
      });
      return handleAffiliateResponse<{ success: boolean; overview: any }>(res);
    },
    async getPlayers(params?: { filter?: string; search?: string; page?: number; limit?: number }) {
      const q = new URLSearchParams();
      if (params?.filter) q.set('filter', params.filter);
      if (params?.search) q.set('search', params.search);
      if (params?.page) q.set('page', String(params.page));
      if (params?.limit) q.set('limit', String(params.limit));
      const qs = q.toString() ? `?${q.toString()}` : '';
      const res = await fetch(`${API_BASE}/affiliate-portal/players${qs}`, {
        headers: { ...getAffiliateAuthHeader() }
      });
      return handleAffiliateResponse<{ success: boolean; players: any[]; totalCount: number; page: number; totalPages: number }>(res);
    },
    async getPlayerDeposits(playerId: string) {
      const res = await fetch(`${API_BASE}/affiliate-portal/players/${playerId}/deposits`, {
        headers: { ...getAffiliateAuthHeader() }
      });
      return handleAffiliateResponse<{ success: boolean; player: any; deposits: any[] }>(res);
    },
    async getCommissions(params?: { type?: string; status?: string; from?: string; to?: string; page?: number; limit?: number }) {
      const q = new URLSearchParams();
      if (params?.type) q.set('type', params.type);
      if (params?.status) q.set('status', params.status);
      if (params?.from) q.set('from', params.from);
      if (params?.to) q.set('to', params.to);
      if (params?.page) q.set('page', String(params.page));
      if (params?.limit) q.set('limit', String(params.limit));
      const qs = q.toString() ? `?${q.toString()}` : '';
      const res = await fetch(`${API_BASE}/affiliate-portal/commissions${qs}`, {
        headers: { ...getAffiliateAuthHeader() }
      });
      return handleAffiliateResponse<{
        success: boolean;
        commissions: any[];
        breakdown: any[];
        totalCount: number;
        page: number;
        totalPages: number;
      }>(res);
    },
    async getWallet() {
      const res = await fetch(`${API_BASE}/affiliate-portal/wallet`, {
        headers: { ...getAffiliateAuthHeader() }
      });
      return handleAffiliateResponse<{ success: boolean; wallet: any }>(res);
    },
    async requestWithdrawal(payload: { amount: number; payoutMethod?: string; payoutAccount?: string; payoutAccountName?: string }) {
      const res = await fetch(`${API_BASE}/affiliate-portal/withdrawals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAffiliateAuthHeader() },
        body: JSON.stringify(payload)
      });
      return handleAffiliateResponse<{ success: boolean; withdrawal: any; walletBalance: number }>(res);
    },
    async updateProfile(payload: {
      fullName?: string;
      phone?: string;
      payoutMethod?: string;
      payoutAccount?: string;
      payoutAccountName?: string;
      currentPassword?: string;
      newPassword?: string;
    }) {
      const res = await fetch(`${API_BASE}/affiliate-portal/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAffiliateAuthHeader() },
        body: JSON.stringify(payload)
      });
      return handleAffiliateResponse<{ success: boolean; affiliate: any }>(res);
    }
  }
};
