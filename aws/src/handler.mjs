/**
 * OK복싱 트레이너 API — Lambda 진입점 (단일 함수 라우터)
 *
 * 라우트
 *   GET  /health              인증 없음 — 헬스체크
 *   GET  /me                  프로필 조회                      (Bearer: Cognito JWT 또는 네이버 HS256 토큰)
 *   PUT  /me                  프로필 갱신                      (동일)
 *   GET  /sync                ?since=<ms> 증분 조회              (동일)
 *   POST /sync                배치 멱등 upsert(LWW) + ?since   (동일)
 *
 *   엔타이틀먼트 (로그인 필수)
 *   GET  /entitlement/status         현재 등급 { tier, source, verifiedAt, priceKrw }
 *   POST /entitlement/receipt-verify OK복싱 결제 영수증 AI 인증 → member_receipt 무료 해금
 *                                    (이미지 원본은 저장하지 않고 메모리에서 즉시 폐기 · 해시만 조건부 저장으로 중복 차단)
 *   POST /entitlement/purchase-verify 1회 결제(₩4,900 평생 소장 · pro_lifetime) 서버 검증 → pro_lifetime
 *                                    · platform 'android': Google Play 구매 토큰 검증(playBilling.mjs)
 *                                    · platform 'ios'    : App Store 거래 검증(appleBilling.mjs — App Store Server API + JWS)
 *                                    (설정 미비 시 503 BILLING_NOT_CONFIGURED · 토큰/거래 해시로 계정 간 재사용 차단)
 *
 *   네이버 로그인 OAuth 어댑터 (공개 · Lambda 가 Client Secret 을 들고 네이버와 통신)
 *   POST /auth/naver/start    state 생성 + 네이버 authorize URL 반환
 *   GET  /auth/naver/callback 네이버 콜백 → state 검증 → 1회용 code 를 okboxing:// 딥링크로 302
 *   POST /auth/naver/exchange 1회용 code → 서명 토큰(access/id) + refresh 토큰
 *   POST /auth/naver/refresh  refresh 토큰 회전 갱신
 *   POST /auth/naver/logout   refresh 토큰 폐기 (멱등)
 *
 * 인증은 API Gateway HTTP API 의 Lambda authorizer(src/authorizer.mjs)가 먼저 처리하고,
 * 이 핸들러는 event.requestContext.authorizer 로만 사용자를 식별한다.
 */

import { bodyOf, json, methodOf, pathOf, preflight, queryOf, redirect, requestContextOf } from './http.mjs';
import { getUser } from './auth.mjs';
import { createDynamoRepo } from './db.mjs';
import { getMe, getSync, postSync, putMe } from './sync.mjs';
import { createNaverAuth, naverConfigFromEnv } from './naver.mjs';
import { entitlementConfigFromEnv, getEntitlement, verifyReceipt } from './entitlement.mjs';
import { createReceiptOcrProvider } from './receiptOcr.mjs';
import { createGooglePlayVerifier, playBillingConfigFromEnv, verifyPlayPurchase } from './playBilling.mjs';
import { appleBillingConfigFromEnv, createAppleVerifier, verifyApplePurchase } from './appleBilling.mjs';

function normalizePath(raw) {
  const path = typeof raw === 'string' && raw.length > 0 ? raw : '/';
  if (path.length > 1 && path.endsWith('/')) return path.replace(/\/+$/, '') || '/';
  return path;
}

function parseSince(query) {
  const raw = query?.since;
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: 0 };
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return { ok: false };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { ok: false };
  return { ok: true, value: Math.trunc(n) };
}

function badRequest(result) {
  return json(400, { error: result.error ?? 'INVALID_REQUEST', details: result.details ?? [] });
}

/**
 * @param {{
 *   repo: { get: Function, putIfNewer: Function, queryByGsi1: Function, put: Function, delete: Function },
 *   now?: () => number,
 *   stage?: string,
 *   naver?: ReturnType<typeof naverConfigFromEnv>,
 *   fetchImpl?: typeof fetch,
 *   entitlementConfig?: ReturnType<typeof entitlementConfigFromEnv>,
 *   receiptProvider?: ReturnType<typeof createReceiptOcrProvider>,
 *   playBillingConfig?: ReturnType<typeof playBillingConfigFromEnv>,
 *   playBillingVerifier?: ReturnType<typeof createGooglePlayVerifier>,
 *   appleBillingConfig?: ReturnType<typeof appleBillingConfigFromEnv>,
 *   appleBillingVerifier?: ReturnType<typeof createAppleVerifier>,
 * }} deps
 */
export function createHandler({
  repo,
  now = () => Date.now(),
  stage = process.env.STAGE || 'dev',
  naver = naverConfigFromEnv(),
  fetchImpl,
  entitlementConfig = entitlementConfigFromEnv(),
  receiptProvider = createReceiptOcrProvider(process.env, fetchImpl ? { fetchImpl } : {}),
  playBillingConfig = playBillingConfigFromEnv(),
  playBillingVerifier = createGooglePlayVerifier({ config: playBillingConfig, fetchImpl, now }),
  appleBillingConfig = appleBillingConfigFromEnv(),
  appleBillingVerifier = createAppleVerifier({ config: appleBillingConfig, fetchImpl, now }),
} = {}) {
  if (!repo) throw new Error('createHandler: repo is required');
  const naverAuth = createNaverAuth({ repo, config: naver, now, ...(fetchImpl ? { fetchImpl } : {}) });

  /** 네이버 OAuth 어댑터 라우트 — JWT 없이 접근하는 공개 경로 (처리했으면 응답, 아니면 null) */
  async function handleNaverRoute(path, method, event) {
    if (path === '/auth/naver/start') {
      if (method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
      // 콜백 URL 은 템플릿 env 가 아니라 API Gateway 가 채운 requestContext.domainName·stage 에서 유도한다
      // (BoxingApi → BoxingFunction 단방향 유지 — BoxingFunction 이 BoxingApi 를 참조하면 순환 의존성)
      const result = await naverAuth.start(requestContextOf(event));
      return json(result.status, result.body, result.status === 200 ? { 'Cache-Control': 'no-store' } : {});
    }
    if (path === '/auth/naver/callback') {
      if (method !== 'GET') return json(405, { error: 'METHOD_NOT_ALLOWED' });
      const result = await naverAuth.callback(queryOf(event));
      return redirect(result.location);
    }
    if (path === '/auth/naver/exchange' || path === '/auth/naver/refresh' || path === '/auth/naver/logout') {
      if (method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
      const body = bodyOf(event);
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return json(400, { error: 'INVALID_BODY', details: ['JSON 본문이 필요합니다.'] });
      }
      const result =
        path === '/auth/naver/exchange'
          ? await naverAuth.exchange(body)
          : path === '/auth/naver/refresh'
            ? await naverAuth.refresh(body)
            : await naverAuth.logout(body);
      return json(result.status, result.body, { 'Cache-Control': 'no-store' });
    }
    return null;
  }

  return async function handle(event) {
    const pre = preflight(event);
    if (pre) return pre;

    const method = methodOf(event);
    const path = normalizePath(pathOf(event));

    try {
      // ── 비인증 헬스체크 ────────────────────────────────────────────
      if (path === '/health') {
        if (method !== 'GET') return json(405, { error: 'METHOD_NOT_ALLOWED' });
        return json(200, { ok: true, service: 'okboxing-api', stage, time: now() });
      }

      // ── 네이버 로그인 OAuth 어댑터 (공개 경로) ─────────────────────
      if (path.startsWith('/auth/naver/')) {
        const handled = await handleNaverRoute(path, method, event);
        return handled ?? json(404, { error: 'NOT_FOUND' });
      }

      // ── 이하 모든 경로는 JWT 필수 ──────────────────────────────────
      const user = getUser(event);
      if (!user) {
        return json(401, { error: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
      }

      if (path === '/me') {
        if (method === 'GET') {
          const result = await getMe(repo, user.sub);
          return json(200, result.value);
        }
        if (method === 'PUT') {
          const body = bodyOf(event);
          if (body === null) return json(400, { error: 'INVALID_BODY', details: ['JSON 본문이 필요합니다.'] });
          const result = await putMe(repo, user.sub, body, now());
          if (!result.ok) return badRequest(result);
          return json(200, result.value);
        }
        return json(405, { error: 'METHOD_NOT_ALLOWED' });
      }

      if (path === '/sync') {
        if (method === 'GET') {
          const since = parseSince(queryOf(event));
          if (!since.ok) return json(400, { error: 'INVALID_QUERY', details: ['since 는 0 이상의 정수(ms)여야 합니다.'] });
          const result = await getSync(repo, user.sub, since.value, now());
          if (!result.ok) return badRequest(result);
          return json(200, result.value);
        }
        if (method === 'POST') {
          const body = bodyOf(event);
          if (body === null) return json(400, { error: 'INVALID_BODY', details: ['JSON 본문이 필요합니다.'] });
          const result = await postSync(repo, user.sub, body, now());
          if (!result.ok) return badRequest(result);
          return json(200, result.value);
        }
        return json(405, { error: 'METHOD_NOT_ALLOWED' });
      }

      // ── 엔타이틀먼트: 현재 등급 조회 ────────────────────────────────
      if (path === '/entitlement/status') {
        if (method !== 'GET') return json(405, { error: 'METHOD_NOT_ALLOWED' });
        const status = await getEntitlement(repo, user.sub, { config: entitlementConfig });
        return json(200, status, { 'Cache-Control': 'no-store' });
      }

      // ── 엔타이틀먼트: OK복싱 결제 영수증 AI 인증 (리뷰 작성 조건 없음) ──
      if (path === '/entitlement/receipt-verify') {
        if (method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
        const body = bodyOf(event);
        if (body === null) {
          return json(400, { error: 'INVALID_BODY', message: 'JSON 본문이 필요합니다.' });
        }
        const result = await verifyReceipt(repo, user.sub, body, {
          provider: receiptProvider,
          config: entitlementConfig,
          now: now(),
        });
        return json(result.status, result.body, { 'Cache-Control': 'no-store' });
      }

      // ── 엔타이틀먼트: 스토어 1회 결제 서버 검증 → pro_lifetime (android=Google Play · ios=App Store) ──
      if (path === '/entitlement/purchase-verify') {
        if (method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
        const body = bodyOf(event);
        if (body === null) {
          return json(400, { error: 'INVALID_BODY', code: 'INVALID_BODY', message: 'JSON 본문이 필요합니다.' });
        }
        const isIos = typeof body === 'object' && body !== null && !Array.isArray(body) && body.platform === 'ios';
        const result = isIos
          ? await verifyApplePurchase(repo, user.sub, body, {
              config: appleBillingConfig,
              entitlementConfig,
              verifier: appleBillingVerifier,
              now: now(),
            })
          : await verifyPlayPurchase(repo, user.sub, body, {
              config: playBillingConfig,
              entitlementConfig,
              verifier: playBillingVerifier,
              now: now(),
            });
        return json(result.status, result.body, { 'Cache-Control': 'no-store' });
      }

      return json(404, { error: 'NOT_FOUND' });
    } catch (err) {
      console.error('[okboxing-api] unhandled error', err);
      return json(500, { error: 'INTERNAL_ERROR' });
    }
  };
}

// ---------------------------------------------------------------------------
// 기본 Lambda 핸들러 — 첫 호출 때 DynamoDB repo 를 지연 생성
// ---------------------------------------------------------------------------
let _defaultHandler = null;

function getDefaultHandler() {
  if (!_defaultHandler) {
    _defaultHandler = createHandler({ repo: createDynamoRepo() });
  }
  return _defaultHandler;
}

export async function handler(event, context) {
  return getDefaultHandler()(event, context);
}
