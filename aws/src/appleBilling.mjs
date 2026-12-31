/**
 * Apple App Store Billing — 1회 결제(₩4,900 평생 소장 · 비소모성 pro_lifetime) 거래 서버 검증.
 *
 * POST /entitlement/purchase-verify
 *   요청: { platform: 'ios', productId, transactionId, signedTransactionInfo? }
 *   응답: 200 { ok: true, entitlement, verification: { platform: 'ios', productId } }
 *   오류: { error: <CODE>, code: <CODE>, message: <한국어 안내> }
 *
 * 원칙
 *   - App Store Server API 설정(AppleBillingEnabled + Issuer ID + Key ID + 개인키 .p8)이 비어 있으면
 *     503 BILLING_NOT_CONFIGURED — 어떤 경우에도 자동 승인하지 않는다.
 *   - App Store Server API(Get Transaction Info)를 의존성 없는 ES256 JWT(node:crypto + fetch)로 조회한 뒤,
 *     Apple 이 서명한 signedTransactionInfo JWS 를 검증한다.
 *       · JWS 서명 = x5c 첫 인증서(leaf)의 ES256 공개키로 검증
 *       · x5c 체인 = leaf → 상위 인증서 → Apple Root CA - G3(핀 고정)까지 서명 검증
 *       · payload.bundleId === AppleBundleId · payload.productId === AppleProductId(pro_lifetime)
 *       · payload.revocationDate 없음(환불·취소 아님) · payload.transactionId === 요청 transactionId
 *   - 클라이언트가 보낸 signedTransactionInfo 는 신뢰하지 않는다. transactionId 가 비어 있을 때
 *     transactionId 힌트를 꺼내는 용도로만 읽고, 진위는 항상 App Store Server API 응답 JWS 로 확인한다.
 *   - 재사용 차단: SHA-256(originalTransactionId) 해시로 DynamoDB 조건부 선점 항목
 *     (pk = APPLE_TXN#<hash>, sk = PURCHASE)을 만든다.
 *       · 같은 userId(sub)의 재시도는 멱등 성공(200)
 *       · 다른 계정이 같은 거래를 쓰면 409 PURCHASE_ALREADY_USED (등급을 주지 않는다)
 *   - 저장·로깅하는 것은 해시와 상태 코드뿐 — 원본 transactionId · JWS · 개인키는 남기지 않는다.
 */

import { createHash, sign as cryptoSign, verify as cryptoVerify, X509Certificate } from 'node:crypto';
import { isConditionalCheckFailed } from './db.mjs';
import { entitlementConfigFromEnv, getEntitlement, grantEntitlement } from './entitlement.mjs';

/** app.json expo.ios.bundleIdentifier */
export const APPLE_BUNDLE_ID_DEFAULT = 'com.eunseon.boxingvr';
/** App Store Connect 비소모성 평생 소장 상품 ID */
export const APPLE_PRODUCT_ID_DEFAULT = 'pro_lifetime';
export const APPLE_API_AUDIENCE = 'appstoreconnect-v1';
export const APPLE_SERVER_API_BASE_PRODUCTION = 'https://api.storekit.itunes.apple.com';
export const APPLE_SERVER_API_BASE_SANDBOX = 'https://api.storekit-sandbox.itunes.apple.com';
export const APPLE_BILLING_ENVIRONMENTS = ['production', 'sandbox'];
export const APPLE_JWT_TTL_SEC = 1800;

/** DynamoDB 재사용 차단(선점) 항목 키 — 거래 ID 원문이 아니라 SHA-256 해시만 쓴다 */
export const APPLE_TXN_CLAIM_PREFIX = 'APPLE_TXN#';
export const APPLE_TXN_CLAIM_SK = 'PURCHASE';

export const MAX_PRODUCT_ID_LENGTH = 200;
export const MAX_TRANSACTION_ID_LENGTH = 32;
export const MAX_JWS_LENGTH = 20_000;

/** Apple API 호출이 Lambda Timeout(29s) 안에서 끝나도록 두는 상한 */
export const APPLE_BILLING_HTTP_TIMEOUT_MS = 10_000;

/**
 * Apple Root CA - G3 (https://www.apple.com/certificateauthority/AppleRootCA-G3.cer · DER 583 bytes).
 * StoreKit 2 / App Store Server API 의 signedTransactionInfo JWS x5c 체인이 이 루트로 끝나야 한다.
 */
export const APPLE_ROOT_CA_G3_DER_BASE64 =
  'MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==';
export const APPLE_ROOT_CA_G3_DER = Buffer.from(APPLE_ROOT_CA_G3_DER_BASE64, 'base64');
export const APPLE_ROOT_CA_G3_SHA256 =
  '63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79';

export const APPLE_BILLING_ERROR_MESSAGES = {
  INVALID_BODY: '결제 요청 형식이 올바르지 않습니다.',
  PRODUCT_MISMATCH: '이 상품은 평생 소장 상품이 아닙니다.',
  PURCHASE_ALREADY_USED: '이미 다른 계정에 등록된 결제입니다.',
  BILLING_NOT_CONFIGURED: '스토어 결제 검증이 아직 설정되지 않았습니다.',
  TRANSACTION_NOT_FOUND: 'App Store에서 결제 내역을 찾을 수 없습니다.',
  TRANSACTION_INVALID: '유효하지 않은 App Store 거래입니다.',
  TRANSACTION_REVOKED: '환불되었거나 취소된 결제입니다.',
  APPLE_API_ERROR: 'App Store 결제 확인 중 문제가 발생했습니다.',
};

const JWS_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const APP_TRANSACTION_ID_PATTERN = /^[0-9]{1,32}$/;
const PRODUCT_ID_PATTERN = /^[A-Za-z0-9_.-]{1,200}$/;
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function trimString(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function base64UrlFromBuffer(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlJson(value) {
  return base64UrlFromBuffer(Buffer.from(JSON.stringify(value), 'utf8'));
}

function decodeBase64UrlJson(part) {
  if (typeof part !== 'string' || !/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 환경변수에서 Apple App Store Billing 설정을 읽는다.
 *   APPLE_BILLING_ENABLED  ('true' 일 때만 활성 — 기본 false)
 *   APPLE_BILLING_ENV      ('production' | 'sandbox' — 기본 production)
 *   APPLE_BUNDLE_ID        (기본 com.eunseon.boxingvr — app.json expo.ios.bundleIdentifier)
 *   APPLE_PRODUCT_ID       (기본 pro_lifetime)
 *   APPLE_APP_ID           (선택 — App Store Connect 앱 Apple ID, 비어 있으면 검사하지 않음)
 *   APPLE_ISSUER_ID        (App Store Connect API Issuer ID)
 *   APPLE_KEY_ID           (App Store Connect API Key ID)
 *   APPLE_PRIVATE_KEY_PEM  (App Store Connect API 개인키 .p8 — 비어 있으면 미설정 · 503)
 */
export function appleBillingConfigFromEnv(env = process.env) {
  const enabledRaw = trimString(env?.APPLE_BILLING_ENABLED).toLowerCase();
  const enabled = enabledRaw === 'true' || enabledRaw === '1' || enabledRaw === 'yes' || enabledRaw === 'on';

  const bundleIdRaw = trimString(env?.APPLE_BUNDLE_ID);
  const bundleId = BUNDLE_ID_PATTERN.test(bundleIdRaw) ? bundleIdRaw : APPLE_BUNDLE_ID_DEFAULT;

  const productIdRaw = trimString(env?.APPLE_PRODUCT_ID);
  const productId = PRODUCT_ID_PATTERN.test(productIdRaw) ? productIdRaw : APPLE_PRODUCT_ID_DEFAULT;

  const appIdRaw = trimString(env?.APPLE_APP_ID);
  const appId = /^[0-9]{1,20}$/.test(appIdRaw) ? appIdRaw : '';

  const envRaw = trimString(env?.APPLE_BILLING_ENV).toLowerCase();
  const environment = APPLE_BILLING_ENVIRONMENTS.includes(envRaw) ? envRaw : 'production';

  const issuerId = trimString(env?.APPLE_ISSUER_ID);
  const keyId = trimString(env?.APPLE_KEY_ID);
  let privateKeyPem = typeof env?.APPLE_PRIVATE_KEY_PEM === 'string' ? env.APPLE_PRIVATE_KEY_PEM : '';
  // Lambda 환경변수로 옮길 때 개행이 \n 리터럴로 들어온 경우를 보정한다
  if (privateKeyPem.includes('\\n')) privateKeyPem = privateKeyPem.replace(/\\n/g, '\n');
  privateKeyPem = privateKeyPem.trim();
  const keyValid =
    privateKeyPem.includes('BEGIN PRIVATE KEY') || privateKeyPem.includes('BEGIN EC PRIVATE KEY');

  const configured = Boolean(enabled && issuerId && keyId && keyValid && bundleId && productId);
  return {
    enabled,
    environment,
    bundleId,
    productId,
    appId,
    issuerId,
    keyId,
    privateKeyPem,
    configured,
  };
}

/**
 * App Store Server API 인증 JWT (ES256 · P-256) — 의존성 없이 node:crypto 로만 서명한다.
 *   header { alg: 'ES256', kid: keyId, typ: 'JWT' }
 *   claim  { iss: issuerId, iat, exp: iat + ttlSec, aud: 'appstoreconnect-v1', bid: bundleId }
 */
export function buildAppStoreServerJwt({
  issuerId,
  keyId,
  privateKeyPem,
  bundleId = APPLE_BUNDLE_ID_DEFAULT,
  nowMs = Date.now(),
  ttlSec = APPLE_JWT_TTL_SEC,
  audience = APPLE_API_AUDIENCE,
} = {}) {
  if (typeof issuerId !== 'string' || !issuerId) throw new Error('issuerId is required');
  if (typeof keyId !== 'string' || !keyId) throw new Error('keyId is required');
  if (typeof privateKeyPem !== 'string' || !privateKeyPem) throw new Error('privateKeyPem is required');
  const iat = Math.floor(nowMs / 1000);
  const header = base64UrlJson({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const claims = base64UrlJson({ iss: issuerId, iat, exp: iat + ttlSec, aud: audience, bid: bundleId });
  const signingInput = `${header}.${claims}`;
  const signature = cryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privateKeyPem,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${base64UrlFromBuffer(signature)}`;
}

/** 원본 거래 ID 대신 저장·조회 키로 쓰는 SHA-256 해시 (hex) */
export function hashOriginalTransactionId(originalTransactionId) {
  return createHash('sha256').update(String(originalTransactionId), 'utf8').digest('hex');
}

/**
 * JWS(header.payload.signature) 를 디코드한다 — 서명 검증은 하지 않는다.
 * @returns {{ header: object, payload: object, signature: Buffer, signingInput: string } | null}
 */
export function decodeJws(jws) {
  if (typeof jws !== 'string' || jws.length === 0 || jws.length > MAX_JWS_LENGTH) return null;
  if (!JWS_PATTERN.test(jws)) return null;
  const [h, p, s] = jws.split('.');
  const header = decodeBase64UrlJson(h);
  const payload = decodeBase64UrlJson(p);
  if (!header || !payload) return null;
  let signature;
  try {
    signature = Buffer.from(s, 'base64url');
  } catch {
    return null;
  }
  if (!signature || signature.length === 0) return null;
  return { header, payload, signature, signingInput: `${h}.${p}` };
}

function certIssuedBy(child, issuer) {
  try {
    return child.checkIssued(issuer) === true && child.verify(issuer.publicKey) === true;
  } catch {
    return false;
  }
}

/**
 * x5c 인증서 체인이 신뢰 루트(기본 Apple Root CA - G3)로 끝나는지 검증한다.
 *   certs[0] = leaf · certs[i] 는 certs[i-1] 의 발급자 · 마지막 인증서는 신뢰 루트 자체이거나 루트가 발급자여야 한다.
 */
export function verifyCertificateChain(certs, trustedRootsDer = [APPLE_ROOT_CA_G3_DER]) {
  if (!Array.isArray(certs) || certs.length === 0) return false;
  let roots;
  try {
    roots = trustedRootsDer.map((der) => new X509Certificate(der));
  } catch {
    return false;
  }
  if (roots.length === 0) return false;

  let current = certs[0];
  for (let i = 1; i < certs.length; i += 1) {
    const parent = certs[i];
    if (!certIssuedBy(current, parent)) return false;
    current = parent;
  }
  let anchored = false;
  for (const root of roots) {
    try {
      if (current.raw.equals(root.raw)) {
        anchored = true;
        break;
      }
    } catch {
      /* noop */
    }
    if (certIssuedBy(current, root)) {
      anchored = true;
      break;
    }
  }
  if (!anchored) return false;

  // leaf 를 제외한 상위 인증서는 CA 여야 한다
  try {
    for (let i = 1; i < certs.length; i += 1) {
      if (certs[i].ca !== true) return false;
    }
    if (certs[0].ca === true) return false;
  } catch {
    return false;
  }
  return true;
}

/**
 * Apple 이 서명한 signedTransactionInfo JWS 검증 — 서명(ES256) + x5c 체인(Apple Root CA - G3).
 * @returns {{ ok: true, payload: object } | { ok: false, code: 'TRANSACTION_INVALID' }}
 */
export function verifyTransactionJws(jws, options = {}) {
  const trustedRootsDer = Array.isArray(options.trustedRootsDer) && options.trustedRootsDer.length > 0
    ? options.trustedRootsDer
    : [APPLE_ROOT_CA_G3_DER];
  const decoded = decodeJws(jws);
  if (!decoded) return { ok: false, code: 'TRANSACTION_INVALID' };
  const { header, payload, signature, signingInput } = decoded;
  if (header.alg !== 'ES256') return { ok: false, code: 'TRANSACTION_INVALID' };
  const x5c = Array.isArray(header.x5c) ? header.x5c : [];
  if (x5c.length === 0 || x5c.length > 5) return { ok: false, code: 'TRANSACTION_INVALID' };
  if (x5c.some((c) => typeof c !== 'string' || c.length === 0 || c.length > 8192)) {
    return { ok: false, code: 'TRANSACTION_INVALID' };
  }

  let certs;
  try {
    certs = x5c.map((b64) => new X509Certificate(Buffer.from(b64, 'base64')));
  } catch {
    return { ok: false, code: 'TRANSACTION_INVALID' };
  }

  let signatureValid = false;
  try {
    signatureValid = cryptoVerify(
      'sha256',
      Buffer.from(signingInput, 'utf8'),
      { key: certs[0].publicKey, dsaEncoding: 'ieee-p1363' },
      signature,
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) return { ok: false, code: 'TRANSACTION_INVALID' };

  if (!verifyCertificateChain(certs, trustedRootsDer)) return { ok: false, code: 'TRANSACTION_INVALID' };

  return { ok: true, payload };
}

function fail(status, code) {
  return {
    status,
    body: {
      error: code,
      code,
      message: APPLE_BILLING_ERROR_MESSAGES[code] ?? APPLE_BILLING_ERROR_MESSAGES.APPLE_API_ERROR,
    },
  };
}

/**
 * 요청 본문 검증 — { platform: 'ios', productId, transactionId, signedTransactionInfo? } 만 허용한다.
 * transactionId 가 비어 있으면 signedTransactionInfo(JWS) payload 에서 힌트만 꺼낸다(신뢰하지 않음).
 * @returns {{ ok: true, value: { platform: 'ios', productId: string, transactionId: string, signedTransactionInfo: string | null } } | { ok: false, status: number, code: string }}
 */
export function validateApplePurchaseRequestBody(body, config) {
  if (!isObj(body) || body.platform !== 'ios') return { ok: false, status: 400, code: 'INVALID_BODY' };
  const productId = trimString(body.productId);
  if (!productId || productId.length > MAX_PRODUCT_ID_LENGTH || !PRODUCT_ID_PATTERN.test(productId)) {
    return { ok: false, status: 400, code: 'INVALID_BODY' };
  }

  let transactionId = trimString(body.transactionId);
  if (transactionId && (transactionId.length > MAX_TRANSACTION_ID_LENGTH || !APP_TRANSACTION_ID_PATTERN.test(transactionId))) {
    return { ok: false, status: 400, code: 'INVALID_BODY' };
  }

  let signedTransactionInfo = null;
  const rawJws = body.signedTransactionInfo;
  if (rawJws !== undefined && rawJws !== null && rawJws !== '') {
    if (typeof rawJws !== 'string') return { ok: false, status: 400, code: 'INVALID_BODY' };
    const jws = rawJws.trim();
    if (jws.length > MAX_JWS_LENGTH || !JWS_PATTERN.test(jws)) {
      return { ok: false, status: 400, code: 'INVALID_BODY' };
    }
    signedTransactionInfo = jws;
  }

  if (!transactionId && signedTransactionInfo) {
    const decoded = decodeJws(signedTransactionInfo);
    const hint = decoded?.payload?.transactionId;
    if (typeof hint === 'string' || typeof hint === 'number') transactionId = String(hint).trim();
  }
  if (!transactionId || transactionId.length > MAX_TRANSACTION_ID_LENGTH || !APP_TRANSACTION_ID_PATTERN.test(transactionId)) {
    return { ok: false, status: 400, code: 'INVALID_BODY' };
  }

  if (!config || productId !== config.productId) return { ok: false, status: 400, code: 'PRODUCT_MISMATCH' };
  return { ok: true, value: { platform: 'ios', productId, transactionId, signedTransactionInfo } };
}

/**
 * App Store Server API 검증기.
 * ES256 JWT(캐시) → GET /inApps/v1/transactions/{transactionId} → signedTransactionInfo JWS 검증.
 * 서버 검증 로직은 이 검증기를 주입해 단위 테스트한다(fetchImpl mock · trustedRootsDer 주입).
 */
export function createAppleVerifier({
  config,
  fetchImpl,
  now = () => Date.now(),
  trustedRootsDer,
  serverApiBases,
} = {}) {
  const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : (input, init) => fetch(input, init);
  /** @type {{ accessToken: string, expiresAtMs: number } | null} */
  let cachedToken = null;
  const isConfigured = Boolean(config?.configured);

  async function getAccessToken() {
    if (!isConfigured) return { ok: false, code: 'BILLING_NOT_CONFIGURED' };
    const nowMs = now();
    if (cachedToken && cachedToken.expiresAtMs - 60_000 > nowMs) {
      return { ok: true, token: cachedToken.accessToken };
    }
    let jwt;
    try {
      jwt = buildAppStoreServerJwt({
        issuerId: config.issuerId,
        keyId: config.keyId,
        privateKeyPem: config.privateKeyPem,
        bundleId: config.bundleId,
        nowMs,
      });
    } catch (err) {
      console.error('[appleBilling] server api jwt sign failed', { name: err?.name ?? 'Error' });
      return { ok: false, code: 'APPLE_API_ERROR' };
    }
    cachedToken = { accessToken: jwt, expiresAtMs: nowMs + APPLE_JWT_TTL_SEC * 1000 };
    return { ok: true, token: jwt };
  }

  async function fetchTransactionInfo(transactionId, base) {
    const auth = await getAccessToken();
    if (!auth.ok) return auth;
    const url = `${base}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`;
    let res;
    try {
      res = await fetchFn(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${auth.token}` },
        signal: AbortSignal.timeout(APPLE_BILLING_HTTP_TIMEOUT_MS),
      });
    } catch (err) {
      console.error('[appleBilling] transaction lookup failed', { name: err?.name ?? 'Error' });
      return { ok: false, code: 'APPLE_API_ERROR' };
    }
    const status = typeof res?.status === 'number' ? res.status : 0;
    if (status === 404) return { ok: false, code: 'TRANSACTION_NOT_FOUND' };
    if (status === 400 || status === 401) {
      cachedToken = null;
      console.error('[appleBilling] transaction lookup rejected', { httpStatusCode: status });
      return { ok: false, code: 'APPLE_API_ERROR' };
    }
    if (!(res?.ok === true || (status >= 200 && status < 300))) {
      console.error('[appleBilling] transaction http error', { httpStatusCode: status });
      return { ok: false, code: 'APPLE_API_ERROR' };
    }
    let data;
    try {
      data = await res.json();
    } catch {
      return { ok: false, code: 'APPLE_API_ERROR' };
    }
    const signedTransactionInfo = typeof data?.signedTransactionInfo === 'string' ? data.signedTransactionInfo : '';
    if (!signedTransactionInfo) return { ok: false, code: 'TRANSACTION_INVALID' };
    return { ok: true, signedTransactionInfo };
  }

  /**
   * Get Transaction Info — production 설정이면 404 일 때 sandbox 도 한 번 확인한다.
   * @returns {{ ok: true, signedTransactionInfo: string } | { ok: false, code: string }}
   */
  async function getTransactionInfo(transactionId) {
    if (!isConfigured) return { ok: false, code: 'BILLING_NOT_CONFIGURED' };
    const bases =
      Array.isArray(serverApiBases) && serverApiBases.length > 0
        ? serverApiBases
        : config.environment === 'sandbox'
          ? [APPLE_SERVER_API_BASE_SANDBOX]
          : [APPLE_SERVER_API_BASE_PRODUCTION, APPLE_SERVER_API_BASE_SANDBOX];
    let last = { ok: false, code: 'TRANSACTION_NOT_FOUND' };
    for (let i = 0; i < bases.length; i += 1) {
      last = await fetchTransactionInfo(transactionId, bases[i]);
      if (last.ok) return last;
      if (last.code !== 'TRANSACTION_NOT_FOUND' || i === bases.length - 1) return last;
    }
    return last;
  }

  /**
   * App Store Server API 응답의 signedTransactionInfo JWS 를 검증해 payload 를 돌려준다.
   * @returns {{ ok: true, payload: object } | { ok: false, code: string }}
   */
  async function getVerifiedTransaction(transactionId) {
    const looked = await getTransactionInfo(transactionId);
    if (!looked.ok) return looked;
    const verified = verifyTransactionJws(
      looked.signedTransactionInfo,
      trustedRootsDer ? { trustedRootsDer } : {},
    );
    if (!verified.ok) return { ok: false, code: verified.code };
    return { ok: true, payload: verified.payload };
  }

  return { isConfigured, getAccessToken, getTransactionInfo, getVerifiedTransaction };
}

/**
 * POST /entitlement/purchase-verify — platform 'ios' 처리.
 * @param {object} repo DynamoDB repo (get · put · putIfNewer)
 * @param {string} sub JWT sub — 구매 귀속 계정
 * @param {unknown} body { platform: 'ios', productId, transactionId, signedTransactionInfo? }
 * @param {{ config?: object, entitlementConfig?: object, verifier?: object, fetchImpl?: typeof fetch, now?: number }} deps
 */
export async function verifyApplePurchase(repo, sub, body, deps = {}) {
  const config = deps.config ?? appleBillingConfigFromEnv();
  const entitlementConfig = deps.entitlementConfig ?? entitlementConfigFromEnv();
  const nowMs = typeof deps.now === 'number' ? deps.now : Date.now();

  // 1) 본문 형식 검증 (플랫폼·상품 ID·거래 ID·JWS 형식)
  const parsed = validateApplePurchaseRequestBody(body, config);
  if (!parsed.ok) {
    if (parsed.code !== 'PRODUCT_MISMATCH') return fail(parsed.status, parsed.code);
  }

  // 2) 설정 확인 — 비어 있으면 절대 승인하지 않는다
  if (!config.configured) return fail(503, 'BILLING_NOT_CONFIGURED');
  if (!parsed.ok) return fail(parsed.status, parsed.code);
  const { productId, transactionId } = parsed.value;

  const verifier = deps.verifier ?? createAppleVerifier({ config, fetchImpl: deps.fetchImpl, now: () => nowMs });
  if (verifier.isConfigured === false) return fail(503, 'BILLING_NOT_CONFIGURED');

  // 3) App Store Server API 조회 + signedTransactionInfo JWS 서명·체인 검증
  const lookedUp = await verifier.getVerifiedTransaction(transactionId);
  if (!lookedUp.ok) {
    const code = lookedUp.code ?? 'APPLE_API_ERROR';
    const status =
      code === 'TRANSACTION_NOT_FOUND' || code === 'TRANSACTION_INVALID' || code === 'TRANSACTION_REVOKED'
        ? 422
        : code === 'BILLING_NOT_CONFIGURED'
          ? 503
          : 502;
    console.error('[appleBilling] purchase verify failed', { httpStatusCode: status, code });
    return fail(status, code);
  }
  const payload = lookedUp.payload;
  if (!isObj(payload)) return fail(422, 'TRANSACTION_INVALID');

  // 4) 거래 payload 검증 — transactionId · bundleId · productId(pro_lifetime) · 환불/취소 아님
  const payloadTxnId =
    typeof payload.transactionId === 'string'
      ? payload.transactionId
      : typeof payload.transactionId === 'number'
        ? String(payload.transactionId)
        : '';
  if (!payloadTxnId || payloadTxnId !== transactionId) {
    console.error('[appleBilling] purchase verify failed', { httpStatusCode: 422, code: 'TRANSACTION_INVALID' });
    return fail(422, 'TRANSACTION_INVALID');
  }
  if (payload.bundleId !== config.bundleId) {
    console.error('[appleBilling] purchase verify failed', { httpStatusCode: 422, code: 'TRANSACTION_INVALID' });
    return fail(422, 'TRANSACTION_INVALID');
  }
  if (payload.productId !== productId) {
    return fail(422, 'PRODUCT_MISMATCH');
  }
  const revocationDate = payload.revocationDate;
  const revoked =
    revocationDate !== undefined &&
    revocationDate !== null &&
    (typeof revocationDate === 'number' ? revocationDate > 0 : Boolean(revocationDate));
  if (revoked) {
    console.error('[appleBilling] purchase verify failed', { httpStatusCode: 422, code: 'TRANSACTION_REVOKED' });
    return fail(422, 'TRANSACTION_REVOKED');
  }
  const environment = typeof payload.environment === 'string' ? payload.environment : '';
  if (environment && environment !== 'Production' && environment !== 'Sandbox') {
    return fail(422, 'TRANSACTION_INVALID');
  }
  if (config.appId && payload.appAppleId !== undefined && payload.appAppleId !== null) {
    if (String(payload.appAppleId) !== config.appId) return fail(422, 'TRANSACTION_INVALID');
  }
  const originalTransactionId =
    typeof payload.originalTransactionId === 'string'
      ? payload.originalTransactionId
      : typeof payload.originalTransactionId === 'number'
        ? String(payload.originalTransactionId)
        : '';
  if (!originalTransactionId) return fail(422, 'TRANSACTION_INVALID');

  // 5) 재사용 차단 — SHA-256(originalTransactionId) 조건부 선점. 같은 sub 재시도는 멱등 성공.
  const txnHash = hashOriginalTransactionId(originalTransactionId);
  const claimPk = `${APPLE_TXN_CLAIM_PREFIX}${txnHash}`;
  try {
    await repo.put({
      pk: claimPk,
      sk: APPLE_TXN_CLAIM_SK,
      type: 'apple_purchase_claim',
      sub,
      productId,
      createdAt: nowMs,
    });
  } catch (err) {
    if (!isConditionalCheckFailed(err)) throw err;
    const existing = await repo.get(claimPk, APPLE_TXN_CLAIM_SK);
    if (!isObj(existing) || existing.sub !== sub) {
      console.error('[appleBilling] purchase verify failed', { httpStatusCode: 409, code: 'PURCHASE_ALREADY_USED' });
      return fail(409, 'PURCHASE_ALREADY_USED');
    }
    // 같은 사용자의 재시도(네트워크 재전송·구매 복원 등) → 멱등하게 현재 등급을 돌려준다
  }

  // 6) pro_lifetime 부여 — 이미 평생 소장이면 등급·시각을 그대로 둔다
  const verification = { platform: 'ios', productId };
  const current = await getEntitlement(repo, sub, { config: entitlementConfig });
  if (current.tier === 'pro_lifetime') {
    return { status: 200, body: { ok: true, entitlement: current, verification } };
  }
  const entitlement = await grantEntitlement(repo, sub, {
    tier: 'pro_lifetime',
    source: 'purchase',
    verifiedAt: nowMs,
    config: entitlementConfig,
  });
  return { status: 200, body: { ok: true, entitlement, verification } };
}
