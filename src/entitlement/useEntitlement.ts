/**
 * 엔타이틀먼트 상태 훅 — 로컬 캐시(AsyncStorage) + 서버 GET /entitlement/status 동기화.
 *
 * - 로그인 전 · 미설정: free 기본값 (정책상 cloudConfigured=false 면 모든 기능 open 이라 잠금 없음)
 * - 로그인 후: 서버에서 등급을 받아 캐시하고, 영수증 인증 성공 시 즉시 반영한다
 * - 로그아웃: 로컬 캐시 삭제 + free 로 초기화 (다른 계정에 이전 등급이 남지 않게)
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { authClient } from '../auth/authClient';
import { getCloudConfig } from '../auth/config';
import { t } from '../i18n';
import type { StoredAuthSession } from '../auth/oauth';
import {
  createDefaultEntitlementStatus,
  purchaseErrorMessage,
  receiptErrorMessage,
  type EntitlementStatus,
} from '../core/entitlement';
import {
  EntitlementApiError,
  createEntitlementApi,
  type PurchaseVerifyPayload,
  type ReceiptVerificationSummary,
} from './entitlementApi';
import {
  clearStoredEntitlement,
  loadStoredEntitlement,
  saveStoredEntitlement,
} from './entitlementStorage';

export interface UseEntitlementOptions {
  /** 클라우드(.env) 설정 완료 여부 */
  configured: boolean;
  /** 현재 로그인 세션 (없으면 null) */
  session: StoredAuthSession | null;
  /** 앱 데이터·세션 로드가 끝나고 훅을 활성화할 준비가 됐는지 */
  ready?: boolean;
  /** 테스트용 API 주소 오버라이드 */
  apiBase?: string;
}

export type ReceiptVerifyOutcome =
  | { ok: true; status: EntitlementStatus; verification?: ReceiptVerificationSummary }
  | { ok: false; code: string; message: string };

export type PurchaseVerifyOutcome =
  | { ok: true; status: EntitlementStatus }
  | { ok: false; code: string; message: string };

export interface EntitlementController {
  status: EntitlementStatus;
  loaded: boolean;
  refreshing: boolean;
  error: string | null;
  refresh(): Promise<EntitlementStatus | null>;
  verifyReceipt(payload: { imageBase64: string; mimeType: string }): Promise<ReceiptVerifyOutcome>;
  /** 스토어(Google Play · App Store) 구매 토큰/거래를 서버(POST /entitlement/purchase-verify)로 검증하고 등급을 즉시 반영한다 */
  verifyPurchase(payload: PurchaseVerifyPayload): Promise<PurchaseVerifyOutcome>;
}

export function useEntitlement({
  configured,
  session,
  ready = true,
  apiBase,
}: UseEntitlementOptions): EntitlementController {
  const [status, setStatus] = useState<EntitlementStatus>(() => createDefaultEntitlementStatus());
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const statusRef = useRef<EntitlementStatus>(status);
  const lastSessionKeyRef = useRef<string | null>(null);

  const commitStatus = useCallback((next: EntitlementStatus, userSub: string | null) => {
    statusRef.current = next;
    setStatus(next);
    if (userSub) void saveStoredEntitlement(userSub, next);
  }, []);

  // 활성화되면 저장된 캐시를 읽는다 (현재 로그인한 사용자의 것만)
  useEffect(() => {
    if (!ready || loaded) return;
    let alive = true;
    (async () => {
      let stored: Awaited<ReturnType<typeof loadStoredEntitlement>> = null;
      try {
        stored = await loadStoredEntitlement();
      } catch {
        stored = null;
      }
      if (!alive) return;
      const sub = session?.userSub ?? null;
      if (stored && sub && stored.userSub === sub) {
        statusRef.current = stored.status;
        setStatus(stored.status);
      }
      setLoaded(true);
    })();
    return () => {
      alive = false;
    };
  }, [ready, loaded, session]);

  const refresh = useCallback(async (): Promise<EntitlementStatus | null> => {
    if (!configured) return null;
    setRefreshing(true);
    setError(null);
    try {
      const current = await authClient.getValidSession();
      if (!current) return null;
      const api = createEntitlementApi({ apiBase: apiBase ?? getCloudConfig().apiBase });
      const next = await api.getStatus(current.tokens.accessToken);
      commitStatus(next, current.userSub);
      return next;
    } catch (err) {
      if (err instanceof EntitlementApiError) {
        setError(err.message);
      } else {
        console.warn('[useEntitlement] refresh failed', err instanceof Error ? err.name : 'Error');
        setError(t('entitlement.error.loadFailed'));
      }
      return null;
    } finally {
      setRefreshing(false);
    }
  }, [configured, apiBase, commitStatus]);

  const sessionKey = session
    ? `${session.userSub ?? session.provider}:${session.tokens.accessToken}`
    : null;

  // 로그인/로그아웃/토큰 갱신 시 서버 등급을 다시 받아온다
  useEffect(() => {
    if (!ready || !loaded) return;
    if (!sessionKey) {
      const hadSession = lastSessionKeyRef.current !== null;
      lastSessionKeyRef.current = null;
      if (hadSession || statusRef.current.tier !== 'free') {
        statusRef.current = createDefaultEntitlementStatus();
        setStatus(statusRef.current);
        setError(null);
        void clearStoredEntitlement();
      }
      return;
    }
    if (!configured) return;
    if (lastSessionKeyRef.current === sessionKey) return;
    lastSessionKeyRef.current = sessionKey;
    void refresh();
  }, [ready, loaded, configured, sessionKey, refresh]);

  const verifyReceipt = useCallback(
    async (payload: { imageBase64: string; mimeType: string }): Promise<ReceiptVerifyOutcome> => {
      if (!configured) {
        return {
          ok: false,
          code: 'PROVIDER_NOT_CONFIGURED',
          message: receiptErrorMessage('PROVIDER_NOT_CONFIGURED'),
        };
      }
      let current: StoredAuthSession | null = null;
      try {
        current = await authClient.getValidSession();
      } catch {
        current = null;
      }
      if (!current) {
        return { ok: false, code: 'UNAUTHORIZED', message: receiptErrorMessage('UNAUTHORIZED') };
      }
      try {
        const api = createEntitlementApi({ apiBase: apiBase ?? getCloudConfig().apiBase });
        const result = await api.verifyReceipt(current.tokens.accessToken, payload);
        commitStatus(result.entitlement, current.userSub);
        setError(null);
        return {
          ok: true,
          status: result.entitlement,
          ...(result.verification ? { verification: result.verification } : {}),
        };
      } catch (err) {
        if (err instanceof EntitlementApiError) {
          return { ok: false, code: err.code ?? 'PROVIDER_ERROR', message: err.message };
        }
        console.warn('[useEntitlement] verify failed', err instanceof Error ? err.name : 'Error');
        return { ok: false, code: 'PROVIDER_ERROR', message: receiptErrorMessage('PROVIDER_ERROR') };
      }
    },
    [configured, apiBase, commitStatus],
  );

  const verifyPurchase = useCallback(
    async (payload: PurchaseVerifyPayload): Promise<PurchaseVerifyOutcome> => {
      if (!configured) {
        return {
          ok: false,
          code: 'BILLING_NOT_CONFIGURED',
          message: purchaseErrorMessage('BILLING_NOT_CONFIGURED'),
        };
      }
      let current: StoredAuthSession | null = null;
      try {
        current = await authClient.getValidSession();
      } catch {
        current = null;
      }
      if (!current) {
        return { ok: false, code: 'UNAUTHORIZED', message: purchaseErrorMessage('UNAUTHORIZED') };
      }
      try {
        const api = createEntitlementApi({ apiBase: apiBase ?? getCloudConfig().apiBase });
        const result = await api.verifyPurchase(current.tokens.accessToken, payload);
        commitStatus(result.entitlement, current.userSub);
        setError(null);
        return { ok: true, status: result.entitlement };
      } catch (err) {
        const fallbackCode = payload.platform === 'ios' ? 'APPLE_API_ERROR' : 'PLAY_API_ERROR';
        if (err instanceof EntitlementApiError) {
          return { ok: false, code: err.code ?? fallbackCode, message: err.message };
        }
        console.warn('[useEntitlement] purchase verify failed', err instanceof Error ? err.name : 'Error');
        return { ok: false, code: fallbackCode, message: purchaseErrorMessage(fallbackCode) };
      }
    },
    [configured, apiBase, commitStatus],
  );

  return { status, loaded, refreshing, error, refresh, verifyReceipt, verifyPurchase };
}
