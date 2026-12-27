import { beforeEach, describe, expect, it, vi } from 'vitest';

// expo 네이티브 모듈은 node 테스트 환경에 없으므로 최소 스텁으로 대체한다 (테스트는 모두 의존성 주입을 쓴다)
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomBytesAsync: async (n: number) => new Uint8Array(n).fill(3),
  digestStringAsync: async () => 'ab'.repeat(32),
}));
vi.mock('expo-web-browser', () => ({
  openAuthSessionAsync: async () => ({ type: 'cancel' }),
}));

import { AuthError, createAuthClient } from '../src/auth/authClient';
import type { CloudConfig } from '../src/auth/config';
import { parseStoredAuthSession, type StoredAuthSession } from '../src/auth/oauth';
import type { TokenStorage } from '../src/auth/tokenStorage';

const API_BASE = 'https://abc123.execute-api.ap-northeast-2.amazonaws.com';
const CONFIG: CloudConfig = {
  apiBase: API_BASE,
  cognitoDomain: 'okboxing-dev.auth.ap-northeast-2.amazoncognito.com',
  clientId: 'cognito-client-id',
  region: 'ap-northeast-2',
};
const STATE = 'S'.repeat(43);
const ONE_TIME_CODE = 'C'.repeat(43);
const NAVER_ENDPOINT = 'https://nid.naver.com/oauth2.0/authorize';

const b64u = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function fakeJwt(payload: Record<string, unknown>): string {
  return `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u(payload)}.signature`;
}
function idToken(overrides: Record<string, unknown> = {}): string {
  return fakeJwt({ sub: 'naver:nv_abc123', nickname: '은선', provider: 'Naver', token_use: 'id', ...overrides });
}

function naverAuthorizeUrl(state = STATE): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: 'naver-client-id',
    redirect_uri: `${API_BASE}/auth/naver/callback`,
    state,
  });
  return `${NAVER_ENDPOINT}?${params.toString()}`;
}

function createMemoryStorage(initial: StoredAuthSession | null = null) {
  let saved: StoredAuthSession | null = initial;
  const storage: TokenStorage = {
    async load() {
      return saved ? (JSON.parse(JSON.stringify(saved)) as StoredAuthSession) : null;
    },
    async save(session) {
      saved = JSON.parse(JSON.stringify(session)) as StoredAuthSession;
    },
    async clear() {
      saved = null;
    },
  };
  return { storage, peek: () => saved };
}

type Handler = (body: Record<string, unknown> | null) => { status: number; data: unknown };

function defaultHandlers(): Record<string, Handler> {
  return {
    '/auth/naver/start': () => ({ status: 200, data: { state: STATE, authorizeUrl: naverAuthorizeUrl(), expiresIn: 600 } }),
    '/auth/naver/exchange': () => ({
      status: 200,
      data: {
        access_token: 'naver-access-1',
        id_token: idToken(),
        refresh_token: 'naver-refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      },
    }),
    '/auth/naver/refresh': () => ({
      status: 200,
      data: {
        access_token: 'naver-access-2',
        id_token: idToken(),
        refresh_token: 'naver-refresh-2',
        token_type: 'Bearer',
        expires_in: 3600,
      },
    }),
    '/auth/naver/logout': () => ({ status: 200, data: { ok: true } }),
    '/oauth2/token': () => ({
      status: 200,
      data: {
        access_token: 'cognito-access',
        id_token: fakeJwt({ sub: 'cognito-sub-1', nickname: '구글복서' }),
        refresh_token: 'cognito-refresh',
        token_type: 'Bearer',
        expires_in: 3600,
      },
    }),
  };
}

function setup({
  naverEnabled = true,
  handlers = defaultHandlers(),
  deepLinkUrl = `okboxing://auth/callback?code=${ONE_TIME_CODE}&state=${STATE}`,
  storage: initialStorage = null,
  openAuthSessionImpl,
  fetchImpl: fetchOverride,
}: {
  naverEnabled?: boolean;
  handlers?: Record<string, Handler>;
  deepLinkUrl?: string;
  storage?: StoredAuthSession | null;
  openAuthSessionImpl?: (url: string, redirectUrl: string) => Promise<{ type: string; url?: string }>;
  fetchImpl?: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
} = {}) {
  let current = 1_700_000_000_000;
  const mem = createMemoryStorage(initialStorage);
  const calls: Array<{ url: string; method: string; body: string | null; headers: Record<string, string> }> = [];
  const opened: Array<{ url: string; redirectUrl: string }> = [];

  const fetchImpl =
    fetchOverride ??
    (async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ?? null, headers: init?.headers ?? {} });
      const path = url.startsWith(API_BASE) ? url.slice(API_BASE.length) : new URL(url).pathname;
      const handler = handlers[path];
      if (!handler) throw new Error(`unexpected fetch ${url}`);
      const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      const { status, data } = handler(body);
      return { ok: status >= 200 && status < 300, status, async json() { return data; } };
    });

  const authClient = createAuthClient({
    storage: mem.storage,
    getConfig: () => CONFIG,
    isConfigured: () => true,
    isNaverEnabled: () => naverEnabled,
    fetchImpl,
    openAuthSession: async (url: string, redirectUrl: string) => {
      opened.push({ url, redirectUrl });
      if (openAuthSessionImpl) return openAuthSessionImpl(url, redirectUrl);
      return { type: 'success', url: deepLinkUrl };
    },
    now: () => current,
    randomBytes: async (n: number) => new Uint8Array(n).fill(7),
    sha256Hex: async () => 'ab'.repeat(32),
  });

  return {
    authClient,
    storage: mem,
    calls,
    opened,
    advance(ms: number) {
      current += ms;
    },
    now: () => current,
  };
}

async function expectAuthError(promise: Promise<unknown>, code: string): Promise<AuthError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(AuthError);
    expect((err as AuthError).code).toBe(code);
    return err as AuthError;
  }
  throw new Error(`expected AuthError(${code}) but promise resolved`);
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('authClient — 네이버 로그인 (signIn)', () => {
  it('start → authorize URL 오픈 → 딥링크 state 검증 → 일회용 code exchange → 세션 저장', async () => {
    const ctx = setup();
    const session = await ctx.authClient.signIn('Naver');

    // 1) 서버 start 호출 (JSON POST)
    expect(ctx.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${API_BASE}/auth/naver/start`,
      `POST ${API_BASE}/auth/naver/exchange`,
    ]);
    expect(JSON.parse(ctx.calls[0].body ?? '{}')).toEqual({});
    // 2) 서버가 준 네이버 authorize URL 을 인앱 브라우저로 연다 (리다이렉트 대상은 okboxing://auth/callback)
    expect(ctx.opened).toHaveLength(1);
    expect(ctx.opened[0].url).toBe(naverAuthorizeUrl());
    expect(ctx.opened[0].url.startsWith('https://nid.naver.com/oauth2.0/authorize?')).toBe(true);
    expect(ctx.opened[0].redirectUrl).toBe('okboxing://auth/callback');
    // 3) 일회용 code 만 exchange 로 보낸다
    expect(JSON.parse(ctx.calls[1].body ?? '{}')).toEqual({ code: ONE_TIME_CODE });
    expect(ctx.calls[1].headers['Content-Type']).toBe('application/json');

    // 4) 세션: Google·카카오와 같은 StoredAuthSession 모양 (provider 만 Naver)
    expect(session.provider).toBe('Naver');
    expect(session.userSub).toBe('naver:nv_abc123');
    expect(session.nickname).toBe('은선');
    expect(session.tokens).toEqual({
      accessToken: 'naver-access-1',
      idToken: expect.any(String),
      refreshToken: 'naver-refresh-1',
      expiresAt: 1_700_000_000_000 + 3600 * 1000,
      tokenType: 'Bearer',
    });
    expect(ctx.storage.peek()).toEqual(session);
    // 저장된 세션도 방어적 파서를 통과
    expect(parseStoredAuthSession(JSON.parse(JSON.stringify(ctx.storage.peek())))).toEqual(session);
  });

  it('딥링크 state 가 start 응답과 다르면 STATE_MISMATCH — exchange 를 호출하지 않는다', async () => {
    const ctx = setup({ deepLinkUrl: `okboxing://auth/callback?code=${ONE_TIME_CODE}&state=${'X'.repeat(43)}` });
    await expectAuthError(ctx.authClient.signIn('Naver'), 'STATE_MISMATCH');
    expect(ctx.calls.map((c) => c.url)).toEqual([`${API_BASE}/auth/naver/start`]);
    expect(ctx.storage.peek()).toBeNull();
  });

  it('딥링크에 error 가 실려 오면 서버 설명을 메시지로 INVALID_CALLBACK', async () => {
    const ctx = setup({
      deepLinkUrl: 'okboxing://auth/callback?error=naver_token_failed&error_description=%EB%84%A4%EC%9D%B4%EB%B2%84%20%EC%9D%B8%EC%A6%9D%20%EC%8B%A4%ED%8C%A8&state=' + STATE,
    });
    const err = await expectAuthError(ctx.authClient.signIn('Naver'), 'INVALID_CALLBACK');
    expect(err.message).toBe('네이버 인증 실패');
    expect(ctx.calls.map((c) => c.url)).toEqual([`${API_BASE}/auth/naver/start`]);
  });

  it('브라우저를 닫으면 CANCELLED', async () => {
    const ctx = setup({ openAuthSessionImpl: async () => ({ type: 'dismiss' }) });
    await expectAuthError(ctx.authClient.signIn('Naver'), 'CANCELLED');
    expect(ctx.storage.peek()).toBeNull();
  });

  it('서버가 네이버가 아닌 authorize URL 을 주면 열지 않고 NAVER_START_FAILED', async () => {
    const handlers = defaultHandlers();
    handlers['/auth/naver/start'] = () => ({
      status: 200,
      data: { state: STATE, authorizeUrl: `https://evil.example/oauth?response_type=code&client_id=x&redirect_uri=y&state=${STATE}` },
    });
    const ctx = setup({ handlers });
    await expectAuthError(ctx.authClient.signIn('Naver'), 'NAVER_START_FAILED');
    expect(ctx.opened).toHaveLength(0);
  });

  it('state·client_id 가 빠진 authorize URL 도 거부한다', async () => {
    const handlers = defaultHandlers();
    handlers['/auth/naver/start'] = () => ({
      status: 200,
      data: { state: STATE, authorizeUrl: 'https://nid.naver.com/oauth2.0/authorize?response_type=code&redirect_uri=x&state=' + STATE },
    });
    const ctx = setup({ handlers });
    await expectAuthError(ctx.authClient.signIn('Naver'), 'NAVER_START_FAILED');
    expect(ctx.opened).toHaveLength(0);
  });

  it('EXPO_PUBLIC_ENABLE_NAVER 가 꺼져 있으면 네트워크 호출 없이 NOT_CONFIGURED', async () => {
    const ctx = setup({ naverEnabled: false });
    await expectAuthError(ctx.authClient.signIn('Naver'), 'NOT_CONFIGURED');
    expect(ctx.calls).toHaveLength(0);
    expect(ctx.opened).toHaveLength(0);
  });

  it('서버가 503 NAVER_DISABLED 를 주면 NOT_CONFIGURED + 서버 메시지', async () => {
    const handlers = defaultHandlers();
    handlers['/auth/naver/start'] = () => ({ status: 503, data: { error: 'NAVER_DISABLED', message: '네이버 로그인이 아직 설정되지 않았어요.' } });
    const ctx = setup({ handlers });
    const err = await expectAuthError(ctx.authClient.signIn('Naver'), 'NOT_CONFIGURED');
    expect(err.message).toBe('네이버 로그인이 아직 설정되지 않았어요.');
  });

  it('exchange 실패는 TOKEN_EXCHANGE_FAILED + 서버 메시지', async () => {
    const handlers = defaultHandlers();
    handlers['/auth/naver/exchange'] = () => ({ status: 400, data: { error: 'INVALID_CODE', message: '로그인 코드가 만료됐거나 이미 사용됐어요.' } });
    const ctx = setup({ handlers });
    const err = await expectAuthError(ctx.authClient.signIn('Naver'), 'TOKEN_EXCHANGE_FAILED');
    expect(err.message).toBe('로그인 코드가 만료됐거나 이미 사용됐어요.');
    expect(ctx.storage.peek()).toBeNull();
  });

  it('start 요청이 네트워크 오류면 NETWORK_ERROR', async () => {
    const ctx = setup({
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    await expectAuthError(ctx.authClient.signIn('Naver'), 'NETWORK_ERROR');
  });
});

describe('authClient — 네이버 토큰 갱신 (refresh / getValidSession)', () => {
  const baseSession: StoredAuthSession = {
    provider: 'Naver',
    tokens: {
      accessToken: 'naver-access-1',
      idToken: idToken(),
      refreshToken: 'naver-refresh-1',
      expiresAt: 1_700_000_000_000 + 3600 * 1000,
      tokenType: 'Bearer',
    },
    userSub: 'naver:nv_abc123',
    nickname: '은선',
  };

  it('만료가 가까우면 /auth/naver/refresh 로 회전 갱신하고 새 세션을 저장한다', async () => {
    const ctx = setup({ storage: baseSession });
    // 만료 60초 전(REFRESH_SKEW_MS)을 지나도록 이동
    ctx.advance(3600 * 1000 - 1000);
    const next = await ctx.authClient.getValidSession();
    expect(ctx.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`POST ${API_BASE}/auth/naver/refresh`]);
    expect(JSON.parse(ctx.calls[0].body ?? '{}')).toEqual({ refresh_token: 'naver-refresh-1' });
    expect(next?.provider).toBe('Naver');
    expect(next?.tokens.accessToken).toBe('naver-access-2');
    expect(next?.tokens.refreshToken).toBe('naver-refresh-2');
    expect(next?.tokens.expiresAt).toBe(ctx.now() + 3600 * 1000);
    expect(next?.userSub).toBe('naver:nv_abc123');
    expect(ctx.storage.peek()).toEqual(next);
  });

  it('아직 유효하면 서버를 호출하지 않는다', async () => {
    const ctx = setup({ storage: baseSession });
    const session = await ctx.authClient.getValidSession();
    expect(session?.tokens.accessToken).toBe('naver-access-1');
    expect(ctx.calls).toHaveLength(0);
  });

  it('refresh 가 401 이면 세션을 지우고 null (재로그인 필요)', async () => {
    const handlers = defaultHandlers();
    handlers['/auth/naver/refresh'] = () => ({ status: 401, data: { error: 'INVALID_REFRESH_TOKEN', message: '로그인이 만료됐어요.' } });
    const ctx = setup({ storage: baseSession, handlers });
    ctx.advance(3600 * 1000);
    expect(await ctx.authClient.getValidSession()).toBeNull();
    expect(ctx.storage.peek()).toBeNull();
  });

  it('refresh 중 네트워크 오류면 세션을 유지하고 NETWORK_ERROR 를 던진다', async () => {
    const ctx = setup({
      storage: baseSession,
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    ctx.advance(3600 * 1000);
    await expectAuthError(ctx.authClient.getValidSession(), 'NETWORK_ERROR');
    expect(ctx.storage.peek()).toEqual(baseSession);
  });

  it('refresh_token 이 없으면 REFRESH_FAILED', async () => {
    const noRefresh: StoredAuthSession = { ...baseSession, tokens: { ...baseSession.tokens, refreshToken: null } };
    const ctx = setup({ storage: noRefresh });
    await expectAuthError(ctx.authClient.refresh(noRefresh), 'REFRESH_FAILED');
    expect(ctx.storage.peek()).toBeNull();
  });
});

describe('authClient — 로그아웃 (signOut)', () => {
  it('네이버 세션이면 /auth/naver/logout 으로 refresh 토큰을 폐기하고 로컬 세션을 지운다 (Hosted UI 안 엶)', async () => {
    const naverSession: StoredAuthSession = {
      provider: 'Naver',
      tokens: { accessToken: 'a', idToken: idToken(), refreshToken: 'naver-refresh-1', expiresAt: 1_700_003_600_000, tokenType: 'Bearer' },
      userSub: 'naver:nv_abc123',
      nickname: '은선',
    };
    const ctx = setup({ storage: naverSession });
    await ctx.authClient.signOut();
    expect(ctx.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`POST ${API_BASE}/auth/naver/logout`]);
    expect(JSON.parse(ctx.calls[0].body ?? '{}')).toEqual({ refresh_token: 'naver-refresh-1' });
    expect(ctx.storage.peek()).toBeNull();
    expect(ctx.opened).toHaveLength(0); // Cognito Hosted UI 로그아웃을 열지 않는다
  });

  it('네이버 로그아웃 호출이 실패해도 로컬 세션은 지운다', async () => {
    const naverSession: StoredAuthSession = {
      provider: 'Naver',
      tokens: { accessToken: 'a', idToken: idToken(), refreshToken: 'naver-refresh-1', expiresAt: 1_700_003_600_000, tokenType: 'Bearer' },
      userSub: 'naver:nv_abc123',
      nickname: '은선',
    };
    const ctx = setup({
      storage: naverSession,
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    await ctx.authClient.signOut();
    expect(ctx.storage.peek()).toBeNull();
  });

  it('Google·카카오(Cognito) 세션은 기존처럼 Hosted UI logout 을 연다 (동작 유지)', async () => {
    const googleSession: StoredAuthSession = {
      provider: 'Google',
      tokens: { accessToken: 'a', idToken: fakeJwt({ sub: 'cognito-sub-1' }), refreshToken: 'cognito-refresh', expiresAt: 1_700_003_600_000, tokenType: 'Bearer' },
      userSub: 'cognito-sub-1',
      nickname: '구글복서',
    };
    const ctx = setup({
      storage: googleSession,
      openAuthSessionImpl: async () => ({ type: 'dismiss' }),
    });
    await ctx.authClient.signOut();
    expect(ctx.calls).toHaveLength(0);
    expect(ctx.opened).toHaveLength(1);
    expect(ctx.opened[0].url).toBe(
      'https://okboxing-dev.auth.ap-northeast-2.amazoncognito.com/logout?client_id=cognito-client-id&logout_uri=okboxing%3A%2F%2F',
    );
    expect(ctx.storage.peek()).toBeNull();
  });
});
