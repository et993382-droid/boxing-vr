/** React 훅 — 활성 로케일 구독과 수동 언어 오버라이드(영속화 포함) */

import { useCallback, useSyncExternalStore } from 'react';
import {
  getActiveLocale,
  getLanguageOverride,
  setLanguageOverride,
  subscribeLocale,
} from './store';
import type { AppLocale, LanguageOverride } from './locale';
import { saveLanguageOverride } from '../storage/languageStorage';

/** 현재 활성 로케일 ('ko' | 'en') — 오버라이드가 바뀌면 구독 컴포넌트가 다시 렌더된다. */
export function useLocale(): AppLocale {
  return useSyncExternalStore(subscribeLocale, getActiveLocale, getActiveLocale);
}

/** [현재 오버라이드, 변경 함수(저장 포함)] */
export function useLanguageOverride(): [LanguageOverride, (next: LanguageOverride) => void] {
  const value = useSyncExternalStore(subscribeLocale, getLanguageOverride, getLanguageOverride);
  const set = useCallback((next: LanguageOverride) => {
    setLanguageOverride(next);
    void saveLanguageOverride(next);
  }, []);
  return [value, set];
}
