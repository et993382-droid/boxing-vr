import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  base64UrlDecodeToBytes,
  base64UrlEncode,
  buildAuthorizeUrl,
  buildLogoutUrl,
  buildRefreshRequestBody,
  buildTokenRequestBody,
  codeChallengeFromDigestHex,
  createCodeVerifier,
  createOAuthState,
  decodeJwtPayload,
  extractNicknameFromClaims,
  isNaverAuthorizeUrl,
  isSocialProvider,
  parseAuthCallback,
  parseNaverStartResponse,
  parseQueryString,
  parseStoredAuthSession,
  toTokenSet,
} from '../src/auth/oauth';

const DOMAIN = 'okboxing-dev.auth.ap-northeast-2.amazoncognito.com';
const CLIENT_ID = '1exampleclientid';

function b64url(bytes: Uint8Array | Buffer): string {
  return Buffer.from(bytes).toString('base64url');
}

describe('PKCE / base64url', () => {
  it('base64UrlEncode/Decode 가 왕복하고 표준 벡터와 일치한다', () => {
    expect(base64UrlEncode(new TextEncoder().encode('hello'))).toBe('aGVsbG8');
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(new TextDecoder().decode(base64UrlDecodeToBytes('aGVsbG8'))).toBe('hello');

    const bytes = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256);
    const encoded = base64UrlEncode(bytes);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(encoded).not.toContain('=');
    expect(Array.from(base64UrlDecodeToBytes(encoded))).toEqual(Array.from(bytes));
  });

  it('RFC 7636 예제 벡터: code_verifier → S256 code_challenge', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const hex = createHash('sha256').update(verifier).digest('hex');
    expect(codeChallengeFromDigestHex(hex)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('code_verifier(32바이트)는 43자 unreserved 문자열이고 매번 다른 값이 된다', () => {
    const a = createCodeVerifier(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
    const b = createCodeVerifier(Uint8Array.from({ length: 32 }, (_, i) => 255 - i));
    expect(a).toHaveLength(43);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(a).not.toBe(b);
    expect(createOAuthState(Uint8Array.from({ length: 16 }, (_, i) => i))).toHaveLength(22);
    expect(() => createCodeVerifier(new Uint8Array(8))).toThrow();
    expect(() => createOAuthState(new Uint8Array(4))).toThrow();
    expect(() => codeChallengeFromDigestHex('xyz')).toThrow();
    expect(() => codeChallengeFromDigestHex('abc')).toThrow();
  });
});

describe('Cognito Hosted UI URL 조립', () => {
  it('Google / 카카오 authorize URL 에 PKCE·state·identity_provider 가 들어간다', () => {
    for (const provider of ['Google', 'Kakao'] as const) {
      const url = buildAuthorizeUrl({
        domain: `https://${DOMAIN}/`,
        clientId: CLIENT_ID,
        provider,
        state: 'state-123',
        codeChallenge: 'challenge-abc',
      });
      expect(url.startsWith(`https://${DOMAIN}/oauth2/authorize?`)).toBe(true);
      const params = parseQueryString(url.slice(url.indexOf('?') + 1));
      expect(params).toEqual({
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: 'okboxing://auth/callback',
        scope: 'openid profile',
        identity_provider: provider,
        state: 'state-123',
        code_challenge: 'challenge-abc',
        code_challenge_method: 'S256',
      });
    }
  });

  it('authorize URL 필수값이 없으면 예외를 던진다', () => {
    expect(() => buildAuthorizeUrl({ domain: '', clientId: CLIENT_ID, provider: 'Google', state: 's', codeChallenge: 'c' })).toThrow();
    expect(() => buildAuthorizeUrl({ domain: DOMAIN, clientId: '', provider: 'Google', state: 's', codeChallenge: 'c' })).toThrow();
    expect(() => buildAuthorizeUrl({ domain: DOMAIN, clientId: CLIENT_ID, provider: 'Google', state: '', codeChallenge: 'c' })).toThrow();
    expect(() => buildAuthorizeUrl({ domain: DOMAIN, clientId: CLIENT_ID, provider: 'Google', state: 's', codeChallenge: '' })).toThrow();
  });

  it('logout URL 은 client_id 와 logout_uri(okboxing://) 를 담는다', () => {
    const url = buildLogoutUrl({ domain: DOMAIN, clientId: CLIENT_ID });
    expect(url).toBe(`https://${DOMAIN}/logout?client_id=${CLIENT_ID}&logout_uri=okboxing%3A%2F%2F`);
  });

  it('token / refresh 요청 본문이 form-urlencoded 규약과 일치한다', () => {
    const tokenBody = buildTokenRequestBody({ code: 'CODE+1', codeVerifier: 'verifier-1', clientId: CLIENT_ID });
    expect(parseQueryString(tokenBody)).toEqual({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code: 'CODE+1',
      redirect_uri: 'okboxing://auth/callback',
      code_verifier: 'verifier-1',
    });
    // '+' 는 encodeURIComponent 로 %2B 로 인코딩되어야 한다
    expect(tokenBody).toContain('code=CODE%2B1');

    const refreshBody = buildRefreshRequestBody({ refreshToken: 'refresh-1', clientId: CLIENT_ID });
    expect(parseQueryString(refreshBody)).toEqual({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      refresh_token: 'refresh-1',
    });
  });
});

describe('콜백 파싱 / state 검증', () => {
  it('정상 콜백에서 code 를 꺼낸다', () => {
    const res = parseAuthCallback('okboxing://auth/callback?code=abc123&state=st-1', 'st-1');
    expect(res).toEqual({ ok: true, code: 'abc123' });
  });

  it('state 불일치·에러 응답·code 누락·다른 주소를 거부한다', () => {
    expect(parseAuthCallback('okboxing://auth/callback?code=abc&state=other', 'st-1')).toEqual({
      ok: false,
      error: 'INVALID_STATE',
    });
    expect(
      parseAuthCallback('okboxing://auth/callback?error=access_denied&error_description=User%20cancelled&state=st-1', 'st-1'),
    ).toEqual({ ok: false, error: 'User cancelled' });
    expect(parseAuthCallback('okboxing://auth/callback?state=st-1', 'st-1')).toEqual({ ok: false, error: 'MISSING_CODE' });
    expect(parseAuthCallback('https://evil.example/callback?code=abc&state=st-1', 'st-1')).toEqual({
      ok: false,
      error: 'UNEXPECTED_REDIRECT',
    });
    expect(parseAuthCallback('okboxing://auth/callback?code=abc&state=st-1', '')).toEqual({
      ok: false,
      error: 'INVALID_STATE',
    });
  });
});

describe('토큰 응답 · 저장 세션', () => {
  it('toTokenSet 이 snake_case 응답을 매핑하고 기본 expires_in=3600 을 쓴다', () => {
    const tokens = toTokenSet(
      { access_token: 'at', id_token: 'id', refresh_token: 'rt', token_type: 'Bearer', expires_in: 120 },
      1_000_000,
    );
    expect(tokens).toEqual({
      accessToken: 'at',
      idToken: 'id',
      refreshToken: 'rt',
      expiresAt: 1_120_000,
      tokenType: 'Bearer',
    });

    const defaults = toTokenSet({ access_token: 'at', id_token: 'id' }, 5_000);
    expect(defaults?.expiresAt).toBe(5_000 + 3_600_000);
    expect(defaults?.refreshToken).toBeNull();
    expect(defaults?.tokenType).toBe('Bearer');
  });

  it('toTokenSet 이 깨진 응답을 거부한다', () => {
    expect(toTokenSet(null, 0)).toBeNull();
    expect(toTokenSet({ access_token: 'at' }, 0)).toBeNull();
    expect(toTokenSet({ id_token: 'id' }, 0)).toBeNull();
    expect(toTokenSet({ access_token: '', id_token: 'id' }, 0)).toBeNull();
    expect(toTokenSet('nope', 0)).toBeNull();
  });

  it('parseStoredAuthSession 이 저장 세션을 방어적으로 해석한다', () => {
    const session = {
      provider: 'Kakao',
      tokens: { accessToken: 'at', idToken: 'id', refreshToken: 'rt', expiresAt: 999, tokenType: 'Bearer' },
      userSub: 'sub-1',
      nickname: '은선',
    };
    expect(parseStoredAuthSession(JSON.parse(JSON.stringify(session)))).toEqual(session);
    // 네이버 로그인 세션도 같은 모양으로 저장·복원된다
    const naver = { ...session, provider: 'Naver', userSub: 'naver:nv_abc123' };
    expect(parseStoredAuthSession(JSON.parse(JSON.stringify(naver)))).toEqual(naver);
    expect(parseStoredAuthSession({ ...session, provider: 'Apple' })).toBeNull();
    expect(parseStoredAuthSession({ ...session, tokens: { accessToken: 'at' } })).toBeNull();
    expect(parseStoredAuthSession(null)).toBeNull();
  });
});

describe('네이버 로그인 — start 응답 / authorize URL 검증', () => {
  const STATE = 'S'.repeat(43);
  const AUTHORIZE = `https://nid.naver.com/oauth2.0/authorize?response_type=code&client_id=nv_client&redirect_uri=${encodeURIComponent(
    'https://abc.execute-api.ap-northeast-2.amazonaws.com/auth/naver/callback',
  )}&state=${STATE}`;

  it('SocialProvider 에 Naver 가 포함된다', () => {
    expect(isSocialProvider('Naver')).toBe(true);
    expect(isSocialProvider('Google')).toBe(true);
    expect(isSocialProvider('Kakao')).toBe(true);
    expect(isSocialProvider('Apple')).toBe(false);
    expect(isSocialProvider(null)).toBe(false);
  });

  it('정상 start 응답 { state, authorizeUrl } 을 통과시킨다', () => {
    expect(parseNaverStartResponse({ state: STATE, authorizeUrl: AUTHORIZE, expiresIn: 600 })).toEqual({
      ok: true,
      state: STATE,
      authorizeUrl: AUTHORIZE,
    });
    expect(isNaverAuthorizeUrl(AUTHORIZE)).toBe(true);
  });

  it('네이버 주소가 아니거나 state·client_id·redirect_uri 가 어긋나면 거부한다', () => {
    const q = (url: string) => parseQueryString(url.slice(url.indexOf('?') + 1));
    expect(isNaverAuthorizeUrl('https://evil.example/oauth2.0/authorize?x=1')).toBe(false);
    expect(isNaverAuthorizeUrl('http://nid.naver.com/oauth2.0/authorize?x=1')).toBe(false);
    expect(isNaverAuthorizeUrl('https://nid.naver.com/oauth2.0/authorize')).toBe(false);
    expect(isNaverAuthorizeUrl(undefined)).toBe(false);

    // 다른 호스트로 유도
    expect(parseNaverStartResponse({ state: STATE, authorizeUrl: AUTHORIZE.replace('nid.naver.com', 'evil.example') })).toEqual({
      ok: false,
      error: 'UNSAFE_AUTHORIZE_URL',
    });
    // authorize URL 안의 state 가 응답 state 와 다름
    expect(parseNaverStartResponse({ state: STATE, authorizeUrl: AUTHORIZE.replace(STATE, 'T'.repeat(43)) })).toEqual({
      ok: false,
      error: 'STATE_MISMATCH',
    });
    // state 형식이 깨짐
    expect(parseNaverStartResponse({ state: 'short', authorizeUrl: AUTHORIZE })).toEqual({ ok: false, error: 'INVALID_STATE' });
    // 필수 파라미터 누락
    expect(parseNaverStartResponse({ state: STATE, authorizeUrl: `https://nid.naver.com/oauth2.0/authorize?state=${STATE}` })).toEqual({
      ok: false,
      error: 'INVALID_AUTHORIZE_URL',
    });
    expect(parseNaverStartResponse(null)).toEqual({ ok: false, error: 'INVALID_START_RESPONSE' });
    expect(q(AUTHORIZE).response_type).toBe('code');
  });
});

describe('ID 토큰 클레임 디코딩', () => {
  function fakeJwt(payload: Record<string, unknown>): string {
    const header = b64url(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
    const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
    return `${header}.${body}.signature`;
  }

  it('한글·이모지가 든 payload 도 UTF-8 로 정확히 읽는다', () => {
    const jwt = fakeJwt({ sub: 'sub-1', nickname: '은선🥊', email: 'boxer@example.com' });
    const claims = decodeJwtPayload(jwt);
    expect(claims?.sub).toBe('sub-1');
    expect(claims?.nickname).toBe('은선🥊');
    expect(decodeJwtPayload('not-a-jwt')).toBeNull();
    expect(decodeJwtPayload('a.!!!.c')).toBeNull();
  });

  it('extractNicknameFromClaims 우선순위: nickname → name → preferred_username → email 앞부분', () => {
    expect(extractNicknameFromClaims({ nickname: '  은선  ', name: 'Kim' })).toBe('은선');
    expect(extractNicknameFromClaims({ name: 'Kim Eunseon', preferred_username: 'k1m' })).toBe('Kim Eunseon');
    expect(extractNicknameFromClaims({ preferred_username: 'k1m', email: 'a@b.com' })).toBe('k1m');
    expect(extractNicknameFromClaims({ email: 'boxer@example.com' })).toBe('boxer');
    expect(extractNicknameFromClaims({ email: 'not-an-email' })).toBeNull();
    expect(extractNicknameFromClaims({})).toBeNull();
    expect(extractNicknameFromClaims(null)).toBeNull();
    expect(extractNicknameFromClaims({ nickname: '가'.repeat(40) })).toHaveLength(24);
  });
});
