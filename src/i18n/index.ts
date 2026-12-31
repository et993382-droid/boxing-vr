/**
 * 경량 i18n 진입점.
 *
 * - `t(key, params?)` : 현재 활성 로케일(기기 언어 또는 수동 오버라이드)의 문구
 * - `translate(locale, key, params?)` : 로케일을 명시적으로 지정 (테스트·순수 로직)
 * - `getDeviceLocale()` · `resolveLocaleFromTag(tag)` · `setLanguageOverride(v)` · `subscribeLocale(fn)`
 *
 * 사전은 KO(원본 한국어) · EN(영어) 두 개이며 키 집합이 정확히 같아야 한다.
 * React Native 에 의존하지 않는 순수 모듈이라 core 엔진·vitest 에서 그대로 쓸 수 있다.
 */

export * from './locale';
export * from './store';

import { KO, type TranslationKey } from './ko';
import { EN } from './en';
import type { AppLocale } from './locale';
import { getActiveLocale } from './store';

export { KO, EN };
export type { TranslationKey };

export type TranslationParams = Record<string, string | number>;

export function hasTranslationKey(key: string): key is TranslationKey {
  return Object.prototype.hasOwnProperty.call(KO, key);
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  let out = template;
  for (const name of Object.keys(params)) {
    out = out.split(`{${name}}`).join(String(params[name]));
  }
  return out;
}

/** 로케일을 명시해 문구를 가져온다. */
export function translate(locale: AppLocale, key: TranslationKey, params?: TranslationParams): string {
  const dict = locale === 'en' ? EN : KO;
  const template = dict[key] ?? KO[key] ?? key;
  return interpolate(template, params);
}

/** 현재 활성 로케일로 문구를 가져온다. */
export function t(key: TranslationKey, params?: TranslationParams, locale?: AppLocale): string {
  return translate(locale ?? getActiveLocale(), key, params);
}

/** 동적 키(예: `drillCue.${key}`)용 — 사전에 없으면 키를 그대로 돌려준다. */
export function tKey(key: string, params?: TranslationParams, locale?: AppLocale): string {
  if (hasTranslationKey(key)) return t(key, params, locale);
  return key;
}

/** 두 사전의 키 집합이 정확히 같은지 (테스트용) */
export function getDictionaryKeyParity(): { missingInEn: string[]; extraInEn: string[] } {
  const koKeys = Object.keys(KO);
  const enKeys = Object.keys(EN);
  const koSet = new Set(koKeys);
  const enSet = new Set(enKeys);
  return {
    missingInEn: koKeys.filter((k) => !enSet.has(k)),
    extraInEn: enKeys.filter((k) => !koSet.has(k)),
  };
}

export function getMissingTranslationValues(locale: AppLocale): TranslationKey[] {
  const dict = locale === 'en' ? EN : KO;
  return (Object.keys(KO) as TranslationKey[]).filter((k) => !dict[k] || !String(dict[k]).trim());
}

// re-export for callers who only import from '../i18n'
export { getActiveLocale };
