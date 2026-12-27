/**
 * OK복싱 API Lambda authorizer (API Gateway HTTP API · payload 2.0 · 간이 응답)
 *
 * 보호 경로(/me, /sync)의 Authorization: Bearer 토큰을 아래 두 종류 모두 안전하게 검증한다.
 *
 *   1) Cognito User Pool JWT (Google · 카카오 로그인) — 기존 API Gateway 기본 JWT authorizer 와 같은 규칙
 *        · RS256 서명을 Cognito JWKS(/.well-known/jwks.json) 공개키로 검증 (kid 기준, 캐시)
 *        · iss = https://cognito-idp.<region>.amazonaws.com/<UserPoolId>
 *        · audience = 앱 클라이언트 ID (액세스 토큰은 client_id, ID 토큰은 aud)
 *        · token_use ∈ {access, id}, exp 미만료, nbf 검사
 *      → Google · 카카오 Cognito JWT 는 100% 그대로 통과한다.
 *
 *   2) 네이버 로그인 토큰 (Lambda OAuth 어댑터가 발급한 HS256 JWT)
 *        · iss = okboxing-naver, aud = okboxing-app
 *        · HS256 서명을 NAVER_JWT_SECRET 으로 타이밍 세이프 검증
 *        · token_use = 'access' 만 허용 (ID 토큰을 Bearer 로 쓰지 못하게), exp 검사
 *        · sub = naver:<id> 형식 검사
 *
 * 성공 시 클레임 중 원시값(string·number·boolean)을 컨텍스트로 돌려준다
 *   → 통합 Lambda 에서 event.requestContext.authorizer.lambda 로 들어온다 (auth.mjs authClaims).
 * 실패 시 { isAuthorized: false } → API Gateway 가 401 을 반환한다.
 * 캐싱은 끈다(ReauthorizeEvery: 0) — 만료·로그아웃된 토큰이 캐시로 살아남지 않게.
 */

import { createPublicKey, createVerify } from 'node:crypto';
import {
  MIN_SECRET_LENGTH,
  NAVER_AUDIENCE,
  NAVER_ISSUER,
  verifyNaverJwt,
} from './naverJwt.mjs';

const JWT_PART_PATTERN = /^[A-Za-z0-9_-]+$/;
const JWKS_TTL_MS = 12 * 60 * 60 * 1000;

/** 헤더 이름 대소문자 무시 조회 */
export function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === 'string') return value;
  }
  return '';
}

export function bearerTokenFromHeaders(headers) {
  const raw = headerValue(headers, 'authorization').trim();
  if (!raw) return '';
  const match = /^Bearer\s+(.+)$/i.exec(raw);
  return match ? match[1].trim() : '';
}

/** JWT 를 서명 검증 없이 분해 (RS256/HS256 모두 구조만 확인) */
export function decodeJwt(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !JWT_PART_PATTERN.test(p))) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!header || typeof header !== 'object' || typeof header.alg !== 'string') return null;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    return { header, payload, signingInput: `${parts[0]}.${parts[1]}`, signature: Buffer.from(parts[2], 'base64url') };
  } catch {
    return null;
  }
}

/** Cognito JWKS 공개키 캐시 (kid 미스 시 1회 강제 갱신) */
export function createJwksCache({
  userPoolId,
  region,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  ttlMs = JWKS_TTL_MS,
}) {
  const url = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}/.well-known/jwks.json`;
  let keys = new Map();
  let fetchedAt = 0;

  async function load(force = false) {
    if (!force && keys.size > 0 && now() - fetchedAt < ttlMs) return keys;
    const res = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' } });
    if (!res || !res.ok) throw new Error('jwks fetch failed');
    const data = await res.json();
    const next = new Map();
    for (const jwk of Array.isArray(data?.keys) ? data.keys : []) {
      if (jwk && typeof jwk.kid === 'string' && jwk.kty === 'RSA') next.set(jwk.kid, jwk);
    }
    keys = next;
    fetchedAt = now();
    return keys;
  }

  return {
    async get(kid) {
      try {
        let key = (await load(false)).get(kid);
        if (!key) key = (await load(true)).get(kid); // 키 회전 대비 1회 재조회
        return key ?? null;
      } catch {
        return null; // 조회 실패는 거부(fail closed)
      }
    },
  };
}

function unixSeconds(ms) {
  return Math.floor(ms / 1000);
}

/**
 * @param {{
 *   userPoolId?: string, clientId?: string, region?: string,
 *   naverJwtSecret?: string, naverIssuer?: string, naverAudience?: string,
 *   fetchImpl?: typeof fetch, now?: () => number, jwks?: { get: (kid: string) => Promise<object|null> },
 * }} options
 */
export function createAuthorizer({
  userPoolId = process.env.COGNITO_USER_POOL_ID || '',
  clientId = process.env.COGNITO_CLIENT_ID || '',
  region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '',
  naverJwtSecret = process.env.NAVER_JWT_SECRET || '',
  naverIssuer = process.env.NAVER_ISSUER || NAVER_ISSUER,
  naverAudience = process.env.NAVER_AUDIENCE || NAVER_AUDIENCE,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  jwks = null,
} = {}) {
  const keyCache = jwks ?? (userPoolId && region ? createJwksCache({ userPoolId, region, fetchImpl, now }) : null);

  async function verifyCognitoJwt(decoded, nowMs) {
    if (!userPoolId || !clientId || !region || !keyCache) return { ok: false, error: 'NOT_CONFIGURED' };
    if (decoded.header.alg !== 'RS256') return { ok: false, error: 'BAD_ALG' };
    const kid = decoded.header.kid;
    if (typeof kid !== 'string' || !kid) return { ok: false, error: 'MISSING_KID' };

    const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
    const claims = decoded.payload;
    if (claims.iss !== issuer) return { ok: false, error: 'BAD_ISSUER' };

    const jwk = await keyCache.get(kid);
    if (!jwk) return { ok: false, error: 'UNKNOWN_KID' };

    let publicKey;
    try {
      publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    } catch {
      return { ok: false, error: 'BAD_KEY' };
    }
    const verifier = createVerify('RSA-SHA256');
    verifier.update(decoded.signingInput);
    verifier.end();
    let signatureValid = false;
    try {
      signatureValid = verifier.verify(publicKey, decoded.signature);
    } catch {
      signatureValid = false;
    }
    if (!signatureValid) return { ok: false, error: 'BAD_SIGNATURE' };

    const nowSec = unixSeconds(nowMs);
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= nowSec) {
      return { ok: false, error: 'EXPIRED' };
    }
    if (typeof claims.nbf === 'number' && claims.nbf > nowSec + 60) return { ok: false, error: 'NOT_YET_VALID' };

    // Cognito 기본 JWT authorizer 와 같은 audience 규칙:
    //   액세스 토큰은 client_id, ID 토큰은 aud 로 앱 클라이언트 일치 여부를 확인한다.
    const tokenUse = claims.token_use;
    let audiences = [];
    if (tokenUse === 'access') audiences = [claims.client_id];
    else if (tokenUse === 'id') audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    else return { ok: false, error: 'BAD_TOKEN_USE' };
    if (!audiences.includes(clientId)) return { ok: false, error: 'BAD_AUDIENCE' };

    return { ok: true, claims };
  }

  function verifyNaverToken(token, decoded, nowMs) {
    if (typeof naverJwtSecret !== 'string' || naverJwtSecret.length < MIN_SECRET_LENGTH) {
      return { ok: false, error: 'NOT_CONFIGURED' };
    }
    return verifyNaverJwt(token, {
      secret: naverJwtSecret,
      nowMs,
      issuer: naverIssuer,
      audience: naverAudience,
      tokenUse: 'access',
    });
  }

  async function authorizeToken(token) {
    if (!token) return { ok: false, error: 'MISSING_TOKEN' };
    const decoded = decodeJwt(token);
    if (!decoded) return { ok: false, error: 'MALFORMED' };
    const nowMs = now();
    // issuer 로 발급 주체를 가른다 — 네이버 토큰은 HS256, 그 외는 Cognito RS256 만 허용
    if (decoded.payload.iss === naverIssuer) return verifyNaverToken(token, decoded, nowMs);
    return verifyCognitoJwt(decoded, nowMs);
  }

  return async function handle(event) {
    const token = bearerTokenFromHeaders(event?.headers);
    let result;
    try {
      result = await authorizeToken(token);
    } catch (err) {
      console.error('[okboxing-authorizer] verify failed', err);
      return { isAuthorized: false };
    }
    if (!result.ok) return { isAuthorized: false };
    return { isAuthorized: true, context: contextFromClaims(result.claims) };
  };
}

/** authorizer 컨텍스트는 키-값(원시값)만 지원 — 문자열·숫자·불리언 클레임만 옮긴다 */
export function contextFromClaims(claims) {
  const ctx = {};
  if (!claims || typeof claims !== 'object') return ctx;
  for (const [key, value] of Object.entries(claims)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') ctx[key] = value;
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// 기본 Lambda 핸들러 — 환경변수로 지연 생성
// ---------------------------------------------------------------------------
let _defaultAuthorizer = null;

function getDefaultAuthorizer() {
  if (!_defaultAuthorizer) _defaultAuthorizer = createAuthorizer();
  return _defaultAuthorizer;
}

export async function handler(event) {
  return getDefaultAuthorizer()(event);
}
