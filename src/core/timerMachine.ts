/**
 * 복싱 라운드 타이머 상태 머신 (순수 TypeScript, RN 의존 없음).
 *
 * 흐름: idle → (ready) → round 1 → (rest) → round 2 → ... → finished
 * - 라운드 종료 10초 전마다 clapper 이벤트를 한 번 보낸다 (라운드가 10초보다 길 때만).
 * - 마지막 라운드 뒤에는 휴식 없이 finished 로 끝난다.
 * - 세트(sets)는 라운드 묶음 단위이며, 총 라운드 = rounds × sets.
 * - tickTimer 는 경과 delta(ms)를 받아 페이즈 경계를 넘어가도 이어서 처리한다.
 */

import { resolveTimerMode } from './freeShadow';
import { DEFAULT_DRILL_ID, isDrillId } from './drills';
import { isMemoryDrillId } from './drillIds';
import {
  MEMORY_DEFAULT_SIGNAL_SEC,
  MEMORY_DEFAULT_SPEED_SIGNAL_SEC,
  clampMemorySignalSec,
  normalizeMemoryRoundKinds,
} from './memoryDrills';
import type { Phase, TimerConfig } from './types';
import { t } from '../i18n';

export const TIMER_RANGES = {
  rounds: { min: 1, max: 12, step: 1 },
  roundSec: { min: 15, max: 600, step: 15 },
  restSec: { min: 0, max: 300, step: 15 },
  readySec: { min: 0, max: 15, step: 5 },
  sets: { min: 1, max: 5, step: 1 },
} as const;

export const CLAPPER_LEAD_MS = 10_000;

// ---- 콤보 간 휴식(초) -------------------------------------------------------
// comboIntervalSec 는 '고정 콜아웃 간격'이 아니라 '콤보 음성+동작 뒤에만
// 짧게 쉬는 휴식'을 뜻한다. 스케줄러가 매 콤보의 실제 소요 시간에 더해 다음
// 콜아웃 시각을 동적으로 계산하며, 실제 기본값은 훈련 난이도에 따라 달라진다
// (입문 2.0초 · 중급 1.2초 · 고급 0.7초 — routines.ts 가 레벨별 기본값을 채운다).
export const MIN_COMBO_INTERVAL_SEC = 0.6;
export const MAX_COMBO_INTERVAL_SEC = 3.5;
/** 레벨 정보 없이 쓰는 중립 기본값(기존 저장 설정·호환용) */
export const DEFAULT_COMBO_RECOVERY_SEC = 1.1;
/** 설정 모달에서 +/- 로 고르는 콤보 간 휴식 프리셋(초) — 0.7은 고급, 1.2는 중급, 2.0은 입문 기본값 */
export const COMBO_RECOVERY_PRESETS = [0.6, 0.7, 1.2, 2.0, 3.5] as const;

/**
 * 콤보 간 휴식 기본값(초) — 라운드 길이와 무관하게 항상 1.1초.
 * (기존 호출부 호환을 위해 roundSec 인자를 그대로 받는다)
 */
export function defaultComboIntervalSec(_roundSec?: number): number {
  return DEFAULT_COMBO_RECOVERY_SEC;
}

export const DEFAULT_TIMER_CONFIG: TimerConfig = {
  rounds: 3,
  roundSec: 180,
  restSec: 60,
  readySec: 5,
  sets: 1,
  comboIntervalSec: defaultComboIntervalSec(180),
  mode: 'coach',
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(min, Math.min(max, n));
}

/** 0.1초 단위 소수 설정값을 안전 범위로 보정한다 (예전의 긴 고정 간격 15·20초도 3.5초로 클램프). */
function clampRecoverySec(value: unknown, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const rounded = Math.round(n * 10) / 10;
  return Math.max(MIN_COMBO_INTERVAL_SEC, Math.min(MAX_COMBO_INTERVAL_SEC, rounded));
}

/** 잘못된 설정 값을 안전 범위로 보정한다. */
export function normalizeConfig(input: Partial<TimerConfig> = {}): TimerConfig {
  const rounds = clampInt(input.rounds, TIMER_RANGES.rounds.min, TIMER_RANGES.rounds.max, DEFAULT_TIMER_CONFIG.rounds);
  const roundSec = clampInt(input.roundSec, TIMER_RANGES.roundSec.min, TIMER_RANGES.roundSec.max, DEFAULT_TIMER_CONFIG.roundSec);
  const restSec = clampInt(input.restSec, TIMER_RANGES.restSec.min, TIMER_RANGES.restSec.max, DEFAULT_TIMER_CONFIG.restSec);
  const readySec = clampInt(input.readySec, TIMER_RANGES.readySec.min, TIMER_RANGES.readySec.max, DEFAULT_TIMER_CONFIG.readySec);
  const sets = clampInt(input.sets, TIMER_RANGES.sets.min, TIMER_RANGES.sets.max, DEFAULT_TIMER_CONFIG.sets);
  const comboIntervalSec = clampRecoverySec(
    input.comboIntervalSec ?? defaultComboIntervalSec(roundSec),
    defaultComboIntervalSec(roundSec),
  );
  const mode = resolveTimerMode(input.mode);
  const base: TimerConfig = { rounds, roundSec, restSec, readySec, sets, comboIntervalSec, mode };
  if (mode === 'drill') {
    // 드릴 모드에서만 drillId 를 붙인다 (coach/free 설정 객체의 기존 모양은 그대로 유지)
    base.drillId = isDrillId(input.drillId) ? input.drillId : DEFAULT_DRILL_ID;
    if (isMemoryDrillId(base.drillId)) {
      // 암기 드릴 전용 설정 3종 — 가이드 드릴 설정 모양은 건드리지 않는다
      base.memoryRoundKinds = normalizeMemoryRoundKinds(input.memoryRoundKinds);
      base.memorySignalSec = clampMemorySignalSec(input.memorySignalSec, MEMORY_DEFAULT_SIGNAL_SEC);
      base.memorySpeedSignalSec = clampMemorySignalSec(
        input.memorySpeedSignalSec,
        MEMORY_DEFAULT_SPEED_SIGNAL_SEC,
      );
    }
  }
  return base;
}

export interface TimerState {
  config: TimerConfig;
  status: Phase;
  paused: boolean;
  /** 현재(또는 마지막) 라운드의 0-based 인덱스 (0 .. totalRounds-1) */
  roundIndex: number;
  totalRounds: number;
  /** 현재 페이즈 전체 길이(ms) */
  phaseTotalMs: number;
  /** 현재 페이즈 남은 시간(ms) */
  remainingMs: number;
  /** 현재 페이즈에서 흐른 시간(ms) */
  phaseElapsedMs: number;
  /** 세션 시작부터 흐른 총 시간(ms, 준비·휴식 포함, 일시정지 제외) */
  elapsedMs: number;
  /** 완료한 라운드 수 (건너뛴 라운드는 세지 않는다) */
  completedRounds: number;
  /** 현재 라운드의 10초 전 딱딱이를 이미 울렸는지 */
  clapperFired: boolean;
}

export type TimerEvent =
  | { type: 'roundStart'; round: number }
  | { type: 'roundEnd'; round: number; completed: boolean }
  | { type: 'restStart'; round: number }
  | { type: 'restEnd'; round: number }
  | { type: 'clapper' }
  | { type: 'finished'; completedRounds: number; totalRounds: number; elapsedMs: number };

export interface TimerTransition {
  state: TimerState;
  events: TimerEvent[];
}

export function isActiveStatus(status: Phase): boolean {
  return status === 'ready' || status === 'round' || status === 'rest';
}

export function isActiveTimer(state: TimerState): boolean {
  return isActiveStatus(state.status);
}

export function isRunningTimer(state: TimerState): boolean {
  return isActiveStatus(state.status) && !state.paused;
}

/** 설정으로 새 타이머 상태(idle)를 만든다. */
export function createTimerState(configInput: Partial<TimerConfig> = {}): TimerState {
  const config = normalizeConfig(configInput);
  const totalRounds = config.rounds * config.sets;
  const roundMs = config.roundSec * 1000;
  return {
    config,
    status: 'idle',
    paused: false,
    roundIndex: 0,
    totalRounds,
    phaseTotalMs: roundMs,
    remainingMs: roundMs,
    phaseElapsedMs: 0,
    elapsedMs: 0,
    completedRounds: 0,
    clapperFired: false,
  };
}

function enterRound(state: TimerState, roundIndex: number, events: TimerEvent[]): TimerState {
  const roundMs = state.config.roundSec * 1000;
  events.push({ type: 'roundStart', round: roundIndex + 1 });
  return {
    ...state,
    status: 'round',
    paused: false,
    roundIndex,
    phaseTotalMs: roundMs,
    remainingMs: roundMs,
    phaseElapsedMs: 0,
    clapperFired: false,
  };
}

function finishState(state: TimerState, events: TimerEvent[]): TimerState {
  events.push({
    type: 'finished',
    completedRounds: state.completedRounds,
    totalRounds: state.totalRounds,
    elapsedMs: state.elapsedMs,
  });
  return {
    ...state,
    status: 'finished',
    paused: false,
    remainingMs: 0,
    phaseElapsedMs: 0,
    clapperFired: false,
  };
}

/** 현재 페이즈가 끝났을 때 다음 페이즈로 넘긴다 (자연 완료). */
function completePhase(state: TimerState, events: TimerEvent[]): TimerState {
  if (state.status === 'ready') {
    return enterRound(state, 0, events);
  }

  if (state.status === 'round') {
    const round = state.roundIndex + 1;
    const completedRounds = state.completedRounds + 1;
    events.push({ type: 'roundEnd', round, completed: true });
    const passed = { ...state, completedRounds };

    if (state.roundIndex + 1 >= state.totalRounds) {
      return finishState(passed, events);
    }
    if (state.config.restSec > 0) {
      const restMs = state.config.restSec * 1000;
      events.push({ type: 'restStart', round });
      return {
        ...passed,
        status: 'rest',
        paused: false,
        phaseTotalMs: restMs,
        remainingMs: restMs,
        phaseElapsedMs: 0,
        clapperFired: false,
      };
    }
    return enterRound(passed, state.roundIndex + 1, events);
  }

  if (state.status === 'rest') {
    const completedRound = state.roundIndex + 1;
    events.push({ type: 'restEnd', round: completedRound });
    return enterRound(state, state.roundIndex + 1, events);
  }

  return state;
}

function advance(state: TimerState, deltaMs: number, events: TimerEvent[]): TimerState {
  if (!isActiveStatus(state.status) || state.paused || !Number.isFinite(deltaMs) || deltaMs <= 0) {
    return state;
  }

  let s = state;
  let remaining = deltaMs;
  let guard = 0;

  while (remaining > 0 && isActiveStatus(s.status) && !s.paused) {
    if (++guard > 5000) break; // 무한 루프 방지 (비정상 입력)

    if (remaining < s.remainingMs) {
      s = {
        ...s,
        remainingMs: s.remainingMs - remaining,
        phaseElapsedMs: s.phaseElapsedMs + remaining,
        elapsedMs: s.elapsedMs + remaining,
      };
      remaining = 0;
      if (
        s.status === 'round' &&
        !s.clapperFired &&
        s.phaseTotalMs > CLAPPER_LEAD_MS &&
        s.remainingMs <= CLAPPER_LEAD_MS
      ) {
        s = { ...s, clapperFired: true };
        events.push({ type: 'clapper' });
      }
      break;
    }

    // 페이즈가 정확히/초과해서 끝남
    const used = s.remainingMs;
    s = {
      ...s,
      remainingMs: 0,
      phaseElapsedMs: s.phaseElapsedMs + used,
      elapsedMs: s.elapsedMs + used,
    };
    remaining -= used;
    s = completePhase(s, events);
  }

  return s;
}

/** idle/finished 상태에서 타이머를 시작한다. 이미 진행 중이면 일시정지만 해제한다. */
export function startTimer(state: TimerState): TimerTransition {
  const events: TimerEvent[] = [];
  if (isActiveStatus(state.status)) {
    return { state: state.paused ? { ...state, paused: false } : state, events };
  }
  const fresh = createTimerState(state.config);
  if (fresh.config.readySec > 0) {
    const readyMs = fresh.config.readySec * 1000;
    return {
      state: {
        ...fresh,
        status: 'ready',
        phaseTotalMs: readyMs,
        remainingMs: readyMs,
        phaseElapsedMs: 0,
      },
      events,
    };
  }
  const next = completePhase({ ...fresh, status: 'ready', remainingMs: 0 }, events);
  return { state: next, events };
}

/** 시간을 deltaMs 만큼 진행시킨다. */
export function tickTimer(state: TimerState, deltaMs: number): TimerTransition {
  const events: TimerEvent[] = [];
  if (!isRunningTimer(state)) return { state, events };
  const next = advance(state, deltaMs, events);
  return { state: next, events };
}

export function pauseTimer(state: TimerState): TimerState {
  if (!isRunningTimer(state)) return state;
  return { ...state, paused: true };
}

export function resumeTimer(state: TimerState): TimerState {
  if (!isActiveStatus(state.status) || !state.paused) return state;
  return { ...state, paused: false };
}

/** idle(설정 미리보기) 상태로 되돌린다. 설정은 유지. */
export function resetTimer(state: TimerState): TimerState {
  return createTimerState(state.config);
}

/** 현재 설정에서 값을 하나 바꾸고 idle 상태로 되돌린다. */
export function updateConfig(state: TimerState, patch: Partial<TimerConfig>): TimerState {
  return createTimerState({ ...state.config, ...patch });
}

/** 진행 중인 훈련을 사용자가 종료했을 때 finished 상태로 만든다. */
export function finishTimer(state: TimerState): TimerState {
  if (!isActiveStatus(state.status)) return state;
  return {
    ...state,
    status: 'finished',
    paused: false,
    remainingMs: 0,
    phaseElapsedMs: 0,
    clapperFired: false,
  };
}

/**
 * 현재 페이즈를 건너뛴다.
 * - ready → 바로 1라운드 시작
 * - round → 이번 라운드를 완료하지 않은 채로 종료 (completedRounds 증가 없음)
 * - rest → 다음 라운드 시작
 */
export function skipPhase(state: TimerState): TimerTransition {
  const events: TimerEvent[] = [];
  if (!isActiveStatus(state.status) || state.paused) return { state, events };

  if (state.status === 'ready') {
    return { state: enterRound(state, 0, events), events };
  }

  if (state.status === 'round') {
    const round = state.roundIndex + 1;
    events.push({ type: 'roundEnd', round, completed: false });
    if (state.roundIndex + 1 >= state.totalRounds) {
      return { state: finishState(state, events), events };
    }
    if (state.config.restSec > 0) {
      const restMs = state.config.restSec * 1000;
      events.push({ type: 'restStart', round });
      return {
        state: {
          ...state,
          status: 'rest',
          phaseTotalMs: restMs,
          remainingMs: restMs,
          phaseElapsedMs: 0,
          clapperFired: false,
        },
        events,
      };
    }
    return { state: enterRound(state, state.roundIndex + 1, events), events };
  }

  // rest
  events.push({ type: 'restEnd', round: state.roundIndex + 1 });
  return { state: enterRound(state, state.roundIndex + 1, events), events };
}

// ---------------------------------------------------------------------------
// 표시 헬퍼
// ---------------------------------------------------------------------------
export function progressRatio(state: TimerState): number {
  if (state.phaseTotalMs <= 0) return 0;
  const done = 1 - state.remainingMs / state.phaseTotalMs;
  return Math.max(0, Math.min(1, done));
}

/** ms → 'MM:SS' (남은 시간은 올림해서 03:00 → 00:01 → 00:00 순으로 줄어든다) */
export function formatClock(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSec = Math.ceil(safeMs / 1000);
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function totalPlannedMs(config: TimerConfig): number {
  const totalRounds = config.rounds * config.sets;
  return (
    config.readySec * 1000 +
    totalRounds * config.roundSec * 1000 +
    Math.max(0, totalRounds - 1) * config.restSec * 1000
  );
}

export interface RoundInfo {
  /** 현재 라운드 번호 (1-based, 전체 라운드 기준) */
  round: number;
  totalRounds: number;
  /** 현재 세트 안에서의 라운드 번호 (1-based) */
  roundInSet: number;
  roundsPerSet: number;
  /** 현재 세트 번호 (1-based) */
  set: number;
  sets: number;
}

export function getRoundInfo(state: TimerState): RoundInfo {
  const roundsPerSet = state.config.rounds;
  const sets = state.config.sets;
  const idx = Math.max(0, state.roundIndex);
  return {
    round: idx + 1,
    totalRounds: state.totalRounds,
    roundInSet: (idx % roundsPerSet) + 1,
    roundsPerSet,
    set: Math.floor(idx / roundsPerSet) + 1,
    sets,
  };
}

export function phaseLabel(phase: Phase, paused = false): string {
  if (paused && isActiveStatus(phase)) return t('phase.paused');
  switch (phase) {
    case 'idle':
      return t('phase.idle');
    case 'ready':
      return t('phase.ready');
    case 'round':
      return t('phase.round');
    case 'rest':
      return t('phase.rest');
    case 'finished':
      return t('phase.finished');
  }
}
