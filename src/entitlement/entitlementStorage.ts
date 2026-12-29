/**
 * 엔타이틀먼트 로컬 캐시 (AsyncStorage) — 오프라인에서도 마지막으로 확인된 등급을 유지한다.
 * 서버가 진실원이며, 로그아웃하면 캐시를 지운다. (다른 계정의 등급이 남지 않도록 userSub 로 묶는다)
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeEntitlementStatus, type EntitlementStatus } from '../core/entitlement';

export const ENTITLEMENT_STORAGE_KEY = '@okboxing-trainer/entitlement:v1';
export const ENTITLEMENT_STORAGE_VERSION = 1;

export interface StoredEntitlement {
  version: 1;
  userSub: string | null;
  status: EntitlementStatus;
}

/** 저장된 JSON 문자열을 방어적으로 해석한다 (깨진 값은 null) */
export function parseStoredEntitlement(raw: string | null): StoredEntitlement | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  return {
    version: ENTITLEMENT_STORAGE_VERSION,
    userSub: typeof obj.userSub === 'string' && obj.userSub ? obj.userSub : null,
    status: normalizeEntitlementStatus(obj.status),
  };
}

export function serializeStoredEntitlement(userSub: string | null, status: EntitlementStatus): string {
  return JSON.stringify({ version: ENTITLEMENT_STORAGE_VERSION, userSub: userSub ?? null, status });
}

export async function loadStoredEntitlement(): Promise<StoredEntitlement | null> {
  try {
    const raw = await AsyncStorage.getItem(ENTITLEMENT_STORAGE_KEY);
    return parseStoredEntitlement(raw);
  } catch (err) {
    console.warn('[entitlementStorage] load failed', err);
    return null;
  }
}

export async function saveStoredEntitlement(userSub: string | null, status: EntitlementStatus): Promise<void> {
  try {
    await AsyncStorage.setItem(ENTITLEMENT_STORAGE_KEY, serializeStoredEntitlement(userSub, status));
  } catch (err) {
    console.warn('[entitlementStorage] save failed', err);
  }
}

export async function clearStoredEntitlement(): Promise<void> {
  try {
    await AsyncStorage.removeItem(ENTITLEMENT_STORAGE_KEY);
  } catch (err) {
    console.warn('[entitlementStorage] clear failed', err);
  }
}
