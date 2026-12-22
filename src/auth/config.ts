/**
 * OK복싱 클라우드(AWS) 설정 — Expo 공개 환경변수를 읽는다.
 *
 * EXPO_PUBLIC_* 값은 빌드 시 정적으로 인라인되므로 process.env.EXPO_PUBLIC_X 표기만 사용한다.
 * 값이 하나라도 비어 있으면 isCloudConfigured() 가 false → 앱은 기존과 100% 같은 로컬 저장 모드로 동작한다.
 */

export const APP_SCHEME = 'okboxing';
export const AUTH_CALLBACK_PATH = 'auth/callback';
/** Cognito Hosted UI 콜백 — app.json scheme 과 반드시 일치 */
export const REDIRECT_URI = `${APP_SCHEME}://${AUTH_CALLBACK_PATH}`;
export const LOGOUT_URI = `${APP_SCHEME}://`;
export const OAUTH_SCOPES = 'openid profile';

export interface CloudConfig {
  apiBase: string;
  /** 프로토콜 없는 Cognito Hosted UI 도메인 호스트 */
  cognitoDomain: string;
  clientId: string;
  region: string;
}

export interface CloudConfigInput {
  apiBase?: string;
  cognitoDomain?: string;
  clientId?: string;
  region?: string;
}

/** 'https://xxx.auth.ap-northeast-2.amazoncognito.com/oauth2/authorize' 같은 입력에서 호스트만 남긴다 */
export function normalizeCognitoDomain(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .trim()
    .toLowerCase();
}

export function normalizeApiBase(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

/** 현재 번들에 인라인된 EXPO_PUBLIC_* 값 (호출 시점에 읽는다) */
export function readCloudEnv(): CloudConfigInput {
  return {
    apiBase: process.env.EXPO_PUBLIC_API_BASE ?? '',
    cognitoDomain: process.env.EXPO_PUBLIC_COGNITO_DOMAIN ?? '',
    clientId: process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID ?? '',
    region: process.env.EXPO_PUBLIC_COGNITO_REGION ?? '',
  };
}

export function resolveCloudConfig(input: CloudConfigInput = readCloudEnv()): CloudConfig {
  return {
    apiBase: normalizeApiBase(input.apiBase ?? ''),
    cognitoDomain: normalizeCognitoDomain(input.cognitoDomain ?? ''),
    clientId: (input.clientId ?? '').trim(),
    region: (input.region ?? '').trim(),
  };
}

export function isCloudConfigured(input: CloudConfigInput = readCloudEnv()): boolean {
  const c = resolveCloudConfig(input);
  return (
    /^https?:\/\/[^/\s]+$/i.test(c.apiBase) &&
    /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(c.cognitoDomain) &&
    c.clientId.length > 0 &&
    /^[a-z0-9-]+$/i.test(c.region)
  );
}

export function getCloudConfig(): CloudConfig {
  return resolveCloudConfig();
}
