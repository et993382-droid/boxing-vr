/**
 * 클라우드 로그인 · 동기화 훅 (AccountSyncCard 가 사용).
 *
 * 오프라인 우선 원칙:
 * - 로그인하지 않았거나 설정이 없으면 아무 것도 하지 않는다 (기존 로컬 저장 그대로).
 * - 동기화 실패(오프라인·서버 오류)해도 로컬 AppData 는 절대 건드리지 않는다.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthError, authClient } from '../auth/authClient';
import { getCloudConfig, isCloudConfigured } from '../auth/config';
import { t } from '../i18n';
import type { SocialProvider, StoredAuthSession } from '../auth/oauth';
import type { SyncedDataPatch } from '../core/storage';
import { SyncApiError, createSyncApi } from './syncApi';
import {
  applyServerResponse,
  buildPushPayload,
  createEmptySyncState,
  reconcileLocal,
  updateLocalProfile,
  type SyncProfile,
  type SyncState,
  type SyncableLocalData,
} from './syncEngine';
import { loadSyncState, saveSyncState } from './syncStorage';

export interface UseCloudSyncOptions {
  data: SyncableLocalData;
  onApplySyncedData: (patch: SyncedDataPatch) => void;
  /** 앱 데이터 로드가 끝나고 훅을 활성화할 준비가 됐는지 (기본 true). 준비 전에는 로컬 미러를 건드리지 않는다 */
  ready?: boolean;
}

export interface CloudSyncController {
  /** EXPO_PUBLIC_* 설정이 모두 있는지 */
  configured: boolean;
  loaded: boolean;
  session: StoredAuthSession | null;
  profile: SyncProfile;
  lastSyncedAt: number;
  syncing: boolean;
  error: string | null;
  signIn(provider: SocialProvider): Promise<void>;
  signOut(): Promise<void>;
  syncNow(): Promise<void>;
  updateNickname(nickname: string): Promise<void>;
}

export function useCloudSync({ data, onApplySyncedData, ready = true }: UseCloudSyncOptions): CloudSyncController {
  const configured = isCloudConfigured();

  const [loaded, setLoaded] = useState(false);
  const [session, setSession] = useState<StoredAuthSession | null>(null);
  const [state, setState] = useState<SyncState>(() => createEmptySyncState());
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stateRef = useRef<SyncState>(state);
  const dataRef = useRef<SyncableLocalData>(data);
  dataRef.current = data;
  const syncingRef = useRef(false);
  const didAutoSyncRef = useRef(false);

  const commitState = useCallback(async (next: SyncState, persist = true) => {
    stateRef.current = next;
    setState(next);
    if (persist) await saveSyncState(next);
  }, []);

  // 마운트: 저장된 미러·세션을 읽고 로컬 데이터와 맞춘다 (로컬만 있고 로그인 전이어도 미러는 유지)
  // ※ ready 가 false 인 동안에는 실행하지 않는다 — 앱 데이터 로드 전에 빈 데이터로 reconcile 하면
  //    저장된 세션이 전부 톰스톤으로 바뀌는 사고가 나기 때문.
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    (async () => {
      let reconciled = stateRef.current;
      try {
        const stored = await loadSyncState();
        reconciled = reconcileLocal(stored, dataRef.current, Date.now());
      } catch (err) {
        console.warn('[useCloudSync] load state failed', err);
      }
      let storedSession: StoredAuthSession | null = null;
      try {
        storedSession = await authClient.loadSession();
      } catch {
        storedSession = null;
      }
      if (!alive) return;
      await commitState(reconciled);
      setSession(storedSession);
      setLoaded(true);
    })();
    return () => {
      alive = false;
    };
  }, [commitState, ready]);

  const syncNow = useCallback(async () => {
    if (!configured || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    setError(null);
    try {
      const current = await authClient.getValidSession();
      if (!current) {
        setSession(null);
        setError(t('cloud.error.expired'));
        return;
      }
      setSession(current);

      const config = getCloudConfig();
      const api = createSyncApi({ apiBase: config.apiBase });
      const now = Date.now();
      const reconciled = reconcileLocal(stateRef.current, dataRef.current, now);
      const payload = buildPushPayload(reconciled, reconciled.lastSyncedAt);
      const response = await api.postSync(current.tokens.accessToken, payload);
      const merged = applyServerResponse(reconciled, response, now);
      await commitState(merged.state);
      onApplySyncedData(merged.patch);
    } catch (err) {
      if (err instanceof SyncApiError) {
        if (err.status === 401) {
          await authClient.clearLocalSession().catch(() => undefined);
          setSession(null);
        }
        setError(err.message);
      } else if (err instanceof AuthError) {
        if (err.code === 'REFRESH_FAILED' || err.code === 'NOT_CONFIGURED') setSession(null);
        setError(err.message);
      } else {
        console.warn('[useCloudSync] sync failed', err);
        setError(t('cloud.error.syncFailed'));
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [configured, commitState, onApplySyncedData]);

  // 저장된 세션으로 앱을 열면 한 번 자동 동기화
  useEffect(() => {
    if (!loaded || !configured || !session || didAutoSyncRef.current) return;
    didAutoSyncRef.current = true;
    void syncNow();
  }, [loaded, configured, session, syncNow]);

  const signIn = useCallback(
    async (provider: SocialProvider) => {
      if (!configured) return;
      setError(null);
      try {
        const next = await authClient.signIn(provider);
        didAutoSyncRef.current = true;
        setSession(next);
        const now = Date.now();
        let st = reconcileLocal(stateRef.current, dataRef.current, now);
        // 처음 로그인했고 닉네임이 비어 있으면 ID 토큰에서 가져와 로컬 프로필에 채운다
        if (st.profile.updatedAt === 0 && !st.profile.nickname && next.nickname) {
          st = updateLocalProfile(st, { nickname: next.nickname }, now);
        }
        await commitState(st);
        await syncNow();
      } catch (err) {
        if (err instanceof AuthError) {
          if (err.code !== 'CANCELLED') setError(err.message);
        } else {
          console.warn('[useCloudSync] sign in failed', err);
          setError(t('cloud.error.signInFailed'));
        }
      }
    },
    [configured, commitState, syncNow],
  );

  const signOut = useCallback(async () => {
    try {
      await authClient.signOut();
    } catch (err) {
      console.warn('[useCloudSync] sign out failed', err);
    } finally {
      didAutoSyncRef.current = false;
      setSession(null);
      setError(null);
    }
  }, []);

  const updateNickname = useCallback(
    async (nickname: string) => {
      const now = Date.now();
      const next = updateLocalProfile(stateRef.current, { nickname }, now);
      await commitState(next);
      if (session && configured) await syncNow();
    },
    [session, configured, commitState, syncNow],
  );

  return {
    configured,
    loaded,
    session,
    profile: state.profile,
    lastSyncedAt: state.lastSyncedAt,
    syncing,
    error,
    signIn,
    signOut,
    syncNow,
    updateNickname,
  };
}
