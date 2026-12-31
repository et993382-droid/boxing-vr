/**
 * 기기 언어 감지 — Node / Vitest / Expo Go / 웹 어디에서도 절대 던지지 않는다.
 *
 * 우선순위
 *   1) Intl.DateTimeFormat().resolvedOptions().locale (Hermes · Node · 브라우저)
 *   2) React Native NativeModules (I18nManager · SettingsManager) — require 는 try/catch 안에서만
 *   3) navigator.language / navigator.languages[0] (웹)
 *   4) 그래도 모르면 'en'
 *
 * 규칙: 'ko' 또는 'ko-*' → 'ko', 그 외 모든 언어 → 'en'
 * (expo-localization 같은 네이티브 모듈은 추가하지 않는다 — autolinking 위험 없이 내장 API 만 쓴다)
 */

export type AppLocale = 'ko' | 'en';
export type LanguageOverride = 'auto' | AppLocale;

export function normalizeLanguageOverride(value: unknown): LanguageOverride {
  return value === 'ko' || value === 'en' ? value : 'auto';
}

/** BCP-47 태그(예: 'ko-KR', 'en-US', 'ko')를 앱 로케일로 정규화한다. */
export function resolveLocaleFromTag(tag: string | null | undefined): AppLocale {
  if (typeof tag !== 'string') return 'en';
  const lower = tag.trim().toLowerCase().replace(/_/g, '-');
  if (!lower) return 'en';
  return lower === 'ko' || lower.startsWith('ko-') ? 'ko' : 'en';
}

function readIntlLocale(): string | null {
  try {
    const tag = Intl.DateTimeFormat().resolvedOptions().locale;
    return typeof tag === 'string' && tag ? tag : null;
  } catch {
    return null;
  }
}

function readNativeModulesLocale(): string | null {
  try {
    // Metro 정적 분석이 가능한 리터럴 require — Node/Vitest 에서는 실패해도 try/catch 로 무시된다.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RN = require('react-native') as {
      NativeModules?: Record<string, any>;
    };
    const nm = RN?.NativeModules;
    if (!nm) return null;
    const i18n =
      typeof nm.I18nManager?.getConstants === 'function'
        ? nm.I18nManager.getConstants()
        : nm.I18nManager;
    const settings = nm.SettingsManager?.settings;
    const candidates: unknown[] = [
      i18n?.localeIdentifier,
      settings?.AppleLocale,
      Array.isArray(settings?.AppleLanguages) ? settings.AppleLanguages[0] : null,
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c) return c;
    }
    return null;
  } catch {
    return null;
  }
}

function readNavigatorLocale(): string | null {
  try {
    const nav = (globalThis as { navigator?: { language?: unknown; languages?: unknown } }).navigator;
    if (typeof nav?.language === 'string' && nav.language) return nav.language;
    if (Array.isArray(nav?.languages) && typeof nav.languages[0] === 'string' && nav.languages[0]) {
      return nav.languages[0];
    }
    return null;
  } catch {
    return null;
  }
}

let cachedDeviceLocale: AppLocale | null = null;

/** 기기 언어 → 'ko' | 'en' (결과 캐시) */
export function getDeviceLocale(): AppLocale {
  if (cachedDeviceLocale) return cachedDeviceLocale;
  const tag = readIntlLocale() ?? readNativeModulesLocale() ?? readNavigatorLocale();
  cachedDeviceLocale = resolveLocaleFromTag(tag);
  return cachedDeviceLocale;
}

/** 테스트에서 기기 언어 캐시를 비운다 */
export function resetDeviceLocaleCache(): void {
  cachedDeviceLocale = null;
}
