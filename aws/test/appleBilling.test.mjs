import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import { createHandler } from '../src/handler.mjs';
import { createGooglePlayVerifier, playBillingConfigFromEnv } from '../src/playBilling.mjs';
import { entitlementConfigFromEnv, getEntitlement } from '../src/entitlement.mjs';
import {
  APPLE_BILLING_ERROR_MESSAGES,
  APPLE_BUNDLE_ID_DEFAULT,
  APPLE_PRODUCT_ID_DEFAULT,
  APPLE_ROOT_CA_G3_DER,
  APPLE_ROOT_CA_G3_SHA256,
  APPLE_SERVER_API_BASE_PRODUCTION,
  APPLE_SERVER_API_BASE_SANDBOX,
  APPLE_TXN_CLAIM_PREFIX,
  APPLE_TXN_CLAIM_SK,
  appleBillingConfigFromEnv,
  buildAppStoreServerJwt,
  createAppleVerifier,
  hashOriginalTransactionId,
  validateApplePurchaseRequestBody,
  verifyApplePurchase,
  verifyTransactionJws,
} from '../src/appleBilling.mjs';
import { createMemoryRepo, makeEvent } from './helpers.mjs';

const SUB_A = 'sub-ios-buyer-a';
const SUB_B = 'sub-ios-buyer-b';
const NOW = Date.UTC(2026, 11, 31, 5, 0, 0); // 2026-12-31 14:00 KST
const PRODUCT_ID = APPLE_PRODUCT_ID_DEFAULT;
const BUNDLE_ID = APPLE_BUNDLE_ID_DEFAULT;
const TXN_ID = '2000000123456789';
const ORIGINAL_TXN_ID = '2000000123456789';
const ISSUER_ID = 'issuer-test-1234';
const KEY_ID = 'KEY1234567';

// App Store Connect API 키 (.p8 · ES256 P-256) — 테스트용으로 생성
const { publicKey: API_PUBLIC_KEY, privateKey: API_PRIVATE_KEY } = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

// 테스트 전용 x5c 체인 (root → intermediate → leaf) — openssl 로 생성한 공개 인증서/테스트 키
const TEST_ROOT_DER_B64 =
  'MIIBoDCCAUWgAwIBAgIUSRamTVwtl10zLOay4ubF9NgPoWAwCgYIKoZIzj0EAwIwHTEbMBkGA1UEAwwSVGVzdCBBcHBsZSBSb290IENBMB4XDTI2MTIzMTA1MzExOVoXDTM2MTIyODA1MzExOVowHTEbMBkGA1UEAwwSVGVzdCBBcHBsZSBSb290IENBMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE601/1OavCPFIx14ASB99qYPAEIcK+jqejamu6Yu7svsstjsmP0kEXwK0Zc6cqlFoQwdva1LR374MX4MCZiqrqaNjMGEwHQYDVR0OBBYEFPWnTh1lJ2QgFEwySBBfk6ntraNNMB8GA1UdIwQYMBaAFPWnTh1lJ2QgFEwySBBfk6ntraNNMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMCA0kAMEYCIQC384J0KHxD2iBBg4i7Iufn2YRVKkbnLVMntRBcyv+LwgIhAPFvAyClKAXpyfFDyvUV55dp0a1mcOb+916UkqEPvGZw';
const TEST_INTERMEDIATE_DER_B64 =
  'MIIBqjCCAU+gAwIBAgIUKAkce501Ev8SCioNWL1kJkddx1QwCgYIKoZIzj0EAwIwHTEbMBkGA1UEAwwSVGVzdCBBcHBsZSBSb290IENBMB4XDTI2MTIzMTA1MzExOVoXDTM2MTIyODA1MzExOVowJDEiMCAGA1UEAwwZVGVzdCBXV0RSIEludGVybWVkaWF0ZSBDQTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABLMrKnOnnIM10Gw98wmV5YDOsPLSEacvRqYnAfPQwKG8/Yf+y9U0lb/usG70pkLR/8hIGZI2KJFijP1wzSWf7/CjZjBkMBIGA1UdEwEB/wQIMAYBAf8CAQAwDgYDVR0PAQH/BAQDAgEGMB0GA1UdDgQWBBSVFZqXlXC8JgeCwg8xcRgZBV+E7jAfBgNVHSMEGDAWgBT1p04dZSdkIBRMMkgQX5Op7a2jTTAKBggqhkjOPQQDAgNJADBGAiEAtGRjYkVzBeIS761SvE1MFqPCmvsiuSOSh0Hh17WoW4gCIQDXQY4iK/dzIJD2PeU0XKLfrXgKKlD3hIlQEmIQPGPovg==';
const TEST_LEAF_DER_B64 =
  'MIIBojCCAUmgAwIBAgIUXXfeKM7Y5pppiM1IcYFRMdL0/AswCgYIKoZIzj0EAwIwJDEiMCAGA1UEAwwZVGVzdCBXV0RSIEludGVybWVkaWF0ZSBDQTAeFw0yNjEyMzEwNTMxMjBaFw0zNjEyMjgwNTMxMjBaMB0xGzAZBgNVBAMMElRlc3QgU3RvcmVLaXQgTGVhZjBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABAzvazxCPlMYI+1oQ4SlEHB90pSCQFT2dWiTVeOaiLod4VxJ6KQroDSom0TOaMSTPxTfDnD9QF8L88HuYK7Nk62jYDBeMAwGA1UdEwEB/wQCMAAwDgYDVR0PAQH/BAQDAgeAMB0GA1UdDgQWBBTNWM+Ujsf//17z9abTGC38hpBA7zAfBgNVHSMEGDAWgBSVFZqXlXC8JgeCwg8xcRgZBV+E7jAKBggqhkjOPQQDAgNHADBEAiA6rp5sLgiLN2Gkxx8+UmKv6lnmp2WeDhyl0uRUj2UW7QIgdG6dRTIRD/IskWuegjG9vns9+y0YDElG8IlCTe40Ciw=';
const TEST_LEAF_KEY_PEM =
  '-----BEGIN EC PRIVATE KEY-----\n' +
  'MHcCAQEEIMXDcLViIigaY71y9KebVMKfuzJ9pJPtqZxbJlNer5fVoAoGCCqGSM49\n' +
  'AwEHoUQDQgAEDO9rPEI+Uxgj7WhDhKUQcH3SlIJAVPZ1aJNV45qIuh3hXEnopCug\n' +
  'NKibRM5oxJM/FN8OcP1AXwvzwe5grs2TrQ==\n' +
  '-----END EC PRIVATE KEY-----\n';
const TEST_ROOT_DER = Buffer.from(TEST_ROOT_DER_B64, 'base64');
const TEST_X5C = [TEST_LEAF_DER_B64, TEST_INTERMEDIATE_DER_B64, TEST_ROOT_DER_B64];

const APPLE_ENV = {
  APPLE_BILLING_ENABLED: 'true',
  APPLE_BILLING_ENV: 'production',
  APPLE_BUNDLE_ID: BUNDLE_ID,
  APPLE_PRODUCT_ID: PRODUCT_ID,
  APPLE_ISSUER_ID: ISSUER_ID,
  APPLE_KEY_ID: KEY_ID,
  APPLE_PRIVATE_KEY_PEM: API_PRIVATE_KEY,
};
const CONFIG = appleBillingConfigFromEnv(APPLE_ENV);
const ENTITLEMENT_CONFIG = entitlementConfigFromEnv({});

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Apple 이 서명한 signedTransactionInfo JWS(테스트) — leaf 개인키로 ES256 서명 */
function makeSignedTransactionInfo(payloadOverrides = {}, { headerOverrides = {}, signKey = TEST_LEAF_KEY_PEM } = {}) {
  const payload = {
    transactionId: TXN_ID,
    originalTransactionId: ORIGINAL_TXN_ID,
    bundleId: BUNDLE_ID,
    productId: PRODUCT_ID,
    purchaseDate: NOW - 60_000,
    environment: 'Production',
    ...payloadOverrides,
  };
  const header = { alg: 'ES256', x5c: TEST_X5C, ...headerOverrides };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = cryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: signKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${b64url(signature)}`;
}

const parse = (res) => JSON.parse(res.body);

function makeAppleFetch(responder = () => ({ status: 200, body: { signedTransactionInfo: makeSignedTransactionInfo() } })) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    const r = typeof responder === 'function' ? responder(target, init, calls) : responder;
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      async json() {
        return r.body;
      },
    };
  };
  return { fetchImpl, calls };
}

function setup({ config = CONFIG, appleFetch, trustedRootsDer = [TEST_ROOT_DER] } = {}) {
  const repo = createMemoryRepo();
  const { fetchImpl, calls } = appleFetch ?? makeAppleFetch();
  const playConfig = playBillingConfigFromEnv({});
  const appleBillingVerifier = createAppleVerifier({
    config,
    fetchImpl,
    now: () => NOW,
    trustedRootsDer,
  });
  const handler = createHandler({
    repo,
    now: () => NOW,
    stage: 'test',
    entitlementConfig: ENTITLEMENT_CONFIG,
    playBillingConfig: playConfig,
    playBillingVerifier: createGooglePlayVerifier({ config: playConfig, fetchImpl, now: () => NOW }),
    appleBillingConfig: config,
    appleBillingVerifier,
  });
  return { repo, handler, fetchCalls: calls };
}

const iosRequest = (overrides = {}, sub = SUB_A) =>
  makeEvent({
    method: 'POST',
    path: '/entitlement/purchase-verify',
    sub,
    body: { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID, ...overrides },
  });

// ---------------------------------------------------------------------------
// 설정 · App Store Server API JWT (의존성 없는 ES256)
// ---------------------------------------------------------------------------
test('appleBillingConfigFromEnv — 안전한 기본값 · 활성/키 조건 · .p8 개행 보정', () => {
  const defaults = appleBillingConfigFromEnv({});
  assert.equal(defaults.bundleId, 'com.eunseon.boxingvr');
  assert.equal(defaults.productId, 'pro_lifetime');
  assert.equal(defaults.environment, 'production');
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.configured, false);

  // enabled 만 켜고 키가 없으면 미설정 (503)
  const half = appleBillingConfigFromEnv({ APPLE_BILLING_ENABLED: 'true', APPLE_ISSUER_ID: ISSUER_ID });
  assert.equal(half.configured, false);
  // 키가 다 있어도 enabled=false 면 미설정
  const disabled = appleBillingConfigFromEnv({ ...APPLE_ENV, APPLE_BILLING_ENABLED: 'false' });
  assert.equal(disabled.configured, false);
  // enabled=true·키 완비 → 설정됨
  assert.equal(CONFIG.configured, true);
  assert.equal(CONFIG.issuerId, ISSUER_ID);
  assert.equal(CONFIG.keyId, KEY_ID);
  // Lambda 환경변수처럼 \n 리터럴로 들어온 개인키도 보정한다
  const escaped = appleBillingConfigFromEnv({
    ...APPLE_ENV,
    APPLE_PRIVATE_KEY_PEM: API_PRIVATE_KEY.replace(/\n/g, '\\n'),
  });
  assert.equal(escaped.configured, true);
  assert.match(escaped.privateKeyPem, /\nBEGIN PRIVATE KEY|\n/);
  // 형식이 이상한 값은 안전한 기본값으로 되돌린다
  const fallback = appleBillingConfigFromEnv({
    APPLE_BUNDLE_ID: 'bad bundle!',
    APPLE_PRODUCT_ID: 'has space',
    APPLE_BILLING_ENV: 'staging',
    APPLE_APP_ID: 'not-a-number',
  });
  assert.equal(fallback.bundleId, 'com.eunseon.boxingvr');
  assert.equal(fallback.productId, 'pro_lifetime');
  assert.equal(fallback.environment, 'production');
  assert.equal(fallback.appId, '');
});

test('buildAppStoreServerJwt — ES256 헤더·클레임(iss/iat/exp/aud/bid)과 서명이 유효하다', () => {
  const jwt = buildAppStoreServerJwt({
    issuerId: ISSUER_ID,
    keyId: KEY_ID,
    privateKeyPem: API_PRIVATE_KEY,
    bundleId: BUNDLE_ID,
    nowMs: NOW,
  });
  const [h, c, s] = jwt.split('.');
  assert.equal(jwt.split('.').length, 3);
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString('utf8'));
  assert.deepEqual(header, { alg: 'ES256', kid: KEY_ID, typ: 'JWT' });
  assert.equal(claims.iss, ISSUER_ID);
  assert.equal(claims.aud, 'appstoreconnect-v1');
  assert.equal(claims.bid, BUNDLE_ID);
  assert.equal(claims.iat, Math.floor(NOW / 1000));
  assert.equal(claims.exp, Math.floor(NOW / 1000) + 1800);

  // ES256(JWS raw R||S) 서명 → 공개키로 검증
  assert.equal(
    cryptoVerify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: API_PUBLIC_KEY, dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url'),
    ),
    true,
  );
  const { publicKey: otherPublic } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  assert.equal(
    cryptoVerify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: otherPublic, dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url'),
    ),
    false,
  );
  assert.throws(() => buildAppStoreServerJwt({ keyId: KEY_ID, privateKeyPem: API_PRIVATE_KEY }), /issuerId/);
});

test('validateApplePurchaseRequestBody — ios·productId·transactionId·signedTransactionInfo 를 엄격히 검증한다', () => {
  const ok = validateApplePurchaseRequestBody(
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID },
    CONFIG,
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.value.transactionId, TXN_ID);
  assert.equal(ok.value.signedTransactionInfo, null);

  // signedTransactionInfo(JWS) 만 보내면 payload 의 transactionId 를 힌트로 꺼낸다
  const jws = makeSignedTransactionInfo();
  const hint = validateApplePurchaseRequestBody(
    { platform: 'ios', productId: PRODUCT_ID, signedTransactionInfo: jws },
    CONFIG,
  );
  assert.equal(hint.ok, true);
  assert.equal(hint.value.transactionId, TXN_ID);
  assert.equal(hint.value.signedTransactionInfo, jws);

  const invalidCases = [
    null,
    [],
    'string',
    { platform: 'android', productId: PRODUCT_ID, transactionId: TXN_ID },
    { platform: 'ios', transactionId: TXN_ID },
    { platform: 'ios', productId: PRODUCT_ID },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: '' },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: 'not-numeric' },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: 'x'.repeat(33) },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: 12345 },
    { platform: 'ios', productId: 'bad product!', transactionId: TXN_ID },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID, signedTransactionInfo: 'not-a-jws' },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID, signedTransactionInfo: 123 },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID, signedTransactionInfo: 'a.b.c'.repeat(6000) },
  ];
  for (const body of invalidCases) {
    const res = validateApplePurchaseRequestBody(body, CONFIG);
    assert.equal(res.ok, false, JSON.stringify(body).slice(0, 120));
    assert.equal(res.code, 'INVALID_BODY');
    assert.equal(res.status, 400);
  }
  const mismatch = validateApplePurchaseRequestBody(
    { platform: 'ios', productId: 'other_product', transactionId: TXN_ID },
    CONFIG,
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'PRODUCT_MISMATCH');
  assert.equal(mismatch.status, 400);
});

// ---------------------------------------------------------------------------
// signedTransactionInfo JWS 검증 (ES256 서명 + x5c 체인 → Apple Root CA - G3)
// ---------------------------------------------------------------------------
test('verifyTransactionJws — 유효한 ES256 JWS · 테스트 루트 체인을 통과한다', () => {
  const jws = makeSignedTransactionInfo();
  const verified = verifyTransactionJws(jws, { trustedRootsDer: [TEST_ROOT_DER] });
  assert.equal(verified.ok, true);
  assert.equal(verified.payload.transactionId, TXN_ID);
  assert.equal(verified.payload.bundleId, BUNDLE_ID);
  assert.equal(verified.payload.productId, PRODUCT_ID);

  // 핀 고정된 Apple Root CA - G3 상수
  assert.match(APPLE_ROOT_CA_G3_SHA256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(APPLE_ROOT_CA_G3_DER.length, 583);
  // 신뢰 루트를 테스트 루트로 바꾸지 않으면(기본 Apple Root) 체인 검증 실패
  assert.deepEqual(verifyTransactionJws(jws), { ok: false, code: 'TRANSACTION_INVALID' });
});

test('verifyTransactionJws — 변조 payload · 잘못된 alg · 다른 서명키 · x5c 없음은 모두 거부한다', () => {
  const jws = makeSignedTransactionInfo();
  const [h, , s] = jws.split('.');
  const tamperedPayload = b64url(JSON.stringify({ transactionId: TXN_ID, bundleId: BUNDLE_ID, productId: 'other_product' }));
  const tampered = `${h}.${tamperedPayload}.${s}`;
  const opts = { trustedRootsDer: [TEST_ROOT_DER] };
  assert.deepEqual(verifyTransactionJws(tampered, opts), { ok: false, code: 'TRANSACTION_INVALID' });

  // alg 변조
  const badAlg = makeSignedTransactionInfo({}, { headerOverrides: { alg: 'RS256' } });
  assert.deepEqual(verifyTransactionJws(badAlg, opts), { ok: false, code: 'TRANSACTION_INVALID' });

  // x5c 없음
  const noChain = makeSignedTransactionInfo({}, { headerOverrides: { x5c: [] } });
  assert.deepEqual(verifyTransactionJws(noChain, opts), { ok: false, code: 'TRANSACTION_INVALID' });

  // 다른 개인키로 서명 → leaf 공개키 검증 실패
  const { privateKey: otherKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const wrongSigner = makeSignedTransactionInfo({}, { signKey: otherKey });
  assert.deepEqual(verifyTransactionJws(wrongSigner, opts), { ok: false, code: 'TRANSACTION_INVALID' });

  // 형식 오류
  for (const bad of [null, '', 'a.b', 'a.b.c.d', '!!!.b.c', 'a.b.c']) {
    assert.deepEqual(verifyTransactionJws(bad, opts), { ok: false, code: 'TRANSACTION_INVALID' }, String(bad));
  }
});

// ---------------------------------------------------------------------------
// 라우트 · 인증 · 미설정
// ---------------------------------------------------------------------------
test('POST /entitlement/purchase-verify (ios) — 로그인 필요(401) · 잘못된 메서드(405)', async () => {
  const { handler, fetchCalls } = setup();
  const unauth = await handler(
    makeEvent({
      method: 'POST',
      path: '/entitlement/purchase-verify',
      body: { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID },
    }),
  );
  assert.equal(unauth.statusCode, 401);
  assert.equal(parse(unauth).error, 'UNAUTHORIZED');
  const wrongMethod = await handler(makeEvent({ method: 'GET', path: '/entitlement/purchase-verify', sub: SUB_A }));
  assert.equal(wrongMethod.statusCode, 405);
  assert.equal(fetchCalls.length, 0);
});

test('Apple 설정 미비(기본값)면 503 BILLING_NOT_CONFIGURED — 절대 승인하지 않고 아무것도 저장하지 않는다', async () => {
  const unconfigured = appleBillingConfigFromEnv({});
  const { handler, repo, fetchCalls } = setup({ config: unconfigured });
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 503);
  const body = parse(res);
  assert.equal(body.code, 'BILLING_NOT_CONFIGURED');
  assert.equal(body.error, 'BILLING_NOT_CONFIGURED');
  assert.equal(body.message, APPLE_BILLING_ERROR_MESSAGES.BILLING_NOT_CONFIGURED);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(fetchCalls.length, 0);
  assert.equal(repo.entries().length, 0);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'free');

  // 잘못된 상품이어도 미설정이면 503을 우선한다 (본문 형식 오류만 400)
  const wrongProduct = await handler(iosRequest({ productId: 'other_product' }));
  assert.equal(wrongProduct.statusCode, 503);
  const badShape = await handler(
    makeEvent({
      method: 'POST',
      path: '/entitlement/purchase-verify',
      sub: SUB_A,
      body: { platform: 'ios', productId: PRODUCT_ID },
    }),
  );
  assert.equal(badShape.statusCode, 400);
  assert.equal(parse(badShape).code, 'INVALID_BODY');
  assert.equal(fetchCalls.length, 0);
});

test('요청 본문 형식 오류(400) · 다른 상품 ID(400 PRODUCT_MISMATCH)는 App Store API 를 호출하지 않는다', async () => {
  const { handler, repo, fetchCalls } = setup();
  for (const body of [
    { platform: 'ios' },
    { platform: 'ios', productId: PRODUCT_ID },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: 'abc' },
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID, signedTransactionInfo: 'garbage' },
  ]) {
    const res = await handler(makeEvent({ method: 'POST', path: '/entitlement/purchase-verify', sub: SUB_A, body }));
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(parse(res).code, 'INVALID_BODY');
  }
  const mismatch = await handler(iosRequest({ productId: 'some_other_product' }));
  assert.equal(mismatch.statusCode, 400);
  assert.equal(parse(mismatch).code, 'PRODUCT_MISMATCH');
  assert.equal(parse(mismatch).error, 'PRODUCT_MISMATCH');
  assert.equal(fetchCalls.length, 0);
  assert.equal(repo.entries().length, 0);
});

// ---------------------------------------------------------------------------
// 정상 iOS 구매 → pro_lifetime
// ---------------------------------------------------------------------------
test('유효한 iOS 거래 → 200 · pro_lifetime 부여 · App Store Server API 호출/서명 검증 · 저장엔 거래 해시뿐', async () => {
  const logged = [];
  const originalError = console.error;
  const originalLog = console.log;
  let repo;
  let res;
  let fetchCalls;
  console.error = (...args) => logged.push(args);
  console.log = (...args) => logged.push(args);
  try {
    const ctx = setup();
    repo = ctx.repo;
    fetchCalls = ctx.fetchCalls;
    res = await ctx.handler(iosRequest());
  } finally {
    console.error = originalError;
    console.log = originalLog;
  }
  assert.equal(res.statusCode, 200);
  const body = parse(res);
  assert.equal(body.ok, true);
  assert.deepEqual(body.entitlement, { tier: 'pro_lifetime', source: 'purchase', verifiedAt: NOW, priceKrw: 4900 });
  assert.deepEqual(body.verification, { platform: 'ios', productId: PRODUCT_ID });

  assert.deepEqual(await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG }), {
    tier: 'pro_lifetime',
    source: 'purchase',
    verifiedAt: NOW,
    priceKrw: 4900,
  });

  // App Store Server API Get Transaction Info 호출 1회 — Bearer 는 ES256 JWT(iss/kid/aud/bid)
  assert.equal(fetchCalls.length, 1);
  const call = fetchCalls[0];
  assert.equal(call.url, `${APPLE_SERVER_API_BASE_PRODUCTION}/inApps/v1/transactions/${TXN_ID}`);
  assert.equal(call.method, 'GET');
  assert.match(call.headers.Authorization, /^Bearer /);
  const jwt = call.headers.Authorization.slice('Bearer '.length);
  const [h, c, s] = jwt.split('.');
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString('utf8'));
  assert.equal(header.alg, 'ES256');
  assert.equal(header.kid, KEY_ID);
  assert.equal(claims.iss, ISSUER_ID);
  assert.equal(claims.bid, BUNDLE_ID);
  assert.equal(claims.aud, 'appstoreconnect-v1');
  assert.equal(
    cryptoVerify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: API_PUBLIC_KEY, dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url'),
    ),
    true,
  );

  // DynamoDB — SHA-256(originalTransactionId) 선점 항목 1개 + 엔타이틀먼트. 거래 ID 원문·JWS·개인키는 어디에도 없다
  const claimsItems = repo.entries().filter((it) => String(it.pk).startsWith(APPLE_TXN_CLAIM_PREFIX));
  assert.equal(claimsItems.length, 1);
  const expectedHash = createHash('sha256').update(ORIGINAL_TXN_ID, 'utf8').digest('hex');
  assert.equal(claimsItems[0].pk, `${APPLE_TXN_CLAIM_PREFIX}${expectedHash}`);
  assert.equal(claimsItems[0].sk, APPLE_TXN_CLAIM_SK);
  assert.equal(claimsItems[0].sub, SUB_A);
  assert.equal(claimsItems[0].productId, PRODUCT_ID);
  assert.equal(claimsItems[0].createdAt, NOW);
  assert.equal(hashOriginalTransactionId(ORIGINAL_TXN_ID), expectedHash);
  assert.match(expectedHash, /^[0-9a-f]{64}$/);

  const serialized = JSON.stringify(repo.entries());
  assert.ok(!serialized.includes(TXN_ID), 'raw transaction id must not be stored');
  assert.ok(!serialized.includes('BEGIN PRIVATE KEY'), 'api private key must not be stored');
  assert.ok(!serialized.includes('BEGIN EC PRIVATE KEY'), 'test signer key must not be stored');
  assert.ok(!serialized.includes('eyJhbGciOiJFUzI1NiIsIng1YyI'), 'signed transaction jws must not be stored');

  const logText = JSON.stringify(logged);
  assert.ok(!logText.includes(TXN_ID), 'raw transaction id must not be logged');
  assert.ok(!logText.includes('BEGIN PRIVATE KEY'), 'api private key must not be logged');
  assert.ok(!logText.includes('eyJhbGciOiJFUzI1NiIsIng1YyI'), 'signed transaction jws must not be logged');
  assert.ok(!logText.includes(API_PRIVATE_KEY.split('\n')[1]), 'private key material must not be logged');
});

test('client 가 signedTransactionInfo(JWS)만 보내도 payload 의 transactionId 로 조회해 검증한다 · 클라이언트 JWS 는 신뢰하지 않는다', async () => {
  const { handler } = setup();
  // 위조된(서명·내용 모두 엉터리) 클라이언트 JWS + 진짜 transactionId → 서버 조회 결과로만 판정
  const forged = `${b64url(JSON.stringify({ alg: 'ES256', x5c: TEST_X5C }))}.${b64url(
    JSON.stringify({ transactionId: TXN_ID, bundleId: 'com.evil.other', productId: 'other_product' }),
  )}.${'A'.repeat(64)}`;
  const withHintOnly = await handler(
    iosRequest({ transactionId: undefined, signedTransactionInfo: forged }),
  );
  // 서버(Apple API)가 돌려준 실제 JWS 는 정상 → 200
  assert.equal(withHintOnly.statusCode, 200);
  assert.equal(parse(withHintOnly).entitlement.tier, 'pro_lifetime');
});

test('member_receipt 사용자가 iOS 로 평생 소장을 결제하면 pro_lifetime(source purchase)으로 올라간다', async () => {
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
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).entitlement.tier, 'pro_lifetime');
  assert.equal(parse(res).entitlement.source, 'purchase');
});

// ---------------------------------------------------------------------------
// 거래 payload 거절 (bundleId · productId · revoked · transactionId)
// ---------------------------------------------------------------------------
test('bundleId 불일치 → 422 TRANSACTION_INVALID · 등급/선점 저장 없음', async () => {
  const jws = makeSignedTransactionInfo({ bundleId: 'com.evil.other' });
  const { handler, repo } = setup({ appleFetch: makeAppleFetch(() => ({ status: 200, body: { signedTransactionInfo: jws } })) });
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).code, 'TRANSACTION_INVALID');
  assert.equal(repo.entries().length, 0);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'free');
});

test('productId 가 pro_lifetime 가 아니면 422 PRODUCT_MISMATCH · 등급/선점 저장 없음', async () => {
  const jws = makeSignedTransactionInfo({ productId: 'other_product' });
  const { handler, repo } = setup({ appleFetch: makeAppleFetch(() => ({ status: 200, body: { signedTransactionInfo: jws } })) });
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).code, 'PRODUCT_MISMATCH');
  assert.equal(repo.entries().length, 0);
});

test('환불·취소된 거래(revocationDate) → 422 TRANSACTION_REVOKED · 등급/선점 저장 없음', async () => {
  const jws = makeSignedTransactionInfo({ revocationDate: NOW - 5_000 });
  const { handler, repo } = setup({ appleFetch: makeAppleFetch(() => ({ status: 200, body: { signedTransactionInfo: jws } })) });
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).code, 'TRANSACTION_REVOKED');
  assert.equal(repo.entries().length, 0);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'free');
});

test('응답 JWS 의 transactionId 불일치 · originalTransactionId 없음 · environment 이상값 → 422 TRANSACTION_INVALID', async () => {
  const cases = [
    { transactionId: '2000000999999999' },
    { originalTransactionId: undefined },
    { environment: 'Xcode' },
  ];
  for (const override of cases) {
    const jws = makeSignedTransactionInfo(override);
    const { handler, repo } = setup({ appleFetch: makeAppleFetch(() => ({ status: 200, body: { signedTransactionInfo: jws } })) });
    const res = await handler(iosRequest());
    assert.equal(res.statusCode, 422, JSON.stringify(override));
    assert.equal(parse(res).code, 'TRANSACTION_INVALID');
    assert.equal(repo.entries().length, 0);
  }
});

test('AppleAppId 를 설정했고 거래에 appAppleId 가 다르면 422 TRANSACTION_INVALID', async () => {
  const config = appleBillingConfigFromEnv({ ...APPLE_ENV, APPLE_APP_ID: '1234567890' });
  const jws = makeSignedTransactionInfo({ appAppleId: 9999999999 });
  const { handler, repo } = setup({
    config,
    appleFetch: makeAppleFetch(() => ({ status: 200, body: { signedTransactionInfo: jws } })),
  });
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).code, 'TRANSACTION_INVALID');
  assert.equal(repo.entries().length, 0);
});

// ---------------------------------------------------------------------------
// 재사용 차단 · 같은 사용자 멱등 재시도
// ---------------------------------------------------------------------------
test('같은 거래(originalTransactionId)를 다른 계정이 쓰면 409 PURCHASE_ALREADY_USED — 다른 계정에는 등급을 주지 않는다', async () => {
  const { handler, repo } = setup();
  const first = await handler(iosRequest({}, SUB_A));
  assert.equal(first.statusCode, 200);

  const stolen = await handler(iosRequest({}, SUB_B));
  assert.equal(stolen.statusCode, 409);
  assert.equal(parse(stolen).code, 'PURCHASE_ALREADY_USED');
  assert.equal(parse(stolen).error, 'PURCHASE_ALREADY_USED');
  assert.equal((await getEntitlement(repo, SUB_B, { config: ENTITLEMENT_CONFIG })).tier, 'free');
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).tier, 'pro_lifetime');

  const claims = repo.entries().filter((it) => String(it.pk).startsWith(APPLE_TXN_CLAIM_PREFIX));
  assert.equal(claims.length, 1);
  assert.equal(claims[0].sub, SUB_A);
  assert.equal(repo.entries().some((it) => it.pk === `USER#${SUB_B}`), false);
});

test('같은 사용자의 재시도는 멱등 성공(200) — 등급 시각이 바뀌지 않고 선점 항목도 1개다', async () => {
  const { handler, repo } = setup();
  const first = await handler(iosRequest({}, SUB_A));
  assert.equal(first.statusCode, 200);
  const before = await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG });

  const retry = await handler(iosRequest({}, SUB_A));
  assert.equal(retry.statusCode, 200);
  assert.equal(parse(retry).ok, true);
  assert.deepEqual(parse(retry).entitlement, before);
  assert.equal((await getEntitlement(repo, SUB_A, { config: ENTITLEMENT_CONFIG })).verifiedAt, NOW);

  const entitlementItems = repo.entries().filter((it) => it.sk === 'ENTITLEMENT');
  assert.equal(entitlementItems.length, 1);
  assert.equal(entitlementItems[0].updatedAt, NOW);
  assert.equal(repo.entries().filter((it) => String(it.pk).startsWith(APPLE_TXN_CLAIM_PREFIX)).length, 1);
});

// ---------------------------------------------------------------------------
// App Store Server API 오류 · sandbox 폴백 · 토큰 재사용
// ---------------------------------------------------------------------------
test('App Store API 오류 매핑: 404(양쪽)→422 TRANSACTION_NOT_FOUND · 400/401/500/네트워크→502 APPLE_API_ERROR', async () => {
  const notFound = setup({ appleFetch: makeAppleFetch(() => ({ status: 404, body: {} })) });
  const r404 = await notFound.handler(iosRequest());
  assert.equal(r404.statusCode, 422);
  assert.equal(parse(r404).code, 'TRANSACTION_NOT_FOUND');
  // production 404 → sandbox 확인까지 2회
  assert.equal(notFound.fetchCalls.length, 2);
  assert.ok(notFound.fetchCalls[1].url.startsWith(APPLE_SERVER_API_BASE_SANDBOX));
  assert.equal(notFound.repo.entries().length, 0);

  for (const status of [400, 401, 500, 503]) {
    const ctx = setup({ appleFetch: makeAppleFetch(() => ({ status, body: {} })) });
    const res = await ctx.handler(iosRequest());
    assert.equal(res.statusCode, 502, String(status));
    assert.equal(parse(res).code, 'APPLE_API_ERROR');
    assert.equal(ctx.repo.entries().length, 0);
    assert.equal(ctx.fetchCalls.length, 1, 'non-404 errors do not fall back to sandbox');
  }

  const repo = createMemoryRepo();
  const handler = createHandler({
    repo,
    now: () => NOW,
    stage: 'test',
    entitlementConfig: ENTITLEMENT_CONFIG,
    playBillingConfig: playBillingConfigFromEnv({}),
    appleBillingConfig: CONFIG,
    appleBillingVerifier: createAppleVerifier({
      config: CONFIG,
      fetchImpl: async () => {
        throw new Error(`network down ${TXN_ID}`);
      },
      now: () => NOW,
      trustedRootsDer: [TEST_ROOT_DER],
    }),
  });
  const netRes = await handler(iosRequest());
  assert.equal(netRes.statusCode, 502);
  assert.equal(parse(netRes).code, 'APPLE_API_ERROR');
  assert.equal(repo.entries().length, 0);

  // 200 이지만 signedTransactionInfo 가 없거나 서명이 깨진 경우 → 422 TRANSACTION_INVALID
  const emptyBody = setup({ appleFetch: makeAppleFetch(() => ({ status: 200, body: {} })) });
  const rEmpty = await emptyBody.handler(iosRequest());
  assert.equal(rEmpty.statusCode, 422);
  assert.equal(parse(rEmpty).code, 'TRANSACTION_INVALID');

  const brokenJws = makeSignedTransactionInfo();
  const [h, , s] = brokenJws.split('.');
  const tampered = `${h}.${b64url(JSON.stringify({ transactionId: TXN_ID, originalTransactionId: ORIGINAL_TXN_ID, bundleId: BUNDLE_ID, productId: PRODUCT_ID }))}.${s}`;
  const tamperedCtx = setup({ appleFetch: makeAppleFetch(() => ({ status: 200, body: { signedTransactionInfo: tampered } })) });
  const rTampered = await tamperedCtx.handler(iosRequest());
  assert.equal(rTampered.statusCode, 422);
  assert.equal(parse(rTampered).code, 'TRANSACTION_INVALID');
  assert.equal(tamperedCtx.repo.entries().length, 0);
});

test('production 조회가 404 면 sandbox 호스트를 한 번 더 확인해 Sandbox 거래도 검증한다', async () => {
  const sandboxJws = makeSignedTransactionInfo({ environment: 'Sandbox' });
  const { handler, fetchCalls } = setup({
    appleFetch: makeAppleFetch((url) =>
      url.startsWith(APPLE_SERVER_API_BASE_PRODUCTION)
        ? { status: 404, body: {} }
        : { status: 200, body: { signedTransactionInfo: sandboxJws } },
    ),
  });
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).entitlement.tier, 'pro_lifetime');
  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[0].url, `${APPLE_SERVER_API_BASE_PRODUCTION}/inApps/v1/transactions/${TXN_ID}`);
  assert.equal(fetchCalls[1].url, `${APPLE_SERVER_API_BASE_SANDBOX}/inApps/v1/transactions/${TXN_ID}`);
});

test('AppleBillingEnv=sandbox 설정은 sandbox 호스트만 호출한다', async () => {
  const config = appleBillingConfigFromEnv({ ...APPLE_ENV, APPLE_BILLING_ENV: 'sandbox' });
  const sandboxJws = makeSignedTransactionInfo({ environment: 'Sandbox' });
  const { handler, fetchCalls } = setup({
    config,
    appleFetch: makeAppleFetch(() => ({ status: 200, body: { signedTransactionInfo: sandboxJws } })),
  });
  const res = await handler(iosRequest());
  assert.equal(res.statusCode, 200);
  assert.equal(fetchCalls.length, 1);
  assert.ok(fetchCalls[0].url.startsWith(APPLE_SERVER_API_BASE_SANDBOX));
});

test('App Store Server API JWT 는 캐시되어 두 번째 거래 조회에도 같은 토큰을 쓴다', async () => {
  const { handler, fetchCalls } = setup();
  const first = await handler(iosRequest());
  assert.equal(first.statusCode, 200);
  const second = await handler(iosRequest());
  assert.equal(second.statusCode, 200);
  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[0].headers.Authorization, fetchCalls[1].headers.Authorization);
});

// ---------------------------------------------------------------------------
// 검증기 직접 호출
// ---------------------------------------------------------------------------
test('verifyApplePurchase — verifier 주입 · 미설정 config · verifier.isConfigured=false 는 503', async () => {
  const repo = createMemoryRepo();
  let calls = 0;
  const verifier = {
    isConfigured: true,
    async getVerifiedTransaction() {
      calls += 1;
      return {
        ok: true,
        payload: {
          transactionId: TXN_ID,
          originalTransactionId: ORIGINAL_TXN_ID,
          bundleId: BUNDLE_ID,
          productId: PRODUCT_ID,
          environment: 'Production',
        },
      };
    },
  };
  const ok = await verifyApplePurchase(
    repo,
    SUB_A,
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID },
    { config: CONFIG, entitlementConfig: ENTITLEMENT_CONFIG, verifier, now: NOW },
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.body.entitlement.tier, 'pro_lifetime');
  assert.equal(calls, 1);

  const mismatch = await verifyApplePurchase(
    repo,
    SUB_A,
    { platform: 'ios', productId: 'nope', transactionId: TXN_ID },
    { config: CONFIG, entitlementConfig: ENTITLEMENT_CONFIG, verifier, now: NOW },
  );
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.code, 'PRODUCT_MISMATCH');
  assert.equal(calls, 1);

  const unconfigured = await verifyApplePurchase(
    repo,
    SUB_A,
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID },
    { config: appleBillingConfigFromEnv({}), entitlementConfig: ENTITLEMENT_CONFIG, verifier, now: NOW },
  );
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.body.code, 'BILLING_NOT_CONFIGURED');

  const notConfiguredVerifier = await verifyApplePurchase(
    repo,
    SUB_A,
    { platform: 'ios', productId: PRODUCT_ID, transactionId: TXN_ID },
    {
      config: CONFIG,
      entitlementConfig: ENTITLEMENT_CONFIG,
      verifier: { isConfigured: false, async getVerifiedTransaction() { throw new Error('must not be called'); } },
      now: NOW,
    },
  );
  assert.equal(notConfiguredVerifier.status, 503);
  assert.equal(notConfiguredVerifier.body.code, 'BILLING_NOT_CONFIGURED');
});

test('알 수 없는 platform 은 Google Play 경로가 400 INVALID_BODY 로 거절한다', async () => {
  const { handler, fetchCalls } = setup();
  const res = await handler(
    makeEvent({
      method: 'POST',
      path: '/entitlement/purchase-verify',
      sub: SUB_A,
      body: { platform: 'windows', productId: PRODUCT_ID, purchaseToken: 'tok' },
    }),
  );
  assert.equal(res.statusCode, 400);
  assert.equal(parse(res).code, 'INVALID_BODY');
  assert.equal(fetchCalls.length, 0);
});
