/**
 * Google Play Billing — 1회 결제(₩4,900 평생 소장) 구매 토큰 서버 검증.
 *
 * POST /entitlement/purchase-verify
 *   요청: { platform: 'android', productId, purchaseToken }
 *   응답: 200 { ok: true, entitlement, verification: { platform, productId } }
 *   오류: { error: <CODE>, code: <CODE>, message: <한국어 안내> }
 *
 * 원칙
 *   - 서비스 계정(Google Cloud JSON) 설정이 비어 있으면 503 BILLING_NOT_CONFIGURED — 어떤 경우에도 자동 승인하지 않는다.
 *   - Google Play Android Developer API 로 구매 토큰을 직접 확인한 뒤 purchaseState === 0(구매 완료)일 때만 지급한다.
 *   - 서비스 계정 토큰 교환은 의존성 없는 RS256 JWT(node:crypto + fetch)로만 처리한다(googleapis 패키지 없음).
 *   - 재사용 차단: SHA-256(purchaseToken) 해시로 DynamoDB 조건부 선점 항목(pk = PLAY_TOKEN#<hash>, sk = PURCHASE)을 만든다.
 *     · 같은 userId(sub)의 재시도는 멱등 성공(200)
 *     · 다른 계정이 같은 토큰을 쓰면 409 PURCHASE_ALREADY_USED (등급을 주지 않는다)
 *   - 저장·로깅하는 것은 해시와 상태 코드뿐 — 원본 purchaseToken · 서비스 계정 JSON · 개인키는 남기지 않는다.
 */

import { createHash, createSign } from 'node:crypto';
import { isConditionalCheckFailed } from './db.mjs';
import { entitlementConfigFromEnv, getEntitlement, grantEntitlement } from './entitlement.mjs';

export const PLAY_BILLING_PACKAGE_DEFAULT = 'com.eunseon.boxingvr';
export const PLAY_BILLING_PRODUCT_ID_DEFAULT = 'onetwotrainer_pro_lifetime';
export const PLAY_BILLING_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
export const GOOGLE_TOKEN_URI_DEFAULT = 'https://oauth2.googleapis.com/token';
export const PLAY_API_BASE_DEFAULT = 'https://androidpublisher.googleapis.com/androidpublisher/v3';

/** Google Play ProductPurchase.purchaseState — 0 구매 완료 · 1 취소 · 2 승인 대기 */
export const PLAY_PURCHASE_STATE = { PURCHASED: 0, CANCELED: 1, PENDING: 2 };

/** DynamoDB 재사용 차단(선점) 항목 키 — 토큰 원문이 아니라 SHA-256 해시만 쓴다 */
export const PLAY_TOKEN_CLAIM_PREFIX = 'PLAY_TOKEN#';
export const PLAY_TOKEN_CLAIM_SK = 'PURCHASE';

export const MAX_PURCHASE_TOKEN_LENGTH = 4096;
export const MAX_PRODUCT_ID_LENGTH = 200;

/** Google API 호출이 Lambda Timeout(29s) 안에서 끝나도록 두는 상한 */
export const PLAY_BILLING_HTTP_TIMEOUT_MS = 10_000;

export const PLAY_BILLING_ERROR_MESSAGES = {
  INVALID_BODY: '결제 요청 형식이 올바르지 않습니다.',
  PRODUCT_MISMATCH: '이 상품은 평생 소장 상품이 아닙니다.',
  PURCHASE_CANCELED: '취소된 결제입니다.',
  PURCHASE_PENDING: '결제가 아직 승인 대기 중입니다.',
  PURCHASE_NOT_FOUND: 'Google Play에서 결제 내역을 찾을 수 없습니다.',
  PURCHASE_INVALID: '유효하지 않은 구매 토큰입니다.',
  PURCHASE_ALREADY_USED: '이미 다른 계정에 등록된 결제입니다.',
  BILLING_NOT_CONFIGURED: '스토어 결제 검증이 아직 설정되지 않았습니다.',
  PLAY_API_ERROR: 'Google Play 결제 확인 중 문제가 발생했습니다.',
};

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * 환경변수에서 Google Play Billing 설정을 읽는다.
 *   PLAY_BILLING_PACKAGE_NAME        (기본 com.eunseon.boxingvr — app.json android.package)
 *   PLAY_BILLING_PRODUCT_ID          (기본 onetwotrainer_pro_lifetime)
 *   PLAY_BILLING_SERVICE_ACCOUNT_JSON(기본 '' — 비어 있으면 미설정 · 503)
 */
export function playBillingConfigFromEnv(env = process.env) {
  const packageNameRaw = typeof env?.PLAY_BILLING_PACKAGE_NAME === 'string' ? env.PLAY_BILLING_PACKAGE_NAME.trim() : '';
  const productIdRaw = typeof env?.PLAY_BILLING_PRODUCT_ID === 'string' ? env.PLAY_BILLING_PRODUCT_ID.trim() : '';
  const packageName = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageNameRaw)
    ? packageNameRaw
    : PLAY_BILLING_PACKAGE_DEFAULT;
  const productId = /^[A-Za-z0-9_.-]{1,200}$/.test(productIdRaw) ? productIdRaw : PLAY_BILLING_PRODUCT_ID_DEFAULT;
  const serviceAccount = parseServiceAccountJson(env?.PLAY_BILLING_SERVICE_ACCOUNT_JSON);
  return {
    packageName,
    productId,
    serviceAccount,
    configured: serviceAccount !== null,
  };
}

/**
 * 서비스 계정 JSON 키(한 줄 문자열)를 방어적으로 해석한다.
 * 하나라도 빠지거나 형식이 이상하면 null — 호출자는 미설정(503)으로 처리한다.
 * @returns {{ clientEmail: string, privateKey: string, tokenUri: string } | null}
 */
export function parseServiceAccountJson(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(obj)) return null;
  const clientEmail = typeof obj.client_email === 'string' ? obj.client_email.trim() : '';
  let privateKey = typeof obj.private_key === 'string' ? obj.private_key : '';
  // Lambda 환경변수로 옮길 때 개행이 \n 리터럴로 들어온 경우를 보정한다
  if (privateKey.includes('\\n')) privateKey = privateKey.replace(/\\n/g, '\n');
  privateKey = privateKey.trim();
  const tokenUri = typeof obj.token_uri === 'string' && /^https:\/\/[^\s]+$/i.test(obj.token_uri.trim())
    ? obj.token_uri.trim()
    : GOOGLE_TOKEN_URI_DEFAULT;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) return null;
  if (!privateKey.includes('BEGIN PRIVATE KEY') && !privateKey.includes('BEGIN RSA PRIVATE KEY')) return null;
  return { clientEmail, privateKey, tokenUri };
}

function base64UrlFromBuffer(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlJson(value) {
  return base64UrlFromBuffer(Buffer.from(JSON.stringify(value), 'utf8'));
}

/**
 * Google OAuth 2.0 서비스 계정 JWT(RS256) — 의존성 없이 node:crypto 로만 서명한다.
 *   header { alg: 'RS256', typ: 'JWT' }
 *   claim  { iss: client_email, scope: androidpublisher, aud: token_uri, iat, exp: iat + 3600 }
 */
export function buildServiceAccountJwt({ clientEmail, privateKey, tokenUri = GOOGLE_TOKEN_URI_DEFAULT, nowMs = Date.now(), scope = PLAY_BILLING_SCOPE } = {}) {
  if (typeof clientEmail !== 'string' || !clientEmail) throw new Error('clientEmail is required');
  if (typeof privateKey !== 'string' || !privateKey) throw new Error('privateKey is required');
  const iat = Math.floor(nowMs / 1000);
  const header = base64UrlJson({ alg: 'RS256', typ: 'JWT' });
  const claims = base64UrlJson({ iss: clientEmail, scope, aud: tokenUri, iat, exp: iat + 3600 });
  const signingInput = `${header}.${claims}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKey);
  return `${signingInput}.${base64UrlFromBuffer(signature)}`;
}

/** 구매 토큰 원문 대신 저장·조회 키로 쓰는 SHA-256 해시 (hex) */
export function hashPurchaseToken(purchaseToken) {
  return createHash('sha256').update(String(purchaseToken), 'utf8').digest('hex');
}

function fail(status, code) {
  return {
    status,
    body: {
      error: code,
      code,
      message: PLAY_BILLING_ERROR_MESSAGES[code] ?? PLAY_BILLING_ERROR_MESSAGES.PLAY_API_ERROR,
    },
  };
}

/**
 * 요청 본문 검증 — { platform: 'android', productId, purchaseToken } 만 허용한다.
 * @returns {{ ok: true, value: { platform: 'android', productId: string, purchaseToken: string } } | { ok: false, status: number, code: string }}
 */
export function validatePurchaseRequestBody(body, config) {
  if (!isObj(body)) return { ok: false, status: 400, code: 'INVALID_BODY' };
  if (body.platform !== 'android') return { ok: false, status: 400, code: 'INVALID_BODY' };
  const productId = typeof body.productId === 'string' ? body.productId.trim() : '';
  if (!productId || productId.length > MAX_PRODUCT_ID_LENGTH || !/^[A-Za-z0-9_.-]+$/.test(productId)) {
    return { ok: false, status: 400, code: 'INVALID_BODY' };
  }
  const purchaseToken = typeof body.purchaseToken === 'string' ? body.purchaseToken : '';
  if (
    purchaseToken.length === 0 ||
    purchaseToken.length > MAX_PURCHASE_TOKEN_LENGTH ||
    !/^[\x21-\x7e]+$/.test(purchaseToken)
  ) {
    return { ok: false, status: 400, code: 'INVALID_BODY' };
  }
  if (!config || productId !== config.productId) return { ok: false, status: 400, code: 'PRODUCT_MISMATCH' };
  return { ok: true, value: { platform: 'android', productId, purchaseToken } };
}

/**
 * Google Play Android Developer API 검증기.
 * 서비스 계정 JWT → OAuth access token(캐시) → purchases.products.get.
 * 서버 검증 로직은 이 검증기를 주입해 단위 테스트한다(fetchImpl mock).
 */
export function createGooglePlayVerifier({
  config,
  fetchImpl,
  now = () => Date.now(),
  apiBase = PLAY_API_BASE_DEFAULT,
} = {}) {
  const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : (input, init) => fetch(input, init);
  /** @type {{ accessToken: string, expiresAtMs: number } | null} */
  let cachedToken = null;

  const isConfigured = Boolean(config?.configured && config?.serviceAccount);

  async function getAccessToken() {
    const sa = config?.serviceAccount;
    if (!sa) return { ok: false, code: 'BILLING_NOT_CONFIGURED' };
    const nowMs = now();
    if (cachedToken && cachedToken.expiresAtMs - 60_000 > nowMs) {
      return { ok: true, token: cachedToken.accessToken };
    }
    let assertion;
    try {
      assertion = buildServiceAccountJwt({ ...sa, nowMs });
    } catch (err) {
      console.error('[playBilling] service account jwt sign failed', { name: err?.name ?? 'Error' });
      return { ok: false, code: 'PLAY_API_ERROR' };
    }
    let res;
    try {
      res = await fetchFn(sa.tokenUri || GOOGLE_TOKEN_URI_DEFAULT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
        signal: AbortSignal.timeout(PLAY_BILLING_HTTP_TIMEOUT_MS),
      });
    } catch (err) {
      console.error('[playBilling] token request failed', { name: err?.name ?? 'Error' });
      return { ok: false, code: 'PLAY_API_ERROR' };
    }
    const status = typeof res?.status === 'number' ? res.status : 0;
    if (!(res?.ok === true || (status >= 200 && status < 300))) {
      console.error('[playBilling] token http error', { httpStatusCode: status });
      return { ok: false, code: 'PLAY_API_ERROR' };
    }
    let data;
    try {
      data = await res.json();
    } catch {
      return { ok: false, code: 'PLAY_API_ERROR' };
    }
    const accessToken = typeof data?.access_token === 'string' ? data.access_token : '';
    const expiresIn = typeof data?.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0
      ? data.expires_in
      : 3600;
    if (!accessToken) return { ok: false, code: 'PLAY_API_ERROR' };
    cachedToken = { accessToken, expiresAtMs: nowMs + expiresIn * 1000 };
    return { ok: true, token: accessToken };
  }

  /** purchases.products.get — 실패하면 { ok: false, code } */
  async function getProductPurchase(purchaseToken) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const auth = await getAccessToken();
      if (!auth.ok) return auth;
      const url =
        `${apiBase}/applications/${encodeURIComponent(config.packageName)}` +
        `/purchases/products/${encodeURIComponent(config.productId)}` +
        `/tokens/${encodeURIComponent(purchaseToken)}`;
      let res;
      try {
        res = await fetchFn(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${auth.token}` },
          signal: AbortSignal.timeout(PLAY_BILLING_HTTP_TIMEOUT_MS),
        });
      } catch (err) {
        console.error('[playBilling] purchase lookup failed', { name: err?.name ?? 'Error' });
        return { ok: false, code: 'PLAY_API_ERROR' };
      }
      const status = typeof res?.status === 'number' ? res.status : 0;
      // access token 만료·무효 → 한 번만 새 토큰으로 재시도한다
      if (status === 401 && attempt === 0) {
        cachedToken = null;
        continue;
      }
      if (status === 404) return { ok: false, code: 'PURCHASE_NOT_FOUND' };
      if (status === 400) return { ok: false, code: 'PURCHASE_INVALID' };
      if (!(res?.ok === true || (status >= 200 && status < 300))) {
        console.error('[playBilling] purchase http error', { httpStatusCode: status });
        return { ok: false, code: 'PLAY_API_ERROR' };
      }
      let data;
      try {
        data = await res.json();
      } catch {
        return { ok: false, code: 'PLAY_API_ERROR' };
      }
      if (!isObj(data)) return { ok: false, code: 'PLAY_API_ERROR' };
      return { ok: true, purchase: data };
    }
    return { ok: false, code: 'PLAY_API_ERROR' };
  }

  return { isConfigured, getAccessToken, getProductPurchase };
}

/**
 * POST /entitlement/purchase-verify 처리.
 * @param {object} repo DynamoDB repo (get · put · putIfNewer)
 * @param {string} sub JWT sub — 구매 귀속 계정
 * @param {unknown} body { platform: 'android', productId, purchaseToken }
 * @param {{ config?: object, entitlementConfig?: object, verifier?: object, fetchImpl?: typeof fetch, now?: number }} deps
 */
export async function verifyPlayPurchase(repo, sub, body, deps = {}) {
  const config = deps.config ?? playBillingConfigFromEnv();
  const entitlementConfig = deps.entitlementConfig ?? entitlementConfigFromEnv();
  const nowMs = typeof deps.now === 'number' ? deps.now : Date.now();

  // 1) 본문 형식 검증 (플랫폼·상품 ID·토큰 길이/문자)
  const parsed = validatePurchaseRequestBody(body, config);
  if (!parsed.ok) {
    if (parsed.code !== 'PRODUCT_MISMATCH') return fail(parsed.status, parsed.code);
  }

  // 2) 설정 확인 — 비어 있으면 절대 승인하지 않는다
  if (!config.configured || !config.serviceAccount) return fail(503, 'BILLING_NOT_CONFIGURED');
  if (!parsed.ok) return fail(parsed.status, parsed.code);
  const { productId, purchaseToken } = parsed.value;

  const verifier = deps.verifier ?? createGooglePlayVerifier({ config, fetchImpl: deps.fetchImpl, now: () => nowMs });
  if (verifier.isConfigured === false) return fail(503, 'BILLING_NOT_CONFIGURED');

  // 3) Google Play 에서 구매 토큰 확인
  const lookedUp = await verifier.getProductPurchase(purchaseToken);
  if (!lookedUp.ok) {
    const code = lookedUp.code ?? 'PLAY_API_ERROR';
    const status =
      code === 'PURCHASE_NOT_FOUND' || code === 'PURCHASE_INVALID'
        ? 422
        : code === 'BILLING_NOT_CONFIGURED'
          ? 503
          : 502;
    console.error('[playBilling] purchase verify failed', { httpStatusCode: status, code });
    return fail(status, code);
  }
  const purchase = lookedUp.purchase;

  // 4) 구매 상태 — 0(구매 완료)만 허용. 취소(1)·승인 대기(2)는 거절
  if (purchase.purchaseState !== PLAY_PURCHASE_STATE.PURCHASED) {
    if (purchase.purchaseState === PLAY_PURCHASE_STATE.PENDING) return fail(422, 'PURCHASE_PENDING');
    if (purchase.purchaseState === PLAY_PURCHASE_STATE.CANCELED) return fail(422, 'PURCHASE_CANCELED');
    return fail(422, 'PURCHASE_NOT_FOUND');
  }

  // 5) 재사용 차단 — SHA-256(purchaseToken) 조건부 선점. 같은 sub 재시도는 멱등 성공.
  const tokenHash = hashPurchaseToken(purchaseToken);
  const claimPk = `${PLAY_TOKEN_CLAIM_PREFIX}${tokenHash}`;
  try {
    await repo.put({
      pk: claimPk,
      sk: PLAY_TOKEN_CLAIM_SK,
      type: 'play_purchase_claim',
      sub,
      productId,
      createdAt: nowMs,
    });
  } catch (err) {
    if (!isConditionalCheckFailed(err)) throw err;
    const existing = await repo.get(claimPk, PLAY_TOKEN_CLAIM_SK);
    if (!isObj(existing) || existing.sub !== sub) {
      console.error('[playBilling] purchase verify failed', { httpStatusCode: 409, code: 'PURCHASE_ALREADY_USED' });
      return fail(409, 'PURCHASE_ALREADY_USED');
    }
    // 같은 사용자의 재시도(네트워크 재전송·구매 복원 등) → 멱등하게 현재 등급을 돌려준다
  }

  // 6) pro_lifetime 부여 — 이미 평생 소장이면 등급·시각을 그대로 둔다
  const verification = { platform: 'android', productId };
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

