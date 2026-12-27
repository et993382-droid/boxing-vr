/**
 * 테스트 헬퍼 — AWS SDK 없이 동작하는 인메모리 repo + 이벤트 빌더.
 * db.mjs 의 putIfNewer 조건(LWW)과 queryByGsi1 범위를 그대로 흉내 낸다.
 */

import { gsi1Since } from '../src/db.mjs';

const k = (pk, sk) => `${pk}|${sk}`;

export function createMemoryRepo(seed = []) {
  const store = new Map();
  for (const item of seed) store.set(k(item.pk, item.sk), structuredClone(item));

  return {
    async get(pk, sk) {
      const item = store.get(k(pk, sk));
      return item ? structuredClone(item) : null;
    },
    async putIfNewer(item) {
      const key = k(item.pk, item.sk);
      const cur = store.get(key);
      const canWrite = item.deletedAt != null
        ? (!cur || typeof cur.updatedAt !== 'number' || cur.updatedAt <= item.updatedAt)
        : (!cur ||
            typeof cur.updatedAt !== 'number' ||
            cur.updatedAt < item.updatedAt ||
            (cur.updatedAt === item.updatedAt && cur.deletedAt == null));
      if (!canWrite) return { ok: false, stale: true };
      store.set(key, structuredClone(item));
      return { ok: true };
    },
    async queryByGsi1(pk, sinceMs = 0) {
      const from = gsi1Since(sinceMs);
      return [...store.values()]
        .filter((it) => it.gsi1pk === pk && it.gsi1sk >= from)
        .map((it) => structuredClone(it));
    },
    /** OAuth state·일회용 코드·refresh 토큰용 단순 저장 (이미 있으면 실패) */
    async put(item) {
      const key = k(item.pk, item.sk);
      if (store.has(key)) {
        const err = new Error('ConditionalCheckFailedException');
        err.name = 'ConditionalCheckFailedException';
        throw err;
      }
      store.set(key, structuredClone(item));
      return { ok: true };
    },
    /** 조건부 삭제 — 항목이 있을 때만 지우고 원본을 돌려준다 (없으면 null) */
    async delete(pk, sk) {
      const key = k(pk, sk);
      const cur = store.get(key);
      if (!cur) return null;
      store.delete(key);
      return structuredClone(cur);
    },
    /** 테스트 확인용 — 저장된 아이템 원본 목록 */
    entries() {
      return [...store.values()];
    },
  };
}

export function makeEvent({ method = 'GET', path = '/', sub, claims, body, query, domainName, stage, headers } = {}) {
  const authorizerClaims = claims ?? (sub ? { sub } : undefined);
  const event = {
    rawPath: path,
    queryStringParameters: query ?? null,
    isBase64Encoded: false,
  };
  // API Gateway HTTP API(payload 2.0)는 requestContext.domainName · stage 를 직접 채워 준다
  const requestContext = { http: { method: method.toUpperCase() } };
  if (domainName !== undefined) requestContext.domainName = domainName;
  if (stage !== undefined) requestContext.stage = stage;
  if (authorizerClaims) requestContext.authorizer = { jwt: { claims: authorizerClaims } };
  event.requestContext = requestContext;
  if (headers !== undefined) event.headers = headers;
  if (body !== undefined) {
    event.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return event;
}

export function makeSession(id, overrides = {}) {
  return {
    id,
    startedAt: '2026-12-23T07:00:00.000Z',
    endedAt: '2026-12-23T07:10:00.000Z',
    dateKey: '2026-12-23',
    routineName: '스탠다드 복싱',
    level: 'intermediate',
    coachId: 'gwanjang',
    rounds: 3,
    totalPlannedRounds: 3,
    durationSec: 600,
    calories: 80,
    punches: 120,
    completed: true,
    updatedAt: 1000,
    ...overrides,
  };
}

export function makeCombo(id, overrides = {}) {
  return {
    id,
    level: 'beginner',
    name: '내 콤보',
    tokens: ['jab', 'straight'],
    hint: '원투 리듬',
    custom: true,
    updatedAt: 1000,
    ...overrides,
  };
}
