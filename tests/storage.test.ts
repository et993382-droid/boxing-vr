import { describe, expect, it } from 'vitest';
import {
  APP_DATA_KEY,
  APP_DATA_VERSION,
  MAX_SESSIONS,
  addCustomCombo,
  addSession,
  clearSessions,
  createDefaultAppData,
  parseAppData,
  removeCustomCombo,
  sanitizeSession,
  serializeAppData,
  updateAppSettings,
  type AppData,
} from '../src/core/storage';
import { MAX_CUSTOM_COMBOS } from '../src/core/combos';
import type { Combo, Session } from '../src/core/types';

function makeSession(i: number, overrides: Partial<Session> = {}): Session {
  const day = String((i % 28) + 1).padStart(2, '0');
  const iso = `2026-12-${day}T07:${String(i % 60).padStart(2, '0')}:00.000Z`;
  return {
    id: `sess-${i}`,
    startedAt: iso,
    endedAt: iso,
    dateKey: `2026-12-${day}`,
    routineName: '스탠다드 복싱',
    level: 'intermediate',
    coachId: 'gwanjang',
    rounds: 3,
    totalPlannedRounds: 3,
    durationSec: 600,
    calories: 80,
    punches: 100 + i,
    completed: true,
    ...overrides,
  };
}

function makeCustom(i: number): Combo {
  return {
    id: `custom-${i}`,
    level: 'beginner',
    name: `내 콤보 ${i}`,
    tokens: ['jab', 'straight'],
    hint: '힌트',
    custom: true,
  };
}

describe('storage — 기본값/파싱', () => {
  it('저장 키와 버전이 v2 로 정의되어 있다', () => {
    expect(APP_DATA_KEY).toBe('@okboxing-trainer/app-data:v2');
    expect(APP_DATA_VERSION).toBe(2);
    const d = createDefaultAppData();
    expect(d).toEqual({
      version: 2,
      selectedCoachId: 'gwanjang',
      soundEnabled: true,
      voiceEnabled: true,
      punchCounterEnabled: false,
      customCombos: [],
      sessions: [],
    });
    // 기본값 객체의 배열이 공유되지 않는다
    d.sessions.push(makeSession(1));
    expect(createDefaultAppData().sessions).toHaveLength(0);
  });

  it('null/빈 문자열/깨진 JSON/배열 JSON 은 기본값으로 대체한다', () => {
    for (const raw of [null, '', '{broken', '[]', '"string"', '123']) {
      expect(parseAppData(raw)).toEqual(createDefaultAppData());
    }
  });

  it('부분 데이터는 유효한 필드만 반영하고 나머지는 기본값을 쓴다', () => {
    const raw = JSON.stringify({
      selectedCoachId: 'wonhyung',
      soundEnabled: false,
      voiceEnabled: 'yes',
      punchCounterEnabled: true,
      customCombos: [],
      sessions: [],
      unknownField: 1,
    });
    const data = parseAppData(raw);
    expect(data.selectedCoachId).toBe('wonhyung');
    expect(data.soundEnabled).toBe(false);
    expect(data.voiceEnabled).toBe(true); // 잘못된 타입 → 기본값
    expect(data.punchCounterEnabled).toBe(true);
  });

  it('알 수 없는 코치 id 는 기본 코치로 대체된다', () => {
    expect(parseAppData(JSON.stringify({ selectedCoachId: 'nobody' })).selectedCoachId).toBe('gwanjang');
  });

  it('직렬화 → 파싱 왕복에서 데이터가 보존된다', () => {
    const data: AppData = {
      ...createDefaultAppData(),
      selectedCoachId: 'jinwoo',
      soundEnabled: false,
      voiceEnabled: false,
      punchCounterEnabled: true,
      customCombos: [makeCustom(1)],
      sessions: [makeSession(2)],
    };
    const parsed = parseAppData(serializeAppData(data));
    expect(parsed).toEqual(data);
  });

  it('내 콤보/세션 배열의 깨진 항목은 드롭하고 중복 id 는 한 번만 남긴다', () => {
    const raw = JSON.stringify({
      customCombos: [
        makeCustom(1),
        makeCustom(1),
        { id: 'bad', level: 'beginner', tokens: ['jab'] },
        { ...makeCustom(2), custom: false },
      ],
      sessions: [
        makeSession(1),
        makeSession(1),
        { id: 'broken', startedAt: 'nope' },
        { ...makeSession(2), dateKey: '2026-02-30' }, // dateKey 보정
        { ...makeSession(3), completed: undefined },
      ],
    });
    const data = parseAppData(raw);
    expect(data.customCombos.map((c) => c.id)).toEqual(['custom-1', 'custom-2']);
    expect(data.customCombos.every((c) => c.custom === true)).toBe(true);
    expect(data.sessions.map((s) => s.id)).toEqual(['sess-3', 'sess-2', 'sess-1']);
    const fixed = data.sessions.find((s) => s.id === 'sess-2')!;
    expect(fixed.dateKey).toBe('2026-12-03'); // endedAt 기준으로 보정
    expect(data.sessions.find((s) => s.id === 'sess-3')!.completed).toBe(true);
  });

  it('세션은 최대 MAX_SESSIONS 개까지만 유지하고 최신순으로 정렬한다', () => {
    const raw = JSON.stringify({ sessions: Array.from({ length: MAX_SESSIONS + 20 }, (_, i) => makeSession(i)) });
    const data = parseAppData(raw);
    expect(data.sessions).toHaveLength(MAX_SESSIONS);
    for (let i = 1; i < data.sessions.length; i++) {
      expect(Date.parse(data.sessions[i - 1].endedAt)).toBeGreaterThanOrEqual(Date.parse(data.sessions[i].endedAt));
    }
  });

  it('내 콤보는 최대 MAX_CUSTOM_COMBOS 개까지만 유지한다', () => {
    const raw = JSON.stringify({ customCombos: Array.from({ length: MAX_CUSTOM_COMBOS + 5 }, (_, i) => makeCustom(i)) });
    const data = parseAppData(raw);
    expect(data.customCombos).toHaveLength(MAX_CUSTOM_COMBOS);
  });
});

describe('storage — sanitizeSession / addSession / clearSessions', () => {
  it('sanitizeSession 은 필수 필드가 없으면 null, 있으면 보정한다', () => {
    expect(sanitizeSession(null)).toBeNull();
    expect(sanitizeSession({})).toBeNull();
    expect(sanitizeSession({ id: 'x', startedAt: '2026-12-01T00:00:00.000Z', endedAt: 'bad' })).toBeNull();
    const fixed = sanitizeSession({
      id: 'x',
      startedAt: '2026-12-01T00:00:00.000Z',
      endedAt: '2026-12-01T00:10:00.000Z',
      rounds: 2,
      totalPlannedRounds: 3,
      durationSec: '600',
      calories: -5,
      coachId: 'ghost',
      level: 'unknown',
      routineName: '   ',
    })!;
    expect(fixed.dateKey).toBe('2026-12-01');
    expect(fixed.durationSec).toBe(0);
    expect(fixed.calories).toBe(0);
    expect(fixed.coachId).toBe('gwanjang');
    expect(fixed.level).toBe('intermediate');
    expect(fixed.routineName).toBe('복싱 트레이닝');
    expect(fixed.completed).toBe(false);
    expect(fixed.punches).toBe(0);
  });

  it('addSession 은 맨 앞에 추가하고 중복 id 는 무시하며 최대 개수를 지킨다', () => {
    let data = createDefaultAppData();
    data = addSession(data, makeSession(1));
    data = addSession(data, makeSession(2));
    expect(data.sessions.map((s) => s.id)).toEqual(['sess-2', 'sess-1']);
    const same = addSession(data, makeSession(2));
    expect(same).toBe(data);
    const invalid = addSession(data, { ...makeSession(3), endedAt: 'bad' });
    expect(invalid).toBe(data);

    let many = createDefaultAppData();
    for (let i = 0; i < MAX_SESSIONS + 5; i++) many = addSession(many, makeSession(i));
    expect(many.sessions).toHaveLength(MAX_SESSIONS);
    expect(many.sessions[0].id).toBe(`sess-${MAX_SESSIONS + 4}`);
  });

  it('clearSessions 는 세션만 비우고 설정·내 콤보·선택 코치는 유지한다', () => {
    const data: AppData = {
      ...createDefaultAppData(),
      selectedCoachId: 'sangmyung',
      soundEnabled: false,
      customCombos: [makeCustom(1)],
      sessions: [makeSession(1), makeSession(2)],
    };
    const cleared = clearSessions(data);
    expect(cleared.sessions).toEqual([]);
    expect(cleared.selectedCoachId).toBe('sangmyung');
    expect(cleared.soundEnabled).toBe(false);
    expect(cleared.customCombos).toEqual(data.customCombos);
    expect(clearSessions(cleared)).toBe(cleared); // 이미 비었으면 같은 참조
  });
});

describe('storage — 내 콤보/설정 업데이트', () => {
  it('addCustomCombo 는 최신 항목을 앞에 추가하고 유효하지 않은 콤보는 무시한다', () => {
    let data = createDefaultAppData();
    data = addCustomCombo(data, makeCustom(1));
    data = addCustomCombo(data, makeCustom(2));
    expect(data.customCombos.map((c) => c.id)).toEqual(['custom-2', 'custom-1']);
    expect(addCustomCombo(data, makeCustom(2))).toBe(data);
    expect(addCustomCombo(data, { ...makeCustom(3), tokens: ['jab'] })).toBe(data);
  });

  it('addCustomCombo 는 최대 개수를 지킨다', () => {
    let data = createDefaultAppData();
    for (let i = 0; i < MAX_CUSTOM_COMBOS + 3; i++) data = addCustomCombo(data, makeCustom(i));
    expect(data.customCombos).toHaveLength(MAX_CUSTOM_COMBOS);
    expect(data.customCombos[0].id).toBe(`custom-${MAX_CUSTOM_COMBOS + 2}`);
  });

  it('removeCustomCombo 는 해당 id 만 삭제한다', () => {
    let data = createDefaultAppData();
    data = addCustomCombo(data, makeCustom(1));
    data = addCustomCombo(data, makeCustom(2));
    const next = removeCustomCombo(data, 'custom-1');
    expect(next.customCombos.map((c) => c.id)).toEqual(['custom-2']);
    expect(removeCustomCombo(next, '없는-id')).toBe(next);
  });

  it('updateAppSettings 는 유효한 값만 반영하고 변경이 없으면 같은 참조를 돌려준다', () => {
    const data = createDefaultAppData();
    const next = updateAppSettings(data, { selectedCoachId: 'wonhyung', soundEnabled: false, punchCounterEnabled: true });
    expect(next.selectedCoachId).toBe('wonhyung');
    expect(next.soundEnabled).toBe(false);
    expect(next.punchCounterEnabled).toBe(true);
    expect(next.voiceEnabled).toBe(true);
    expect(updateAppSettings(next, { selectedCoachId: 'wonhyung' })).toBe(next);
    const bad = updateAppSettings(next, { selectedCoachId: 'ghost' as never, soundEnabled: 'no' as never });
    expect(bad).toBe(next);
    expect(updateAppSettings(next, { voiceEnabled: false }).voiceEnabled).toBe(false);
  });
});
