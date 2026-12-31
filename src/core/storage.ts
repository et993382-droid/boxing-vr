/**
 * 로컬 저장 데이터(AppData)의 스키마·직렬화·불변 업데이트 (순수 모듈).
 * AsyncStorage 입출력은 src/storage/appStorage.ts 가 담당한다.
 */

import { DEFAULT_COACH_ID, isCoachId } from './coaches';
import { MAX_CUSTOM_COMBOS, isLevel, sanitizeCustomCombo } from './combos';
import { isDrillId } from './drills';
import { isDateKey, toDateKey } from './streak';
import { t } from '../i18n';
import type { CoachId, Combo, Session } from './types';

export const APP_DATA_KEY = '@okboxing-trainer/app-data:v2';
export const APP_DATA_VERSION = 2;
export const MAX_SESSIONS = 300;

export interface AppData {
  version: number;
  selectedCoachId: CoachId;
  soundEnabled: boolean;
  voiceEnabled: boolean;
  punchCounterEnabled: boolean;
  customCombos: Combo[];
  sessions: Session[];
}

export const DEFAULT_APP_DATA: AppData = {
  version: APP_DATA_VERSION,
  selectedCoachId: DEFAULT_COACH_ID,
  soundEnabled: true,
  voiceEnabled: true,
  punchCounterEnabled: false,
  customCombos: [],
  sessions: [],
};

export function createDefaultAppData(): AppData {
  return { ...DEFAULT_APP_DATA, customCombos: [], sessions: [] };
}

function toNonNegNumber(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function toNonNegInt(value: unknown, fallback = 0): number {
  return Math.trunc(toNonNegNumber(value, fallback));
}

/** 저장된 세션 한 건을 방어적으로 해석한다. 필수 필드가 깨졌으면 null. */
export function sanitizeSession(raw: unknown): Session | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.length === 0) return null;

  const startedAt = typeof obj.startedAt === 'string' ? obj.startedAt : '';
  const endedAt = typeof obj.endedAt === 'string' ? obj.endedAt : '';
  const endedMs = Date.parse(endedAt);
  if (Number.isNaN(Date.parse(startedAt)) || Number.isNaN(endedMs)) return null;

  let dateKey = typeof obj.dateKey === 'string' && isDateKey(obj.dateKey) ? obj.dateKey : '';
  if (!dateKey) dateKey = toDateKey(new Date(endedMs));

  const rounds = toNonNegInt(obj.rounds);
  const totalPlannedRounds = toNonNegInt(obj.totalPlannedRounds);

  const session: Session = {
    id: obj.id,
    startedAt,
    endedAt,
    dateKey,
    routineName:
      typeof obj.routineName === 'string' && obj.routineName.trim()
        ? obj.routineName.trim().slice(0, 40)
        : t('storage.defaultRoutineName'),
    level: isLevel(obj.level) ? obj.level : 'intermediate',
    coachId: isCoachId(obj.coachId) ? obj.coachId : DEFAULT_COACH_ID,
    rounds,
    totalPlannedRounds,
    durationSec: toNonNegInt(obj.durationSec),
    calories: toNonNegInt(obj.calories),
    punches: toNonNegInt(obj.punches),
    completed:
      typeof obj.completed === 'boolean'
        ? obj.completed
        : totalPlannedRounds > 0 && rounds >= totalPlannedRounds,
  };
  // 옵셔널 드릴 필드 — 저장된 값이 유효할 때만 유지한다 (기존 세션 스키마와 호환)
  if (isDrillId(obj.drillId)) session.drillId = obj.drillId;
  if (session.drillId && typeof obj.drillName === 'string' && obj.drillName.trim()) {
    session.drillName = obj.drillName.trim().slice(0, 40);
  }
  return session;
}

/** 저장된 JSON 문자열을 관대하게 해석한다. 깨진 값은 기본값/드롭. */
export function parseAppData(raw: string | null): AppData {
  const base = createDefaultAppData();
  if (!raw) return base;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return base;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return base;
  const data = parsed as Record<string, unknown>;

  const selectedCoachId = isCoachId(data.selectedCoachId) ? data.selectedCoachId : base.selectedCoachId;
  const soundEnabled = typeof data.soundEnabled === 'boolean' ? data.soundEnabled : base.soundEnabled;
  const voiceEnabled = typeof data.voiceEnabled === 'boolean' ? data.voiceEnabled : base.voiceEnabled;
  const punchCounterEnabled =
    typeof data.punchCounterEnabled === 'boolean' ? data.punchCounterEnabled : base.punchCounterEnabled;

  const customCombos: Combo[] = [];
  if (Array.isArray(data.customCombos)) {
    const seen = new Set<string>();
    for (const item of data.customCombos) {
      const combo = sanitizeCustomCombo(item);
      if (!combo || seen.has(combo.id)) continue;
      seen.add(combo.id);
      customCombos.push(combo);
      if (customCombos.length >= MAX_CUSTOM_COMBOS) break;
    }
  }

  const sessions: Session[] = [];
  if (Array.isArray(data.sessions)) {
    const seen = new Set<string>();
    for (const item of data.sessions) {
      const session = sanitizeSession(item);
      if (!session || seen.has(session.id)) continue;
      seen.add(session.id);
      sessions.push(session);
    }
    sessions.sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
    if (sessions.length > MAX_SESSIONS) sessions.length = MAX_SESSIONS;
  }

  return {
    version: APP_DATA_VERSION,
    selectedCoachId,
    soundEnabled,
    voiceEnabled,
    punchCounterEnabled,
    customCombos,
    sessions,
  };
}

export function serializeAppData(data: AppData): string {
  return JSON.stringify({
    version: APP_DATA_VERSION,
    selectedCoachId: data.selectedCoachId,
    soundEnabled: data.soundEnabled,
    voiceEnabled: data.voiceEnabled,
    punchCounterEnabled: data.punchCounterEnabled,
    customCombos: data.customCombos,
    sessions: data.sessions,
  });
}

/** 최신 세션을 맨 앞에 추가한다 (중복 id 무시, 최대 MAX_SESSIONS). */
export function addSession(data: AppData, session: Session): AppData {
  const clean = sanitizeSession(session);
  if (!clean) return data;
  if (data.sessions.some((s) => s.id === clean.id)) return data;
  const sessions = [clean, ...data.sessions].slice(0, MAX_SESSIONS);
  return { ...data, sessions };
}

/** 운동 기록만 비운다 (설정·내 콤보·선택 코치는 유지). */
export function clearSessions(data: AppData): AppData {
  if (data.sessions.length === 0) return data;
  return { ...data, sessions: [] };
}

export function addCustomCombo(data: AppData, combo: Combo): AppData {
  const clean = sanitizeCustomCombo(combo);
  if (!clean) return data;
  if (data.customCombos.some((c) => c.id === clean.id)) return data;
  const customCombos = [clean, ...data.customCombos].slice(0, MAX_CUSTOM_COMBOS);
  return { ...data, customCombos };
}

export function removeCustomCombo(data: AppData, id: string): AppData {
  const customCombos = data.customCombos.filter((c) => c.id !== id);
  if (customCombos.length === data.customCombos.length) return data;
  return { ...data, customCombos };
}

/** 클라우드 동기화가 돌려준 병합 결과 (selectedCoachId 는 선택) */
export interface SyncedDataPatch {
  sessions: Session[];
  customCombos: Combo[];
  selectedCoachId?: CoachId;
}

/**
 * 클라우드 병합 결과를 로컬 AppData 에 반영한다.
 * 설정값·토글은 그대로 두고 세션·내 콤보·선택 코치만 교체한다. 바뀐 내용이 없으면 같은 객체를 돌려준다.
 */
export function applySyncedData(data: AppData, patch: SyncedDataPatch): AppData {
  const sessions: Session[] = [];
  const seenSessions = new Set<string>();
  for (const raw of patch.sessions) {
    const session = sanitizeSession(raw);
    if (!session || seenSessions.has(session.id)) continue;
    seenSessions.add(session.id);
    sessions.push(session);
  }
  sessions.sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
  if (sessions.length > MAX_SESSIONS) sessions.length = MAX_SESSIONS;

  const customCombos: Combo[] = [];
  const seenCombos = new Set<string>();
  for (const raw of patch.customCombos) {
    const combo = sanitizeCustomCombo(raw);
    if (!combo || seenCombos.has(combo.id)) continue;
    seenCombos.add(combo.id);
    customCombos.push(combo);
    if (customCombos.length >= MAX_CUSTOM_COMBOS) break;
  }

  const selectedCoachId =
    patch.selectedCoachId !== undefined && isCoachId(patch.selectedCoachId)
      ? patch.selectedCoachId
      : data.selectedCoachId;

  if (
    selectedCoachId === data.selectedCoachId &&
    JSON.stringify(sessions) === JSON.stringify(data.sessions) &&
    JSON.stringify(customCombos) === JSON.stringify(data.customCombos)
  ) {
    return data;
  }
  return { ...data, selectedCoachId, sessions, customCombos };
}

export type AppSettingsPatch = Partial<
  Pick<AppData, 'selectedCoachId' | 'soundEnabled' | 'voiceEnabled' | 'punchCounterEnabled'>
>;

export function updateAppSettings(data: AppData, patch: AppSettingsPatch): AppData {
  const next: AppData = { ...data };
  let changed = false;
  if (patch.selectedCoachId !== undefined && isCoachId(patch.selectedCoachId) && patch.selectedCoachId !== data.selectedCoachId) {
    next.selectedCoachId = patch.selectedCoachId;
    changed = true;
  }
  if (typeof patch.soundEnabled === 'boolean' && patch.soundEnabled !== data.soundEnabled) {
    next.soundEnabled = patch.soundEnabled;
    changed = true;
  }
  if (typeof patch.voiceEnabled === 'boolean' && patch.voiceEnabled !== data.voiceEnabled) {
    next.voiceEnabled = patch.voiceEnabled;
    changed = true;
  }
  if (
    typeof patch.punchCounterEnabled === 'boolean' &&
    patch.punchCounterEnabled !== data.punchCounterEnabled
  ) {
    next.punchCounterEnabled = patch.punchCounterEnabled;
    changed = true;
  }
  return changed ? next : data;
}
