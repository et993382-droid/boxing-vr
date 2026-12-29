/**
 * OK복싱 클라우드 동기화 도메인 로직 (AWS SDK 비의존 — repo 를 주입받는다)
 *
 * 엔티티
 *   - profile:      { nickname, preferredCoachId, preferredLevel, updatedAt }
 *                   + 서버 전용 읽기 필드 { entitlement, gymCode } — 클라이언트가 수정할 수 없다
 *   - session:      앱 Session + { updatedAt, deletedAt? }
 *   - customCombo:  앱 Combo   + { updatedAt, deletedAt? }
 *
 * 병합 규칙 (Last-Write-Wins)
 *   - updatedAt 이 큰 쪽이 이긴다.
 *   - updatedAt 이 같으면 삭제(톰스톤, deletedAt 있음)가 이긴다.
 *   - 삭제는 소프트 삭제(톰스톤)로 남겨 다른 기기의 부활을 막고, 90일 뒤 TTL 로 정리한다.
 *
 * 격리
 *   - 저장소 키의 pk = USER#<JWT sub>. 요청 본문에 sub/pk 가 있어도 무시한다.
 */

import { userPk } from './auth.mjs';
import { gsi1Sk, TOMBSTONE_TTL_SECONDS } from './db.mjs';

export const COACH_IDS = ['gwanjang', 'sangmyung', 'wonhyung', 'jinwoo'];
export const LEVELS = ['beginner', 'intermediate', 'advanced'];
export const PUNCH_TOKENS = ['jab', 'straight', 'hook', 'upper', 'slip', 'weave'];
export const DRILL_IDS = [
  'jab_step', 'defense_counter', 'combo_ladder', 'finish_burst',
  // 암기 드릴 모드 (PR #14) — 시퀀스 먼저 보여 주고 신호만
  'memory_basic', 'memory_counter', 'memory_combo7', 'memory_finish8',
];

export const MAX_SESSIONS = 300;
export const MAX_CUSTOM_COMBOS = 30;
export const MAX_NICKNAME_LENGTH = 24;
export const MAX_COMBO_NAME_LENGTH = 24;
export const MAX_COMBO_HINT_LENGTH = 60;
export const MAX_PUSH_SESSIONS = 500;
export const MAX_PUSH_COMBOS = 100;

export const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
export const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 향후 유료화 확장 슬롯 — OK복싱 회원 무료 + 외부 유저 1회 결제 평생 소장 */
export const ENTITLEMENTS = ['free', 'gym_member', 'lifetime_pro'];
export const DEFAULT_ENTITLEMENT = 'free';

export function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toInt(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;
}

function nonNegInt(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

function isIsoDateString(v) {
  return typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
}

function normalizeEntitlement(v) {
  return typeof v === 'string' && ENTITLEMENTS.includes(v) ? v : DEFAULT_ENTITLEMENT;
}

// ---------------------------------------------------------------------------
// 기본 프로필 / 변환
// ---------------------------------------------------------------------------
export function defaultProfile() {
  return {
    nickname: '',
    preferredCoachId: null,
    preferredLevel: null,
    entitlement: DEFAULT_ENTITLEMENT,
    gymCode: null,
    updatedAt: 0,
  };
}

function normalizeGymCode(v) {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim().slice(0, 32);
  return trimmed ? trimmed : null;
}

/** 저장 아이템 → 클라이언트 프로필 */
export function profileFromItem(item) {
  const base = defaultProfile();
  if (!item) return base;
  const data = isPlainObject(item.data) ? item.data : {};
  return {
    nickname: typeof data.nickname === 'string' ? data.nickname : '',
    preferredCoachId: COACH_IDS.includes(data.preferredCoachId) ? data.preferredCoachId : null,
    preferredLevel: LEVELS.includes(data.preferredLevel) ? data.preferredLevel : null,
    entitlement: normalizeEntitlement(data.entitlement),
    gymCode: normalizeGymCode(data.gymCode),
    updatedAt: typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? Math.trunc(item.updatedAt) : 0,
  };
}

export function profileItem(pk, profile) {
  const sk = 'PROFILE';
  const updatedAt = Math.trunc(profile.updatedAt);
  return {
    pk,
    sk,
    type: 'profile',
    updatedAt,
    data: {
      nickname: profile.nickname,
      preferredCoachId: profile.preferredCoachId ?? null,
      preferredLevel: profile.preferredLevel ?? null,
      entitlement: normalizeEntitlement(profile.entitlement),
      gymCode: normalizeGymCode(profile.gymCode),
    },
    gsi1pk: pk,
    gsi1sk: gsi1Sk(updatedAt, sk),
  };
}

// ---------------------------------------------------------------------------
// 검증 — 세션
// ---------------------------------------------------------------------------
export function validateSessionRecord(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: '세션은 객체여야 합니다.' };
  if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) {
    return { ok: false, error: 'id 는 영문·숫자·_.:- 조합 1~64자여야 합니다.' };
  }
  if (!isIsoDateString(raw.startedAt) || !isIsoDateString(raw.endedAt)) {
    return { ok: false, error: 'startedAt/endedAt 은 ISO 시각 문자열이어야 합니다.' };
  }
  if (typeof raw.dateKey !== 'string' || !DATE_KEY_PATTERN.test(raw.dateKey)) {
    return { ok: false, error: 'dateKey 는 YYYY-MM-DD 형식이어야 합니다.' };
  }
  if (typeof raw.routineName !== 'string' || !raw.routineName.trim() || raw.routineName.trim().length > 40) {
    return { ok: false, error: 'routineName 은 1~40자 문자열이어야 합니다.' };
  }
  if (!LEVELS.includes(raw.level)) return { ok: false, error: 'level 값이 올바르지 않습니다.' };
  if (!COACH_IDS.includes(raw.coachId)) return { ok: false, error: 'coachId 값이 올바르지 않습니다.' };

  const rounds = nonNegInt(raw.rounds);
  const totalPlannedRounds = nonNegInt(raw.totalPlannedRounds);
  const durationSec = nonNegInt(raw.durationSec);
  const calories = nonNegInt(raw.calories);
  const punches = nonNegInt(raw.punches);
  if ([rounds, totalPlannedRounds, durationSec, calories, punches].some((n) => n === null)) {
    return { ok: false, error: '라운드·시간·칼로리·펀치 수는 0 이상의 정수여야 합니다.' };
  }
  if (typeof raw.completed !== 'boolean') return { ok: false, error: 'completed 는 불리언이어야 합니다.' };
  // 옵셔널 드릴 필드 — 있으면 알려진 드릴 id 여야 한다 (기존 세션에는 없어도 됨)
  let drillId = null;
  if (raw.drillId !== undefined && raw.drillId !== null) {
    if (!DRILL_IDS.includes(raw.drillId)) return { ok: false, error: 'drillId 값이 올바르지 않습니다.' };
    drillId = raw.drillId;
  }

  const updatedAt = toInt(raw.updatedAt);
  if (updatedAt === null || updatedAt <= 0) return { ok: false, error: 'updatedAt 은 양의 정수(ms)여야 합니다.' };

  let deletedAt = null;
  if (raw.deletedAt !== undefined && raw.deletedAt !== null) {
    const d = toInt(raw.deletedAt);
    if (d === null || d <= 0) return { ok: false, error: 'deletedAt 은 양의 정수(ms)이거나 null 이어야 합니다.' };
    deletedAt = d;
  }

  return {
    ok: true,
    value: {
      id: raw.id,
      startedAt: raw.startedAt,
      endedAt: raw.endedAt,
      dateKey: raw.dateKey,
      routineName: raw.routineName.trim().slice(0, 40),
      level: raw.level,
      coachId: raw.coachId,
      rounds,
      totalPlannedRounds,
      durationSec,
      calories,
      punches,
      completed: raw.completed,
      ...(drillId ? { drillId } : {}),
      updatedAt,
      deletedAt,
    },
  };
}

// ---------------------------------------------------------------------------
// 검증 — 내 콤보
// ---------------------------------------------------------------------------
export function validateComboRecord(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: '콤보는 객체여야 합니다.' };
  if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) {
    return { ok: false, error: 'id 는 영문·숫자·_.:- 조합 1~64자여야 합니다.' };
  }
  if (!LEVELS.includes(raw.level)) return { ok: false, error: 'level 값이 올바르지 않습니다.' };
  if (!Array.isArray(raw.tokens) || raw.tokens.length < 2 || raw.tokens.length > 8) {
    return { ok: false, error: 'tokens 는 2~8개의 펀치 토큰 배열이어야 합니다.' };
  }
  if (raw.tokens.some((t) => !PUNCH_TOKENS.includes(t))) {
    return { ok: false, error: '알 수 없는 펀치 토큰이 포함되어 있습니다.' };
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > MAX_COMBO_NAME_LENGTH) {
    return { ok: false, error: `name 은 1~${MAX_COMBO_NAME_LENGTH}자 문자열이어야 합니다.` };
  }
  if (typeof raw.hint !== 'string' || raw.hint.trim().length > MAX_COMBO_HINT_LENGTH) {
    return { ok: false, error: `hint 는 ${MAX_COMBO_HINT_LENGTH}자 이하 문자열이어야 합니다.` };
  }
  const updatedAt = toInt(raw.updatedAt);
  if (updatedAt === null || updatedAt <= 0) return { ok: false, error: 'updatedAt 은 양의 정수(ms)여야 합니다.' };
  let deletedAt = null;
  if (raw.deletedAt !== undefined && raw.deletedAt !== null) {
    const d = toInt(raw.deletedAt);
    if (d === null || d <= 0) return { ok: false, error: 'deletedAt 은 양의 정수(ms)이거나 null 이어야 합니다.' };
    deletedAt = d;
  }
  return {
    ok: true,
    value: {
      id: raw.id,
      level: raw.level,
      name: raw.name.trim().slice(0, MAX_COMBO_NAME_LENGTH),
      tokens: [...raw.tokens],
      hint: (raw.hint.trim() || '내가 만든 콤보 — 리듬을 타고 이어 쳐 보자!').slice(0, MAX_COMBO_HINT_LENGTH),
      custom: true,
      updatedAt,
      deletedAt,
    },
  };
}

// ---------------------------------------------------------------------------
// 검증 — 프로필
// ---------------------------------------------------------------------------
/** 동기화(POST /sync)로 올라오는 프로필 — 읽기 전용 entitlement/gymCode 는 받지 않는다 */
export function validateProfileRecord(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: '프로필은 객체여야 합니다.' };
  if (raw.nickname !== undefined && typeof raw.nickname !== 'string') {
    return { ok: false, error: 'nickname 은 문자열이어야 합니다.' };
  }
  const nickname = typeof raw.nickname === 'string' ? raw.nickname.trim() : '';
  if (nickname.length > MAX_NICKNAME_LENGTH) {
    return { ok: false, error: `nickname 은 ${MAX_NICKNAME_LENGTH}자 이하여야 합니다.` };
  }
  const preferredCoachId =
    raw.preferredCoachId === undefined || raw.preferredCoachId === null ? null : raw.preferredCoachId;
  if (preferredCoachId !== null && !COACH_IDS.includes(preferredCoachId)) {
    return { ok: false, error: 'preferredCoachId 값이 올바르지 않습니다.' };
  }
  const preferredLevel = raw.preferredLevel === undefined || raw.preferredLevel === null ? null : raw.preferredLevel;
  if (preferredLevel !== null && !LEVELS.includes(preferredLevel)) {
    return { ok: false, error: 'preferredLevel 값이 올바르지 않습니다.' };
  }
  const updatedAt = toInt(raw.updatedAt);
  if (updatedAt === null || updatedAt <= 0) return { ok: false, error: 'updatedAt 은 양의 정수(ms)여야 합니다.' };
  return { ok: true, value: { nickname, preferredCoachId, preferredLevel, updatedAt } };
}

/**
 * PUT /me 본문 검증.
 * nickname / preferredCoachId / preferredLevel / updatedAt 만 읽는다.
 * entitlement · gymCode 는 서버 전용 읽기 필드라서 본문에 있어도 조용히 무시한다.
 */
export function validateMePatch(body) {
  if (!isPlainObject(body)) return { ok: false, error: 'INVALID_BODY', details: ['본문은 JSON 객체여야 합니다.'] };
  const details = [];
  const patch = {};

  if ('nickname' in body) {
    if (typeof body.nickname !== 'string') details.push('nickname 은 문자열이어야 합니다.');
    else if (body.nickname.trim().length > MAX_NICKNAME_LENGTH) {
      details.push(`nickname 은 ${MAX_NICKNAME_LENGTH}자 이하여야 합니다.`);
    } else patch.nickname = body.nickname.trim();
  }
  if ('preferredCoachId' in body) {
    if (body.preferredCoachId !== null && !COACH_IDS.includes(body.preferredCoachId)) {
      details.push('preferredCoachId 값이 올바르지 않습니다.');
    } else patch.preferredCoachId = body.preferredCoachId;
  }
  if ('preferredLevel' in body) {
    if (body.preferredLevel !== null && !LEVELS.includes(body.preferredLevel)) {
      details.push('preferredLevel 값이 올바르지 않습니다.');
    } else patch.preferredLevel = body.preferredLevel;
  }

  let updatedAt = null;
  if ('updatedAt' in body && body.updatedAt !== undefined) {
    const n = toInt(body.updatedAt);
    if (n === null || n <= 0) details.push('updatedAt 은 양의 정수(ms)여야 합니다.');
    else updatedAt = n;
  }

  if (details.length) return { ok: false, error: 'INVALID_BODY', details };
  return { ok: true, value: { patch, updatedAt } };
}

// ---------------------------------------------------------------------------
// 동기화 요청 검증
// ---------------------------------------------------------------------------
export function validateSyncPush(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'INVALID_BODY', details: ['본문은 JSON 객체여야 합니다.'] };
  }
  const details = [];
  const value = { profile: null, sessions: [], customCombos: [], since: null };

  if (body.since !== undefined && body.since !== null) {
    const n = toInt(body.since);
    if (n === null || n < 0) details.push('since 는 0 이상의 숫자(ms)여야 합니다.');
    else value.since = n;
  }
  if (body.profile !== undefined && body.profile !== null) {
    const p = validateProfileRecord(body.profile);
    if (!p.ok) details.push(`profile: ${p.error}`);
    else value.profile = p.value;
  }
  for (const [key, max, validator] of [
    ['sessions', MAX_PUSH_SESSIONS, validateSessionRecord],
    ['customCombos', MAX_PUSH_COMBOS, validateComboRecord],
  ]) {
    if (body[key] === undefined) continue;
    if (!Array.isArray(body[key])) {
      details.push(`${key} 는 배열이어야 합니다.`);
      continue;
    }
    if (body[key].length > max) {
      details.push(`${key} 는 한 번에 ${max}개까지 보낼 수 있습니다.`);
      continue;
    }
    const seen = new Set();
    body[key].forEach((raw, i) => {
      const v = validator(raw);
      if (!v.ok) details.push(`${key}[${i}]: ${v.error}`);
      else if (seen.has(v.value.id)) details.push(`${key}[${i}]: 중복 id ${v.value.id}`);
      else {
        seen.add(v.value.id);
        value[key].push(v.value);
      }
    });
  }
  if (details.length) return { ok: false, error: 'INVALID_RECORD', details };
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// LWW 병합 규칙
// ---------------------------------------------------------------------------
/** incoming 이 existing 을 대체해야 하면 true (updatedAt 큰 쪽, 동시각이면 톰스톤 우선) */
export function lwwWins(incoming, existing) {
  if (!existing) return true;
  if (incoming.updatedAt !== existing.updatedAt) return incoming.updatedAt > existing.updatedAt;
  const inDel = incoming.deletedAt != null;
  const exDel = existing.deletedAt != null;
  if (inDel !== exDel) return inDel;
  return false;
}

// ---------------------------------------------------------------------------
// DynamoDB 아이템 변환
// ---------------------------------------------------------------------------
export function sessionItem(pk, rec) {
  const sk = `SESSION#${rec.id}`;
  const { updatedAt, deletedAt, ...data } = rec;
  const item = {
    pk,
    sk,
    type: 'session',
    id: rec.id,
    updatedAt,
    data,
    gsi1pk: pk,
    gsi1sk: gsi1Sk(updatedAt, sk),
  };
  if (deletedAt != null) {
    item.deletedAt = deletedAt;
    item.ttl = Math.floor(deletedAt / 1000) + TOMBSTONE_TTL_SECONDS;
  }
  return item;
}

export function comboItem(pk, rec) {
  const sk = `COMBO#${rec.id}`;
  const { updatedAt, deletedAt, ...data } = rec;
  const item = {
    pk,
    sk,
    type: 'combo',
    id: rec.id,
    updatedAt,
    data: { ...data, custom: true },
    gsi1pk: pk,
    gsi1sk: gsi1Sk(updatedAt, sk),
  };
  if (deletedAt != null) {
    item.deletedAt = deletedAt;
    item.ttl = Math.floor(deletedAt / 1000) + TOMBSTONE_TTL_SECONDS;
  }
  return item;
}

export function recordFromItem(item) {
  const data = isPlainObject(item?.data) ? item.data : {};
  const rec = { ...data, id: item.id, updatedAt: item.updatedAt };
  if (item.deletedAt != null) rec.deletedAt = item.deletedAt;
  return rec;
}

// ---------------------------------------------------------------------------
// 서비스 연산 (repo 주입)
// ---------------------------------------------------------------------------
export async function getProfile(repo, pk) {
  const item = await repo.get(pk, 'PROFILE');
  return profileFromItem(item);
}

/** GET /me */
export async function getMe(repo, sub) {
  const pk = userPk(sub);
  const profile = await getProfile(repo, pk);
  return { ok: true, value: { profile } };
}

/** PUT /me — 부분 갱신, 클라이언트는 editable 필드만 바꿀 수 있다 */
export async function putMe(repo, sub, body, now = Date.now()) {
  const check = validateMePatch(body);
  if (!check.ok) return check;
  const pk = userPk(sub);
  const existing = await getProfile(repo, pk);
  const { patch, updatedAt: providedUpdatedAt } = check.value;

  if (Object.keys(patch).length === 0) {
    // 바뀔 editable 필드가 없다 (예: entitlement 만 보낸 경우) → 그대로 반환
    return { ok: true, value: { applied: false, profile: existing } };
  }

  const updatedAt = Math.max(providedUpdatedAt ?? now, now);
  if (existing.updatedAt > 0 && updatedAt <= existing.updatedAt) {
    return { ok: true, value: { applied: false, profile: existing } };
  }

  const next = {
    ...existing,
    ...patch,
    // 서버 전용 읽기 필드는 기존 값을 그대로 유지한다
    entitlement: existing.entitlement,
    gymCode: existing.gymCode,
    updatedAt,
  };
  const res = await repo.putIfNewer(profileItem(pk, next));
  if (res.ok) return { ok: true, value: { applied: true, profile: next } };
  return { ok: true, value: { applied: false, profile: await getProfile(repo, pk) } };
}

/** since(ms) 초과 레코드 + 프로필을 모아 내려준다 */
export async function pullSince(repo, pk, sinceMs, now = Date.now()) {
  const items = await repo.queryByGsi1(pk, sinceMs);
  const sessions = [];
  const customCombos = [];
  for (const item of items) {
    if (item.type === 'session') sessions.push(recordFromItem(item));
    else if (item.type === 'combo') customCombos.push(recordFromItem(item));
  }
  // 프로필은 gsi1 에도 있지만 편의상 단건 조회 결과를 updatedAt 기준으로 거른다
  const profile = await getProfile(repo, pk);
  return {
    serverTime: now,
    profile: profile.updatedAt > sinceMs ? profile : null,
    sessions,
    customCombos,
  };
}

/** GET /sync?since=... */
export async function getSync(repo, sub, sinceMs, now = Date.now()) {
  if (typeof sinceMs !== 'number' || !Number.isFinite(sinceMs) || sinceMs < 0) {
    return { ok: false, error: 'INVALID_QUERY', details: ['since 는 0 이상의 숫자(ms)여야 합니다.'] };
  }
  const pk = userPk(sub);
  return { ok: true, value: await pullSince(repo, pk, Math.trunc(sinceMs), now) };
}

/** POST /sync — 배치 멱등 upsert(LWW) 후 since 초과분을 내려준다 */
export async function postSync(repo, sub, body, now = Date.now()) {
  const check = validateSyncPush(body);
  if (!check.ok) return check;
  const pk = userPk(sub);
  const { profile, sessions, customCombos, since } = check.value;

  const applied = { profile: false, sessions: 0, customCombos: 0 };
  const skipped = { profile: false, sessions: 0, customCombos: 0 };

  if (profile) {
    // 서버 전용 읽기 필드(entitlement/gymCode)는 기존 값(없으면 기본값)을 유지한다
    const existing = await getProfile(repo, pk);
    const next = {
      ...profile,
      entitlement: existing.entitlement,
      gymCode: existing.gymCode,
    };
    const res = await repo.putIfNewer(profileItem(pk, next));
    if (res.ok) applied.profile = true;
    else skipped.profile = true;
  }

  for (const rec of sessions) {
    const res = await repo.putIfNewer(sessionItem(pk, rec));
    if (res.ok) applied.sessions += 1;
    else skipped.sessions += 1;
  }
  for (const rec of customCombos) {
    const res = await repo.putIfNewer(comboItem(pk, rec));
    if (res.ok) applied.customCombos += 1;
    else skipped.customCombos += 1;
  }

  const pulled = await pullSince(repo, pk, since ?? 0, now);
  return { ok: true, value: { serverTime: now, applied, skipped, ...pulled } };
}
