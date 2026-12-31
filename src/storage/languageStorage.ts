/** 수동 언어 오버라이드('auto' | 'ko' | 'en') 영속화 — 기존 AsyncStorage 헬퍼와 같은 방식 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeLanguageOverride, type LanguageOverride } from '../i18n/locale';

export const LANGUAGE_STORAGE_KEY = '@okboxing-trainer/language:v1';

export async function loadLanguageOverride(): Promise<LanguageOverride> {
  try {
    const raw = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
    return normalizeLanguageOverride(raw ?? undefined);
  } catch (err) {
    console.warn('[languageStorage] load failed', err);
    return 'auto';
  }
}

export async function saveLanguageOverride(value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, normalizeLanguageOverride(value));
  } catch (err) {
    console.warn('[languageStorage] save failed', err);
  }
}
