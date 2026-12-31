/**
 * 클라우드 동기화 순수 엔진 (React Native·Expo 비의존 — vitest 로 전부 검증).
 *
 * - 로컬 AppData(sessions · customCombos · selectedCoachId)와 SyncState(로컬 미러 + 타임스탬프)를
 *   reconcileLocal 로 맞춘 뒤, POST /sync 로 올리고 GET/POST 응답을 LWW 로 병합한다.
 * - 규칙: updatedAt 이 큰 쪽이 이기고, 같으면 삭제(톰스톤, deletedAt)가 이긴다. (서버 aws/src/sync.mjs 와 동일)
 * - 삭제는 deletedAt 톰스톤으로 남겨 다른 기기의 부활을 막는다.
 * - 프로필의 entitlement · gymCode 는 서버 전용 읽기 필드다 — push payload 에 절대 넣지 않는다.
 */

import { isCoachId } from '../core/coaches';
import { tKey } from '../i18n';
import { MAX_CUSTOM_COMBOS, isLevel, sanitizeCustomCombo } from '../core/combos';
import { MAX_SESSIONS, sanitizeSession, type AppData } from '../core/storage';
import type { CoachId, Combo, Level, Session } from '../core/types';

export const SYNC_STATE_VERSION = 1;
export const MAX_NICKNAME_LENGTH = 24;
export const MAX_GYM_CODE_LENGTH = 32;

/** 향후 유료화 확장 슬롯 — 제휴 체육관 회원 무료 + 외부 유저 1회 결제 평생 소장 */
export type Entitlement = 'free' | 'gym_member' | 'lifetime_pro';
export const ENTITLEMENTS: Entitlement[] = ['free', 'gym_member', 'lifetime_pro'];
export const DEFAULT_ENTITLEMENT: Entitlement = 'free';
export const ENTITLEMENT_LABELS: Record<Entitlement, string> = {
  get free() { return tKey('sync.entitlement.free'); },
  get gym_member() { return tKey('sync.entitlement.gym_member'); },
  get lifetime_pro() { return tKey('sync.entitlement.lifetime_pro'); },
};

export function isEntitlement(value: unknown): value is Entitlement {
  return value === 'free' || value === 'gym_member' || value === 'lifetime_pro';
}

/** 로컬에서 수정 가능한 프로필 필드 */
export interface SyncProfileData {
  nickname: string;
  preferredCoachId: CoachId | null;
  preferredLevel: Level | null;
}

export interface SyncProfile extends SyncProfileData {
  /** 서버 전용 읽기 필드 (클라이언트 PUT/push 로 보내지 않는다) */
  entitlement: Entitlement;
  gymCode: string | null;
  updatedAt: number;
}

export interface RecordStamp {
  updatedAt: number;
  /** 값이 있으면 소프트 삭제(톰스톤) */
  deletedAt?: number | null;
}

export type SessionRecord = Session & RecordStamp;
export type ComboRecord = Combo & RecordStamp;

export interface SyncState {
  version: 1;
  /** 마지막으로 성공한 동기화의 서버 시각(ms). 0 이면 아직 동기화 전 */
  lastSyncedAt: number;
  profile: SyncProfile;
  sessions: SessionRecord[];
  customCombos: ComboRecord[];
}

/** 서버로 보내는 프로필 — 읽기 전용 entitlement/gymCode 는 빠진다 */
export type PushProfile = SyncProfileData & { updatedAt: number };

export interface SyncPushPayload {
  profile?: PushProfile;
  sessions: SessionRecord[];
  customCombos: ComboRecord[];
  since?: number;
}

export interface SyncResponse {
  serverTime: number;
  profile: SyncProfile | null;
  sessions: SessionRecord[];
  customCombos: ComboRecord[];
}

/** 앱 AppData 에 반영할 병합 결과 */
export interface SyncDataPatch {
  sessions: Session[];
  customCombos: Combo[];
  selectedCoachId?: CoachId;
}

/** reconcileLocal 이 필요한 만큼의 로컬 앱 데이터 */
export type SyncableLocalData = Pick<AppData, 'sessions' | 'customCombos' | 'selectedCoachId'>;

export interface ApplyServerResult {
  state: SyncState;
  patch: SyncDataPatch;
}

// ---------------------------------------------------------------------------
// 기본값 · 방어적 파싱
// ---------------------------------------------------------------------------
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toNonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0;
}

function toPositiveInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : null;
}

export function createDefaultProfile(): SyncProfile {
  return {
    nickname: '',
    preferredCoachId: null,
    preferredLevel: null,
    entitlement: DEFAULT_ENTITLEMENT,
    gymCode: null,
    updatedAt: 0,
  };
}

export function createEmptySyncState(): SyncState {
  return {
    version: SYNC_STATE_VERSION,
    lastSyncedAt: 0,
    profile: createDefaultProfile(),
    sessions: [],
    customCombos: [],
  };
}

export function sanitizeProfile(raw: unknown): SyncProfile {
  const obj = isPlainObject(raw) ? raw : {};
  const nickname =
    typeof obj.nickname === 'string' ? obj.nickname.trim().slice(0, MAX_NICKNAME_LENGTH) : '';
  return {
    nickname,
    preferredCoachId: isCoachId(obj.preferredCoachId) ? obj.preferredCoachId : null,
    preferredLevel: isLevel(obj.preferredLevel) ? obj.preferredLevel : null,
    entitlement: isEntitlement(obj.entitlement) ? obj.entitlement : DEFAULT_ENTITLEMENT,
    gymCode: typeof obj.gymCode === 'string' && obj.gymCode.trim() ? obj.gymCode.trim().slice(0, MAX_GYM_CODE_LENGTH) : null,
    updatedAt: toNonNegInt(obj.updatedAt),
  };
}

export function sanitizeSessionRecord(raw: unknown): SessionRecord | null {
  const base = sanitizeSession(raw);
  const updatedAt = toPositiveInt(isPlainObject(raw) ? raw.updatedAt : undefined);
  if (!base || updatedAt === null) return null;
  const deletedAt = toPositiveInt(isPlainObject(raw) ? raw.deletedAt : undefined);
  return deletedAt === null ? { ...base, updatedAt } : { ...base, updatedAt, deletedAt };
}

export function sanitizeComboRecord(raw: unknown): ComboRecord | null {
  const base = sanitizeCustomCombo(raw);
  const updatedAt = toPositiveInt(isPlainObject(raw) ? raw.updatedAt : undefined);
  if (!base || updatedAt === null) return null;
  const deletedAt = toPositiveInt(isPlainObject(raw) ? raw.deletedAt : undefined);
  return deletedAt === null ? { ...base, updatedAt } : { ...base, updatedAt, deletedAt };
}

/** 저장된 JSON 문자열을 관대하게 해석한다 (깨진 값은 기본값/드롭) */
export function parseSyncState(raw: string | null): SyncState {
  const base = createEmptySyncState();
  if (!raw) return base;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return base;
  }
  if (!isPlainObject(parsed)) return base;

  const sessions = new Map<string, SessionRecord>();
  if (Array.isArray(parsed.sessions)) {
    for (const item of parsed.sessions) {
      const rec = sanitizeSessionRecord(item);
      if (!rec) continue;
      const cur = sessions.get(rec.id);
      if (!cur || lwwWins(rec, cur)) sessions.set(rec.id, rec);
    }
  }
  const customCombos = new Map<string, ComboRecord>();
  if (Array.isArray(parsed.customCombos)) {
    for (const item of parsed.customCombos) {
      const rec = sanitizeComboRecord(item);
      if (!rec) continue;
      const cur = customCombos.get(rec.id);
      if (!cur || lwwWins(rec, cur)) customCombos.set(rec.id, rec);
    }
  }

  return {
    version: SYNC_STATE_VERSION,
    lastSyncedAt: toNonNegInt(parsed.lastSyncedAt),
    profile: sanitizeProfile(parsed.profile),
    sessions: [...sessions.values()],
    customCombos: [...customCombos.values()],
  };
}

export function serializeSyncState(state: SyncState): string {
  return JSON.stringify({
    version: SYNC_STATE_VERSION,
    lastSyncedAt: state.lastSyncedAt,
    profile: state.profile,
    sessions: state.sessions,
    customCombos: state.customCombos,
  });
}

export function stripSessionRecord(rec: SessionRecord): Session {
  return sanitizeSession(rec) as Session;
}

export function stripComboRecord(rec: ComboRecord): Combo {
  return sanitizeCustomCombo(rec) as Combo;
}

// ---------------------------------------------------------------------------
// LWW
// ---------------------------------------------------------------------------
/** incoming 이 existing 을 대체해야 하면 true — updatedAt 큰 쪽, 동시각이면 톰스톤 우선 */
export function lwwWins(
  incoming: { updatedAt: number; deletedAt?: number | null },
  existing: { updatedAt: number; deletedAt?: number | null } | undefined | null,
): boolean {
  if (!existing) return true;
  if (incoming.updatedAt !== existing.updatedAt) return incoming.updatedAt > existing.updatedAt;
  const inDel = incoming.deletedAt != null;
  const exDel = existing.deletedAt != null;
  if (inDel !== exDel) return inDel;
  return false;
}

export function mergeRecords<T extends RecordStamp & { id: string }>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>();
  for (const rec of local) map.set(rec.id, rec);
  for (const rec of remote) {
    const cur = map.get(rec.id);
    if (!cur || lwwWins(rec, cur)) map.set(rec.id, rec);
  }
  return [...map.values()];
}

/**
 * 프로필 병합.
 * - updatedAt 이 큰 쪽이 이긴다.
 * - 로컬이 더 새로워도 서버 전용 읽기 필드(entitlement · gymCode)는 서버 응답을 따른다.
 * - 동시각이면 서버가 확정한 값을 쓴다.
 */
export function mergeProfile(local: SyncProfile | null, remote: SyncProfile | null): SyncProfile | null {
  if (!local && !remote) return null;
  if (!remote) return sanitizeProfile(local);
  const r = sanitizeProfile(remote);
  if (!local) return r;
  const l = sanitizeProfile(local);
  if (r.updatedAt >= l.updatedAt) return r;
  return { ...l, entitlement: r.entitlement, gymCode: r.gymCode };
}

/** 닉네임 등 로컬 프로필 편집 — updatedAt 을 단조 증가시켜 LWW 에서 이기게 한다 */
export function updateLocalProfile(
  state: SyncState,
  patch: Partial<SyncProfileData>,
  now: number = Date.now(),
): SyncState {
  const prev = state.profile;
  const nickname =
    patch.nickname !== undefined ? patch.nickname.trim().slice(0, MAX_NICKNAME_LENGTH) : prev.nickname;
  const preferredCoachId =
    patch.preferredCoachId !== undefined ? patch.preferredCoachId : prev.preferredCoachId;
  const preferredLevel =
    patch.preferredLevel !== undefined ? patch.preferredLevel : prev.preferredLevel;
  if (
    nickname === prev.nickname &&
    preferredCoachId === prev.preferredCoachId &&
    preferredLevel === prev.preferredLevel
  ) {
    return state;
  }
  return {
    ...state,
    profile: {
      ...prev,
      nickname,
      preferredCoachId,
      preferredLevel,
      updatedAt: Math.max(Math.trunc(now), prev.updatedAt + 1),
    },
  };
}

// ---------------------------------------------------------------------------
// 로컬 → SyncState
// ---------------------------------------------------------------------------
/**
 * 로컬 AppData 와 SyncState 를 맞춘다.
 * - 로컬에 새로 생긴 항목 → updatedAt = now 로 레코드 추가
 * - 로컬에서 사라진(초기화/삭제된) 항목 → deletedAt 톰스톤
 * - 선택 코치가 바뀌면(프로필을 이미 한 번 편집한 사용자) preferredCoachId 갱신
 */
export function reconcileLocal(state: SyncState, appData: SyncableLocalData, now: number = Date.now()): SyncState {
  const nowInt = Math.trunc(now);

  // ── 세션 ──
  const prevSessions = new Map(state.sessions.map((r) => [r.id, r]));
  const liveSessionIds = new Set<string>();
  const nextSessions: SessionRecord[] = [];
  for (const raw of appData.sessions) {
    const clean = sanitizeSession(raw);
    if (!clean) continue;
    liveSessionIds.add(clean.id);
    const existing = prevSessions.get(clean.id);
    if (!existing) {
      nextSessions.push({ ...clean, updatedAt: nowInt });
    } else if (existing.deletedAt) {
      // 로컬에 다시 살아있는 레코드가 있으면 톰스톤을 덮는다
      nextSessions.push({ ...clean, updatedAt: Math.max(nowInt, existing.updatedAt + 1) });
    } else if (JSON.stringify(sanitizeSession(existing)) !== JSON.stringify(clean)) {
      nextSessions.push({ ...clean, updatedAt: Math.max(nowInt, existing.updatedAt + 1) });
    } else {
      nextSessions.push(existing);
    }
  }
  for (const rec of state.sessions) {
    if (liveSessionIds.has(rec.id)) continue;
    if (rec.deletedAt) {
      nextSessions.push(rec);
    } else {
      const ts = Math.max(nowInt, rec.updatedAt + 1);
      nextSessions.push({ ...rec, updatedAt: ts, deletedAt: ts });
    }
  }

  // ── 내 콤보 ──
  const prevCombos = new Map(state.customCombos.map((r) => [r.id, r]));
  const liveComboIds = new Set<string>();
  const nextCombos: ComboRecord[] = [];
  for (const raw of appData.customCombos) {
    const clean = sanitizeCustomCombo(raw);
    if (!clean) continue;
    liveComboIds.add(clean.id);
    const existing = prevCombos.get(clean.id);
    if (!existing) {
      nextCombos.push({ ...clean, updatedAt: nowInt });
    } else if (existing.deletedAt) {
      nextCombos.push({ ...clean, updatedAt: Math.max(nowInt, existing.updatedAt + 1) });
    } else if (JSON.stringify(sanitizeCustomCombo(existing)) !== JSON.stringify(clean)) {
      nextCombos.push({ ...clean, updatedAt: Math.max(nowInt, existing.updatedAt + 1) });
    } else {
      nextCombos.push(existing);
    }
  }
  for (const rec of state.customCombos) {
    if (liveComboIds.has(rec.id)) continue;
    if (rec.deletedAt) {
      nextCombos.push(rec);
    } else {
      const ts = Math.max(nowInt, rec.updatedAt + 1);
      nextCombos.push({ ...rec, updatedAt: ts, deletedAt: ts });
    }
  }

  // ── 프로필(선택 코치) ──
  const prevProfile = state.profile;
  let profile = prevProfile;
  if (prevProfile.updatedAt > 0 && prevProfile.preferredCoachId !== appData.selectedCoachId) {
    profile = {
      ...prevProfile,
      preferredCoachId: appData.selectedCoachId,
      updatedAt: Math.max(nowInt, prevProfile.updatedAt + 1),
    };
  }

  return {
    ...state,
    profile,
    sessions: nextSessions,
    customCombos: nextCombos,
  };
}

// ---------------------------------------------------------------------------
// 올리기 / 내려받기
// ---------------------------------------------------------------------------
function toPushSession(rec: SessionRecord): SessionRecord | null {
  const base = sanitizeSession(rec);
  if (!base) return null;
  const out: SessionRecord = { ...base, updatedAt: rec.updatedAt };
  if (rec.deletedAt != null) out.deletedAt = rec.deletedAt;
  return out;
}

function toPushCombo(rec: ComboRecord): ComboRecord | null {
  const base = sanitizeCustomCombo(rec);
  if (!base) return null;
  const out: ComboRecord = { ...base, updatedAt: rec.updatedAt };
  if (rec.deletedAt != null) out.deletedAt = rec.deletedAt;
  return out;
}

/** POST /sync 본문 — 로컬 레코드는 전부 보내고(서버가 LWW 로 무시), since 이후 변경분만 내려받는다 */
export function buildPushPayload(state: SyncState, since: number = state.lastSyncedAt): SyncPushPayload {
  const payload: SyncPushPayload = {
    sessions: state.sessions.map(toPushSession).filter((r): r is SessionRecord => r !== null),
    customCombos: state.customCombos.map(toPushCombo).filter((r): r is ComboRecord => r !== null),
  };
  if (state.profile.updatedAt > 0) {
    // 읽기 전용 entitlement · gymCode 는 보내지 않는다
    payload.profile = {
      nickname: state.profile.nickname,
      preferredCoachId: state.profile.preferredCoachId,
      preferredLevel: state.profile.preferredLevel,
      updatedAt: state.profile.updatedAt,
    };
  }
  if (since > 0) payload.since = Math.trunc(since);
  return payload;
}

/** GET/POST /sync 응답을 로컬 SyncState 에 LWW 로 병합한다 */
export function applyServerResponse(
  state: SyncState,
  response: SyncResponse,
  now: number = Date.now(),
): ApplyServerResult {
  const remoteProfile = response.profile ? sanitizeProfile(response.profile) : null;
  const profile = mergeProfile(state.profile, remoteProfile) ?? createDefaultProfile();
  const remoteSessions = (Array.isArray(response.sessions) ? response.sessions : [])
    .map(sanitizeSessionRecord)
    .filter((r): r is SessionRecord => r !== null);
  const remoteCombos = (Array.isArray(response.customCombos) ? response.customCombos : [])
    .map(sanitizeComboRecord)
    .filter((r): r is ComboRecord => r !== null);

  const sessions = mergeRecords(state.sessions, remoteSessions);
  const customCombos = mergeRecords(state.customCombos, remoteCombos);
  const serverTime = toPositiveInt(response.serverTime) ?? Math.trunc(now);

  const nextState: SyncState = {
    version: SYNC_STATE_VERSION,
    lastSyncedAt: Math.max(state.lastSyncedAt, serverTime),
    profile,
    sessions,
    customCombos,
  };

  const liveSessions = sessions
    .filter((r) => r.deletedAt == null)
    .map(stripSessionRecord)
    .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt))
    .slice(0, MAX_SESSIONS);
  const liveCombos = customCombos
    .filter((r) => r.deletedAt == null)
    .map(stripComboRecord)
    .slice(0, MAX_CUSTOM_COMBOS);

  const patch: SyncDataPatch = { sessions: liveSessions, customCombos: liveCombos };
  if (profile.preferredCoachId && isCoachId(profile.preferredCoachId)) {
    patch.selectedCoachId = profile.preferredCoachId;
  }
  return { state: nextState, patch };
}
