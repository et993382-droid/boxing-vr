/**
 * 소셜 로그인 클라이언트 (Google · Kakao · Naver).
 *
 * Google·Kakao — Cognito Hosted UI (Authorization Code + PKCE)
 *   1) code_verifier/state 생성 → authorize URL(identity_provider=Google|Kakao) 을 인앱 브라우저로 연다
 *   2) okboxing://auth/callback?code=...&state=... 로 돌아오면 state 검증 후 /oauth2/token 으로 코드 교환
 *   3) 토큰은 TokenStorage(AsyncStorage 어댑터)에 저장, 만료 전이면 refresh_token 으로 갱신
 *   4) 로그아웃 시 Hosted UI logout(브라우저 쿠키 정리) + 로컬 토큰 삭제
 *
 * Naver — Lambda OAuth 어댑터 경유 (네이버는 OIDC discovery 가 없고 Client Secret 이 필요)
 *   1) POST {apiBase}/auth/naver/start → { state, authorizeUrl } (state 는 서버 DynamoDB 에 TTL 로 저장)
 *   2) authorizeUrl(nid.naver.com) 을 인앱 브라우저로 연다 → 네이버 로그인 → 서버 콜백을 거쳐
 *      okboxing://auth/callback?code=<일회용 code>&state=<state> 로 돌아온다 (토큰은 딥링크에 없음)
 *   3) state 검증 후 POST {apiBase}/auth/naver/exchange { code } → 서명 토큰(access/id) + refresh 토큰
 *   4) 만료 전이면 POST {apiBase}/auth/naver/refresh 로 회전 갱신, 로그아웃 시 /auth/naver/logout 으로 refresh 토큰 폐기
 *   ※ 네이버 Client Secret·JWT 서명 키는 서버에만 있다 — 앱에는 어떤 비밀값도 넣지 않는다
 */

import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { t } from '../i18n';
import { getCloudConfig, isCloudConfigured, isNaverEnabled, LOGOUT_URI, REDIRECT_URI, type CloudConfig } from './config';
import {
  buildAuthorizeUrl,
  buildLogoutUrl,
  buildRefreshRequestBody,
  buildTokenRequestBody,
  codeChallengeFromDigestHex,
  createCodeVerifier,
  createOAuthState,
  decodeJwtPayload,
  extractNicknameFromClaims,
  parseAuthCallback,
  parseNaverStartResponse,
  toTokenSet,
  type SocialProvider,
  type StoredAuthSession,
  type TokenSet,
} from './oauth';
import { createAsyncStorageTokenStorage, type TokenStorage } from './tokenStorage';

export type AuthErrorCode =
  | 'NOT_CONFIGURED'
  | 'CANCELLED'
  | 'INVALID_CALLBACK'
  | 'STATE_MISMATCH'
  | 'TOKEN_EXCHANGE_FAILED'
  | 'REFRESH_FAILED'
  | 'NAVER_START_FAILED'
  | 'NETWORK_ERROR';

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

type OpenAuthSession = (url: string, redirectUrl: string) => Promise<{ type: string; url?: string }>;

export interface AuthClientDeps {
  storage?: TokenStorage;
  getConfig?: () => CloudConfig;
  isConfigured?: () => boolean;
  isNaverEnabled?: () => boolean;
  fetchImpl?: FetchLike;
  openAuthSession?: OpenAuthSession;
  now?: () => number;
  randomBytes?: (byteCount: number) => Promise<Uint8Array>;
  sha256Hex?: (input: string) => Promise<string>;
}

/** 만료 60초 전부터 미리 갱신한다 */
export const REFRESH_SKEW_MS = 60_000;

export function createAuthClient(deps: AuthClientDeps = {}) {
  const storage = deps.storage ?? createAsyncStorageTokenStorage();
  const getConfig = deps.getConfig ?? getCloudConfig;
  const configured = deps.isConfigured ?? (() => isCloudConfigured());
  const naverEnabled = deps.isNaverEnabled ?? (() => isNaverEnabled());
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const openAuthSession: OpenAuthSession =
    deps.openAuthSession ??
    (async (url, redirectUrl) => {
      const res = await WebBrowser.openAuthSessionAsync(url, redirectUrl);
      return { type: res.type, url: 'url' in res ? res.url : undefined };
    });
  const now = deps.now ?? (() => Date.now());
  const randomBytes = deps.randomBytes ?? ((n: number) => Crypto.getRandomBytesAsync(n));
  // expo-crypto 의 digestStringAsync 는 기본 HEX 문자열을 돌려준다
  const sha256Hex = deps.sha256Hex ?? ((input: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, input));

  async function postToken(config: CloudConfig, body: string): Promise<TokenSet> {
    let res: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      res = await fetchImpl(`https://${config.cognitoDomain}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
    } catch {
      throw new AuthError('NETWORK_ERROR', t('auth.error.network'));
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // 본문 없음
    }
    if (!res.ok) {
      const err = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
      const desc =
        typeof err.error_description === 'string'
          ? err.error_description
          : typeof err.error === 'string'
            ? err.error
            : `HTTP ${res.status}`;
      throw new AuthError('TOKEN_EXCHANGE_FAILED', desc);
    }
    const tokens = toTokenSet(data, now());
    if (!tokens) throw new AuthError('TOKEN_EXCHANGE_FAILED', t('auth.error.tokenExchangeFormat'));
    return tokens;
  }

  async function loadSession(): Promise<StoredAuthSession | null> {
    return storage.load();
  }

  async function signInCognito(provider: 'Google' | 'Kakao'): Promise<StoredAuthSession> {
    const config = getConfig();

    const verifier = createCodeVerifier(await randomBytes(32));
    const state = createOAuthState(await randomBytes(16));
    const challenge = codeChallengeFromDigestHex(await sha256Hex(verifier));
    const url = buildAuthorizeUrl({
      domain: config.cognitoDomain,
      clientId: config.clientId,
      provider,
      state,
      codeChallenge: challenge,
      redirectUri: REDIRECT_URI,
    });

    let result: { type: string; url?: string };
    try {
      result = await openAuthSession(url, REDIRECT_URI);
    } catch {
      throw new AuthError('NETWORK_ERROR', t('auth.error.openLogin'));
    }
    if (result.type !== 'success' || !result.url) throw new AuthError('CANCELLED', t('auth.error.cancelled'));

    const parsed = parseAuthCallback(result.url, state);
    if (!parsed.ok) {
      throw new AuthError(
        parsed.error === 'INVALID_STATE' ? 'STATE_MISMATCH' : 'INVALID_CALLBACK',
        parsed.error === 'INVALID_STATE' ? t('auth.error.invalidState') : t('auth.error.invalidResponse'),
      );
    }

    const tokens = await postToken(
      config,
      buildTokenRequestBody({ code: parsed.code, codeVerifier: verifier, clientId: config.clientId, redirectUri: REDIRECT_URI }),
    );
    const claims = decodeJwtPayload(tokens.idToken);
    const session: StoredAuthSession = {
      provider,
      tokens,
      userSub: typeof claims?.sub === 'string' ? claims.sub : null,
      nickname: extractNicknameFromClaims(claims),
    };
    await storage.save(session);
    return session;
  }

  // ── 네이버 로그인 (Lambda OAuth 어댑터 경유) ───────────────────
  function messageFromBody(data: unknown, fallback: string): string {
    if (typeof data === 'object' && data !== null) {
      const obj = data as Record<string, unknown>;
      if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
      if (typeof obj.error_description === 'string' && obj.error_description.trim()) return obj.error_description.trim();
    }
    return fallback;
  }

  async function postNaverApi(
    config: CloudConfig,
    path: string,
    body: unknown,
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    if (!config.apiBase) throw new AuthError('NOT_CONFIGURED', t('auth.error.notConfigured'));
    let res: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      res = await fetchImpl(`${config.apiBase}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new AuthError('NETWORK_ERROR', t('auth.error.network'));
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // 본문 없음
    }
    return { ok: res.ok, status: res.status, data };
  }

  async function signInNaver(): Promise<StoredAuthSession> {
    if (!naverEnabled()) throw new AuthError('NOT_CONFIGURED', t('auth.error.naverNotReady'));
    const config = getConfig();

    // 1) 서버가 state 생성 + 네이버 authorize URL 조립 (Client Secret 은 서버에만)
    const startRes = await postNaverApi(config, '/auth/naver/start', {});
    if (!startRes.ok) {
      const fallback = startRes.status === 503 ? t('auth.error.naverNotReady') : t('auth.error.naverStartFailed');
      throw new AuthError(startRes.status === 503 ? 'NOT_CONFIGURED' : 'NAVER_START_FAILED', messageFromBody(startRes.data, fallback));
    }
    const start = parseNaverStartResponse(startRes.data);
    if (!start.ok) throw new AuthError('NAVER_START_FAILED', t('auth.error.invalidResponse'));

    // 2) 네이버 로그인 화면 → 서버 콜백 → okboxing://auth/callback?code=<일회용 code>&state=<state>
    let result: { type: string; url?: string };
    try {
      result = await openAuthSession(start.authorizeUrl, REDIRECT_URI);
    } catch {
      throw new AuthError('NETWORK_ERROR', t('auth.error.openLogin'));
    }
    if (result.type !== 'success' || !result.url) throw new AuthError('CANCELLED', t('auth.error.cancelled'));

    const parsed = parseAuthCallback(result.url, start.state);
    if (!parsed.ok) {
      if (parsed.error === 'INVALID_STATE') {
        throw new AuthError('STATE_MISMATCH', t('auth.error.invalidState'));
      }
      if (parsed.error === 'MISSING_CODE' || parsed.error === 'UNEXPECTED_REDIRECT') {
        throw new AuthError('INVALID_CALLBACK', t('auth.error.invalidResponse'));
      }
      // 서버가 딥링크에 실어 보낸 error_description (네이버 거부·토큰 교환 실패 등)
      throw new AuthError('INVALID_CALLBACK', parsed.error);
    }

    // 3) 일회용 code 를 서명 토큰(access/id) + refresh 토큰으로 교환
    const exRes = await postNaverApi(config, '/auth/naver/exchange', { code: parsed.code });
    if (!exRes.ok) {
      throw new AuthError('TOKEN_EXCHANGE_FAILED', messageFromBody(exRes.data, t('auth.error.tokenExchangeFailed')));
    }
    const tokens = toTokenSet(exRes.data, now());
    if (!tokens) throw new AuthError('TOKEN_EXCHANGE_FAILED', t('auth.error.tokenExchangeFormat'));

    const claims = decodeJwtPayload(tokens.idToken);
    const session: StoredAuthSession = {
      provider: 'Naver',
      tokens,
      userSub: typeof claims?.sub === 'string' ? claims.sub : null,
      nickname: extractNicknameFromClaims(claims),
    };
    await storage.save(session);
    return session;
  }

  async function signIn(provider: SocialProvider): Promise<StoredAuthSession> {
    if (!configured()) throw new AuthError('NOT_CONFIGURED', t('auth.error.notConfigured'));
    if (provider === 'Naver') return signInNaver();
    return signInCognito(provider);
  }

  async function refresh(session: StoredAuthSession): Promise<StoredAuthSession> {
    if (!session.tokens.refreshToken) {
      await storage.clear();
      throw new AuthError('REFRESH_FAILED', t('auth.error.refreshFailed'));
    }
    const config = getConfig();
    let tokens: TokenSet;
    if (session.provider === 'Naver') {
      // 네이버 로그인 — 서버 /auth/naver/refresh 로 회전 갱신 (refresh 토큰은 1회용)
      let refreshed: { ok: boolean; status: number; data: unknown };
      try {
        refreshed = await postNaverApi(config, '/auth/naver/refresh', { refresh_token: session.tokens.refreshToken });
      } catch (err) {
        if (err instanceof AuthError && err.code === 'NETWORK_ERROR') throw err;
        await storage.clear();
        throw new AuthError('REFRESH_FAILED', t('auth.error.refreshFailed'));
      }
      const parsedTokens = refreshed.ok ? toTokenSet(refreshed.data, now()) : null;
      if (!parsedTokens) {
        await storage.clear();
        throw new AuthError('REFRESH_FAILED', t('auth.error.refreshFailed'));
      }
      tokens = parsedTokens;
    } else {
      try {
        tokens = await postToken(
          config,
          buildRefreshRequestBody({ refreshToken: session.tokens.refreshToken, clientId: config.clientId }),
        );
      } catch (err) {
        if (err instanceof AuthError && err.code === 'NETWORK_ERROR') throw err;
        await storage.clear();
        throw new AuthError('REFRESH_FAILED', t('auth.error.refreshFailed'));
      }
    }
    const nextTokens: TokenSet = {
      ...tokens,
      // 갱신 응답에 새 refresh_token 이 없으면 기존 값을 유지한다
      refreshToken: tokens.refreshToken ?? session.tokens.refreshToken,
    };
    const claims = decodeJwtPayload(nextTokens.idToken);
    const next: StoredAuthSession = {
      ...session,
      tokens: nextTokens,
      userSub: typeof claims?.sub === 'string' ? claims.sub : session.userSub,
      nickname: extractNicknameFromClaims(claims) ?? session.nickname,
    };
    await storage.save(next);
    return next;
  }

  /** 유효한 access token 이 담긴 세션을 돌려준다. 만료 임박 시 refresh. 오프라인(NETWORK_ERROR)이면 예외를 던져 세션을 유지한다. */
  async function getValidSession(): Promise<StoredAuthSession | null> {
    const session = await storage.load();
    if (!session) return null;
    if (session.tokens.expiresAt - now() > REFRESH_SKEW_MS) return session;
    try {
      return await refresh(session);
    } catch (err) {
      if (err instanceof AuthError && err.code === 'REFRESH_FAILED') return null;
      throw err;
    }
  }

  async function clearLocalSession(): Promise<void> {
    await storage.clear();
  }

  /** 로그아웃 — 공급자 세션 정리(best effort) 후 로컬 토큰 삭제 */
  async function signOut(): Promise<void> {
    try {
      if (configured()) {
        const config = getConfig();
        const session = await storage.load().catch(() => null);
        if (session?.provider === 'Naver') {
          // 네이버 로그인: 서버에 저장된 refresh 토큰 폐기 (실패해도 로컬 삭제는 진행)
          if (session.tokens.refreshToken && config.apiBase) {
            try {
              await fetchImpl(`${config.apiBase}/auth/naver/logout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token: session.tokens.refreshToken }),
              });
            } catch {
              // best effort
            }
          }
        } else if (config.cognitoDomain && config.clientId) {
          // Cognito Hosted UI 세션 쿠키 정리(best effort)
          const url = buildLogoutUrl({ domain: config.cognitoDomain, clientId: config.clientId, logoutUri: LOGOUT_URI });
          await openAuthSession(url, LOGOUT_URI).catch(() => undefined);
        }
      }
    } finally {
      await storage.clear();
    }
  }

  return {
    loadSession,
    signIn,
    refresh,
    getValidSession,
    clearLocalSession,
    signOut,
  };
}

export const authClient = createAuthClient();
