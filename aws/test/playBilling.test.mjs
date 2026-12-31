import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify as cryptoVerify } from 'node:crypto';
import { createHandler } from '../src/handler.mjs';
import { entitlementConfigFromEnv, getEntitlement } from '../src/entitlement.mjs';
import {
  PLAY_BILLING_PACKAGE_DEFAULT,
  PLAY_BILLING_PRODUCT_ID_DEFAULT,
  PLAY_TOKEN_CLAIM_PREFIX,
  PLAY_TOKEN_CLAIM_SK,
  buildServiceAccountJwt,
  createGooglePlayVerifier,
  hashPurchaseToken,
  parseServiceAccountJson,
  playBillingConfigFromEnv,
  validatePurchaseRequestBody,
  verifyPlayPurchase,
} from '../src/playBilling.mjs';
import { createMemoryRepo, makeEvent } from './helpers.mjs';

const SUB_A = 'sub-buyer-a';
const SUB_B = 'sub-buyer-b';
const NOW = Date.UTC(2026, 11, 31, 5, 0, 0); // 2026-12-31 14:00 KST
const PRODUCT_ID = PLAY_BILLING_PRODUCT_ID_DEFAULT;
const PACKAGE_NAME = PLAY_BILLING_PACKAGE_DEFAULT;
const TOKEN = 'purchase-token-abc123-xyz789';
const ACCESS_TOKEN = 'ya29.test-access-token';

const { publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const SERVICE_ACCOUNT_JSON = JSON.stringify({
  type: 'service_account',
  project_id: 'onetwotrainer-test',
  client_email: 'billing@onetwotrainer-test.iam.gserviceaccount.com',
  private_key: PRIVATE_KEY,
  token_uri: 'https://oauth2.googleapis.com/token',
});

const CONFIG = playBillingConfigFromEnv({
  PLAY_BILLING_PACKAGE_NAME: PACKAGE_NAME,
  PLAY_BILLING_PRODUCT_ID: PRODUCT_ID,
  PLAY_BILLING_SERVICE_ACCOUNT_JSON: SERVICE_ACCOUNT_JSON,
});
const ENTITLEMENT_CONFIG = entitlementConfigFromEnv({});

const parse = (res) => JSON.parse(res.body);

function jsonResponse({ status = 200, body = {}, throws = false } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      if (throws) throw new Error('not json');
      return body;
    },
  };
}

/**
 * Google OAuth token endpoint + Android Developer API 를 흉내 내는 fetch.
 * purchaseResponse: 객체 또는 (url, init, calls) => { status, body }
 */
function makeGoogleFetch({ purchaseResponse, tokenResponse } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    if (target.startsWith('https://oauth2.googleapis.com/token')) {
      const tr =
        typeof tokenResponse === 'function'
          ? tokenResponse(url, init, calls)
          : tokenResponse ?? { status: 200, body: { access_token: ACCESS_TOKEN, expires_in: 3600 } };
      return jsonResponse(tr);
    }
    if (target.startsWith('https://androidpublisher.googleapis.com/androidpublisher/v3/')) {
      const pr = typeof purchaseResponse === 'function' ? purchaseResponse(url, init, calls) : purchaseResponse;
      return jsonResponse(pr ?? { status: 200, body: { purchaseState: 0, purchaseTimeMillis: String(NOW), orderId: 'GPA.1234' } });
    }
    throw new Error(`unexpected fetch url: ${target}`);
  };
  return { fetchImpl, calls };
}

function setup({ config = CONFIG, googleFetch, env } = {}) {
  const repo = createMemoryRepo();
  const { fetchImpl, calls } = googleFetch ?? makeGoogleFetch({});
  const previous = {};
  if (env) {
    for (const [k, v] of Object.entries(env)) {
      previous[k] = process.env[k];
      process.env[k] = v;
    }
  }
  try {
    const handler = createHandler({
      repo,
      now: () => NOW,
      stage: 'test',
      entitlementConfig: ENTITLEMENT_CONFIG,
      playBillingConfig: config,
      fetchImpl,
    });
    return { repo, handler, fetchCalls: calls };
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const purchaseRequest = (overrides = {}, sub = SUB_A) =>
  makeEvent({
    method: 'POST',
    path: '/entitlement/purchase-verify',
    sub,
    body: { platform: 'android', productId: PRODUCT_ID, purchaseToken: TOKEN, ...overrides },
  });

// ---------------------------------------------------------------------------
// 설정 · JWT (의존성 없는 RS256)
// ---------------------------------------------------------------------------
test('playBillingConfigFromEnv — 안전한 기본값과 서비스 계정 JSON 파싱', () => {
  const defaults = playBillingConfigFromEnv({});
  assert.equal(defaults.packageName, 'com.eunseon.boxingvr');
  assert.equal(defaults.productId, 'onetwotrainer_pro_lifetime');
  assert.equal(defaults.serviceAccount, null);
  assert.equal(defaults.configured, false);

  const configured = playBillingConfigFromEnv({ PLAY_BILLING_SERVICE_ACCOUNT_JSON: SERVICE_ACCOUNT_JSON });
  assert.equal(configured.configured, true);
  assert.equal(configured.serviceAccount.clientEmail, 'billing@onetwotrainer-test.iam.gserviceaccount.com');
  assert.equal(configured.serviceAccount.tokenUri, 'https://oauth2.googleapis.com/token');
  assert.match(configured.serviceAccount.privateKey, /BEGIN PRIVATE KEY/);

  // 깨진 JSON · 필수 필드 누락은 미설정으로 본다 (자동 승인 금지)
  assert.equal(parseServiceAccountJson('{broken'), null);
  assert.equal(parseServiceAccountJson(''), null);
  assert.equal(parseServiceAccountJson(undefined), null);
  assert.equal(parseServiceAccountJson(JSON.stringify({ client_email: 'a@b.com' })), null);
  assert.equal(parseServiceAccountJson(JSON.stringify({ client_email: 'not-an-email', private_key: PRIVATE_KEY })), null);
  assert.equal(parseServiceAccountJson(JSON.stringify({ client_email: 'a@b.com', private_key: 'oops' })), null);

  // 패키지명·상품 ID 형식이 이상하면 기본값으로 안전하게 되돌린다
  const fallback = playBillingConfigFromEnv({ PLAY_BILLING_PACKAGE_NAME: 'bad name!', PLAY_BILLING_PRODUCT_ID: 'has space' });
  assert.equal(fallback.packageName, 'com.eunseon.boxingvr');
  assert.equal(fallback.productId, 'onetwotrainer_pro_lifetime');
});

test('buildServiceAccountJwt — RS256 헤더·클레임(iss/scope/aud/iat/exp)과 서명이 유효하다', () => {
  const jwt = buildServiceAccountJwt({
    clientEmail: 'billing@onetwotrainer-test.iam.gserviceaccount.com',
    privateKey: PRIVATE_KEY,
    tokenUri: 'https://oauth2.googleapis.com/token',
    nowMs: NOW,
  });
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  assert.deepEqual(header, { alg: 'RS256', typ: 'JWT' });
  assert.equal(claims.iss, 'billing@onetwotrainer-test.iam.gserviceaccount.com');
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/androidpublisher');
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.iat, Math.floor(NOW / 1000));
  assert.equal(claims.exp, Math.floor(NOW / 1000) + 3600);

  const valid = cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), PUBLIC_KEY, Buffer.from(parts[2], 'base64url'));
  assert.equal(valid, true);

  // 다른 키로 서명하면 검증 실패
  const { publicKey: otherPublic } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  assert.equal(cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), otherPublic, Buffer.from(parts[2], 'base64url')), false);
});

test('validatePurchaseRequestBody — android·productId·purchaseToken 을 엄격히 검증한다', () => {
  const ok = validatePurchaseRequestBody({ platform: 'android', productId: PRODUCT_ID, purchaseToken: TOKEN }, CONFIG);
  assert.equal(ok.ok, true);

  const cases = [
    null,
    [],
    'string',
    { platform: 'ios', productId: PRODUCT_ID, purchaseToken: TOKEN },
    { platform: 'android', purchaseToken: TOKEN },
    { platform: 'android', productId: PRODUCT_ID },
    { platform: 'android', productId: PRODUCT_ID, purchaseToken: '' },
    { platform: 'android', productId: PRODUCT_ID, purchaseToken: 'has space' },
    { platform: 'android', productId: PRODUCT_ID, purchaseToken: 'x'.repeat(4097) },
    { platform: 'android', productId: PRODUCT_ID, purchaseToken: 12345 },
    { platform: 'android', productId: 'bad product!', purchaseToken: TOKEN },
  ];
  for (const body of cases) {
    const res = validatePurchaseRequestBody(body, CONFIG);
    assert.equal(res.ok, false, JSON.stringify(body));
    assert.equal(res.code, 'INVALID_BODY');
    assert.equal(res.status, 400);
  }
  const mismatch = validatePurchaseRequestBody({ platform: 'android', productId: 'other_product', purchaseToken: TOKEN }, CONFIG);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'PRODUCT_MISMATCH');
  assert.equal(mismatch.status, 400);
});

// ---------------------------------------------------------------------------
// 라우트 · 인증 · 미설정
// ---------------------------------------------------------------------------
test('POST /entitlement/purchase-verify — 로그인 필요(401) · 잘못된 메서드(405)', async () => {
  const { handler, fetchCalls } = setup();
  const unauth = await handler(makeEvent({ method: 'POST', path: '/entitlement/purchase-verify', body: { platform: 'android', productId: PRODUCT_ID, purchaseToken: TOKEN } }));
  assert.equal(unauth.statusCode, 401);
  assert.equal(parse(unauth).error, 'UNAUTHORIZED');

  const wrongMethod = await handler(makeEvent({ method: 'GET', path: '/entitlement/purchase-verify', sub: SUB_A }));
  assert.equal(wrongMethod.statusCode, 405);
  assert.equal(fetchCalls.length, 0);
});

test('서비스 계정 미설정이면 503 BILLING_NOT_CONFIGURED — 절대 승인하지 않고 아무것도 저장하지 않는다', async () => {
  const unconfigured = playBillingConfigFromEnv({});
  const { handler, repo, fetchCalls } = setup({ config: unconfigured });
  const res = await handler(purchaseRequest());
  assert.equal(res.statusCode, 503);
  const body = parse(res);
  assert.equal(body.code, 'BILLING_NOT_CONFIGURED');
  assert.equal(body.error, 'BILLING_NOT_CONFIGURED');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(fetchCalls.length, 0);
  assert.equal(repo.entries().length, 0);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'free');

  // 잘못된 상품이어도 미설정이면 503을 우선한다 (본문 형식 오류만 400)
  const wrongProduct = await handler(purchaseRequest({ productId: 'other_product' }));
  assert.equal(wrongProduct.statusCode, 503);
  const badShape = await handler(purchaseRequest({ platform: 'ios' }));
  assert.equal(badShape.statusCode, 400);
  assert.equal(parse(badShape).code, 'INVALID_BODY');
});

test('요청 본문 형식 오류(400) · 다른 상품 ID(400 PRODUCT_MISMATCH)는 Google API 를 호출하지 않는다', async () => {
  const { handler, repo, fetchCalls } = setup();
  for (const body of [
    {},
    { platform: 'ios', productId: PRODUCT_ID, purchaseToken: TOKEN },
    { platform: 'android', productId: PRODUCT_ID, purchaseToken: 'bad token with spaces' },
  ]) {
    const res = await handler(makeEvent({ method: 'POST', path: '/entitlement/purchase-verify', sub: SUB_A, body }));
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(parse(res).code, 'INVALID_BODY');
  }
  const mismatch = await handler(purchaseRequest({ productId: 'some_other_product' }));
  assert.equal(mismatch.statusCode, 400);
  assert.equal(parse(mismatch).code, 'PRODUCT_MISMATCH');
  assert.equal(parse(mismatch).error, 'PRODUCT_MISMATCH');
  assert.equal(fetchCalls.length, 0);
  assert.equal(repo.entries().length, 0);
});

// ---------------------------------------------------------------------------
// 정상 구매 → pro_lifetime
// ---------------------------------------------------------------------------
test('유효한 구매 토큰 → 200 · pro_lifetime 부여 · 저장은 토큰 해시뿐 (원본 토큰 · 개인키 저장/로그 0건)', async () => {
  const logged = [];
  const originalError = console.error;
  const originalLog = console.log;
  console.error = (...args) => logged.push(args);
  console.log = (...args) => logged.push(args);
  let repo;
  let res;
  let fetchCalls;
  try {
    const ctx = setup();
    repo = ctx.repo;
    fetchCalls = ctx.fetchCalls;
    res = await ctx.handler(purchaseRequest());
  } finally {
    console.error = originalError;
    console.log = originalLog;
  }
  assert.equal(res.statusCode, 200);
  const body = parse(res);
  assert.equal(body.ok, true);
  assert.deepEqual(body.entitlement, { tier: 'pro_lifetime', source: 'purchase', verifiedAt: NOW, priceKrw: 4900 });
  assert.deepEqual(body.verification, { platform: 'android', productId: PRODUCT_ID });

  // 등급이 실제로 저장됐다
  assert.deepEqual(await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG }), {
    tier: 'pro_lifetime',
    source: 'purchase',
    verifiedAt: NOW,
    priceKrw: 4900,
  });

  // Google 호출 2회: 토큰 교환(POST) → purchases.products.get(GET)
  assert.equal(fetchCalls.length, 2);
  const tokenCall = fetchCalls[0];
  assert.equal(tokenCall.url, 'https://oauth2.googleapis.com/token');
  assert.equal(tokenCall.method, 'POST');
  const tokenForm = new URLSearchParams(tokenCall.body);
  assert.equal(tokenForm.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const assertion = tokenForm.get('assertion');
  const [h, c, s] = assertion.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString('utf8')), { alg: 'RS256', typ: 'JWT' });
  assert.equal(JSON.parse(Buffer.from(c, 'base64url').toString('utf8')).iss, 'billing@onetwotrainer-test.iam.gserviceaccount.com');
  assert.equal(cryptoVerify('RSA-SHA256', Buffer.from(`${h}.${c}`), PUBLIC_KEY, Buffer.from(s, 'base64url')), true);

  const purchaseCall = fetchCalls[1];
  assert.equal(
    purchaseCall.url,
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE_NAME}/purchases/products/${PRODUCT_ID}/tokens/${TOKEN}`,
  );
  assert.equal(purchaseCall.method, 'GET');
  assert.equal(purchaseCall.headers.Authorization, `Bearer ${ACCESS_TOKEN}`);

  // DynamoDB — 토큰 해시 선점 항목 1개 + 엔타이틀먼트 항목. 토큰 원문·개인키는 어디에도 없다
  const claims = repo.entries().filter((it) => String(it.pk).startsWith(PLAY_TOKEN_CLAIM_PREFIX));
  assert.equal(claims.length, 1);
  const expectedHash = createHash('sha256').update(TOKEN, 'utf8').digest('hex');
  assert.equal(claims[0].pk, `${PLAY_TOKEN_CLAIM_PREFIX}${expectedHash}`);
  assert.equal(claims[0].sk, PLAY_TOKEN_CLAIM_SK);
  assert.equal(claims[0].sub, SUB_A);
  assert.equal(claims[0].productId, PRODUCT_ID);
  assert.equal(claims[0].createdAt, NOW);

  const serialized = JSON.stringify(repo.entries());
  assert.ok(!serialized.includes(TOKEN), 'raw purchase token must not be stored');
  assert.ok(!serialized.includes('BEGIN PRIVATE KEY'), 'service account key must not be stored');
  assert.ok(!serialized.includes(ACCESS_TOKEN), 'access token must not be stored');

  const logText = JSON.stringify(logged);
  assert.ok(!logText.includes(TOKEN), 'raw purchase token must not be logged');
  assert.ok(!logText.includes('BEGIN PRIVATE KEY'), 'service account key must not be logged');
  assert.ok(!logText.includes(ACCESS_TOKEN), 'access token must not be logged');
});

test('member_receipt 사용자가 평생 소장을 결제하면 pro_lifetime(source purchase)으로 올라간다', async () => {
  const { handler, repo } = setup();
  await repo.putIfNewer({
    pk: `USER#${SUB_A}`,
    sk: 'ENTITLEMENT',
    type: 'entitlement',
    tier: 'member_receipt',
    source: 'receipt',
    verifiedAt: NOW - 1000,
    priceKrw: 4900,
    updatedAt: NOW - 1000,
  });
  const res = await handler(purchaseRequest());
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).entitlement.tier, 'pro_lifetime');
  assert.equal(parse(res).entitlement.source, 'purchase');
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'pro_lifetime');
});

// ---------------------------------------------------------------------------
// 구매 상태 거절 (취소 · 대기)
// ---------------------------------------------------------------------------
test('purchaseState=2(승인 대기) → 422 PURCHASE_PENDING · 등급/선점 저장 없음', async () => {
  const { handler, repo, fetchCalls } = setup({
    googleFetch: makeGoogleFetch({ purchaseResponse: { status: 200, body: { purchaseState: 2, purchaseTimeMillis: String(NOW) } } }),
  });
  const res = await handler(purchaseRequest());
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).code, 'PURCHASE_PENDING');
  assert.equal(fetchCalls.length, 2);
  assert.equal(repo.entries().length, 0);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'free');
});

test('purchaseState=1(취소) → 422 PURCHASE_CANCELED · 등급/선점 저장 없음', async () => {
  const { handler, repo } = setup({
    googleFetch: makeGoogleFetch({ purchaseResponse: { status: 200, body: { purchaseState: 1, purchaseTimeMillis: String(NOW) } } }),
  });
  const res = await handler(purchaseRequest());
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).code, 'PURCHASE_CANCELED');
  assert.equal(repo.entries().length, 0);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'free');
});

// ---------------------------------------------------------------------------
// 재사용 차단 · 같은 사용자 멱등 재시도
// ---------------------------------------------------------------------------
test('같은 토큰을 다른 계정이 쓰면 409 PURCHASE_ALREADY_USED — 다른 계정에는 등급을 주지 않는다', async () => {
  const { handler, repo, fetchCalls } = setup();
  const first = await handler(purchaseRequest({}, SUB_A));
  assert.equal(first.statusCode, 200);

  const stolen = await handler(purchaseRequest({}, SUB_B));
  assert.equal(stolen.statusCode, 409);
  assert.equal(parse(stolen).code, 'PURCHASE_ALREADY_USED');
  assert.equal(parse(stolen).error, 'PURCHASE_ALREADY_USED');
  assert.equal((await getEntitlement(repo, SUB_B, { config: ENTITLEMENT_CONFIG })).tier, 'free');
  // 같은 사용자 A 는 그대로 유지
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'pro_lifetime');

  // 선점 항목은 1개뿐 · B 의 엔타이틀먼트 항목도 없다
  const claims = repo.entries().filter((it) => String(it.pk).startsWith(PLAY_TOKEN_CLAIM_PREFIX));
  assert.equal(claims.length, 1);
  assert.equal(claims[0].sub, SUB_A);
  assert.equal(repo.entries().some((it) => it.pk === `USER#${SUB_B}`), false);
  // B 확인 결과는 2회 호출(토큰 교환 1회 캐시 + 구매 조회는 두 요청) — 거절해도 로그에 토큰 원문 없음
  assert.ok(fetchCalls.length >= 2);
});

test('같은 사용자의 재시도는 멱등 성공(200) — 등급 시각이 바뀌지 않고 선점 항목도 1개다', async () => {
  const { handler, repo } = setup();
  const first = await handler(purchaseRequest({}, SUB_A));
  assert.equal(first.statusCode, 200);
  const before = await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG });

  const retry = await handler(purchaseRequest({}, SUB_A));
  assert.equal(retry.statusCode, 200);
  assert.equal(parse(retry).ok, true);
  assert.deepEqual(parse(retry).entitlement, before);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).verifiedAt, NOW);

  const entitlementItems = repo.entries().filter((it) => it.sk === 'ENTITLEMENT');
  assert.equal(entitlementItems.length, 1);
  assert.equal(entitlementItems[0].updatedAt, NOW); // 재시도로 updatedAt 이 밀리지 않는다
  assert.equal(repo.entries().filter((it) => String(it.pk).startsWith(PLAY_TOKEN_CLAIM_PREFIX)).length, 1);
});

// ---------------------------------------------------------------------------
// Google API 오류 매핑 · 토큰 캐시 · 401 재시도
// ---------------------------------------------------------------------------
test('Google API 오류를 안전한 코드로 매핑한다 (404→422 · 400→422 · 500/네트워크→502)', async () => {
  const cases = [
    [{ status: 404, body: {} }, 422, 'PURCHASE_NOT_FOUND'],
    [{ status: 400, body: { error: { message: 'Invalid Value' } } }, 422, 'PURCHASE_INVALID'],
    [{ status: 403, body: { error: { message: 'forbidden' } } }, 502, 'PLAY_API_ERROR'],
    [{ status: 500, body: {} }, 502, 'PLAY_API_ERROR'],
    [{ status: 200, body: {}, throws: true }, 502, 'PLAY_API_ERROR'],
  ];
  for (const [purchaseResponse, status, code] of cases) {
    const { handler, repo } = setup({ googleFetch: makeGoogleFetch({ purchaseResponse }) });
    const res = await handler(purchaseRequest());
    assert.equal(res.statusCode, status, code);
    assert.equal(parse(res).code, code);
    assert.equal(repo.entries().length, 0, `${code}: nothing stored`);
  }

  // 토큰 교환 실패 · 네트워크 예외
  const tokenFail = setup({ googleFetch: makeGoogleFetch({ tokenResponse: { status: 500, body: {} } }) });
  const res1 = await tokenFail.handler(purchaseRequest());
  assert.equal(res1.statusCode, 502);
  assert.equal(parse(res1).code, 'PLAY_API_ERROR');

  const repo = createMemoryRepo();
  const handler = createHandler({
    repo,
    now: () => NOW,
    stage: 'test',
    entitlementConfig: ENTITLEMENT_CONFIG,
    playBillingConfig: CONFIG,
    fetchImpl: async () => {
      throw new Error(`network down ${TOKEN}`);
    },
  });
  const res2 = await handler(purchaseRequest());
  assert.equal(res2.statusCode, 502);
  assert.equal(parse(res2).code, 'PLAY_API_ERROR');
  assert.equal(repo.entries().length, 0);
});

test('access token 은 캐시되고, 구매 조회 401 이면 토큰을 한 번만 새로 받아 재시도한다', async () => {
  let purchaseCalls = 0;
  const { handler, fetchCalls } = setup({
    googleFetch: makeGoogleFetch({
      purchaseResponse: () => {
        purchaseCalls += 1;
        if (purchaseCalls === 1) return { status: 401, body: {} };
        return { status: 200, body: { purchaseState: 0, purchaseTimeMillis: String(NOW) } };
      },
    }),
  });
  const res = await handler(purchaseRequest());
  assert.equal(res.statusCode, 200);
  assert.equal(purchaseCalls, 2);
  const tokenCalls = fetchCalls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com/token'));
  assert.equal(tokenCalls.length, 2); // 최초 1회 + 401 후 재발급 1회

  // 두 번째 구매(다른 토큰)는 캐시된 access token 재사용 — 토큰 교환 호출 없음
  const before = fetchCalls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com/token')).length;
  const second = await handler(purchaseRequest({ purchaseToken: 'purchase-token-second' }));
  assert.equal(second.statusCode, 200);
  const after = fetchCalls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com/token')).length;
  assert.equal(after, before);
});

test('verifier 를 직접 주입한 verifyPlayPurchase — PRODUCT_MISMATCH · 구매 상태 · 멱등이 같게 동작한다', async () => {
  const repo = createMemoryRepo();
  const verifier = { isConfigured: true, calls: 0, async getProductPurchase() { this.calls += 1; return { ok: true, purchase: { purchaseState: 0 } }; } };
  const ok = await verifyPlayPurchase(repo, SUB_A, { platform: 'android', productId: PRODUCT_ID, purchaseToken: TOKEN }, { config: CONFIG, entitlementConfig: ENTITLEMENT_CONFIG, verifier, now: NOW });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.entitlement.tier, 'pro_lifetime');
  assert.equal(verifier.calls, 1);

  const mismatch = await verifyPlayPurchase(repo, SUB_A, { platform: 'android', productId: 'nope', purchaseToken: TOKEN }, { config: CONFIG, entitlementConfig: ENTITLEMENT_CONFIG, verifier, now: NOW });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.code, 'PRODUCT_MISMATCH');
  assert.equal(verifier.calls, 1);

  // hashPurchaseToken 은 결정적 64자 hex
  const hash = hashPurchaseToken(TOKEN);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash, hashPurchaseToken(TOKEN));
  assert.notEqual(hash, hashPurchaseToken(`${TOKEN}-other`));
});

test('createGooglePlayVerifier — 미설정 config 는 isConfigured=false 이고 토큰 교환도 하지 않는다', async () => {
  const { fetchImpl, calls } = makeGoogleFetch({});
  const verifier = createGooglePlayVerifier({ config: playBillingConfigFromEnv({}), fetchImpl, now: () => NOW });
  assert.equal(verifier.isConfigured, false);
  const out = await verifier.getAccessToken();
  assert.deepEqual(out, { ok: false, code: 'BILLING_NOT_CONFIGURED' });
  assert.equal(calls.length, 0);
});
