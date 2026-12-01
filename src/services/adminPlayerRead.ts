import { getApiBase } from '../config/env.ts';
import type { PlayerGameFilter, PlayerHistoryPage } from '../types/adminPlayer.ts';

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    throw err;
  }
}

// No automatic login, retries, POSTs, or cross-origin fallback for dossier/history reads.
export function createAdminPlayerReader(baseUrl: string, token: string | null, fetcher: typeof fetch = fetch) {
  return async function read<T>(path: string, signal: AbortSignal): Promise<T> {
    if (!token) throw new Error('Admin session required. Sign in again to view player details.');
    checkAborted(signal);
    const response = await fetcher(`${baseUrl.replace(/\/$/, '')}${path}`, {
      method: 'GET', headers: { Authorization: `Bearer ${token}` }, signal,
      credentials: 'omit', redirect: 'error'
    });
    checkAborted(signal);
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('Player service unavailable. Retry on the selected backend.');
    }
    const data = await response.json();
    checkAborted(signal);
    if (!response.ok || data.success !== true) {
      throw new Error(response.status === 401 || response.status === 403
        ? 'Admin session expired or access denied. Sign in again.'
        : response.status === 404 ? 'Player or history service not found on the selected backend.'
          : 'Could not load player data. Please retry.');
    }
    return data as T;
  };
}

export function readAdminPlayerJson<T>(path: string, signal: AbortSignal): Promise<T> {
  return createAdminPlayerReader(getApiBase(), localStorage.getItem('lomi_admin_token'))<T>(path, signal);
}
export async function fetchPlayerGameHistory(playerId: string, filter: PlayerGameFilter, cursor: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ gameType: filter, limit: '20' });
  if (cursor) params.set('cursor', cursor);
  const data = await readAdminPlayerJson<PlayerHistoryPage>(`/admin/players/${encodeURIComponent(playerId)}/games?${params}`, signal);
  if (!Array.isArray(data.items) || !Number.isSafeInteger(data.totalCount) || data.totalCount < 0
    || !(data.nextCursor === null || typeof data.nextCursor === 'string')) {
    throw new Error('Unexpected history response. Retry after updating the selected backend.');
  }
  return data;
}
