import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { createAuthorizer, createJwksCache, decodeJwt } from '../src/authorizer.mjs';
import { createHandler } from '../src/handler.mjs';
import { signNaverJwt, NAVER_ISSUER, NAVER_AUDIENCE } from '../src/naverJwt.mjs';
import { createMemoryRepo, makeEvent } from './helpers.mjs';

const NOW = 1_700_000_000_000;
const NOW_SEC = Math.floor(NOW / 1000);
const REGION = 'ap-northeast-2';
const USER_POOL_ID = 'ap-northeast-2_TESTPOOL';
const CLIENT_ID = 'client-test-123';
const ISSUER = `https://cognito-idp.${REGION}.amazonaws.com/${USER_POOL_ID}`;
const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;
const NAVER_SECRET = 'test-naver-jwt-secret-0123456789abcdefgh';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const { publicKey: otherPublicKey, privateKey: otherPrivateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PUBLIC_JWK = { ...publicKey.export({ format: 'jwk' }), kid: 'kid-1', alg: 'RS256', use: 'sig' };
const OTHER_JWK = { ...otherPublicKey.export({ format: 'jwk' }), kid: 'kid-2', alg: 'RS256', use: 'sig' };

const b64u = (value) => Buffer.from(value).toString('base64url');

function signRs256(payload, key = privateKey, kid = 'kid-1', headerOverrides = {}) {
  const header = b64u(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT', ...headerOverrides }));
  const body = b64u(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  return `${signingInput}.${signer.sign(key).toString('base64url')}`;
}

function cognitoAccessClaims(overrides = {}) {
  return {
    sub: '9f1c2d3e-aaaa-bbbb-cccc-1234567890ab',
    iss: ISSUER,
    client_id: CLIENT_ID,
    token_use: 'access',
    username: 'Google_1111',
    identity_provider: 'Google',
    scope: 'openid profile',
    auth_time: NOW_SEC,
    iat: NOW_SEC,
    exp: NOW_SEC + 3600,
    ...overrides,
  };
}

function cognitoIdClaims(overrides = {}) {
  return {
    sub: '9f1c2d3e-aaaa-bbbb-cccc-1234567890ab',
    iss: ISSUER,
    aud: CLIENT_ID,
    token_use: 'id',
    email: 'boxer@example.com',
    nickname: '은선',
    identities: JSON.stringify([{ providerName: 'Kakao' }]),
    iat: NOW_SEC,
    exp: NOW_SEC + 3600,
    ...overrides,
  };
}

function naverClaims(overrides = {}) {
  return {
    iss: NAVER_ISSUER,
    aud: NAVER_AUDIENCE,
    sub: 'naver:nv_abc123',
    provider: 'Naver',
    identity_provider: 'Naver',
    nickname: '은선',
    token_use: 'access',
    iat: NOW_SEC,
    exp: NOW_SEC + 3600,
    ...overrides,
  };
}

function makeJwksFetch(keys = [PUBLIC_JWK]) {
  const calls = { jwks: 0 };
  const fetchImpl = async (url) => {
    if (url === JWKS_URL) {
      calls.jwks += 1;
      return { ok: true, status: 200, async json() { return { keys }; } };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fetchImpl, calls };
}

function setup(overrides = {}) {
  let current = NOW;
  const { fetchImpl, calls } = makeJwksFetch([PUBLIC_JWK, OTHER_JWK]);
  const authorizer = createAuthorizer({
    userPoolId: USER_POOL_ID,
    clientId: CLIENT_ID,
    region: REGION,
    naverJwtSecret: NAVER_SECRET,
    fetchImpl,
    now: () => current,
    ...overrides,
  });
  return { authorizer, calls, now: () => current, advance(ms) { current += ms; } };
}

const authEvent = (token, headerName = 'Authorization') => ({ headers: { [headerName]: `Bearer ${token}` } });

// ---------------------------------------------------------------------------
// Cognito JWT (Google · 카카오) — 기존 동작 유지
// ---------------------------------------------------------------------------
test('Cognito 액세스 토큰(client_id)과 ID 토큰(aud)을 모두 통과시킨다', async () => {
  const { authorizer, calls } = setup();

  const access = await authorizer(authEvent(signRs256(cognitoAccessClaims())));
  assert.equal(access.isAuthorized, true);
  assert.equal(access.context.sub, '9f1c2d3e-aaaa-bbbb-cccc-1234567890ab');
  assert.equal(access.context.username, 'Google_1111');
  assert.equal(access.context.identity_provider, 'Google');
  assert.equal(access.context.token_use, 'access');

  const id = await authorizer(authEvent(signRs256(cognitoIdClaims())));
  assert.equal(id.isAuthorized, true);
  assert.equal(id.context.email, 'boxer@example.com');
  assert.equal(id.context.nickname, '은선');
  assert.equal(id.context.identities, JSON.stringify([{ providerName: 'Kakao' }]));

  // 소문자 헤더 이름도 동일하게 처리
  const lower = await authorizer(authEvent(signRs256(cognitoAccessClaims()), 'authorization'));
  assert.equal(lower.isAuthorized, true);

  // JWKS 는 캐시된다 (여러 번 호출해도 한 번만 조회)
  assert.equal(calls.jwks, 1);
});

test('Cognito JWT 거부: 서명 위조 · 만료 · 다른 클라이언트 · 다른 issuer · 이상한 alg', async () => {
  const { authorizer, advance } = setup();

  const valid = signRs256(cognitoAccessClaims());
  const [h, p, s] = valid.split('.');
  const tamperedPayload = b64u(JSON.stringify(cognitoAccessClaims({ sub: 'attacker-sub' })));
  assert.equal((await authorizer(authEvent(`${h}.${tamperedPayload}.${s}`))).isAuthorized, false);

  // 다른 키로 서명
  assert.equal((await authorizer(authEvent(signRs256(cognitoAccessClaims(), otherPrivateKey, 'kid-1')))).isAuthorized, false);
  // 모르는 kid (1회 강제 재조회 후에도 없으면 거부)
  assert.equal((await authorizer(authEvent(signRs256(cognitoAccessClaims(), privateKey, 'kid-unknown')))).isAuthorized, false);

  // 만료
  const short = signRs256(cognitoAccessClaims({ exp: NOW_SEC + 5 }));
  assert.equal((await authorizer(authEvent(short))).isAuthorized, true);
  advance(10 * 1000);
  assert.equal((await authorizer(authEvent(short))).isAuthorized, false);

  // 다른 앱 클라이언트
  assert.equal((await authorizer(authEvent(signRs256(cognitoAccessClaims({ client_id: 'other-client' }))))).isAuthorized, false);
  assert.equal((await authorizer(authEvent(signRs256(cognitoIdClaims({ aud: 'other-client' }))))).isAuthorized, false);
  // 다른 issuer
  assert.equal((await authorizer(authEvent(signRs256(cognitoAccessClaims({ iss: 'https://evil.example' }))))).isAuthorized, false);
  // token_use 없음/이상
  assert.equal((await authorizer(authEvent(signRs256(cognitoAccessClaims({ token_use: 'refresh' }))))).isAuthorized, false);

  // alg confusion: Cognito issuer 를 흉내 낸 HS256 토큰은 거부
  const hsToken = signNaverJwt(cognitoAccessClaims(), NAVER_SECRET);
  assert.equal((await authorizer(authEvent(hsToken))).isAuthorized, false);
  // alg none
  const none = `${b64u(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64u(JSON.stringify(cognitoAccessClaims()))}.`;
  assert.equal((await authorizer(authEvent(none))).isAuthorized, false);
});

test('Bearer 헤더가 없거나 형식이 깨지면 거부한다', async () => {
  const { authorizer } = setup();
  assert.equal((await authorizer({ headers: {} })).isAuthorized, false);
  assert.equal((await authorizer({})).isAuthorized, false);
  assert.equal((await authorizer({ headers: { Authorization: 'Basic abc' } })).isAuthorized, false);
  assert.equal((await authorizer({ headers: { Authorization: 'Bearer not-a-jwt' } })).isAuthorized, false);
  assert.equal((await authorizer({ headers: { Authorization: 'Bearer a.b.c' } })).isAuthorized, false);
});

test('JWKS 조회 실패·키 회전: 모르는 kid 면 재조회하고, 조회 실패는 거부(fail closed)', async () => {
  const state = { keys: [PUBLIC_JWK], fail: false, calls: 0 };
  const fetchImpl = async () => {
    state.calls += 1;
    if (state.fail) return { ok: false, status: 500, async json() { return {}; } };
    return { ok: true, status: 200, async json() { return { keys: state.keys }; } };
  };
  const cache = createJwksCache({ userPoolId: USER_POOL_ID, region: REGION, fetchImpl, now: () => NOW });
  assert.equal((await cache.get('kid-1'))?.kid, 'kid-1');
  assert.equal(state.calls, 1);

  // 키 회전: kid-2 가 새로 생김 → 미스 시 1회 재조회
  state.keys = [PUBLIC_JWK, OTHER_JWK];
  assert.equal((await cache.get('kid-2'))?.kid, 'kid-2');
  assert.equal(state.calls, 2);

  // 조회 실패 → null (fail closed)
  state.fail = true;
  const fresh = createJwksCache({ userPoolId: USER_POOL_ID, region: REGION, fetchImpl, now: () => NOW });
  assert.equal(await fresh.get('kid-1'), null);
});

// ---------------------------------------------------------------------------
// 네이버 HS256 토큰
// ---------------------------------------------------------------------------
test('네이버 액세스 토큰(HS256)을 통과시킨다 — sub=naver:<id>', async () => {
  const { authorizer } = setup();
  const token = signNaverJwt(naverClaims(), NAVER_SECRET);
  const res = await authorizer(authEvent(token));
  assert.equal(res.isAuthorized, true);
  assert.equal(res.context.sub, 'naver:nv_abc123');
  assert.equal(res.context.identity_provider, 'Naver');
  assert.equal(res.context.provider, 'Naver');
  assert.equal(res.context.nickname, '은선');
  assert.equal(res.context.token_use, 'access');
});

test('네이버 토큰 거부: 다른 키 · 위조 · 만료 · ID 토큰 · 잘못된 sub · issuer/aud 불일치', async () => {
  const { authorizer, advance } = setup();

  // 다른 키로 서명
  assert.equal((await authorizer(authEvent(signNaverJwt(naverClaims(), 'another-secret-0123456789abcdefghijkl')))).isAuthorized, false);

  // payload 위조 (서명 유지)
  const valid = signNaverJwt(naverClaims(), NAVER_SECRET);
  const [h, , s] = valid.split('.');
  const forged = `${h}.${b64u(JSON.stringify(naverClaims({ sub: 'naver:someone_else' })))}.${s}`;
  assert.equal((await authorizer(authEvent(forged))).isAuthorized, false);

  // ID 토큰(token_use=id)은 Bearer 인증에 쓸 수 없다
  assert.equal((await authorizer(authEvent(signNaverJwt(naverClaims({ token_use: 'id' }), NAVER_SECRET)))).isAuthorized, false);

  // sub 형식 — naver:<id> 가 아니거나 주입 문자가 있으면 거부
  assert.equal((await authorizer(authEvent(signNaverJwt(naverClaims({ sub: 'naver:bad#id' }), NAVER_SECRET)))).isAuthorized, false);
  assert.equal((await authorizer(authEvent(signNaverJwt(naverClaims({ sub: 'plain-uuid' }), NAVER_SECRET)))).isAuthorized, false);

  // issuer/audience 불일치
  assert.equal((await authorizer(authEvent(signNaverJwt(naverClaims({ aud: 'other-app' }), NAVER_SECRET)))).isAuthorized, false);
  assert.equal((await authorizer(authEvent(signNaverJwt(naverClaims({ iss: 'other-issuer' }), NAVER_SECRET)))).isAuthorized, false);

  // 만료
  const short = signNaverJwt(naverClaims({ exp: NOW_SEC + 5 }), NAVER_SECRET);
  assert.equal((await authorizer(authEvent(short))).isAuthorized, true);
  advance(10 * 1000);
  assert.equal((await authorizer(authEvent(short))).isAuthorized, false);
});

test('네이버 JWT 키가 비어 있으면 네이버 토큰만 거부하고 Cognito 토큰은 계속 통과한다', async () => {
  const { authorizer } = setup({ naverJwtSecret: '' });
  assert.equal((await authorizer(authEvent(signNaverJwt(naverClaims(), NAVER_SECRET)))).isAuthorized, false);
  assert.equal((await authorizer(authEvent(signRs256(cognitoAccessClaims())))).isAuthorized, true);
});

// ---------------------------------------------------------------------------
// authorizer → 통합 Lambda 연결 (event.requestContext.authorizer.lambda)
// ---------------------------------------------------------------------------
test('authorizer 컨텍스트가 /me·/sync 핸들러로 전달되어 두 토큰 모두 동작한다', async () => {
  const repo = createMemoryRepo();
  const handler = createHandler({ repo, now: () => NOW, stage: 'test', naver: { enabled: false } });
  const { authorizer } = setup();
  const now = () => NOW;

  const cognitoCtx = await createAuthorizer({
    userPoolId: USER_POOL_ID, clientId: CLIENT_ID, region: REGION, naverJwtSecret: NAVER_SECRET,
    fetchImpl: makeJwksFetch().fetchImpl, now,
  })(authEvent(signRs256(cognitoIdClaims())));
  assert.equal(cognitoCtx.isAuthorized, true);

  const naverCtx = await authorizer(authEvent(signNaverJwt(naverClaims(), NAVER_SECRET)));
  assert.equal(naverCtx.isAuthorized, true);

  const eventFor = (context, method, path, body) => {
    const event = {
      rawPath: path,
      queryStringParameters: null,
      isBase64Encoded: false,
      requestContext: { http: { method }, authorizer: { lambda: context } },
    };
    if (body !== undefined) event.body = JSON.stringify(body);
    return event;
  };

  const me1 = await handler(eventFor(cognitoCtx.context, 'PUT', '/me', { nickname: '구글복서' }));
  assert.equal(me1.statusCode, 200);
  assert.equal(JSON.parse(me1.body).profile.nickname, '구글복서');

  const me2 = await handler(eventFor(naverCtx.context, 'PUT', '/me', { nickname: '네이버복서' }));
  assert.equal(me2.statusCode, 200);
  assert.equal(JSON.parse(me2.body).profile.nickname, '네이버복서');

  // 서로 다른 pk 로 격리
  const pks = repo.entries().filter((it) => it.sk === 'PROFILE').map((it) => it.pk).sort();
  assert.deepEqual(pks, ['USER#9f1c2d3e-aaaa-bbbb-cccc-1234567890ab', 'USER#naver:nv_abc123']);

  // authorizer 컨텍스트가 없으면(게이트웨이가 막지 못한 경우) 핸들러도 401
  const unauth = await handler(makeEvent({ method: 'GET', path: '/me' }));
  assert.equal(unauth.statusCode, 401);
});

test('decodeJwt — 구조가 깨진 토큰은 null', () => {
  assert.equal(decodeJwt(null), null);
  assert.equal(decodeJwt('a.b'), null);
  assert.equal(decodeJwt('a.!!!.c'), null);
  const ok = `${b64u(JSON.stringify({ alg: 'RS256' }))}.${b64u(JSON.stringify({ sub: 'x' }))}.sig`;
  assert.deepEqual(decodeJwt(ok)?.payload, { sub: 'x' });
});
