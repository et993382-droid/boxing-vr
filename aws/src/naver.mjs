/**
 * 네이버 로그인 OAuth 2.0 어댑터 (Lambda 경유 · Authorization Code 흐름)
 *
 * 네이버는 표준 OIDC discovery / JWKS 가 없어 Cognito OIDC IdP 에 바로 붙지 않는다.
 * 그래서 자격 증명(Client Secret)을 가진 Lambda 가 네이버와의 OAuth 를 대신 처리하는 프록시 역할을 한다.
 *
 * 흐름
 *   1) 앱 → POST /auth/naver/start
 *        · 32바이트 무작위 state 를 만들어 DynamoDB 에 TTL(10분)로 저장
 *        · 네이버 authorize URL(nid.naver.com/oauth2.0/authorize)과 state 를 돌려준다
 *        · redirect_uri(콜백 URL)는 NAVER_CALLBACK_URL env 가 있으면 그 값,
 *          없으면 요청의 requestContext.domainName(+ 비-default stage)에서 유도한다
 *          (템플릿이 BoxingApi 를 참조하지 않도록 — BoxingFunction ↔ BoxingApi 순환 의존성 방지)
 *   2) 앱 → 인앱 브라우저로 authorize URL 오픈 → 네이버 로그인 → 네이버가 callback URL 로 리다이렉트
 *   3) 네이버 → GET /auth/naver/callback?code=...&state=...
 *        · state 를 DynamoDB 에서 원자적으로 1회 소비(조건부 삭제)하고 만료 검사 — CSRF·재전송 차단
 *        · Client Secret 으로 네이버 토큰 교환 → /v1/nid/me 로 프로필(id·nickname) 조회 (서버에서만)
 *        · 네이버 접근 토큰은 즉시 폐기(best effort)하고 저장하지 않는다
 *        · 32바이트 무작위 일회용 code 를 TTL(2분)로 저장한 뒤
 *          okboxing://auth/callback?code=<일회용 code>&state=<state> 로 302 리다이렉트
 *          → 앱 딥링크에는 토큰을 절대 싣지 않는다
 *   4) 앱 → POST /auth/naver/exchange { code }
 *        · 일회용 code 를 원자적으로 1회 소비 → HS256 서명 토큰(access/id) + 불투명 refresh 토큰 발급
 *   5) 앱 → POST /auth/naver/refresh { refresh_token }  — 회전(rotating) 갱신
 *      앱 → POST /auth/naver/logout  { refresh_token }  — 저장된 refresh 토큰 폐기
 *
 * 저장(DynamoDB 단일 테이블, ttl 속성 활성화됨)
 *   - NAVER#STATE#<state>      sk=STATE    { expiresAt, ttl }                      (10분)
 *   - NAVER#CODE#<sha256(code)> sk=CODE    { naverId, nickname, expiresAt, ttl }   (2분 · 1회용)
 *   - NAVER#REFRESH#<sha256(rt)> sk=REFRESH { naverId, nickname, expiresAt, ttl }  (30일 · 회전)
 *   → 사용자 데이터(pk=USER#naver:<id>)와는 접두사가 달라 섞이지 않는다.
 *   → 원문 토큰/코드는 저장하지 않고 SHA-256 해시만 키로 쓴다.
 *
 * 식별자: 이메일 없이도 동작하도록 네이버 고유 id 기준 `naver:<id>` (sub · pk = USER#naver:<id>)
 */

import {
  NAVER_ACCESS_TTL_SEC,
  NAVER_AUDIENCE,
  NAVER_CODE_TTL_SEC,
  NAVER_ID_PATTERN,
  NAVER_ID_TTL_SEC,
  NAVER_ISSUER,
  NAVER_PROVIDER,
  NAVER_REFRESH_TTL_SEC,
  NAVER_STATE_TTL_SEC,
  MIN_SECRET_LENGTH,
  naverSub,
  randomToken,
  sha256Hex,
  signNaverJwt,
} from './naverJwt.mjs';

export const NAVER_AUTHORIZE_ENDPOINT = 'https://nid.naver.com/oauth2.0/authorize';
export const NAVER_TOKEN_ENDPOINT = 'https://nid.naver.com/oauth2.0/token';
export const NAVER_PROFILE_ENDPOINT = 'https://openapi.naver.com/v1/nid/me';

/** 앱으로 돌려보내는 딥링크 (app.json scheme okboxing 과 일치) */
export const NAVER_APP_REDIRECT_URI = 'okboxing://auth/callback';

export const STATE_KEY_PREFIX = 'NAVER#STATE#';
export const CODE_KEY_PREFIX = 'NAVER#CODE#';
export const REFRESH_KEY_PREFIX = 'NAVER#REFRESH#';

/** 콜백 경로 — API Gateway HTTP API 라우트(/auth/naver/callback)와 같아야 한다 */
export const NAVER_CALLBACK_PATH = '/auth/naver/callback';
/** API Gateway HTTP API 의 기본 스테이지 이름 — URL 에 stage 가 붙지 않는다 */
export const DEFAULT_API_STAGE = '$default';

/** state·일회용 code·refresh 토큰 형식 (base64url 32바이트 = 43자) */
const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;
/** 네이버 인증 코드 — 네이버가 주는 값이라 길이·문자 범위만 느슨하게 확인한다 */
const NAVER_CODE_PATTERN = /^[A-Za-z0-9._~+/=-]{1,512}$/;
const NICKNAME_MAX = 24;

/** API Gateway 가 채워 주는 호스트(이름:포트) — 여분의 경로·스킴·공백·@ 등을 거른다 */
const CALLBACK_HOST_PATTERN =
  /^(?=.{1,255}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?::\d{1,5})?$/;
/** 스테이지 이름 ($default 포함) — 경로 구분자·상위 경로·공백 등을 거른다 */
const STAGE_NAME_PATTERN = /^[A-Za-z0-9_$-]{1,64}$/;

const statePk = (state) => `${STATE_KEY_PREFIX}${state}`;
const codePk = (code) => `${CODE_KEY_PREFIX}${sha256Hex(code)}`;
const refreshPk = (token) => `${REFRESH_KEY_PREFIX}${sha256Hex(token)}`;

// ---------------------------------------------------------------------------
// 설정
// ---------------------------------------------------------------------------
export function naverConfigFromEnv(env = process.env) {
  const flag = String(env.NAVER_ENABLED ?? '').trim().toLowerCase();
  return {
    enabled: flag === 'true' || flag === '1',
    clientId: String(env.NAVER_CLIENT_ID ?? '').trim(),
    clientSecret: String(env.NAVER_CLIENT_SECRET ?? ''),
    jwtSecret: String(env.NAVER_JWT_SECRET ?? ''),
    // 선택 — 명시하면 그 값을 우선하고(로컬·테스트·커스텀 도메인 오버라이드), 비어 있으면 요청에서 유도한다
    callbackUrl: String(env.NAVER_CALLBACK_URL ?? '').trim(),
    issuer: String(env.NAVER_ISSUER ?? '').trim() || NAVER_ISSUER,
    audience: String(env.NAVER_AUDIENCE ?? '').trim() || NAVER_AUDIENCE,
    appRedirectUri: NAVER_APP_REDIRECT_URI,
    stateTtlSec: NAVER_STATE_TTL_SEC,
    codeTtlSec: NAVER_CODE_TTL_SEC,
    accessTtlSec: NAVER_ACCESS_TTL_SEC,
    idTtlSec: NAVER_ID_TTL_SEC,
    refreshTtlSec: NAVER_REFRESH_TTL_SEC,
  };
}

/**
 * 요청의 API Gateway 신뢰 값(requestContext.domainName · stage)에서 네이버 OAuth 콜백 URL 을 유도한다.
 *
 * - domainName 은 API Gateway 가 직접 채워 주는 값이다. Host · X-Forwarded-Host 헤더처럼
 *   클라이언트가 위조할 수 있는 값은 절대 쓰지 않는다.
 * - HTTP API 기본 스테이지($default)는 URL 에 stage 가 붙지 않는다.
 *   → https://{domainName}/auth/naver/callback
 * - 이름 있는 스테이지면 stage 가 경로에 들어간다.
 *   → https://{domainName}/{stage}/auth/naver/callback
 * - 값이 없거나 형식이 호스트/스테이지 이름으로 안전하지 않으면 빈 문자열을 돌려준다.
 */
export function deriveCallbackUrl({ domainName, stage } = {}) {
  const host = typeof domainName === 'string' ? domainName.trim() : '';
  if (!host || !CALLBACK_HOST_PATTERN.test(host)) return '';
  const stageName = typeof stage === 'string' ? stage.trim() : '';
  if (stageName && !STAGE_NAME_PATTERN.test(stageName)) return '';
  const prefix = stageName && stageName !== DEFAULT_API_STAGE ? `/${stageName}` : '';
  return `https://${host}${prefix}${NAVER_CALLBACK_PATH}`;
}

/** 네이버 로그인을 실제로 처리할 수 있는 상태인지 (파라미터가 모두 채워졌는지) */
export function isNaverReady(config) {
  if (!config || config.enabled !== true) return false;
  if (typeof config.clientId !== 'string' || !config.clientId) return false;
  if (typeof config.clientSecret !== 'string' || !config.clientSecret) return false;
  if (typeof config.jwtSecret !== 'string' || config.jwtSecret.length < MIN_SECRET_LENGTH) return false;
  // NAVER_CALLBACK_URL 은 선택이다 — 비어 있으면 요청의 requestContext.domainName 에서 유도한다.
  // 값이 있는데 https URL 이 아니면 잘못된 설정으로 본다.
  if (typeof config.callbackUrl !== 'string') return false;
  if (config.callbackUrl && !/^https:\/\/[^/\s]+/i.test(config.callbackUrl)) return false;
  return true;
}

export function normalizeNaverConfig(partial = {}) {
  const base = naverConfigFromEnv({});
  return {
    ...base,
    ...partial,
    appRedirectUri: NAVER_APP_REDIRECT_URI,
    issuer: partial.issuer || base.issuer,
    audience: partial.audience || base.audience,
  };
}

// ---------------------------------------------------------------------------
// URL 조립·리다이렉트
// ---------------------------------------------------------------------------
function encodeQuery(params) {
  return params
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

export function buildNaverAuthorizeUrl({ clientId, callbackUrl, state }) {
  if (!clientId) throw new Error('buildNaverAuthorizeUrl: clientId is required');
  if (!callbackUrl) throw new Error('buildNaverAuthorizeUrl: callbackUrl is required');
  if (!state) throw new Error('buildNaverAuthorizeUrl: state is required');
  return `${NAVER_AUTHORIZE_ENDPOINT}?${encodeQuery([
    ['response_type', 'code'],
    ['client_id', clientId],
    ['redirect_uri', callbackUrl],
    ['state', state],
  ])}`;
}

/** 앱 딥링크로 돌려보낼 리다이렉트 주소. 허용된 것(일회용 code, state, 에러 정보)만 싣는다 */
export function buildAppRedirect(params = {}, appRedirectUri = NAVER_APP_REDIRECT_URI) {
  const query = encodeQuery(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
  return query ? `${appRedirectUri}?${query}` : appRedirectUri;
}

// ---------------------------------------------------------------------------
// 서비스 (repo · fetch · 시계 주입)
// ---------------------------------------------------------------------------
/**
 * @param {{
 *   repo: { get: Function, putIfNewer: Function, queryByGsi1: Function, put: Function, delete: Function },
 *   config?: object,
 *   now?: () => number,
 *   fetchImpl?: typeof fetch,
 *   randomTokenFn?: (bytes?: number) => string,
 * }} deps
 */
export function createNaverAuth({ repo, config, now = () => Date.now(), fetchImpl = globalThis.fetch, randomTokenFn = randomToken } = {}) {
  if (!repo) throw new Error('createNaverAuth: repo is required');
  const cfg = normalizeNaverConfig(config ?? {});
  const ready = isNaverReady(cfg);

  const disabled = () => ({
    status: 503,
    body: { error: 'NAVER_DISABLED', message: '네이버 로그인이 아직 설정되지 않았어요.' },
  });

  function issueAccessAndId(naverId, nickname, nowMs) {
    const sub = naverSub(naverId);
    const iat = Math.floor(nowMs / 1000);
    const base = {
      iss: cfg.issuer,
      aud: cfg.audience,
      sub,
      provider: NAVER_PROVIDER,
      identity_provider: NAVER_PROVIDER,
      nickname: nickname || '',
      iat,
    };
    const accessToken = signNaverJwt(
      { ...base, token_use: 'access', exp: iat + cfg.accessTtlSec, jti: randomTokenFn(12) },
      cfg.jwtSecret,
    );
    const idToken = signNaverJwt(
      { ...base, token_use: 'id', exp: iat + cfg.idTtlSec, jti: randomTokenFn(12) },
      cfg.jwtSecret,
    );
    return { accessToken, idToken, expiresIn: cfg.accessTtlSec };
  }

  async function storeRefreshToken(naverId, nickname, nowMs) {
    const token = randomTokenFn(32);
    const expiresAt = nowMs + cfg.refreshTtlSec * 1000;
    await repo.put({
      pk: refreshPk(token),
      sk: 'REFRESH',
      type: 'naver_refresh',
      naverId,
      nickname: nickname || '',
      createdAt: nowMs,
      expiresAt,
      ttl: Math.floor(expiresAt / 1000),
    });
    return token;
  }

  async function issueTokenSet(naverId, nickname, nowMs) {
    const { accessToken, idToken, expiresIn } = issueAccessAndId(naverId, nickname, nowMs);
    const refreshToken = await storeRefreshToken(naverId, nickname, nowMs);
    // 응답 모양은 Cognito /oauth2/token 과 같은 snake_case 로 맞춰 앱의 toTokenSet 을 그대로 재사용한다
    return {
      access_token: accessToken,
      id_token: idToken,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: expiresIn,
    };
  }

  // ── 네이버 서버 호출 ────────────────────────────────────────────
  async function exchangeNaverCode(code, state) {
    const body = encodeQuery([
      ['grant_type', 'authorization_code'],
      ['client_id', cfg.clientId],
      ['client_secret', cfg.clientSecret],
      ['code', code],
      ['state', state],
    ]);
    const res = await fetchImpl(NAVER_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      // 본문 없음
    }
    if (!res.ok || !data || typeof data !== 'object' || data.error || typeof data.access_token !== 'string') {
      throw new Error(`naver token exchange failed (${data?.error || res.status})`);
    }
    return data;
  }

  async function fetchNaverProfile(naverAccessToken) {
    const res = await fetchImpl(NAVER_PROFILE_ENDPOINT, {
      method: 'GET',
      headers: { Authorization: `Bearer ${naverAccessToken}`, Accept: 'application/json' },
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      // 본문 없음
    }
    const profile = data && typeof data === 'object' ? data.response : null;
    if (!res.ok || !data || data.resultcode !== '00' || !profile || typeof profile.id !== 'string') {
      throw new Error('naver profile fetch failed');
    }
    const nickname = typeof profile.nickname === 'string' ? profile.nickname.trim().slice(0, NICKNAME_MAX) : '';
    return { id: profile.id.trim(), nickname };
  }

  /** 네이버 접근 토큰은 프로필 조회에만 쓰고 바로 폐기한다 (실패해도 로그인은 계속) */
  async function revokeNaverToken(naverAccessToken) {
    try {
      await fetchImpl(NAVER_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: encodeQuery([
          ['grant_type', 'delete'],
          ['client_id', cfg.clientId],
          ['client_secret', cfg.clientSecret],
          ['access_token', naverAccessToken],
          ['service_provider', 'NAVER'],
        ]),
      });
    } catch {
      // best effort
    }
  }

  // ── 1) 로그인 시작 ──────────────────────────────────────────────
  /**
   * authorize URL 에 실을 redirect_uri.
   * 우선순위: 명시적 NAVER_CALLBACK_URL env → 요청 requestContext.domainName·stage 유도값.
   * (API Gateway 가 직접 채우는 domainName 만 쓰고 Host 계열 헤더는 쓰지 않는다)
   */
  function resolveCallbackUrl(requestContext) {
    if (cfg.callbackUrl) return cfg.callbackUrl;
    return deriveCallbackUrl(requestContext);
  }

  async function start(requestContext = {}) {
    if (!ready) return disabled();
    const callbackUrl = resolveCallbackUrl(requestContext);
    if (!callbackUrl) {
      return {
        status: 500,
        body: {
          error: 'NAVER_CALLBACK_UNAVAILABLE',
          message: '로그인 콜백 주소를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
        },
      };
    }
    // 32바이트 무작위 → base64url 43자 (state 추측 불가)
    const stateValue = randomTokenFn(32);
    if (!OPAQUE_TOKEN_PATTERN.test(stateValue)) throw new Error('naver: invalid state generator');
    const createdAt = now();
    const expiresAt = createdAt + cfg.stateTtlSec * 1000;
    await repo.put({
      pk: statePk(stateValue),
      sk: 'STATE',
      type: 'naver_state',
      createdAt,
      expiresAt,
      ttl: Math.floor(expiresAt / 1000),
    });
    const authorizeUrl = buildNaverAuthorizeUrl({
      clientId: cfg.clientId,
      callbackUrl,
      state: stateValue,
    });
    return { status: 200, body: { state: stateValue, authorizeUrl, expiresIn: cfg.stateTtlSec } };
  }

  // ── 2) 네이버 콜백 → 앱 딥링크(일회용 code) ──────────────────────
  async function callback(query = {}) {
    if (!ready) return { location: buildAppRedirect({ error: 'naver_disabled', error_description: '네이버 로그인이 아직 설정되지 않았어요.' }, cfg.appRedirectUri) };

    const state = typeof query.state === 'string' ? query.state : '';
    const stateValidFormat = OPAQUE_TOKEN_PATTERN.test(state);

    // 네이버가 오류를 보낸 경우 (사용자가 동의를 취소 등) — state 는 폐기만 하고 앱으로 이유를 전달
    if (typeof query.error === 'string' && query.error) {
      if (stateValidFormat) await repo.delete(statePk(state), 'STATE').catch(() => null);
      return {
        location: buildAppRedirect(
          {
            error: query.error,
            error_description: typeof query.error_description === 'string' ? query.error_description : '네이버 로그인이 취소되었어요.',
            state: stateValidFormat ? state : undefined,
          },
          cfg.appRedirectUri,
        ),
      };
    }

    if (!stateValidFormat) {
      return { location: buildAppRedirect({ error: 'invalid_state', error_description: '로그인 요청을 확인할 수 없어요. 다시 시도해 주세요.' }, cfg.appRedirectUri) };
    }

    // state 는 1회용 — 조건부 삭제로 원자적으로 소비한다 (동시 재사용·재전송 불가)
    const stateItem = await repo.delete(statePk(state), 'STATE');
    if (!stateItem || typeof stateItem.expiresAt !== 'number' || stateItem.expiresAt < now()) {
      return { location: buildAppRedirect({ error: 'invalid_state', error_description: '로그인 요청이 만료됐어요. 다시 시도해 주세요.', state }, cfg.appRedirectUri) };
    }

    const code = typeof query.code === 'string' ? query.code.trim() : '';
    if (!code || !NAVER_CODE_PATTERN.test(code)) {
      return { location: buildAppRedirect({ error: 'missing_code', error_description: '네이버 인증 응답이 올바르지 않아요.', state }, cfg.appRedirectUri) };
    }

    let naverTokens;
    try {
      naverTokens = await exchangeNaverCode(code, state);
    } catch (err) {
      console.warn('[naver] token exchange failed', err?.message ?? err);
      return { location: buildAppRedirect({ error: 'naver_token_failed', error_description: '네이버 인증에 실패했어요. 다시 시도해 주세요.', state }, cfg.appRedirectUri) };
    }

    let profile = null;
    try {
      profile = await fetchNaverProfile(naverTokens.access_token);
    } catch (err) {
      console.warn('[naver] profile fetch failed', err?.message ?? err);
      return { location: buildAppRedirect({ error: 'naver_profile_failed', error_description: '네이버 프로필을 확인하지 못했어요.', state }, cfg.appRedirectUri) };
    } finally {
      if (typeof naverTokens.access_token === 'string') await revokeNaverToken(naverTokens.access_token);
    }

    if (!profile || !NAVER_ID_PATTERN.test(profile.id)) {
      return { location: buildAppRedirect({ error: 'naver_profile_invalid', error_description: '네이버 계정 정보를 확인하지 못했어요.', state }, cfg.appRedirectUri) };
    }

    // 앱에 줄 일회용 code (2분 TTL · 1회 소비) — 네이버 토큰이나 네이버 id 는 딥링크에 싣지 않는다
    const oneTimeCode = randomTokenFn(32);
    const issuedAt = now();
    const expiresAt = issuedAt + cfg.codeTtlSec * 1000;
    await repo.put({
      pk: codePk(oneTimeCode),
      sk: 'CODE',
      type: 'naver_code',
      naverId: profile.id,
      nickname: profile.nickname,
      createdAt: issuedAt,
      expiresAt,
      ttl: Math.floor(expiresAt / 1000),
    });

    return { location: buildAppRedirect({ code: oneTimeCode, state }, cfg.appRedirectUri) };
  }

  // ── 3) 일회용 code → 서명 토큰 교환 ──────────────────────────────
  async function exchange(body) {
    if (!ready) return disabled();
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!OPAQUE_TOKEN_PATTERN.test(code)) {
      return { status: 400, body: { error: 'INVALID_CODE', message: '로그인 코드가 올바르지 않아요.' } };
    }
    // 조건부 삭제로 1회만 소비 (재사용·경쟁 조건 차단)
    const item = await repo.delete(codePk(code), 'CODE');
    if (!item || typeof item.expiresAt !== 'number' || item.expiresAt < now() || typeof item.naverId !== 'string' || !NAVER_ID_PATTERN.test(item.naverId)) {
      return { status: 400, body: { error: 'INVALID_CODE', message: '로그인 코드가 만료됐거나 이미 사용됐어요. 다시 로그인해 주세요.' } };
    }
    const tokens = await issueTokenSet(item.naverId, item.nickname, now());
    return { status: 200, body: tokens };
  }

  // ── 4) refresh 토큰 회전 갱신 ────────────────────────────────────
  async function refresh(body) {
    if (!ready) return disabled();
    const refreshToken = typeof body?.refresh_token === 'string' ? body.refresh_token : typeof body?.refreshToken === 'string' ? body.refreshToken : '';
    if (!OPAQUE_TOKEN_PATTERN.test(refreshToken)) {
      return { status: 401, body: { error: 'INVALID_REFRESH_TOKEN', message: '로그인이 만료됐어요. 다시 로그인해 주세요.' } };
    }
    // 기존 refresh 토큰은 1회용으로 소비하고 새 토큰으로 회전한다
    const item = await repo.delete(refreshPk(refreshToken), 'REFRESH');
    if (!item || typeof item.expiresAt !== 'number' || item.expiresAt < now() || typeof item.naverId !== 'string' || !NAVER_ID_PATTERN.test(item.naverId)) {
      return { status: 401, body: { error: 'INVALID_REFRESH_TOKEN', message: '로그인이 만료됐어요. 다시 로그인해 주세요.' } };
    }
    const tokens = await issueTokenSet(item.naverId, item.nickname, now());
    return { status: 200, body: tokens };
  }

  // ── 5) 로그아웃 — refresh 토큰 폐기 (멱등) ────────────────────────
  async function logout(body) {
    if (!ready) return { status: 200, body: { ok: true } };
    const refreshToken = typeof body?.refresh_token === 'string' ? body.refresh_token : typeof body?.refreshToken === 'string' ? body.refreshToken : '';
    if (OPAQUE_TOKEN_PATTERN.test(refreshToken)) {
      await repo.delete(refreshPk(refreshToken), 'REFRESH');
    }
    return { status: 200, body: { ok: true } };
  }

  return { ready, start, callback, exchange, refresh, logout };
}
