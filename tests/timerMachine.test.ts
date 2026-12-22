import { describe, expect, it } from 'vitest';
import {
  CLAPPER_LEAD_MS,
  COMBO_RECOVERY_PRESETS,
  DEFAULT_TIMER_CONFIG,
  MAX_COMBO_INTERVAL_SEC,
  MIN_COMBO_INTERVAL_SEC,
  TIMER_RANGES,
  createTimerState,
  defaultComboIntervalSec,
  finishTimer,
  formatClock,
  getRoundInfo,
  isActiveTimer,
  isRunningTimer,
  normalizeConfig,
  pauseTimer,
  phaseLabel,
  progressRatio,
  resetTimer,
  resumeTimer,
  skipPhase,
  startTimer,
  tickTimer,
  totalPlannedMs,
  updateConfig,
  type TimerEvent,
  type TimerState,
} from '../src/core/timerMachine';
import { LEVEL_TEMPO_PROFILE } from '../src/core/comboCallout';
import type { TimerConfig } from '../src/core/types';

const SHADOW: Partial<TimerConfig> = {
  rounds: 3,
  roundSec: 60,
  restSec: 30,
  readySec: 5,
  sets: 1,
  comboIntervalSec: 15,
};

const HIIT: Partial<TimerConfig> = {
  rounds: 6,
  roundSec: 30,
  restSec: 20,
  readySec: 5,
  sets: 1,
  comboIntervalSec: 10,
};

function runTicks(state: TimerState, totalMs: number, stepMs = 100): { state: TimerState; events: TimerEvent[] } {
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

describe('timerMachine — 설정 정규화', () => {
  it('기본 설정으로 idle 상태를 만든다', () => {
    const s = createTimerState();
    expect(s.status).toBe('idle');
    expect(s.config).toEqual(DEFAULT_TIMER_CONFIG);
    expect(s.roundIndex).toBe(0);
    expect(s.remainingMs).toBe(DEFAULT_TIMER_CONFIG.roundSec * 1000);
    expect(s.elapsedMs).toBe(0);
    expect(s.completedRounds).toBe(0);
    expect(isActiveTimer(s)).toBe(false);
    expect(isRunningTimer(s)).toBe(false);
  });

  it('범위를 벗어난 설정 값을 안전 범위로 보정한다', () => {
    const c = normalizeConfig({ rounds: 99, roundSec: 1, restSec: -5, readySec: 100, sets: 0, comboIntervalSec: 999 });
    expect(c.rounds).toBe(TIMER_RANGES.rounds.max);
    expect(c.roundSec).toBe(TIMER_RANGES.roundSec.min);
    expect(c.restSec).toBe(TIMER_RANGES.restSec.min);
    expect(c.readySec).toBe(TIMER_RANGES.readySec.max);
    expect(c.sets).toBe(TIMER_RANGES.sets.min);
    expect(c.comboIntervalSec).toBe(3.5);
  });

  it('comboIntervalSec 를 생략하면 타이트한 기본 휴식 1.1초를 쓴다', () => {
    expect(normalizeConfig({ roundSec: 30 }).comboIntervalSec).toBe(1.1);
    expect(normalizeConfig({ roundSec: 60 }).comboIntervalSec).toBe(1.1);
    expect(normalizeConfig({ roundSec: 180 }).comboIntervalSec).toBe(1.1);
    expect(defaultComboIntervalSec(30)).toBe(1.1);
    expect(defaultComboIntervalSec(180)).toBe(1.1);
    expect(defaultComboIntervalSec()).toBe(1.1);
    expect(DEFAULT_TIMER_CONFIG.comboIntervalSec).toBe(1.1);
  });

  it('콤보 간 휴식은 0.1초 단위로 보정하고 예전의 긴 고정 간격(10·15·20초)도 3.5초로 클램프한다', () => {
    expect(normalizeConfig({ comboIntervalSec: 0.6 }).comboIntervalSec).toBe(0.6);
    expect(normalizeConfig({ comboIntervalSec: 0.7 }).comboIntervalSec).toBe(0.7);
    expect(normalizeConfig({ comboIntervalSec: 1.1 }).comboIntervalSec).toBe(1.1);
    expect(normalizeConfig({ comboIntervalSec: 1.2 }).comboIntervalSec).toBe(1.2);
    expect(normalizeConfig({ comboIntervalSec: 2.04 }).comboIntervalSec).toBe(2.0);
    expect(normalizeConfig({ comboIntervalSec: 10 }).comboIntervalSec).toBe(3.5);
    expect(normalizeConfig({ comboIntervalSec: 15 }).comboIntervalSec).toBe(3.5);
    expect(normalizeConfig({ comboIntervalSec: 20 }).comboIntervalSec).toBe(3.5);
    expect(normalizeConfig({ comboIntervalSec: 0.1 }).comboIntervalSec).toBe(0.6);
    expect(normalizeConfig({ comboIntervalSec: Number.NaN }).comboIntervalSec).toBe(1.1);
  });

  it('콤보 간 휴식 범위(0.6~3.5초)와 프리셋에 난이도별 기본값(0.7·1.2·2.0초)이 모두 들어 있다', () => {
    expect(MIN_COMBO_INTERVAL_SEC).toBe(0.6);
    expect(MAX_COMBO_INTERVAL_SEC).toBe(3.5);
    expect(COMBO_RECOVERY_PRESETS).toEqual([0.6, 0.7, 1.2, 2.0, 3.5]);
    for (const level of ['beginner', 'intermediate', 'advanced'] as const) {
      expect(COMBO_RECOVERY_PRESETS).toContain(LEVEL_TEMPO_PROFILE[level].defaultGapSec);
    }
  });

  it('총 라운드 수 = rounds × sets', () => {
    const s = createTimerState({ rounds: 4, sets: 3 });
    expect(s.totalRounds).toBe(12);
  });

  it('NaN/문자열 같은 잘못된 입력은 기본값으로 대체한다', () => {
    const c = normalizeConfig({ rounds: Number.NaN, roundSec: 'abc' as unknown as number });
    expect(c.rounds).toBe(DEFAULT_TIMER_CONFIG.rounds);
    expect(c.roundSec).toBe(DEFAULT_TIMER_CONFIG.roundSec);
  });
});

describe('timerMachine — 시작/일시정지/재개/리셋', () => {
  it('readySec > 0 이면 준비 카운트다운부터 시작한다', () => {
    const tr = startTimer(createTimerState(SHADOW));
    expect(tr.state.status).toBe('ready');
    expect(tr.state.remainingMs).toBe(5000);
    expect(tr.state.paused).toBe(false);
    expect(tr.events).toEqual([]);
    expect(isRunningTimer(tr.state)).toBe(true);
  });

  it('readySec = 0 이면 바로 1라운드가 시작되고 roundStart 이벤트를 보낸다', () => {
    const tr = startTimer(createTimerState({ ...SHADOW, readySec: 0 }));
    expect(tr.state.status).toBe('round');
    expect(tr.state.roundIndex).toBe(0);
    expect(tr.state.remainingMs).toBe(60000);
    expect(tr.events).toEqual([{ type: 'roundStart', round: 1 }]);
  });

  it('진행 중인 타이머에 startTimer 를 부르면 일시정지만 해제한다', () => {
    let s = startTimer(createTimerState(SHADOW)).state;
    s = pauseTimer(s);
    expect(s.paused).toBe(true);
    const tr = startTimer(s);
    expect(tr.state.paused).toBe(false);
    expect(tr.events).toEqual([]);
  });

  it('일시정지 중에는 tick 이 아무것도 진행하지 않는다', () => {
    let s = startTimer(createTimerState(SHADOW)).state;
    s = { ...s, remainingMs: 4000, phaseElapsedMs: 1000, elapsedMs: 1000 };
    const paused = pauseTimer(s);
    const tr = tickTimer(paused, 5000);
    expect(tr.state).toBe(paused);
    expect(tr.events).toEqual([]);
    const resumed = resumeTimer(paused);
    expect(resumed.paused).toBe(false);
    const tr2 = tickTimer(resumed, 1000);
    expect(tr2.state.remainingMs).toBe(3000);
    expect(tr2.state.elapsedMs).toBe(2000);
  });

  it('idle 상태에서 pause/resume 은 변화가 없다', () => {
    const idle = createTimerState();
    expect(pauseTimer(idle)).toBe(idle);
    expect(resumeTimer(idle)).toBe(idle);
  });

  it('resetTimer 는 설정을 유지한 채 idle 로 되돌린다', () => {
    let s = startTimer(createTimerState(SHADOW)).state;
    s = tickTimer(s, 20000).state;
    const reset = resetTimer(s);
    expect(reset.status).toBe('idle');
    expect(reset.config).toEqual(normalizeConfig(SHADOW));
    expect(reset.elapsedMs).toBe(0);
    expect(reset.completedRounds).toBe(0);
  });

  it('updateConfig 는 설정을 합치고 정규화해 idle 상태로 만든다', () => {
    const s = startTimer(createTimerState(SHADOW)).state;
    const next = updateConfig(s, { roundSec: 120, comboIntervalSec: undefined });
    expect(next.status).toBe('idle');
    expect(next.config.roundSec).toBe(120);
    expect(next.config.comboIntervalSec).toBe(1.1);
    expect(next.config.rounds).toBe(3);
  });

  it('finishTimer 는 진행 중일 때만 finished 로 바꾼다', () => {
    const idle = createTimerState(SHADOW);
    expect(finishTimer(idle)).toBe(idle);
    let s = startTimer(createTimerState(SHADOW)).state;
    s = tickTimer(s, 7000).state; // ready 5s + round 2s
    const fin = finishTimer(s);
    expect(fin.status).toBe('finished');
    expect(fin.elapsedMs).toBe(7000);
    expect(fin.completedRounds).toBe(0);
    expect(isRunningTimer(fin)).toBe(false);
  });
});

describe('timerMachine — 입문 쉐도우(60초 × 3R, 휴식 30초, 준비 5초) 전체 진행', () => {
  it('이벤트 순서와 총 시간이 정확하다', () => {
    const planned = totalPlannedMs(normalizeConfig(SHADOW));
    expect(planned).toBe(245000); // 5 + 60 + 30 + 60 + 30 + 60

    const started = startTimer(createTimerState(SHADOW)).state;
    const { state, events } = runTicks(started, planned + 1000, 100);

    expect(state.status).toBe('finished');
    expect(state.completedRounds).toBe(3);
    expect(state.elapsedMs).toBe(245000);

    const types = events.map((e) => e.type);
    expect(types.filter((t) => t === 'roundStart')).toHaveLength(3);
    expect(types.filter((t) => t === 'roundEnd')).toHaveLength(3);
    expect(types.filter((t) => t === 'restStart')).toHaveLength(2);
    expect(types.filter((t) => t === 'clapper')).toHaveLength(3);
    expect(types.filter((t) => t === 'finished')).toHaveLength(1);

    expect(events.filter((e) => e.type === 'roundStart')).toEqual([
      { type: 'roundStart', round: 1 },
      { type: 'roundStart', round: 2 },
      { type: 'roundStart', round: 3 },
    ]);
    expect(events.filter((e) => e.type === 'roundEnd')).toEqual([
      { type: 'roundEnd', round: 1, completed: true },
      { type: 'roundEnd', round: 2, completed: true },
      { type: 'roundEnd', round: 3, completed: true },
    ]);
    expect(events.filter((e) => e.type === 'restStart')).toEqual([
      { type: 'restStart', round: 1 },
      { type: 'restStart', round: 2 },
    ]);
    expect(events[events.length - 1]).toEqual({
      type: 'finished',
      completedRounds: 3,
      totalRounds: 3,
      elapsedMs: 245000,
    });
  });

  it('라운드 종료 10초 전에만 딱딱이(clapper) 이벤트가 한 번 울린다', () => {
    const started = startTimer(createTimerState(SHADOW)).state;
    // ready 5s 후 round 1 진입
    let s = tickTimer(started, 5000).state;
    expect(s.status).toBe('round');
    expect(s.remainingMs).toBe(60000);

    // 49.9초: 아직 10초 남지 않음
    s = tickTimer(s, 49900).state;
    expect(s.remainingMs).toBe(10100);
    expect(s.clapperFired).toBe(false);

    // 0.2초 더: 남은 시간 9.9초 → clapper
    const tr = tickTimer(s, 100);
    expect(tr.events).toEqual([{ type: 'clapper' }]);
    expect(tr.state.remainingMs).toBe(10000);
    expect(tr.state.clapperFired).toBe(true);

    // 같은 라운드에서 다시 울리지 않는다
    const tr2 = tickTimer(tr.state, 500);
    expect(tr2.events).toEqual([]);

    // 다음 라운드 휴식(30s) → 라운드 2 시작 후 다시 10초 전에 울린다
    let cur = tr.state;
    const events: TimerEvent[] = [];
    for (let i = 0; i < 1000; i++) {
      const t = tickTimer(cur, 100);
      cur = t.state;
      events.push(...t.events);
      if (cur.status === 'round' && cur.roundIndex === 1 && cur.remainingMs <= 59900) break;
    }
    expect(cur.roundIndex).toBe(1);
    expect(cur.clapperFired).toBe(false);
  });

  it('큰 delta 가 페이즈 경계를 넘어가도 이어서 진행된다', () => {
    const started = startTimer(createTimerState(SHADOW)).state; // ready 5s
    const tr = tickTimer(started, 70000); // 5s 준비 + 60s 라운드 1 + 휴식 5s
    expect(tr.state.status).toBe('rest');
    expect(tr.state.remainingMs).toBe(25000);
    expect(tr.state.elapsedMs).toBe(70000);
    expect(tr.state.completedRounds).toBe(1);
    expect(tr.events).toEqual([
      { type: 'roundStart', round: 1 },
      { type: 'roundEnd', round: 1, completed: true },
      { type: 'restStart', round: 1 },
    ]);
    expect(CLAPPER_LEAD_MS).toBe(10000);
  });

  it('delta 가 0 이하이거나 NaN 이면 상태가 변하지 않는다', () => {
    const started = startTimer(createTimerState(SHADOW)).state;
    expect(tickTimer(started, 0).state).toBe(started);
    expect(tickTimer(started, -100).state).toBe(started);
    expect(tickTimer(started, Number.NaN).state).toBe(started);
  });
});

describe('timerMachine — HIIT(30초 × 6R, 휴식 20초)', () => {
  it('총 285초, 라운드 6개·휴식 5개·딱딱이 6번으로 끝난다', () => {
    const cfg = normalizeConfig(HIIT);
    expect(totalPlannedMs(cfg)).toBe(285000); // 5 + 6*30 + 5*20
    const started = startTimer(createTimerState(cfg)).state;
    const { state, events } = runTicks(started, 285000, 100);
    expect(state.status).toBe('finished');
    expect(state.completedRounds).toBe(6);
    expect(state.elapsedMs).toBe(285000);
    expect(events.filter((e) => e.type === 'roundStart')).toHaveLength(6);
    expect(events.filter((e) => e.type === 'restStart')).toHaveLength(5);
    expect(events.filter((e) => e.type === 'clapper')).toHaveLength(6);
    expect(events.filter((e) => e.type === 'finished')).toHaveLength(1);
  });
});

describe('timerMachine — 휴식 0초 / 세트', () => {
  it('restSec = 0 이면 휴식 없이 다음 라운드로 바로 넘어간다', () => {
    const cfg = normalizeConfig({ rounds: 2, roundSec: 30, restSec: 0, readySec: 0, sets: 1 });
    expect(totalPlannedMs(cfg)).toBe(60000);
    const started = startTimer(createTimerState(cfg));
    const run = runTicks(started.state, 60000, 100);
    const allEvents = [...started.events, ...run.events];
    expect(run.state.status).toBe('finished');
    expect(run.state.completedRounds).toBe(2);
    expect(allEvents.filter((e) => e.type === 'restStart')).toHaveLength(0);
    expect(allEvents.filter((e) => e.type === 'roundStart').map((e) => (e as { round: number }).round)).toEqual([1, 2]);
  });

  it('세트 수에 따라 라운드 인덱스가 세트/라운드로 올바르게 매핑된다', () => {
    const cfg = normalizeConfig({ rounds: 2, roundSec: 15, restSec: 0, readySec: 0, sets: 3 });
    expect(totalPlannedMs(cfg)).toBe(90000);
    let s = startTimer(createTimerState(cfg)).state;
    const infos = [getRoundInfo(s)];
    for (let r = 1; r < 6; r++) {
      s = tickTimer(s, 15000).state;
      if (s.status === 'round') infos.push(getRoundInfo(s));
    }
    expect(infos.map((i) => [i.round, i.set, i.roundInSet, i.totalRounds, i.sets])).toEqual([
      [1, 1, 1, 6, 3],
      [2, 1, 2, 6, 3],
      [3, 2, 1, 6, 3],
      [4, 2, 2, 6, 3],
      [5, 3, 1, 6, 3],
      [6, 3, 2, 6, 3],
    ]);
  });
});

describe('timerMachine — 건너뛰기', () => {
  it('준비 중 건너뛰면 바로 1라운드가 시작된다', () => {
    const ready = startTimer(createTimerState(SHADOW)).state;
    const tr = skipPhase(ready);
    expect(tr.state.status).toBe('round');
    expect(tr.state.roundIndex).toBe(0);
    expect(tr.state.remainingMs).toBe(60000);
    expect(tr.events).toEqual([{ type: 'roundStart', round: 1 }]);
  });

  it('라운드 중 건너뛰면 완료 라운드에 세지 않고 휴식으로 넘어간다', () => {
    let s = tickTimer(startTimer(createTimerState(SHADOW)).state, 10000).state; // ready 5 + round 5
    expect(s.status).toBe('round');
    const tr = skipPhase(s);
    expect(tr.state.status).toBe('rest');
    expect(tr.state.completedRounds).toBe(0);
    expect(tr.state.remainingMs).toBe(30000);
    expect(tr.events).toEqual([
      { type: 'roundEnd', round: 1, completed: false },
      { type: 'restStart', round: 1 },
    ]);

    const tr2 = skipPhase(tr.state);
    expect(tr2.state.status).toBe('round');
    expect(tr2.state.roundIndex).toBe(1);
    expect(tr2.events).toEqual([
      { type: 'restEnd', round: 1 },
      { type: 'roundStart', round: 2 },
    ]);
  });

  it('마지막 라운드를 건너뛰면 finished 로 끝난다', () => {
    const cfg = normalizeConfig({ rounds: 1, roundSec: 60, restSec: 30, readySec: 0, sets: 1 });
    const started = startTimer(createTimerState(cfg)).state;
    const tr = skipPhase(started);
    expect(tr.state.status).toBe('finished');
    expect(tr.state.completedRounds).toBe(0);
    expect(tr.events).toEqual([
      { type: 'roundEnd', round: 1, completed: false },
      { type: 'finished', completedRounds: 0, totalRounds: 1, elapsedMs: 0 },
    ]);
  });

  it('일시정지 중에는 건너뛰기가 동작하지 않는다', () => {
    const paused = pauseTimer(startTimer(createTimerState(SHADOW)).state);
    const tr = skipPhase(paused);
    expect(tr.state).toBe(paused);
    expect(tr.events).toEqual([]);
  });
});

describe('timerMachine — 표시 헬퍼', () => {
  it('formatClock 은 남은 시간을 올림한 MM:SS 로 표시한다', () => {
    expect(formatClock(180000)).toBe('03:00');
    expect(formatClock(179999)).toBe('03:00');
    expect(formatClock(179000)).toBe('02:59');
    expect(formatClock(61000)).toBe('01:01');
    expect(formatClock(1)).toBe('00:01');
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(-5)).toBe('00:00');
    expect(formatClock(600000)).toBe('10:00');
  });

  it('progressRatio 는 0~1 범위의 진행률을 반환한다', () => {
    const cfg = normalizeConfig({ rounds: 1, roundSec: 60, restSec: 0, readySec: 0, sets: 1 });
    let s = startTimer(createTimerState(cfg)).state;
    expect(progressRatio(s)).toBe(0);
    s = tickTimer(s, 30000).state;
    expect(progressRatio(s)).toBeCloseTo(0.5, 5);
    s = tickTimer(s, 30000).state;
    expect(progressRatio(s)).toBe(1);
    const idle = createTimerState(cfg);
    expect(progressRatio(idle)).toBe(0);
  });

  it('phaseLabel 은 상태와 일시정지를 한국어로 표기한다', () => {
    expect(phaseLabel('idle')).toBe('준비');
    expect(phaseLabel('ready')).toBe('준비');
    expect(phaseLabel('round')).toBe('라운드');
    expect(phaseLabel('rest')).toBe('휴식');
    expect(phaseLabel('finished')).toBe('완료');
    expect(phaseLabel('round', true)).toBe('일시정지');
    expect(phaseLabel('ready', true)).toBe('일시정지');
  });

  it('totalPlannedMs 는 준비 + 라운드 + 라운드 사이 휴식만 센다', () => {
    expect(totalPlannedMs(normalizeConfig(SHADOW))).toBe(245000);
    expect(totalPlannedMs(normalizeConfig({ rounds: 1, roundSec: 60, restSec: 30, readySec: 5, sets: 1 }))).toBe(65000);
    expect(totalPlannedMs(normalizeConfig({ rounds: 5, roundSec: 120, restSec: 45, readySec: 5, sets: 1 }))).toBe(785000); // 5 + 600 + 180초
  });
});
