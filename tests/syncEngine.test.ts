import { describe, expect, it } from 'vitest';
import { applySyncedData, createDefaultAppData, type AppData } from '../src/core/storage';
import type { Combo, Session } from '../src/core/types';
import {
  DEFAULT_ENTITLEMENT,
  applyServerResponse,
  buildPushPayload,
  createEmptySyncState,
  createDefaultProfile,
  lwwWins,
  mergeProfile,
  mergeRecords,
  parseSyncState,
  reconcileLocal,
  sanitizeProfile,
  serializeSyncState,
  updateLocalProfile,
  type ComboRecord,
  type SessionRecord,
  type SyncResponse,
  type SyncState,
} from '../src/sync/syncEngine';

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

function makeCombo(i: number, overrides: Partial<Combo> = {}): Combo {
  return {
    id: `custom-${i}`,
    level: 'beginner',
    name: `내 콤보 ${i}`,
    tokens: ['jab', 'straight'],
    hint: '힌트',
    custom: true,
    ...overrides,
  };
}

function makeAppData(sessions: Session[], customCombos: Combo[] = [], selectedCoachId: AppData['selectedCoachId'] = 'gwanjang'): AppData {
  return { ...createDefaultAppData(), sessions, customCombos, selectedCoachId };
}

describe('syncEngine — 기본값/파싱', () => {
  it('빈 상태의 프로필은 free 등급 · gymCode null · updatedAt 0 이다', () => {
    const state = createEmptySyncState();
    expect(state).toEqual({
      version: 1,
      lastSyncedAt: 0,
      profile: {
        nickname: '',
        preferredCoachId: null,
        preferredLevel: null,
        entitlement: 'free',
        gymCode: null,
        updatedAt: 0,
      },
      sessions: [],
      customCombos: [],
    });
    expect(createDefaultProfile()).toEqual(state.profile);
    expect(DEFAULT_ENTITLEMENT).toBe('free');
  });

  it('serializeSyncState → parseSyncState 왕복, 깨진 값은 기본값/드롭', () => {
    expect(parseSyncState(null)).toEqual(createEmptySyncState());
    expect(parseSyncState('{broken')).toEqual(createEmptySyncState());
    expect(parseSyncState('[]')).toEqual(createEmptySyncState());

    const rec: SessionRecord = { ...makeSession(1), updatedAt: 500 };
    const combo: ComboRecord = { ...makeCombo(1), updatedAt: 600, deletedAt: 700 };
    const state: SyncState = {
      version: 1,
      lastSyncedAt: 900,
      profile: { nickname: '은선', preferredCoachId: 'jinwoo', preferredLevel: 'beginner', entitlement: 'gym_member', gymCode: 'OK-001', updatedAt: 800 },
      sessions: [rec],
      customCombos: [combo],
    };
    expect(parseSyncState(serializeSyncState(state))).toEqual(state);

    // 깨진 레코드·중복(더 새로운 쪽 유지) 처리
    const dirty = JSON.stringify({
      version: 1,
      lastSyncedAt: -5,
      profile: { nickname: 'x'.repeat(40), preferredCoachId: 'nobody', preferredLevel: 'god', entitlement: 'admin', gymCode: 123, updatedAt: 10 },
      sessions: [{ ...rec, updatedAt: 400 }, rec, { ...rec, updatedAt: 0 }, { id: 'bad' }],
      customCombos: [{ ...combo, tokens: ['jab'] }, combo],
    });
    const parsed = parseSyncState(dirty);
    expect(parsed.lastSyncedAt).toBe(0);
    expect(parsed.profile.nickname).toHaveLength(24);
    expect(parsed.profile.preferredCoachId).toBeNull();
    expect(parsed.profile.preferredLevel).toBeNull();
    expect(parsed.profile.entitlement).toBe('free');
    expect(parsed.profile.gymCode).toBeNull();
    expect(parsed.sessions).toHaveLength(1);
    expect(parsed.sessions[0].updatedAt).toBe(500);
    expect(parsed.customCombos).toHaveLength(1);
    expect(parsed.customCombos[0].deletedAt).toBe(700);
  });

  it('sanitizeProfile 은 알 수 없는 entitlement 를 free 로 되돌린다', () => {
    expect(sanitizeProfile({ entitlement: 'lifetime_pro', gymCode: ' OK-001 ', updatedAt: 10 })).toMatchObject({
      entitlement: 'lifetime_pro',
      gymCode: 'OK-001',
      updatedAt: 10,
    });
    expect(sanitizeProfile({ entitlement: 'superadmin', gymCode: '   ' }).entitlement).toBe('free');
    expect(sanitizeProfile(null)).toEqual(createDefaultProfile());
  });
});

describe('syncEngine — LWW 규칙', () => {
  it('lwwWins: updatedAt 큰 쪽이 이기고, 동시각이면 톰스톤이 이긴다', () => {
    expect(lwwWins({ updatedAt: 200 }, { updatedAt: 100 })).toBe(true);
    expect(lwwWins({ updatedAt: 100 }, { updatedAt: 200 })).toBe(false);
    expect(lwwWins({ updatedAt: 100 }, undefined)).toBe(true);
    expect(lwwWins({ updatedAt: 100, deletedAt: 100 }, { updatedAt: 100 })).toBe(true);
    expect(lwwWins({ updatedAt: 100 }, { updatedAt: 100, deletedAt: 100 })).toBe(false);
    expect(lwwWins({ updatedAt: 100 }, { updatedAt: 100 })).toBe(false);
    expect(lwwWins({ updatedAt: 100, deletedAt: 100 }, { updatedAt: 100, deletedAt: 100 })).toBe(false);
  });

  it('mergeRecords: id 기준 합집합 + LWW', () => {
    const local: SessionRecord[] = [
      { ...makeSession(1), updatedAt: 500, rounds: 5 },
      { ...makeSession(2), updatedAt: 300 },
    ];
    const remote: SessionRecord[] = [
      { ...makeSession(1), updatedAt: 400, rounds: 1 }, // 더 오래됨 → 무시
      { ...makeSession(2), updatedAt: 300, deletedAt: 300 }, // 동시각 톰스톤 → 원격이 이김
      { ...makeSession(3), updatedAt: 600 },
    ];
    const merged = mergeRecords(local, remote);
    expect(merged.map((r) => r.id).sort()).toEqual(['sess-1', 'sess-2', 'sess-3']);
    expect(merged.find((r) => r.id === 'sess-1')?.rounds).toBe(5);
    expect(merged.find((r) => r.id === 'sess-2')?.deletedAt).toBe(300);
    expect(merged.find((r) => r.id === 'sess-3')?.updatedAt).toBe(600);
  });

  it('mergeProfile: 더 새로운 쪽을 쓰되 읽기 전용 필드(entitlement/gymCode)는 서버 값을 따른다', () => {
    const local = { ...createDefaultProfile(), nickname: '로컬', updatedAt: 500, entitlement: 'free' as const, gymCode: null };
    const remote = { ...createDefaultProfile(), nickname: '원격', updatedAt: 400, entitlement: 'lifetime_pro' as const, gymCode: 'OK-9' };

    // 원격이 더 새로우면 원격 전체
    expect(mergeProfile(local, { ...remote, updatedAt: 900 })).toMatchObject({ nickname: '원격', entitlement: 'lifetime_pro', gymCode: 'OK-9' });

    // 로컬이 더 새로워도 서버 전용 필드는 원격(서버) 값
    const kept = mergeProfile(local, remote);
    expect(kept).toMatchObject({ nickname: '로컬', updatedAt: 500, entitlement: 'lifetime_pro', gymCode: 'OK-9' });

    // 원격이 없으면 로컬, 로컬이 없으면 원격
    expect(mergeProfile(local, null)?.nickname).toBe('로컬');
    expect(mergeProfile(null, remote)?.nickname).toBe('원격');
    expect(mergeProfile(null, null)).toBeNull();
  });
});

describe('syncEngine — 로컬 변경 추적 (reconcileLocal / updateLocalProfile)', () => {
  it('로컬에 있던 기록·콤보가 SyncState 레코드로 올라오고 재호출은 멱등이다', () => {
    const appData = makeAppData([makeSession(1), makeSession(2)], [makeCombo(1)]);
    const first = reconcileLocal(createEmptySyncState(), appData, 1000);
    expect(first.sessions).toHaveLength(2);
    expect(first.sessions.every((r) => r.updatedAt === 1000 && r.deletedAt === undefined)).toBe(true);
    expect(first.customCombos).toHaveLength(1);
    expect(first.customCombos[0]).toMatchObject({ id: 'custom-1', updatedAt: 1000, custom: true });
    expect(first.profile).toEqual(createDefaultProfile());

    const second = reconcileLocal(first, appData, 2000);
    expect(second.sessions.map((r) => r.updatedAt)).toEqual([1000, 1000]);
    expect(second.customCombos[0].updatedAt).toBe(1000);
  });

  it('로컬에서 삭제된 기록·콤보는 deletedAt 톰스톤으로 남는다', () => {
    const state = reconcileLocal(createEmptySyncState(), makeAppData([makeSession(1), makeSession(2)], [makeCombo(1)]), 1000);
    // 세션 2 삭제 + 콤보 삭제 + 기록 초기화(세션 1도 삭제)
    const cleared = reconcileLocal(state, makeAppData([], []), 2000);
    expect(cleared.sessions).toHaveLength(2);
    for (const s of cleared.sessions) {
      expect(s.deletedAt).toBe(2000);
      expect(s.updatedAt).toBe(2000);
    }
    expect(cleared.customCombos[0].deletedAt).toBe(2000);

    // 톰스톤이 있는 상태를 다시 맞춰도 변경 없음
    const again = reconcileLocal(cleared, makeAppData([], []), 3000);
    expect(again.sessions.map((s) => s.deletedAt)).toEqual([2000, 2000]);
  });

  it('이미 동기화된 레코드보다 시각이 앞선 환경에서도 삭제 updatedAt 은 기존보다 커진다', () => {
    const state: SyncState = {
      ...createEmptySyncState(),
      sessions: [{ ...makeSession(1), updatedAt: 5000 }],
    };
    // 지금 시각(now)이 서버/레코드 시각보다 뒤처져 있어도 톰스톤이 이기도록 +1 보정
    const cleared = reconcileLocal(state, makeAppData([]), 1000);
    expect(cleared.sessions[0]).toMatchObject({ deletedAt: 5001, updatedAt: 5001 });
  });

  it('updateLocalProfile: 편집 시 updatedAt 을 단조 증가시키고, 변화 없으면 같은 객체', () => {
    const base = createEmptySyncState();
    expect(updateLocalProfile(base, { nickname: '' }, 100)).toBe(base);

    const s1 = updateLocalProfile(base, { nickname: '  은선  ' }, 1000);
    expect(s1.profile).toMatchObject({ nickname: '은선', updatedAt: 1000, entitlement: 'free', gymCode: null });
    const s2 = updateLocalProfile(s1, { nickname: '은선2' }, 500); // 시계가 뒤로 가도 +1
    expect(s2.profile.nickname).toBe('은선2');
    expect(s2.profile.updatedAt).toBe(1001);
    const s3 = updateLocalProfile(s2, { preferredLevel: 'advanced' }, 2000);
    expect(s3.profile).toMatchObject({ nickname: '은선2', preferredLevel: 'advanced', updatedAt: 2000, entitlement: 'free' });
    expect(updateLocalProfile(s3, { nickname: '가'.repeat(40) }, 3000).profile.nickname).toHaveLength(24);
  });

  it('프로필을 한 번 편집한 사용자는 선택 코치 변경이 preferredCoachId 로 따라온다', () => {
    const base = updateLocalProfile(createEmptySyncState(), { nickname: '은선' }, 1000);
    const changed = reconcileLocal(base, makeAppData([], [], 'jinwoo'), 2000);
    expect(changed.profile.preferredCoachId).toBe('jinwoo');
    expect(changed.profile.updatedAt).toBe(2000);
    expect(changed.profile.nickname).toBe('은선');

    // 프로필을 건드린 적 없는 사용자는 로컬 기본 코치 때문에 프로필이 생기지 않는다
    const untouched = reconcileLocal(createEmptySyncState(), makeAppData([], [], 'sangmyung'), 2000);
    expect(untouched.profile.updatedAt).toBe(0);
    expect(untouched.profile.preferredCoachId).toBeNull();
  });
});

describe('syncEngine — push payload', () => {
  it('프로필 push 에는 편집 가능 필드만 담고 entitlement/gymCode 는 보내지 않는다', () => {
    let state = updateLocalProfile(createEmptySyncState(), { nickname: '은선', preferredCoachId: 'sangmyung', preferredLevel: 'beginner' }, 1000);
    state = {
      ...state,
      profile: { ...state.profile, entitlement: 'lifetime_pro', gymCode: 'OK-001' },
      lastSyncedAt: 500,
      sessions: [{ ...makeSession(1), updatedAt: 700, deletedAt: 800 }],
      customCombos: [{ ...makeCombo(1), updatedAt: 650 }],
    };

    const payload = buildPushPayload(state);
    expect(payload.since).toBe(500);
    expect(payload.profile).toEqual({
      nickname: '은선',
      preferredCoachId: 'sangmyung',
      preferredLevel: 'beginner',
      updatedAt: 1000,
    });
    expect(payload.profile && 'entitlement' in payload.profile).toBe(false);
    expect(payload.profile && 'gymCode' in payload.profile).toBe(false);
    expect(JSON.stringify(payload)).not.toContain('lifetime_pro');
    expect(JSON.stringify(payload)).not.toContain('OK-001');
    expect(payload.sessions[0]).toMatchObject({ id: 'sess-1', updatedAt: 700, deletedAt: 800 });
    expect(payload.sessions[0].dateKey).toBe('2026-12-02');
    expect(payload.customCombos[0]).toMatchObject({ id: 'custom-1', updatedAt: 650, custom: true });
  });

  it('프로필을 편집한 적 없으면 profile/since 를 보내지 않는다', () => {
    const state = reconcileLocal(createEmptySyncState(), makeAppData([makeSession(1)]), 1000);
    const payload = buildPushPayload(state);
    expect(payload.profile).toBeUndefined();
    expect(payload.since).toBeUndefined();
    expect(payload.sessions).toHaveLength(1);
  });
});

describe('syncEngine — 서버 응답 병합 (applyServerResponse)', () => {
  it('응답을 LWW 로 합치고, 톰스톤은 로컬 목록에서 빼되 상태에는 남긴다', () => {
    const localState: SyncState = {
      ...createEmptySyncState(),
      lastSyncedAt: 1000,
      profile: { nickname: '내 닉', preferredCoachId: 'gwanjang', preferredLevel: null, entitlement: 'free', gymCode: null, updatedAt: 900 },
      sessions: [
        { ...makeSession(1), updatedAt: 1500 }, // 로컬에만 있는 최신 기록
        { ...makeSession(2), updatedAt: 800 },
      ],
      customCombos: [{ ...makeCombo(1), updatedAt: 800 }],
    };
    const response: SyncResponse = {
      serverTime: 2000,
      profile: { nickname: '원격 닉', preferredCoachId: 'jinwoo', preferredLevel: 'advanced', entitlement: 'lifetime_pro', gymCode: 'OK-001', updatedAt: 600 },
      sessions: [
        { ...makeSession(2), updatedAt: 1900, punches: 999 }, // 원격이 더 새로움
        { ...makeSession(3), updatedAt: 1700 }, // 원격에만 있음
        { ...makeSession(4), updatedAt: 1800, deletedAt: 1800 }, // 원격 톰스톤
      ],
      customCombos: [{ ...makeCombo(1), updatedAt: 1800, deletedAt: 1800 }],
    };

    const { state, patch } = applyServerResponse(localState, response, 2100);

    expect(state.lastSyncedAt).toBe(2000);
    // 로컬 프로필이 더 새로움 → 편집 필드는 로컬 유지, 읽기 전용 필드는 서버 값 채택
    expect(state.profile).toMatchObject({
      nickname: '내 닉',
      preferredCoachId: 'gwanjang',
      updatedAt: 900,
      entitlement: 'lifetime_pro',
      gymCode: 'OK-001',
    });
    // 세션: 1(로컬), 2(원격 1900 승), 3(원격), 4(톰스톤)
    expect(state.sessions).toHaveLength(4);
    expect(state.sessions.find((s) => s.id === 'sess-2')?.punches).toBe(999);
    expect(state.sessions.find((s) => s.id === 'sess-4')?.deletedAt).toBe(1800);
    // 콤보는 톰스톤으로 남아 patch 에선 빠진다
    expect(state.customCombos[0].deletedAt).toBe(1800);

    expect(patch.sessions.map((s) => s.id).sort()).toEqual(['sess-1', 'sess-2', 'sess-3']);
    expect(patch.sessions[0]).not.toHaveProperty('updatedAt');
    expect(patch.sessions[0]).not.toHaveProperty('deletedAt');
    expect(patch.customCombos).toEqual([]);
    expect(patch.selectedCoachId).toBe('gwanjang');
  });

  it('원격 프로필이 더 새로우면 선택 코치도 원격 preferredCoachId 로 바꾼다', () => {
    const localState = createEmptySyncState();
    const response: SyncResponse = {
      serverTime: 5000,
      profile: { nickname: '원격', preferredCoachId: 'wonhyung', preferredLevel: 'advanced', entitlement: 'gym_member', gymCode: 'OK-7', updatedAt: 4000 },
      sessions: [],
      customCombos: [],
    };
    const { state, patch } = applyServerResponse(localState, response, 5000);
    expect(state.profile).toMatchObject({ nickname: '원격', preferredCoachId: 'wonhyung', entitlement: 'gym_member', gymCode: 'OK-7' });
    expect(patch.selectedCoachId).toBe('wonhyung');
    expect(state.lastSyncedAt).toBe(5000);
  });

  it('응답의 profile 이 null 이면 로컬 프로필을 유지하고 serverTime 이 없으면 now 를 쓴다', () => {
    const localState = updateLocalProfile(createEmptySyncState(), { nickname: '유지' }, 100);
    const { state } = applyServerResponse(localState, { serverTime: 0, profile: null, sessions: [], customCombos: [] }, 777);
    expect(state.profile.nickname).toBe('유지');
    expect(state.lastSyncedAt).toBe(777);
  });

  it('망가진 원격 레코드는 조용히 버린다', () => {
    const localState = createEmptySyncState();
    const response = {
      serverTime: 100,
      profile: null,
      sessions: [{ id: 'bad', updatedAt: 50 }, { ...makeSession(1), updatedAt: 100 }],
      customCombos: [{ ...makeCombo(1), tokens: ['jab'], updatedAt: 100 }],
    } as unknown as SyncResponse;
    const { state } = applyServerResponse(localState, response, 100);
    expect(state.sessions.map((s) => s.id)).toEqual(['sess-1']);
    expect(state.customCombos).toEqual([]);
  });
});

describe('core/storage applySyncedData — 앱 데이터에 반영', () => {
  it('세션·콤보·선택 코치만 교체하고 토글 설정은 유지한다', () => {
    const base: AppData = {
      ...createDefaultAppData(),
      soundEnabled: false,
      voiceEnabled: false,
      punchCounterEnabled: true,
      selectedCoachId: 'gwanjang',
      sessions: [makeSession(1)],
      customCombos: [makeCombo(1)],
    };
    const next = applySyncedData(base, {
      sessions: [makeSession(2), makeSession(3, { endedAt: '2026-12-28T07:00:00.000Z', startedAt: '2026-12-28T07:00:00.000Z' })],
      customCombos: [makeCombo(2)],
      selectedCoachId: 'jinwoo',
    });
    expect(next.sessions.map((s) => s.id)).toEqual(['sess-3', 'sess-2']); // endedAt 내림차순
    expect(next.customCombos.map((c) => c.id)).toEqual(['custom-2']);
    expect(next.selectedCoachId).toBe('jinwoo');
    expect(next.soundEnabled).toBe(false);
    expect(next.voiceEnabled).toBe(false);
    expect(next.punchCounterEnabled).toBe(true);
  });

  it('내용이 같으면 같은 객체를 돌려주고, 동기화 메타 필드는 남기지 않는다', () => {
    const base = makeAppData([makeSession(1)], [makeCombo(1)]);
    const same = applySyncedData(base, {
      sessions: base.sessions.map((s) => ({ ...s, updatedAt: 123, deletedAt: null }) as unknown as Session),
      customCombos: base.customCombos,
    });
    expect(same).toBe(base);

    const next = applySyncedData(base, {
      sessions: [{ ...makeSession(2) } as unknown as Session],
      customCombos: [{ ...makeCombo(2) } as unknown as Combo],
      selectedCoachId: '없는코치' as unknown as AppData['selectedCoachId'],
    });
    expect(next.selectedCoachId).toBe(base.selectedCoachId);
    expect(next.sessions[0]).not.toHaveProperty('updatedAt');
    expect(next.customCombos[0]).not.toHaveProperty('deletedAt');
  });
});

describe('syncEngine — 드릴 세션 옵셔널 필드 동기화', () => {
  it('drillId/drillName 이 있는 세션은 로컬 추적·push payload·원격 적용까지 보존된다', () => {
    const drill = makeSession(7, { routineName: '피니시 버스트', drillId: 'finish_burst', drillName: '피니시 버스트' });
    const plain = makeSession(8);
    const state = reconcileLocal(createEmptySyncState(), makeAppData([drill, plain]), 1000);
    const payload = buildPushPayload(state);
    const pushed = payload.sessions.find((s) => s.id === 'sess-7');
    expect(pushed?.drillId).toBe('finish_burst');
    expect(pushed?.drillName).toBe('피니시 버스트');
    expect(payload.sessions.find((s) => s.id === 'sess-8')).not.toHaveProperty('drillId');

    // 서버 응답에 실려 온 드릴 세션을 로컬 AppData 로 적용해도 필드가 유지된다
    const response: SyncResponse = {
      serverTime: 2000,
      profile: null,
      sessions: [{ ...drill, updatedAt: 1500 }],
      customCombos: [],
    };
    const applied = applyServerResponse(state, response, 2000);
    const next = applySyncedData(createDefaultAppData(), applied.patch);
    const syncedDrill = next.sessions.find((s) => s.id === 'sess-7');
    expect(syncedDrill?.drillId).toBe('finish_burst');
    expect(syncedDrill?.drillName).toBe('피니시 버스트');
    // 잘못된 drillId 는 sanitize 단계에서 버려진다
    const bad = applySyncedData(createDefaultAppData(), {
      sessions: [{ ...makeSession(9), drillId: 'nope' } as unknown as Session],
      customCombos: [],
    });
    expect(bad.sessions[0]).not.toHaveProperty('drillId');
  });
});
