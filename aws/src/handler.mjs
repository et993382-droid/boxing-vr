/**
 * OK복싱 트레이너 API — Lambda 진입점 (단일 함수 라우터)
 *
 * 라우트
 *   GET  /health     인증 없음 — 헬스체크
 *   GET  /me         프로필 조회
 *   PUT  /me         프로필 갱신 (nickname · preferredCoachId · preferredLevel 만 수정 가능)
 *   GET  /sync       ?since=<ms> 증분 조회
 *   POST /sync       배치 멱등 upsert(LWW) + ?since 증분 응답
 *
 * 인증은 API Gateway HTTP API 의 Cognito JWT Authorizer 가 먼저 처리하고,
 * 이 핸들러는 event.requestContext.authorizer.jwt.claims.sub 로만 사용자를 식별한다.
 */

import { bodyOf, json, methodOf, pathOf, preflight, queryOf } from './http.mjs';
import { getUser } from './auth.mjs';
import { createDynamoRepo } from './db.mjs';
import { getMe, getSync, postSync, putMe } from './sync.mjs';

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
 * @param {{ repo: { get: Function, putIfNewer: Function, queryByGsi1: Function }, now?: () => number, stage?: string }} deps
 */
export function createHandler({ repo, now = () => Date.now(), stage = process.env.STAGE || 'dev' }) {
  if (!repo) throw new Error('createHandler: repo is required');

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
