/**
 * 네이버 로그인 전용 서명 토큰(HS256) — 서명·검증 모두 Lambda(서버) 안에서만 한다.
 *
 * 네이버는 표준 OIDC discovery / ID 토큰(JWKS)을 제공하지 않으므로 Cognito OIDC IdP 에 바로 붙일 수 없다.
 * 그래서 Lambda OAuth 어댑터(naver.mjs)가 네이버 프로필 확인까지 마친 뒤, 앱에 줄 토큰을
 * 이 모듈로 직접 서명(HS256)해 발급한다. 서명 키(NaverJwtSecret)는 Lambda 환경변수로만 들어오고
 * 앱 번들(EXPO_PUBLIC_*)에는 절대 넣지 않는다.
 *
 * 발급 토큰
 *   - access_token: token_use='access' — API(/me, /sync) Bearer 인증용 (기본 1시간)
 *   - id_token:     token_use='id'     — 앱 표시용 클레임(sub·nickname) 디코딩용
 *   - refresh_token: JWT 가 아닌 무작위 불투명 토큰 — DynamoDB 에 SHA-256 해시로 저장(회전·폐기 가능)
 *
 * 사용자 식별: 이메일 없이도 동작하도록 네이버 고유 식별자(response.id) 기준 `sub = naver:<id>`
 *   → DynamoDB pk = USER#naver:<id>
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const NAVER_ISSUER = 'okboxing-naver';
export const NAVER_AUDIENCE = 'okboxing-app';
export const NAVER_PROVIDER = 'Naver';

/** HS256 서명 키 최소 길이 (32자 미만이면 발급·검증 모두 거부) */
export const MIN_SECRET_LENGTH = 32;

/** 토큰·일회용 코드 유효기간(초) — Cognito(Access/Id 60분 · Refresh 30일)와 동일한 체감으로 맞춘다 */
export const NAVER_ACCESS_TTL_SEC = 60 * 60;
export const NAVER_ID_TTL_SEC = 60 * 60;
export const NAVER_REFRESH_TTL_SEC = 30 * 24 * 60 * 60;
/** /auth/naver/start 에서 만든 state 의 유효기간 (10분) */
export const NAVER_STATE_TTL_SEC = 10 * 60;
/** 콜백 → 앱 딥링크로 넘기는 일회용 code 의 유효기간 (2분) */
export const NAVER_CODE_TTL_SEC = 2 * 60;

/** 네이버 고유 식별자(response.id) — 영문·숫자·_- 만 허용 (pk/key injection 차단) */
export const NAVER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** `naver:` 접두사를 포함한 sub */
export const NAVER_SUB_PATTERN = /^naver:[A-Za-z0-9_-]{1,64}$/;

const B64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export function naverSub(naverId) {
  if (typeof naverId !== 'string' || !NAVER_ID_PATTERN.test(naverId)) throw new Error('invalid naver id');
  return `naver:${naverId}`;
}

export function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf.toString('base64url');
}

export function base64UrlDecode(text) {
  return Buffer.from(text, 'base64url');
}

export function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function randomToken(byteCount = 32) {
  return randomBytes(byteCount).toString('base64url');
}

function hmacSha256(signingInput, secret) {
  return createHmac('sha256', secret).update(signingInput).digest();
}

/** HS256 JWT 서명. secret 이 없거나 32자 미만이면 예외 */
export function signNaverJwt(payload, secret) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`NAVER_JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  return `${signingInput}.${base64UrlEncode(hmacSha256(signingInput, secret))}`;
}

/** 토큰의 헤더·payload 를 서명 검증 없이 꺼낸다 (알고리즘 HS256 만 허용) */
export function decodeNaverJwt(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !B64URL_PATTERN.test(p))) return null;
  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
    if (!header || typeof header !== 'object' || header.alg !== 'HS256') return null;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    return { header, payload, signature: parts[2], signingInput: `${parts[0]}.${parts[1]}` };
  } catch {
    return null;
  }
}

/**
 * HS256 JWT 검증 — 서명(타이밍 세이프) · issuer · audience · token_use · exp/nbf.
 * @returns {{ ok: true, claims: object } | { ok: false, error: string }}
 */
export function verifyNaverJwt(token, {
  secret,
  nowMs = Date.now(),
  issuer = NAVER_ISSUER,
  audience = NAVER_AUDIENCE,
  tokenUse = 'access',
} = {}) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) return { ok: false, error: 'NOT_CONFIGURED' };
  const decoded = decodeNaverJwt(token);
  if (!decoded) return { ok: false, error: 'MALFORMED' };

  const expected = hmacSha256(decoded.signingInput, secret);
  const actual = base64UrlDecode(decoded.signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return { ok: false, error: 'BAD_SIGNATURE' };
  }

  const claims = decoded.payload;
  if (claims.iss !== issuer) return { ok: false, error: 'BAD_ISSUER' };
  if (claims.aud !== audience) return { ok: false, error: 'BAD_AUDIENCE' };
  if (tokenUse && claims.token_use !== tokenUse) return { ok: false, error: 'BAD_TOKEN_USE' };
  const nowSec = Math.floor(nowMs / 1000);
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= nowSec) {
    return { ok: false, error: 'EXPIRED' };
  }
  if (typeof claims.nbf === 'number' && claims.nbf > nowSec + 60) return { ok: false, error: 'NOT_YET_VALID' };
  if (typeof claims.iat === 'number' && claims.iat > nowSec + 300) return { ok: false, error: 'NOT_YET_VALID' };
  if (typeof claims.sub !== 'string' || !NAVER_SUB_PATTERN.test(claims.sub)) return { ok: false, error: 'BAD_SUB' };
  return { ok: true, claims };
}
