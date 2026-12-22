/**
 * 토큰 저장 어댑터.
 *
 * Expo 58 에서 추가 네이티브 모듈 충돌을 피하려고 expo-secure-store 대신
 * 앱 전용 저장 영역(AsyncStorage)에 세션을 보관한다.
 * 다른 저장소(예: SecureStore)로 옮기고 싶으면 TokenStorage 인터페이스만 구현해 authClient 에 주입하면 된다.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseStoredAuthSession, type StoredAuthSession } from './oauth';

export const AUTH_STORAGE_KEY = '@okboxing-trainer/auth-session:v1';

export interface TokenStorage {
  load(): Promise<StoredAuthSession | null>;
  save(session: StoredAuthSession): Promise<void>;
  clear(): Promise<void>;
}

export function createAsyncStorageTokenStorage(): TokenStorage {
  return {
    async load() {
      try {
        const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
        if (!raw) return null;
        return parseStoredAuthSession(JSON.parse(raw));
      } catch (err) {
        console.warn('[tokenStorage] load failed', err);
        return null;
      }
    },
    async save(session) {
      try {
        await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
      } catch (err) {
        console.warn('[tokenStorage] save failed', err);
      }
    },
    async clear() {
      try {
        await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
      } catch (err) {
        console.warn('[tokenStorage] clear failed', err);
      }
    },
  };
}
