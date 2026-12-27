/**
 * OAuth 2.0 Authorization Code + PKCE 순수 헬퍼 (React Native·Expo 비의존).
 *
 * - Cognito Hosted UI authorize/logout URL 생성 (Google · Kakao)
 * - 네이버 로그인: 서버(/auth/naver/start)가 돌려준 authorize URL·state 검증 (네이버는 Client Secret 이 필요한 서버 경유 흐름)
 * - code_verifier / code_challenge(S256) 생성 (무작위 바이트·SHA-256 해시는 주입받는다)
 * - 콜백(okboxing://auth/callback) 파싱, state 검증
 * - 토큰 응답 파싱, ID 토큰 클레임(nickname 등) 디코딩
 */

import { LOGOUT_URI, OAUTH_SCOPES, REDIRECT_URI, normalizeCognitoDomain } from './config';

export type SocialProvider = 'Google' | 'Kakao' | 'Naver';

export function isSocialProvider(value: unknown): value is SocialProvider {
  return value === 'Google' || value === 'Kakao' || value === 'Naver';
}

/** 네이버 로그인 authorize 엔드포인트 — 앱은 이 주소로만 네이버 로그인 화면을 연다 */
export const NAVER_AUTHORIZE_ENDPOINT = 'https://nid.naver.com/oauth2.0/authorize';

export interface TokenSet {
  accessToken: string;
  idToken: string;
  refreshToken: string | null;
  /** epoch ms */
  expiresAt: number;
  tokenType: string;
}

export interface StoredAuthSession {
  provider: SocialProvider;
  tokens: TokenSet;
  userSub: string | null;
  nickname: string | null;
}

export const DEFAULT_TOKEN_TTL_SEC = 3600;

// ---------------------------------------------------------------------------
// base64url
// ---------------------------------------------------------------------------
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_LOOKUP: Record<string, number> = (() => {
  const map: Record<string, number> = {};
  for (let i = 0; i < B64URL.length; i += 1) map[B64URL[i]] = i;
  // 표준 base64 문자도 허용한다
  map['+'] = 62;
  map['/'] = 63;
  return map;
})();

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : undefined;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : undefined;
    out += B64URL[b0 >> 2];
    out += B64URL[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    if (b1 !== undefined) out += B64URL[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    if (b2 !== undefined) out += B64URL[b2 & 63];
  }
  return out;
}

export function base64UrlDecodeToBytes(input: string): Uint8Array {
  const clean = input.replace(/=+$/g, '').replace(/\s+/g, '');
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const v = B64URL_LOOKUP[clean[i]];
    if (v === undefined) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** SHA-256 해시의 hex 문자열을 S256 code_challenge(base64url) 로 변환한다 */
export function codeChallengeFromDigestHex(hex: string): string {
  const clean = hex.trim().toLowerCase();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error('codeChallengeFromDigestHex: invalid hex digest');
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return base64UrlEncode(bytes);
}

/** PKCE code_verifier (RFC 7636: 43~128자 unreserved) — 32바이트면 43자 */
export function createCodeVerifier(randomBytes: Uint8Array): string {
  if (randomBytes.length < 16) throw new Error('createCodeVerifier: at least 16 random bytes required');
  return base64UrlEncode(randomBytes);
}

export function createOAuthState(randomBytes: Uint8Array): string {
  if (randomBytes.length < 8) throw new Error('createOAuthState: at least 8 random bytes required');
  return base64UrlEncode(randomBytes);
}

// ---------------------------------------------------------------------------
// URL 조립
// ---------------------------------------------------------------------------
function encodeQuery(params: Array<[string, string]>): string {
  return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

export interface AuthorizeUrlArgs {
  domain: string;
  clientId: string;
  provider: SocialProvider;
  state: string;
  codeChallenge: string;
  redirectUri?: string;
  scopes?: string;
}

/** Cognito Hosted UI Authorization Code + PKCE 로그인 URL */
export function buildAuthorizeUrl(args: AuthorizeUrlArgs): string {
  const domain = normalizeCognitoDomain(args.domain);
  if (!domain) throw new Error('buildAuthorizeUrl: domain is required');
  if (!args.clientId) throw new Error('buildAuthorizeUrl: clientId is required');
  if (!args.state) throw new Error('buildAuthorizeUrl: state is required');
  if (!args.codeChallenge) throw new Error('buildAuthorizeUrl: codeChallenge is required');
  const query = encodeQuery([
    ['response_type', 'code'],
    ['client_id', args.clientId],
    ['redirect_uri', args.redirectUri ?? REDIRECT_URI],
    ['scope', args.scopes ?? OAUTH_SCOPES],
    ['identity_provider', args.provider],
    ['state', args.state],
    ['code_challenge', args.codeChallenge],
    ['code_challenge_method', 'S256'],
  ]);
  return `https://${domain}/oauth2/authorize?${query}`;
}

export function buildLogoutUrl(args: { domain: string; clientId: string; logoutUri?: string }): string {
  const domain = normalizeCognitoDomain(args.domain);
  if (!domain) throw new Error('buildLogoutUrl: domain is required');
  const query = encodeQuery([
    ['client_id', args.clientId],
    ['logout_uri', args.logoutUri ?? LOGOUT_URI],
  ]);
  return `https://${domain}/logout?${query}`;
}

export function buildTokenRequestBody(args: {
  code: string;
  codeVerifier: string;
  clientId: string;
  redirectUri?: string;
}): string {
  return encodeQuery([
    ['grant_type', 'authorization_code'],
    ['client_id', args.clientId],
    ['code', args.code],
    ['redirect_uri', args.redirectUri ?? REDIRECT_URI],
    ['code_verifier', args.codeVerifier],
  ]);
}

export function buildRefreshRequestBody(args: { refreshToken: string; clientId: string }): string {
  return encodeQuery([
    ['grant_type', 'refresh_token'],
    ['client_id', args.clientId],
    ['refresh_token', args.refreshToken],
  ]);
}

// ---------------------------------------------------------------------------
// 콜백 파싱
// ---------------------------------------------------------------------------
export function parseQueryString(query: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!query) return out;
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const idx = pair.indexOf('=');
    const rawKey = idx >= 0 ? pair.slice(0, idx) : pair;
    const rawVal = idx >= 0 ? pair.slice(idx + 1) : '';
    const decode = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    out[decode(rawKey)] = decode(rawVal);
  }
  return out;
}

export type CallbackParseResult = { ok: true; code: string } | { ok: false; error: string };

/** okboxing://auth/callback?code=...&state=... 검증 */
export function parseAuthCallback(url: string, expectedState: string): CallbackParseResult {
  if (typeof url !== 'string' || !url.startsWith(REDIRECT_URI)) return { ok: false, error: 'UNEXPECTED_REDIRECT' };
  const qIdx = url.indexOf('?');
  const hashIdx = url.indexOf('#');
  let query = qIdx >= 0 ? url.slice(qIdx + 1) : '';
  if (hashIdx >= 0) {
    const h = query.indexOf('#');
    if (h >= 0) query = query.slice(0, h);
  }
  const params = parseQueryString(query);
  if (params.error) return { ok: false, error: params.error_description || params.error };
  if (!expectedState || !params.state || params.state !== expectedState) return { ok: false, error: 'INVALID_STATE' };
  if (!params.code) return { ok: false, error: 'MISSING_CODE' };
  return { ok: true, code: params.code };
}

// ---------------------------------------------------------------------------
// 네이버 로그인 — 서버 /auth/naver/start 응답 검증
// ---------------------------------------------------------------------------
const NAVER_STATE_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

export type NaverStartParseResult =
  | { ok: true; state: string; authorizeUrl: string }
  | { ok: false; error: string };

/** 서버가 돌려준 authorizeUrl 이 정말 네이버 로그인 주소인지 (다른 호스트로 유도되지 않게) */
export function isNaverAuthorizeUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(`${NAVER_AUTHORIZE_ENDPOINT}?`);
}

/**
 * POST /auth/naver/start 응답 { state, authorizeUrl } 검증.
 * authorizeUrl 은 https://nid.naver.com/oauth2.0/authorize 로 시작해야 하고,
 * URL 안의 state·response_type=code·client_id 가 응답의 state 와 일관되어야 한다.
 */
export function parseNaverStartResponse(raw: unknown): NaverStartParseResult {
  const obj = asRecord(raw);
  if (!obj) return { ok: false, error: 'INVALID_START_RESPONSE' };
  const state = typeof obj.state === 'string' ? obj.state.trim() : '';
  const authorizeUrl = typeof obj.authorizeUrl === 'string' ? obj.authorizeUrl.trim() : '';
  if (!NAVER_STATE_PATTERN.test(state)) return { ok: false, error: 'INVALID_STATE' };
  if (!isNaverAuthorizeUrl(authorizeUrl)) return { ok: false, error: 'UNSAFE_AUTHORIZE_URL' };
  const params = parseQueryString(authorizeUrl.slice(authorizeUrl.indexOf('?') + 1));
  if (params.state !== state) return { ok: false, error: 'STATE_MISMATCH' };
  if (params.response_type !== 'code' || !params.client_id || !params.redirect_uri) {
    return { ok: false, error: 'INVALID_AUTHORIZE_URL' };
  }
  return { ok: true, state, authorizeUrl };
}

// ---------------------------------------------------------------------------
// 토큰 응답
// ---------------------------------------------------------------------------
function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Cognito /oauth2/token 응답을 TokenSet 으로 변환. 형식이 깨졌으면 null */
export function toTokenSet(raw: unknown, nowMs: number): TokenSet | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  if (typeof obj.access_token !== 'string' || !obj.access_token) return null;
  if (typeof obj.id_token !== 'string' || !obj.id_token) return null;
  const expiresIn =
    typeof obj.expires_in === 'number' && Number.isFinite(obj.expires_in) && obj.expires_in > 0
      ? obj.expires_in
      : DEFAULT_TOKEN_TTL_SEC;
  return {
    accessToken: obj.access_token,
    idToken: obj.id_token,
    refreshToken: typeof obj.refresh_token === 'string' && obj.refresh_token ? obj.refresh_token : null,
    expiresAt: Math.trunc(nowMs + expiresIn * 1000),
    tokenType: typeof obj.token_type === 'string' && obj.token_type ? obj.token_type : 'Bearer',
  };
}

/** 저장된 세션 JSON 을 방어적으로 해석한다 */
export function parseStoredAuthSession(value: unknown): StoredAuthSession | null {
  const obj = asRecord(value);
  if (!obj || !isSocialProvider(obj.provider)) return null;
  const t = asRecord(obj.tokens);
  if (!t) return null;
  if (typeof t.accessToken !== 'string' || !t.accessToken) return null;
  if (typeof t.idToken !== 'string' || !t.idToken) return null;
  if (typeof t.expiresAt !== 'number' || !Number.isFinite(t.expiresAt)) return null;
  const tokens: TokenSet = {
    accessToken: t.accessToken,
    idToken: t.idToken,
    refreshToken: typeof t.refreshToken === 'string' && t.refreshToken ? t.refreshToken : null,
    expiresAt: Math.trunc(t.expiresAt),
    tokenType: typeof t.tokenType === 'string' && t.tokenType ? t.tokenType : 'Bearer',
  };
  return {
    provider: obj.provider,
    tokens,
    userSub: typeof obj.userSub === 'string' && obj.userSub ? obj.userSub : null,
    nickname: typeof obj.nickname === 'string' && obj.nickname ? obj.nickname.slice(0, 24) : null,
  };
}

// ---------------------------------------------------------------------------
// JWT (서명 검증은 API Gateway 가 한다 — 여기서는 표시용 클레임만 읽는다)
// ---------------------------------------------------------------------------
function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 >= 0xc0 && b0 < 0xe0 && i < bytes.length) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if (b0 >= 0xe0 && b0 < 0xf0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if (b0 >= 0xf0 && b0 < 0xf8 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      const off = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (off >> 10), 0xdc00 + (off & 0x3ff));
    } else {
      out += '\uFFFD';
    }
  }
  return out;
}

export function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  if (typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length < 2) return null;
  try {
    const json = utf8Decode(base64UrlDecodeToBytes(parts[1]));
    return asRecord(JSON.parse(json));
  } catch {
    return null;
  }
}

/** ID 토큰 클레임에서 표시용 닉네임을 고른다 (nickname → name → preferred_username → email 앞부분) */
export function extractNicknameFromClaims(claims: Record<string, unknown> | null): string | null {
  if (!claims) return null;
  const candidates: Array<unknown> = [claims.nickname, claims.name, claims.preferred_username];
  const email = typeof claims.email === 'string' ? claims.email : '';
  if (email.includes('@')) candidates.push(email.split('@')[0]);
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim().slice(0, 24);
  }
  return null;
}
