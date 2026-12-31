/**
 * 활성 로케일 스토어 — 수동 언어 오버라이드('auto' | 'ko' | 'en')를 보관한다.
 * 영속화(AsyncStorage)는 src/storage/languageStorage.ts + App.tsx 가 담당한다.
 */

import {
  getDeviceLocale,
  normalizeLanguageOverride,
  type AppLocale,
  type LanguageOverride,
} from './locale';

let languageOverride: LanguageOverride = 'auto';
const listeners = new Set<() => void>();

export function getLanguageOverride(): LanguageOverride {
  return languageOverride;
}

/** 오버라이드를 바꾸고 구독자(React useSyncExternalStore 등)에게 알린다. */
export function setLanguageOverride(next: unknown): LanguageOverride {
  const normalized = normalizeLanguageOverride(next);
  if (normalized === languageOverride) return languageOverride;
  languageOverride = normalized;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // ignore listener failures
    }
  }
  return languageOverride;
}

/** 현재 화면에 적용할 로케일 */
export function getActiveLocale(): AppLocale {
  return languageOverride === 'auto' ? getDeviceLocale() : languageOverride;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
