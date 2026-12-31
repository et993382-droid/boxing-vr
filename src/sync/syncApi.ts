/**
 * 원투레이너 동기화 API 클라이언트 (fetch 래퍼 — 순수, vitest 검증 가능).
 *
 *   GET  /me     프로필 조회
 *   PUT  /me     프로필 갱신 (nickname · preferredCoachId · preferredLevel 만 — entitlement/gymCode 는 보내지 않는다)
 *   GET  /sync   ?since=<ms> 증분 조회
 *   POST /sync   배치 upsert(LWW) + since 초과분 응답
 */

import type { SyncProfile, SyncProfileData, SyncPushPayload, SyncResponse } from './syncEngine';
import { t } from '../i18n';

export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class SyncApiError extends Error {
  /** HTTP 상태 코드 (0 = 네트워크 오류) */
  readonly status: number;
  /** 서버가 돌려준 error 코드 (예: UNAUTHORIZED, INVALID_RECORD) */
  readonly code: string | null;

  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.name = 'SyncApiError';
    this.status = status;
    this.code = code;
  }
}

/** PUT /me 본문 — 읽기 전용 entitlement/gymCode 는 타입 수준에서도 허용하지 않는다 */
export type ProfilePatch = Partial<SyncProfileData> & { updatedAt?: number };

export interface SyncPostResponse extends SyncResponse {
  applied?: { profile: boolean; sessions: number; customCombos: number };
  skipped?: { profile: boolean; sessions: number; customCombos: number };
}

export interface SyncApi {
  getMe(token: string): Promise<{ profile: SyncProfile }>;
  putMe(token: string, patch: ProfilePatch): Promise<{ applied: boolean; profile: SyncProfile }>;
  getSync(token: string, since?: number): Promise<SyncResponse>;
  postSync(token: string, payload: SyncPushPayload): Promise<SyncPostResponse>;
}

export function createSyncApi(options: { apiBase: string; fetchImpl?: FetchLike }): SyncApi {
  const base = options.apiBase.replace(/\/+$/, '');
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function request<T>(path: string, token: string, init: { method: string; body?: unknown }): Promise<T> {
    let res: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      res = await fetchImpl(`${base}${path}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    } catch {
      throw new SyncApiError(
        0,
        'NETWORK_ERROR',
        t('sync.error.network'),
      );
    }

    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // 본문 없음
    }
    if (!res.ok) {
      const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
      const code = typeof obj.error === 'string' ? obj.error : null;
      const message =
        res.status === 401
          ? t('sync.error.expired')
          : typeof obj.message === 'string'
            ? obj.message
            : t('sync.error.requestFailed', { status: res.status });
      throw new SyncApiError(res.status, code, message);
    }
    return data as T;
  }

  return {
    getMe: (token) => request('/me', token, { method: 'GET' }),
    putMe: (token, patch) => request('/me', token, { method: 'PUT', body: patch }),
    getSync: (token, since = 0) =>
      request(`/sync?since=${Math.max(0, Math.trunc(since))}`, token, { method: 'GET' }),
    postSync: (token, payload) => request('/sync', token, { method: 'POST', body: payload }),
  };
}
