import { describe, expect, it } from 'vitest';
import {
  COACH_TRAINING_ROUTINE_NAME,
  FREE_SHADOW_BADGE_TEXT,
  FREE_SHADOW_PHASE_CUES,
  FREE_SHADOW_ROUTINE_NAME,
  coachInterventionEnabled,
  createFreeShadowConfig,
  createRoundCalloutController,
  isFreeShadowConfig,
  isFreeShadowRoutineName,
  nextRoutineNameAfterConfigChange,
  resolveTimerMode,
  shouldAnnounceCoachVoice,
} from '../src/core/freeShadow';
import {
  DEFAULT_TIMER_CONFIG,
  createTimerState,
  isRunningTimer,
  normalizeConfig,
  pauseTimer,
  resumeTimer,
  startTimer,
  tickTimer,
  totalPlannedMs,
  type TimerEvent,
  type TimerState,
} from '../src/core/timerMachine';
import { createComboPicker, createSeededRng } from '../src/core/comboPicker';
import { buildSession } from '../src/core/metrics';
import {
  addSession,
  createDefaultAppData,
  parseAppData,
  serializeAppData,
} from '../src/core/storage';
import type { TimerConfig } from '../src/core/types';

const FREE_ROUTINE: Partial<TimerConfig> = {
  rounds: 3,
  roundSec: 60,
  restSec: 30,
  readySec: 5,
  sets: 1,
  comboIntervalSec: 1.2,
  mode: 'free',
};

const COACH_ROUTINE: Partial<TimerConfig> = {
  ...FREE_ROUTINE,
  mode: 'coach',
};

function runTicks(
  state: TimerState,
  totalMs: number,
  stepMs = 100,
): { state: TimerState; events: TimerEvent[] } {
  const events: TimerEvent[] = [];
  let cur = state;
  let elapsed = 0;
  while (elapsed < totalMs) {
    const dt = Math.min(stepMs, totalMs - elapsed);
    const tr = tickTimer(cur, dt);
    cur = tr.state;
    events.push(...tr.events);
    elapsed += dt;
  }
  return { state: cur, events };
}

function picker() {
  return createComboPicker({
    level: 'intermediate',
    coachId: 'sangmyung',
    rng: createSeededRng(23),
  });
}

describe('freeShadow — 모드 정규화', () => {
  it('기본값은 코치 모드이고, free 만 자율 모드로 인정한다', () => {
    expect(DEFAULT_TIMER_CONFIG.mode).toBe('coach');
    expect(normalizeConfig({}).mode).toBe('coach');
    expect(normalizeConfig({ mode: 'free' }).mode).toBe('free');
    expect(normalizeConfig({ mode: 'coach' }).mode).toBe('coach');
    // 예전 설정 객체(mode 없음)·잘못된 값은 코치 모드로 안전 폴백
    expect(normalizeConfig({ rounds: 3, roundSec: 180 }).mode).toBe('coach');
    expect(resolveTimerMode(undefined)).toBe('coach');
    expect(resolveTimerMode('free')).toBe('free');
    expect(resolveTimerMode('autonomous')).toBe('coach');
    expect(resolveTimerMode(null)).toBe('coach');
  });

  it('자율 모드 설정도 라운드·휴식·라운드 수를 기존 그대로 정규화한다', () => {
    const c = normalizeConfig(FREE_ROUTINE);
    expect(c).toEqual({
      rounds: 3,
      roundSec: 60,
      restSec: 30,
      readySec: 5,
      sets: 1,
      comboIntervalSec: 1.2,
      mode: 'free',
    });
    expect(isFreeShadowConfig(c)).toBe(true);
    expect(isFreeShadowConfig(normalizeConfig(COACH_ROUTINE))).toBe(false);
    expect(isFreeShadowConfig(null)).toBe(false);
  });

  it('createFreeShadowConfig 은 기존 시간 설정을 유지한 채 mode 만 free 로 바꾼다', () => {
    const base: TimerConfig = normalizeConfig({ rounds: 5, roundSec: 120, restSec: 45, readySec: 0, sets: 2 });
    const free = createFreeShadowConfig(base);
    expect(free.mode).toBe('free');
    expect({ ...free, mode: 'coach' }).toEqual(base);
  });
});

describe('freeShadow — 코치 개입 차단', () => {
  it('자율 모드에서는 콜아웃 컨트롤러가 생성되지 않아 콤보가 한 번도 스케줄되지 않는다', () => {
    const controller = createRoundCalloutController({
      mode: 'free',
      picker: picker(),
      roundSec: 180,
      level: 'intermediate',
      recoveryGapSec: 1.2,
    });
    expect(controller).toBeNull();

    // 3분 라운드 전체를 100ms 간격으로 폴링해도 콤보 콜아웃은 0건
    const calls: unknown[] = [];
    for (let t = 0; t <= 180000; t += 100) {
      const due = controller ? controller.poll(t) : null;
      if (due) calls.push(due);
    }
    expect(calls).toEqual([]);
  });

  it('코치 모드는 기존과 동일하게 콜아웃 컨트롤러가 동작한다 (영향 없음)', () => {
    const coach = createRoundCalloutController({
      mode: 'coach',
      picker: picker(),
      roundSec: 180,
      level: 'intermediate',
      recoveryGapSec: 1.2,
    });
    expect(coach).not.toBeNull();
    expect(coach!.firstCalloutMs).toBe(1500);
    expect(coach!.poll(1499)).toBeNull();
    expect(coach!.poll(1500)).not.toBeNull();

    // mode 미지정(기존 호출 호환)도 코치 모드로 동작
    const legacy = createRoundCalloutController({
      mode: undefined,
      picker: picker(),
      roundSec: 60,
      level: 'beginner',
    });
    expect(legacy).not.toBeNull();
    expect(legacy!.firstCalloutMs).toBe(2200);
  });

  it('코치 음성은 자율 모드에서 음성 토글이 켜져 있어도 절대 재생되지 않는다', () => {
    expect(coachInterventionEnabled('free')).toBe(false);
    expect(coachInterventionEnabled('coach')).toBe(true);
    expect(coachInterventionEnabled(undefined)).toBe(true);
    expect(shouldAnnounceCoachVoice('free', true)).toBe(false);
    expect(shouldAnnounceCoachVoice('free', false)).toBe(false);
    expect(shouldAnnounceCoachVoice('coach', true)).toBe(true);
    expect(shouldAnnounceCoachVoice('coach', false)).toBe(false);
    expect(shouldAnnounceCoachVoice(undefined, true)).toBe(true);
  });

  it('자율 모드 안내 문구와 배지가 준비되어 있다', () => {
    expect(FREE_SHADOW_BADGE_TEXT).toContain('자율 쉐도우');
    expect(FREE_SHADOW_BADGE_TEXT).toContain('코치 없음');
    expect(FREE_SHADOW_PHASE_CUES.round).toContain('자율 쉐도우');
    expect(FREE_SHADOW_PHASE_CUES.clapper).toContain('10초');
  });
});

describe('freeShadow — 자율 모드에서도 벨/카운트다운 신호는 그대로', () => {
  it('라운드 시작·10초 전 딱딱이·휴식 전환·종료 이벤트가 코치 모드와 완전히 동일하다', () => {
    const coachCfg = normalizeConfig(COACH_ROUTINE);
    const freeCfg = normalizeConfig(FREE_ROUTINE);
    expect(totalPlannedMs(freeCfg)).toBe(totalPlannedMs(coachCfg));

    const coachStart = startTimer(createTimerState(coachCfg)).state;
    const freeStart = startTimer(createTimerState(freeCfg)).state;
    expect(freeStart.status).toBe('ready');
    expect(isRunningTimer(freeStart)).toBe(true);

    const coachRun = runTicks(coachStart, totalPlannedMs(coachCfg) + 1000, 100);
    const freeRun = runTicks(freeStart, totalPlannedMs(freeCfg) + 1000, 100);

    expect(freeRun.state.status).toBe('finished');
    expect(freeRun.state.completedRounds).toBe(3);
    expect(freeRun.state.elapsedMs).toBe(coachRun.state.elapsedMs);
    // 이벤트 타입과 순서가 코치 모드와 1:1 동일 (시작 벨=roundStart, 10초 전=clapper, 휴식=restStart/restEnd, 종료=finished)
    expect(freeRun.events).toEqual(coachRun.events);
    expect(freeRun.events.filter((e) => e.type === 'roundStart')).toHaveLength(3);
    expect(freeRun.events.filter((e) => e.type === 'clapper')).toHaveLength(3);
    expect(freeRun.events.filter((e) => e.type === 'restStart')).toHaveLength(2);
    expect(freeRun.events.filter((e) => e.type === 'finished')).toHaveLength(1);
  });

  it('자율 모드에서도 일시정지/재개와 설정한 라운드 수·휴식 시간이 그대로 적용된다', () => {
    const cfg = normalizeConfig({ rounds: 2, roundSec: 30, restSec: 15, readySec: 0, sets: 1, mode: 'free' });
    let s = startTimer(createTimerState(cfg)).state;
    expect(s.status).toBe('round');
    s = tickTimer(s, 30000).state;
    expect(s.status).toBe('rest');
    expect(s.remainingMs).toBe(15000);
    const paused = pauseTimer(s);
    expect(tickTimer(paused, 5000).state).toBe(paused);
    s = resumeTimer(paused);
    s = tickTimer(s, 15000).state;
    expect(s.status).toBe('round');
    expect(s.roundIndex).toBe(1);
    expect(tickTimer(s, 30000).state.status).toBe('finished');
  });
});

describe('freeShadow — 루틴명·세션 기록 호환', () => {
  it('설정 적용 시 자율 모드는 항상 "자율 쉐도우"로 기록되고 코치 모드 복귀도 자연스럽다', () => {
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: '스탠다드 복싱',
        prevMode: 'coach',
        nextMode: 'free',
        configChanged: true,
      }),
    ).toBe(FREE_SHADOW_ROUTINE_NAME);
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: FREE_SHADOW_ROUTINE_NAME,
        prevMode: 'free',
        nextMode: 'free',
        configChanged: true,
      }),
    ).toBe(FREE_SHADOW_ROUTINE_NAME);
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: FREE_SHADOW_ROUTINE_NAME,
        prevMode: 'free',
        nextMode: 'coach',
        configChanged: true,
      }),
    ).toBe(COACH_TRAINING_ROUTINE_NAME);
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: '스탠다드 복싱',
        prevMode: 'coach',
        nextMode: 'coach',
        configChanged: true,
      }),
    ).toBe('스탠다드 복싱 커스텀');
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: '스탠다드 복싱',
        prevMode: 'coach',
        nextMode: 'coach',
        configChanged: false,
      }),
    ).toBe('스탠다드 복싱');
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: '스탠다드 복싱 커스텀',
        prevMode: 'coach',
        nextMode: 'coach',
        configChanged: true,
      }),
    ).toBe('스탠다드 복싱 커스텀');
  });

  it('자율 세션은 스키마 변경 없이 기존 필드만으로 저장·복원·동기화된다', () => {
    const startedAt = new Date('2026-12-24T09:00:00+09:00');
    const endedAt = new Date('2026-12-24T09:05:00+09:00');
    const session = buildSession({
      startedAt,
      endedAt,
      routineName: FREE_SHADOW_ROUTINE_NAME,
      level: 'intermediate',
      coachId: 'sangmyung',
      completedRounds: 3,
      totalPlannedRounds: 3,
      elapsedMs: 300000,
      punches: 12,
    });

    // Session 스키마 필드 그대로 (새 필드 없음)
    expect(Object.keys(session).sort()).toEqual(
      [
        'calories',
        'coachId',
        'completed',
        'dateKey',
        'durationSec',
        'endedAt',
        'id',
        'level',
        'punches',
        'rounds',
        'routineName',
        'startedAt',
        'totalPlannedRounds',
      ].sort(),
    );
    expect(session.completed).toBe(true);
    expect(session.rounds).toBe(3);
    expect(isFreeShadowRoutineName(session.routineName)).toBe(true);
    expect(isFreeShadowRoutineName('스탠다드 복싱')).toBe(false);

    const saved = addSession(createDefaultAppData(), session);
    const restored = parseAppData(serializeAppData(saved));
    expect(restored.sessions).toHaveLength(1);
    expect(restored.sessions[0]).toEqual(session);
    expect(isFreeShadowRoutineName(restored.sessions[0].routineName)).toBe(true);
  });
});
