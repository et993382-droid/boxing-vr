/**
 * Cognito Hosted UI 로그인 클라이언트 (Google · Kakao, Authorization Code + PKCE).
 *
 * 흐름
 *   1) code_verifier/state 생성 → authorize URL(identity_provider=Google|Kakao) 을 인앱 브라우저로 연다
 *   2) okboxing://auth/callback?code=...&state=... 로 돌아오면 state 검증 후 /oauth2/token 으로 코드 교환
 *   3) 토큰은 TokenStorage(AsyncStorage 어댑터)에 저장, 만료 전이면 refresh_token 으로 갱신
 *   4) 로그아웃 시 Hosted UI logout(브라우저 쿠키 정리) + 로컬 토큰 삭제
 */

import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { getCloudConfig, isCloudConfigured, LOGOUT_URI, REDIRECT_URI, type CloudConfig } from './config';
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
      throw new AuthError('NETWORK_ERROR', '서버에 연결할 수 없어요. 네트워크를 확인해 주세요.');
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
    if (!tokens) throw new AuthError('TOKEN_EXCHANGE_FAILED', '토큰 응답 형식이 올바르지 않아요.');
    return tokens;
  }

  async function loadSession(): Promise<StoredAuthSession | null> {
    return storage.load();
  }

  async function signIn(provider: SocialProvider): Promise<StoredAuthSession> {
    if (!configured()) throw new AuthError('NOT_CONFIGURED', '클라우드 설정이 아직 없어요.');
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
      throw new AuthError('NETWORK_ERROR', '로그인 화면을 열 수 없어요.');
    }
    if (result.type !== 'success' || !result.url) throw new AuthError('CANCELLED', '로그인을 취소했어요.');

    const parsed = parseAuthCallback(result.url, state);
    if (!parsed.ok) {
      throw new AuthError(
        parsed.error === 'INVALID_STATE' ? 'STATE_MISMATCH' : 'INVALID_CALLBACK',
        parsed.error === 'INVALID_STATE' ? '로그인 요청을 확인할 수 없어요. 다시 시도해 주세요.' : '로그인 응답이 올바르지 않아요.',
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

  async function refresh(session: StoredAuthSession): Promise<StoredAuthSession> {
    if (!session.tokens.refreshToken) {
      await storage.clear();
      throw new AuthError('REFRESH_FAILED', '로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
    const config = getConfig();
    let tokens: TokenSet;
    try {
      tokens = await postToken(
        config,
        buildRefreshRequestBody({ refreshToken: session.tokens.refreshToken, clientId: config.clientId }),
      );
    } catch (err) {
      if (err instanceof AuthError && err.code === 'NETWORK_ERROR') throw err;
      await storage.clear();
      throw new AuthError('REFRESH_FAILED', '로그인이 만료됐어요. 다시 로그인해 주세요.');
    }
    const nextTokens: TokenSet = {
      ...tokens,
      // Cognito 가 새 refresh_token 을 주지 않으면 기존 값을 유지한다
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

  /** 로그아웃 — Hosted UI 세션 쿠키 정리(best effort) 후 로컬 토큰 삭제 */
  async function signOut(): Promise<void> {
    try {
      if (configured()) {
        const config = getConfig();
        if (config.cognitoDomain && config.clientId) {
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
