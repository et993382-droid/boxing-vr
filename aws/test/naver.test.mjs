import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.mjs';
import { createAuthorizer } from '../src/authorizer.mjs';
import { createNaverAuth, deriveCallbackUrl, naverConfigFromEnv, isNaverReady, NAVER_TOKEN_ENDPOINT, NAVER_PROFILE_ENDPOINT } from '../src/naver.mjs';
import { decodeNaverJwt, sha256Hex } from '../src/naverJwt.mjs';
import { createMemoryRepo, makeEvent } from './helpers.mjs';

const NOW = 1_700_000_000_000;
const JWT_SECRET = 'test-naver-jwt-secret-0123456789abcdefgh';
const CLIENT_ID = 'naver-client-id';
const CLIENT_SECRET = 'naver-client-secret-value';
const CALLBACK_URL = 'https://abc123.execute-api.ap-northeast-2.amazonaws.com/auth/naver/callback';

const NAVER_CONFIG = {
  enabled: true,
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  jwtSecret: JWT_SECRET,
  callbackUrl: CALLBACK_URL,
};

function jsonResponse(status, data) {
  return { ok: status >= 200 && status < 300, status, async json() { return data; } };
}

function createNaverFetch({ naverId = 'nv_abc123', nickname = '은선', failToken = false, failProfile = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? '' });
    if (url === NAVER_TOKEN_ENDPOINT) {
      const params = new URLSearchParams(init.body ?? '');
      if (params.get('grant_type') === 'delete') return jsonResponse(200, { access_token: 'revoked' });
      if (failToken) return jsonResponse(200, { error: 'invalid_request', error_description: 'bad code' });
      return jsonResponse(200, { access_token: 'naver-access-1', refresh_token: 'naver-refresh-1', token_type: 'Bearer', expires_in: 3600 });
    }
    if (url === NAVER_PROFILE_ENDPOINT) {
      if (failProfile) return jsonResponse(500, { resultcode: '024', message: 'Authentication failed' });
      return jsonResponse(200, { resultcode: '00', message: 'success', response: { id: naverId, nickname } });
    }
    throw new Error(`unexpected url ${url}`);
  };
  return { fetchImpl, calls };
}

function parseQuery(url) {
  const out = {};
  const q = url.slice(url.indexOf('?') + 1);
  if (!url.includes('?')) return out;
  for (const pair of q.split('&')) {
    if (!pair) continue;
    const i = pair.indexOf('=');
    const key = decodeURIComponent(i >= 0 ? pair.slice(0, i) : pair);
    const value = decodeURIComponent(i >= 0 ? pair.slice(i + 1) : '');
    out[key] = value;
  }
  return out;
}

function setup({ naver = NAVER_CONFIG, fetchOpts = {} } = {}) {
  let current = NOW;
  const repo = createMemoryRepo();
  const { fetchImpl, calls } = createNaverFetch(fetchOpts);
  const handler = createHandler({ repo, now: () => current, stage: 'test', naver, fetchImpl });
  const authorizer = createAuthorizer({
    userPoolId: 'ap-northeast-2_TEST',
    clientId: 'client-test',
    region: 'ap-northeast-2',
    naverJwtSecret: naver.jwtSecret,
    fetchImpl,
    now: () => current,
  });
  return {
    repo,
    handler,
    authorizer,
    calls,
    advance(ms) { current += ms; },
    now: () => current,
  };
}

const parse = (res) => JSON.parse(res.body);

/** authorizer(context) 결과를 통합 Lambda 이벤트의 authorizer.lambda 로 넣은 보호 경로 이벤트 */
function authorizedEvent({ method = 'GET', path = '/me', query, body, context }) {
  const event = {
    rawPath: path,
    queryStringParameters: query ?? null,
    isBase64Encoded: false,
    requestContext: { http: { method }, authorizer: { lambda: context } },
  };
  if (body !== undefined) event.body = JSON.stringify(body);
  return event;
}

async function signInThroughNaver(ctx, { a = 'A' } = {}) {
  const startRes = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' }));
  assert.equal(startRes.statusCode, 200);
  const { state, authorizeUrl } = parse(startRes);
  assert.ok(authorizeUrl.startsWith('https://nid.naver.com/oauth2.0/authorize?'));
  const cbRes = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: `naver-code-${a}`, state } }));
  assert.equal(cbRes.statusCode, 302);
  const loc = cbRes.headers.Location;
  assert.ok(loc.startsWith('okboxing://auth/callback?'));
  const locQuery = parseQuery(loc);
  assert.equal(locQuery.state, state);
  assert.ok(locQuery.code);
  // exchange 가 일회용 code 를 소비하기 전 스냅샷
  const entriesBeforeExchange = ctx.repo.entries().map((it) => structuredClone(it));
  const exRes = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/exchange', body: { code: locQuery.code } }));
  assert.equal(exRes.statusCode, 200);
  return { state, loc, locQuery, tokens: parse(exRes), entriesBeforeExchange };
}

// ---------------------------------------------------------------------------
// 설정
// ---------------------------------------------------------------------------
test('naverConfigFromEnv / isNaverReady — 기본은 꺼짐, 필수값이 다 있어야 준비됨', () => {
  const off = naverConfigFromEnv({});
  assert.equal(off.enabled, false);
  assert.equal(isNaverReady(off), false);

  const on = naverConfigFromEnv({
    NAVER_ENABLED: 'true',
    NAVER_CLIENT_ID: CLIENT_ID,
    NAVER_CLIENT_SECRET: CLIENT_SECRET,
    NAVER_JWT_SECRET: JWT_SECRET,
    NAVER_CALLBACK_URL: CALLBACK_URL,
  });
  assert.equal(on.enabled, true);
  assert.equal(isNaverReady(on), true);

  // 서명 키가 짧거나 콜백 URL 이 https 가 아니면 준비 안 됨
  assert.equal(isNaverReady({ ...on, jwtSecret: 'too-short' }), false);
  assert.equal(isNaverReady({ ...on, clientSecret: '' }), false);
  assert.equal(isNaverReady({ ...on, clientId: '' }), false);
  assert.equal(isNaverReady({ ...on, callbackUrl: 'okboxing://auth/callback' }), false);
  assert.equal(isNaverReady({ ...on, enabled: false }), false);

  // NAVER_CALLBACK_URL 은 선택 — 비어 있으면 요청의 requestContext.domainName 에서 유도하므로 준비됨
  assert.equal(isNaverReady({ ...on, callbackUrl: '' }), true);
  const derived = naverConfigFromEnv({
    NAVER_ENABLED: 'true',
    NAVER_CLIENT_ID: CLIENT_ID,
    NAVER_CLIENT_SECRET: CLIENT_SECRET,
    NAVER_JWT_SECRET: JWT_SECRET,
  });
  assert.equal(derived.callbackUrl, '');
  assert.equal(isNaverReady(derived), true);
});

test('deriveCallbackUrl — requestContext.domainName·stage 에서 콜백 URL 을 유도한다', () => {
  const host = 'abc123.execute-api.ap-northeast-2.amazonaws.com';
  // HTTP API 기본 스테이지($default)는 URL 경로에 stage 가 붙지 않는다
  assert.equal(deriveCallbackUrl({ domainName: host, stage: '$default' }), CALLBACK_URL);
  // stage 가 없거나 비어 있어도 기본 스테이지로 본다
  assert.equal(deriveCallbackUrl({ domainName: host }), CALLBACK_URL);
  assert.equal(deriveCallbackUrl({ domainName: host, stage: '' }), CALLBACK_URL);
  // 이름 있는 스테이지는 /{stage}/auth/naver/callback
  assert.equal(deriveCallbackUrl({ domainName: host, stage: 'dev' }), `https://${host}/dev/auth/naver/callback`);
  // 커스텀 도메인도 그대로 호스트만 쓴다
  assert.equal(deriveCallbackUrl({ domainName: 'api.okboxing.example', stage: '$default' }), 'https://api.okboxing.example/auth/naver/callback');

  // 비어 있거나 호스트·스테이지 이름으로 안전하지 않은 값은 빈 문자열 (엉뚱한 URL 을 만들지 않는다)
  for (const bad of [
    {},
    { domainName: '' },
    { domainName: '   ' },
    { domainName: 'evil.example/path' },
    { domainName: 'evil.example\\path' },
    { domainName: 'evil.example @attacker.example' },
    { domainName: 'evil.example?x=1' },
    { domainName: 'https://evil.example' },
    { domainName: 'user@evil.example' },
    { domainName: `${'a'.repeat(256)}.example` },
    { domainName: host, stage: '../admin' },
    { domainName: host, stage: 'dev/evil' },
    { domainName: host, stage: 'dev?x=1' },
  ]) {
    assert.equal(deriveCallbackUrl(bad), '', JSON.stringify(bad));
  }
});

test('네이버가 꺼져 있으면 /auth/naver/* 는 503 NAVER_DISABLED (기존 경로는 그대로)', async () => {
  const ctx = setup({ naver: naverConfigFromEnv({}) });
  for (const [method, path, body] of [
    ['POST', '/auth/naver/start'],
    ['POST', '/auth/naver/exchange', { code: 'x'.repeat(43) }],
    ['POST', '/auth/naver/refresh', { refresh_token: 'x'.repeat(43) }],
  ]) {
    const res = await ctx.handler(makeEvent({ method, path, body }));
    assert.equal(res.statusCode, 503, `${method} ${path}`);
    assert.equal(parse(res).error, 'NAVER_DISABLED');
  }
  const cb = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'c', state: 's' } }));
  assert.equal(cb.statusCode, 302);
  assert.match(cb.headers.Location, /^okboxing:\/\/auth\/callback\?error=naver_disabled/);

  // 헬스체크·기존 경로는 영향 없음
  const health = await ctx.handler(makeEvent({ method: 'GET', path: '/health' }));
  assert.equal(health.statusCode, 200);
  const me = await ctx.handler(makeEvent({ method: 'GET', path: '/me', sub: 'user-a' }));
  assert.equal(me.statusCode, 200);
});

// ---------------------------------------------------------------------------
// start / state
// ---------------------------------------------------------------------------
test('POST /auth/naver/start — state 를 TTL 로 저장하고 네이버 authorize URL 을 돌려준다', async () => {
  const ctx = setup();
  const res = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  const body = parse(res);
  assert.match(body.state, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(body.expiresIn, 600);

  const q = parseQuery(body.authorizeUrl);
  assert.deepEqual(q, {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK_URL,
    state: body.state,
  });
  // 응답에 클라이언트 시크릿·JWT 키가 새지 않는다
  assert.equal(res.body.includes(CLIENT_SECRET), false);
  assert.equal(res.body.includes(JWT_SECRET), false);

  // state 는 DynamoDB 에 TTL(10분) 로 저장
  const item = ctx.repo.entries().find((it) => it.pk === `NAVER#STATE#${body.state}`);
  assert.ok(item);
  assert.equal(item.sk, 'STATE');
  assert.equal(item.expiresAt, NOW + 600 * 1000);
  assert.equal(item.ttl, Math.floor((NOW + 600 * 1000) / 1000));

  // 두 번 호출하면 매번 다른 state
  const second = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  assert.notEqual(second.state, body.state);

  const wrongMethod = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/start' }));
  assert.equal(wrongMethod.statusCode, 405);
  const unknown = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/unknown' }));
  assert.equal(unknown.statusCode, 404);
});

test('POST /auth/naver/start — NAVER_CALLBACK_URL 이 없으면 requestContext.domainName 에서 콜백 URL 을 유도한다 (Host 헤더 무시)', async () => {
  const ctx = setup({ naver: { ...NAVER_CONFIG, callbackUrl: '' } });
  const host = 'abc123.execute-api.ap-northeast-2.amazonaws.com';
  const res = await ctx.handler(makeEvent({
    method: 'POST',
    path: '/auth/naver/start',
    domainName: host,
    stage: '$default',
    // 클라이언트가 위조할 수 있는 헤더는 무시돼야 한다
    headers: { Host: 'evil.example', 'X-Forwarded-Host': 'evil.example' },
  }));
  assert.equal(res.statusCode, 200);
  const q = parseQuery(parse(res).authorizeUrl);
  assert.equal(q.redirect_uri, CALLBACK_URL);
  assert.equal(q.redirect_uri.includes('evil.example'), false);

  // 이름 있는 스테이지면 stage 경로가 붙는다
  const staged = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start', domainName: host, stage: 'dev' })));
  assert.equal(parseQuery(staged.authorizeUrl).redirect_uri, `https://${host}/dev/auth/naver/callback`);

  // domainName 이 없으면 Host 헤더가 있어도 거부한다 — state 도 저장하지 않는다
  const statesBefore = ctx.repo.entries().filter((it) => it.pk.startsWith('NAVER#STATE#')).length;
  const noDomain = await ctx.handler(makeEvent({
    method: 'POST',
    path: '/auth/naver/start',
    stage: '$default',
    headers: { Host: host, 'X-Forwarded-Host': host },
  }));
  assert.equal(noDomain.statusCode, 500);
  assert.equal(parse(noDomain).error, 'NAVER_CALLBACK_UNAVAILABLE');
  assert.equal(ctx.repo.entries().filter((it) => it.pk.startsWith('NAVER#STATE#')).length, statesBefore);
});

test('명시적 NAVER_CALLBACK_URL 이 있으면 requestContext.domainName 보다 우선한다', async () => {
  const explicit = 'https://okboxing.example/auth/naver/callback';
  const ctx = setup({ naver: { ...NAVER_CONFIG, callbackUrl: explicit } });
  const res = await ctx.handler(makeEvent({
    method: 'POST',
    path: '/auth/naver/start',
    domainName: 'abc123.execute-api.ap-northeast-2.amazonaws.com',
    stage: '$default',
  }));
  assert.equal(res.statusCode, 200);
  assert.equal(parseQuery(parse(res).authorizeUrl).redirect_uri, explicit);
});

test('전체 흐름(유도 모드): NAVER_CALLBACK_URL 없이 start → callback(302) → exchange → 서명 토큰', async () => {
  const ctx = setup({ naver: { ...NAVER_CONFIG, callbackUrl: '' }, fetchOpts: { naverId: 'nv_abc123', nickname: '은선' } });
  const host = 'abc123.execute-api.ap-northeast-2.amazonaws.com';
  const startRes = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start', domainName: host, stage: '$default' }));
  assert.equal(startRes.statusCode, 200);
  const { state, authorizeUrl } = parse(startRes);
  assert.equal(parseQuery(authorizeUrl).redirect_uri, CALLBACK_URL);

  const cbRes = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-A', state }, domainName: host, stage: '$default' }));
  assert.equal(cbRes.statusCode, 302);
  const code = parseQuery(cbRes.headers.Location).code;
  assert.ok(code);

  const exRes = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/exchange', body: { code }, domainName: host, stage: '$default' }));
  assert.equal(exRes.statusCode, 200);
  const tokens = parse(exRes);
  assert.equal(decodeNaverJwt(tokens.access_token).payload.sub, 'naver:nv_abc123');
});

// ---------------------------------------------------------------------------
// callback → 일회용 code → exchange
// ---------------------------------------------------------------------------
test('전체 흐름: start → callback(302 딥링크) → exchange → 서명 토큰 → /me · /sync', async () => {
  const ctx = setup({ fetchOpts: { naverId: 'nv_abc123', nickname: '은선' } });
  const { state, loc, locQuery, tokens, entriesBeforeExchange } = await signInThroughNaver(ctx);

  // 딥링크에는 일회용 code·state 만 — 네이버 토큰·네이버 id·시크릿이 절대 들어가면 안 된다
  assert.equal(loc.includes('naver-access-1'), false);
  assert.equal(loc.includes('naver-refresh-1'), false);
  assert.equal(loc.includes('nv_abc123'), false);
  assert.equal(loc.includes(CLIENT_SECRET), false);
  assert.equal(loc.includes(JWT_SECRET), false);
  assert.equal(locQuery.error, undefined);

  // state 는 1회 소비되어 사라졌다
  assert.equal(ctx.repo.entries().some((it) => it.pk === `NAVER#STATE#${state}`), false);
  // 일회용 code 는 원문이 아니라 SHA-256 해시 키로 저장됐다 (교환 후 소비되어 사라진다)
  assert.ok(entriesBeforeExchange.some((it) => it.pk === `NAVER#CODE#${sha256Hex(locQuery.code)}`));
  assert.equal(entriesBeforeExchange.some((it) => JSON.stringify(it).includes(locQuery.code)), false);
  assert.equal(ctx.repo.entries().some((it) => it.pk.startsWith('NAVER#CODE#')), false);

  // 네이버 토큰 교환은 서버에서 Client Secret 으로 수행됐다
  const tokenCall = ctx.calls.find((c) => c.url === NAVER_TOKEN_ENDPOINT && c.body.includes('authorization_code'));
  assert.ok(tokenCall);
  const sent = new URLSearchParams(tokenCall.body);
  assert.equal(sent.get('client_id'), CLIENT_ID);
  assert.equal(sent.get('client_secret'), CLIENT_SECRET);
  assert.equal(sent.get('code'), 'naver-code-A');
  assert.equal(sent.get('state'), state);
  // 프로필 조회는 네이버 접근 토큰으로
  const profileCall = ctx.calls.find((c) => c.url === NAVER_PROFILE_ENDPOINT);
  assert.equal(profileCall.headers.Authorization, 'Bearer naver-access-1');
  // 네이버 접근 토큰은 조회 직후 폐기(best effort)
  assert.ok(ctx.calls.some((c) => c.body.includes('grant_type=delete')));

  // 토큰 응답은 Cognito /oauth2/token 과 같은 snake_case 모양
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(tokens.expires_in, 3600);
  for (const key of ['access_token', 'id_token', 'refresh_token']) assert.equal(typeof tokens[key], 'string');

  const access = decodeNaverJwt(tokens.access_token);
  assert.equal(access.header.alg, 'HS256');
  assert.equal(access.payload.iss, 'okboxing-naver');
  assert.equal(access.payload.aud, 'okboxing-app');
  assert.equal(access.payload.sub, 'naver:nv_abc123');
  assert.equal(access.payload.token_use, 'access');
  assert.equal(access.payload.provider, 'Naver');
  assert.equal(access.payload.nickname, '은선');
  assert.equal(access.payload.exp, Math.floor(NOW / 1000) + 3600);

  const id = decodeNaverJwt(tokens.id_token);
  assert.equal(id.payload.sub, 'naver:nv_abc123');
  assert.equal(id.payload.token_use, 'id');
  assert.equal(id.payload.nickname, '은선');

  // authorizer 를 통과한 Naver 토큰 → /me · /sync 가 네이버 사용자로 동작한다
  const auth = await ctx.authorizer({ headers: { Authorization: `Bearer ${tokens.access_token}` } });
  assert.equal(auth.isAuthorized, true);
  assert.equal(auth.context.sub, 'naver:nv_abc123');
  assert.equal(auth.context.identity_provider, 'Naver');

  const me = await ctx.handler(authorizedEvent({ method: 'GET', path: '/me', context: auth.context }));
  assert.equal(me.statusCode, 200);
  assert.equal(parse(me).profile.nickname, '');

  const put = await ctx.handler(authorizedEvent({
    method: 'PUT',
    path: '/me',
    context: auth.context,
    body: { nickname: '네이버복서', preferredCoachId: 'sangmyung', preferredLevel: 'beginner' },
  }));
  assert.equal(put.statusCode, 200);
  assert.equal(parse(put).profile.nickname, '네이버복서');

  const sync = await ctx.handler(authorizedEvent({
    method: 'POST',
    path: '/sync',
    context: auth.context,
    body: {
      profile: { nickname: '네이버복서', preferredCoachId: 'gwanjang', preferredLevel: 'intermediate', updatedAt: NOW + 10 },
    },
  }));
  assert.equal(sync.statusCode, 200);
  assert.equal(parse(sync).applied.profile, true);

  // 데이터는 pk = USER#naver:<id> 로만 격리된다
  assert.ok(ctx.repo.entries().some((it) => it.pk === 'USER#naver:nv_abc123' && it.sk === 'PROFILE'));
  const otherUser = await ctx.handler(makeEvent({ method: 'GET', path: '/me', sub: 'sub-user-other' }));
  assert.equal(parse(otherUser).profile.nickname, '');
});

test('일회용 code 는 1회만 교환된다 — 재사용·만료·형식 오류는 400 INVALID_CODE', async () => {
  const ctx = setup();
  const start = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  const cb = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-1', state: start.state } }));
  const code = parseQuery(cb.headers.Location).code;

  const first = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/exchange', body: { code } }));
  assert.equal(first.statusCode, 200);

  const replay = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/exchange', body: { code } }));
  assert.equal(replay.statusCode, 400);
  assert.equal(parse(replay).error, 'INVALID_CODE');

  // 만료: 새 코드를 받은 뒤 2분(TTL) 넘겨 교환
  const start2 = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  const cb2 = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-2', state: start2.state } }));
  const code2 = parseQuery(cb2.headers.Location).code;
  ctx.advance(121 * 1000);
  const expired = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/exchange', body: { code: code2 } }));
  assert.equal(expired.statusCode, 400);
  assert.equal(parse(expired).error, 'INVALID_CODE');

  const bad = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/exchange', body: { code: 'short' } }));
  assert.equal(bad.statusCode, 400);
  assert.equal(parse(bad).error, 'INVALID_CODE');

  const noBody = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/exchange' }));
  assert.equal(noBody.statusCode, 400);
  assert.equal(parse(noBody).error, 'INVALID_BODY');

  const wrongMethod = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/exchange' }));
  assert.equal(wrongMethod.statusCode, 405);
});

// ---------------------------------------------------------------------------
// state CSRF 검증
// ---------------------------------------------------------------------------
test('callback — 알 수 없는 state · 만료된 state · 재사용 state 는 거부하고 네이버 토큰 교환을 하지 않는다', async () => {
  const ctx = setup();

  // 1) 알 수 없는 state
  const unknown = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-x', state: 'A'.repeat(43) } }));
  assert.equal(unknown.statusCode, 302);
  assert.equal(unknown.headers['Cache-Control'], 'no-store');
  let q = parseQuery(unknown.headers.Location);
  assert.equal(q.error, 'invalid_state');
  assert.equal(q.code, undefined);
  assert.equal(ctx.calls.length, 0);

  // 2) 형식이 잘못된 state
  const malformed = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-x', state: 'bad state!' } }));
  q = parseQuery(malformed.headers.Location);
  assert.equal(q.error, 'invalid_state');
  assert.equal(ctx.calls.length, 0);

  // 3) 만료된 state (10분 경과)
  const start = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  ctx.advance(601 * 1000);
  const expired = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-y', state: start.state } }));
  q = parseQuery(expired.headers.Location);
  assert.equal(q.error, 'invalid_state');
  assert.equal(ctx.calls.length, 0);
  // 만료 state 는 소비되어 다시 쓸 수 없다
  assert.equal(ctx.repo.entries().some((it) => it.pk === `NAVER#STATE#${start.state}`), false);

  // 4) 정상 state 는 1회만 — 두 번째 callback 은 invalid_state
  const start2 = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  const ok = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-z', state: start2.state } }));
  assert.ok(parseQuery(ok.headers.Location).code);
  const callsAfterFirst = ctx.calls.length;
  const replay = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-z', state: start2.state } }));
  assert.equal(parseQuery(replay.headers.Location).error, 'invalid_state');
  assert.equal(ctx.calls.length, callsAfterFirst); // 네이버 호출 없음
});

test('callback — 네이버가 error 를 보내면 앱 딥링크로 이유를 전달하고 state 를 폐기한다', async () => {
  const ctx = setup();
  const start = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  const res = await ctx.handler(makeEvent({
    method: 'GET',
    path: '/auth/naver/callback',
    query: { state: start.state, error: 'access_denied', error_description: '사용자가 거부함' },
  }));
  assert.equal(res.statusCode, 302);
  const q = parseQuery(res.headers.Location);
  assert.equal(q.error, 'access_denied');
  assert.equal(q.error_description, '사용자가 거부함');
  assert.equal(q.code, undefined);
  assert.equal(ctx.repo.entries().some((it) => it.pk === `NAVER#STATE#${start.state}`), false);
  assert.equal(ctx.calls.length, 0);
});

test('callback — 네이버 토큰 교환·프로필 조회 실패·code 누락은 앱 딥링크 오류로 돌아간다', async () => {
  const failToken = setup({ fetchOpts: { failToken: true } });
  let start = parse(await failToken.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  let res = await failToken.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-1', state: start.state } }));
  assert.equal(parseQuery(res.headers.Location).error, 'naver_token_failed');
  assert.equal(parseQuery(res.headers.Location).code, undefined);

  const failProfile = setup({ fetchOpts: { failProfile: true } });
  start = parse(await failProfile.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  res = await failProfile.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { code: 'naver-code-1', state: start.state } }));
  assert.equal(parseQuery(res.headers.Location).error, 'naver_profile_failed');
  assert.equal(parseQuery(res.headers.Location).code, undefined);

  const ctx = setup();
  start = parse(await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/start' })));
  res = await ctx.handler(makeEvent({ method: 'GET', path: '/auth/naver/callback', query: { state: start.state } }));
  assert.equal(parseQuery(res.headers.Location).error, 'missing_code');
  assert.equal(ctx.calls.length, 0);
});

// ---------------------------------------------------------------------------
// refresh / logout
// ---------------------------------------------------------------------------
test('POST /auth/naver/refresh — refresh 토큰을 회전하고 새 서명 토큰을 발급한다', async () => {
  const ctx = setup();
  const { tokens } = await signInThroughNaver(ctx);
  assert.match(tokens.refresh_token, /^[A-Za-z0-9_-]{43}$/);
  // refresh 토큰은 원문이 아니라 SHA-256 해시로 저장
  assert.ok(ctx.repo.entries().some((it) => it.pk === `NAVER#REFRESH#${sha256Hex(tokens.refresh_token)}` && it.sk === 'REFRESH'));
  assert.equal(ctx.repo.entries().some((it) => JSON.stringify(it).includes(tokens.refresh_token)), false);

  ctx.advance(50 * 60 * 1000); // 액세스 토큰 만료(60분) 전
  const res = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/refresh', body: { refresh_token: tokens.refresh_token } }));
  assert.equal(res.statusCode, 200);
  const next = parse(res);
  assert.equal(typeof next.access_token, 'string');
  assert.notEqual(next.refresh_token, tokens.refresh_token); // 회전
  assert.equal(decodeNaverJwt(next.access_token).payload.sub, 'naver:nv_abc123');
  assert.equal(
    decodeNaverJwt(next.access_token).payload.exp,
    Math.floor((NOW + 50 * 60 * 1000) / 1000) + 3600,
  );

  // 새 액세스 토큰은 authorizer 통과
  const auth = await ctx.authorizer({ headers: { Authorization: `Bearer ${next.access_token}` } });
  assert.equal(auth.isAuthorized, true);

  // 쓴 refresh 토큰은 재사용 불가
  const replay = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/refresh', body: { refresh_token: tokens.refresh_token } }));
  assert.equal(replay.statusCode, 401);
  assert.equal(parse(replay).error, 'INVALID_REFRESH_TOKEN');

  // 새 refresh 토큰으로는 계속 갱신 가능
  const again = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/refresh', body: { refresh_token: next.refresh_token } }));
  assert.equal(again.statusCode, 200);

  // 30일 지나면 만료
  ctx.advance(31 * 24 * 60 * 60 * 1000);
  const expired = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/refresh', body: { refresh_token: parse(again).refresh_token } }));
  assert.equal(expired.statusCode, 401);

  // 잘못된 요청
  const bad = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/refresh', body: { refresh_token: 'nope' } }));
  assert.equal(bad.statusCode, 401);
  const noBody = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/refresh' }));
  assert.equal(noBody.statusCode, 400);
});

test('POST /auth/naver/logout — refresh 토큰을 폐기한다 (멱등)', async () => {
  const ctx = setup();
  const { tokens } = await signInThroughNaver(ctx);
  const out = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/logout', body: { refresh_token: tokens.refresh_token } }));
  assert.equal(out.statusCode, 200);
  assert.deepEqual(parse(out), { ok: true });

  const after = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/refresh', body: { refresh_token: tokens.refresh_token } }));
  assert.equal(after.statusCode, 401);

  // 이미 지운 토큰·없는 토큰이어도 200 (멱등)
  const again = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/logout', body: { refresh_token: tokens.refresh_token } }));
  assert.equal(again.statusCode, 200);
  const empty = await ctx.handler(makeEvent({ method: 'POST', path: '/auth/naver/logout', body: {} }));
  assert.equal(empty.statusCode, 200);
});

// ---------------------------------------------------------------------------
// 서비스 단위 — repo 인터페이스 없이도 방어
// ---------------------------------------------------------------------------
test('createNaverAuth — repo 가 없으면 예외, 시간을 직접 주입할 수 있다', async () => {
  assert.throws(() => createNaverAuth({}));
  const repo = createMemoryRepo();
  const auth = createNaverAuth({ repo, config: NAVER_CONFIG, now: () => NOW, fetchImpl: createNaverFetch().fetchImpl });
  assert.equal(auth.ready, true);
  const res = await auth.start();
  assert.equal(res.status, 200);
  assert.equal(res.body.expiresIn, 600);
});

test('createNaverAuth — 유도 모드에서는 start(requestContext) 의 domainName 이 있어야 하고, 없으면 500 NAVER_CALLBACK_UNAVAILABLE', async () => {
  const repo = createMemoryRepo();
  const auth = createNaverAuth({ repo, config: { ...NAVER_CONFIG, callbackUrl: '' }, now: () => NOW, fetchImpl: createNaverFetch().fetchImpl });
  assert.equal(auth.ready, true);

  const missing = await auth.start();
  assert.equal(missing.status, 500);
  assert.equal(missing.body.error, 'NAVER_CALLBACK_UNAVAILABLE');
  assert.equal(repo.entries().length, 0);

  const ok = await auth.start({ domainName: 'abc123.execute-api.ap-northeast-2.amazonaws.com', stage: '$default' });
  assert.equal(ok.status, 200);
  assert.equal(parseQuery(ok.body.authorizeUrl).redirect_uri, CALLBACK_URL);
});

test('handler 기본 naver 설정 — 환경변수가 없으면 꺼진 상태로 동작한다', async () => {
  const repo = createMemoryRepo();
  const handler = createHandler({ repo, now: () => NOW, stage: 'test' });
  const res = await handler(makeEvent({ method: 'POST', path: '/auth/naver/start' }));
  assert.equal(res.statusCode, 503);
  assert.equal(parse(res).error, 'NAVER_DISABLED');
  // 기존 Google·카카오 사용자(sub) 경로는 100% 그대로
  const me = await handler(makeEvent({ method: 'GET', path: '/me', sub: 'sub-user-a' }));
  assert.equal(me.statusCode, 200);
});
