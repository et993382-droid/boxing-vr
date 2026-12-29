/**
 * 복싱 '암기 드릴 모드(Memory Drill)' 4종 엔진 (순수 TypeScript, RN 의존 없음).
 *
 * 체육관에서 외워서 치는 드릴 — 시퀀스를 먼저 보여 주고, 2R·3R 은 동작을 하나도 읽어 주지 않고
 * 신호(비프/벨)만 울리면 회원이 머릿속에 외운 전체 시퀀스를 혼자 반복한다.
 *
 * 1. memory_basic   — 기본 원투·회피 암기 (입문)  : 잽 → 스트레이트 → 슬립 → 스트레이트 → 훅 → 가드
 * 2. memory_counter — 카운터 체인 암기   (중급)  : 슬립 → 스트레이트 → 훅 → 롤링 → 바디 훅 → 스트레이트
 * 3. memory_combo7  — 풀 콤보 7수 암기   (중급)  : 잽 → 잽 → 스트레이트 → 훅 → 덕킹 → 스트레이트 → 훅
 * 4. memory_finish8 — 시합용 8수 피니시   (고급)  : 원투 → 바디 훅 → 훅 → 위빙 → 스트레이트 → 훅 → 스텝백 → 가드
 *
 * 라운드 진행 (기본 3R, 라운드 번호는 3R 주기로 순환):
 *   1R — 익히기 (가이드 ON)       : 시퀀스 칩 표시 + 코치가 천천히 동작을 하나씩 불러 주며 리듬 익히기
 *   2R — 암기 테스트 (신호만!)     : 동작 자막·음성 OFF. 라운드 시작 후 잠깐 확인 뒤 '신호'만 울리면
 *                                   외운 전체 시퀀스를 혼자 반복 (기본 신호 간격 6초)
 *   3R — 실전 속도 (신호만 + 빠른) : 신호 간격을 더 타이트하게 (기본 4초)
 *
 * 음성은 기존 PR #13 보이스 팩을 최대한 재사용한다 — 잽·슬립·덕킹·롤링·바디 훅·가드·스텝백은
 * 기존 드릴 큐 13종, 원투는 기존 콤보 MP3(b-1-2). 기존에 없던 단어 3개(스트레이트! · 훅! · 위빙!)만
 * 4인 코치 동일 톤으로 새로 합성해 `memory:` 네임스페이스로 조회한다.
 */

import { DEFAULT_COACH_ID, isCoachId } from './coaches';
import { LEVEL_TEMPO_PROFILE, resolveTempoLevel, type LevelTempoProfile } from './comboCallout';
import { isMemoryDrillId } from './drillIds';
import {
  getComboVoiceDurationMs,
  getDrillCueDurationMs,
  getMemoryCueDurationMs,
} from '../audio/voiceDurations';
import type {
  CoachId,
  DrillCueKey,
  Level,
  MemoryCueKey,
  MemoryDrillId,
  MemoryRoundKind,
  PunchTokenId,
  TimerConfig,
} from './types';

export { isMemoryDrillId, MEMORY_DRILL_IDS } from './drillIds';

// ---------------------------------------------------------------------------
// 상수
// ---------------------------------------------------------------------------
/** 암기 드릴 라운드 기본 구성 — 1R 가이드, 2R·3R 신호만 */
export const MEMORY_DEFAULT_ROUND_KINDS: MemoryRoundKind[] = ['guide', 'signal', 'signal'];
/** 신호 간격 범위(초) — 설정에서 직접 고를 수 있다 */
export const MEMORY_SIGNAL_MIN_SEC = 3;
export const MEMORY_SIGNAL_MAX_SEC = 10;
/** 2R(암기 테스트) 기본 신호 간격(초) */
export const MEMORY_DEFAULT_SIGNAL_SEC = 6;
/** 3R(실전 속도) 기본 신호 간격(초) */
export const MEMORY_DEFAULT_SPEED_SIGNAL_SEC = 4;
/** 1R 가이드 라운드: 라운드 시작 뒤 첫 동작까지의 여유(ms) */
export const MEMORY_GUIDE_FIRST_STEP_MS = 800;
/** 신호만 라운드: 라운드 시작 뒤 첫 신호까지 '잠깐 확인' 여유(ms) */
export const MEMORY_SIGNAL_LEAD_MS = 3000;
/** 라운드 종료 전 새 이벤트를 시작하지 않는 여유(ms) */
export const MEMORY_ROUND_CUTOFF_MS = 1200;
/** 라운드 종료 10초 전 마무리 벨 */
export const MEMORY_FINAL_LEAD_MS = 10_000;
/** 브리핑 '미리 듣기'에서 동작 사이 간격(ms) */
export const MEMORY_PREVIEW_GAP_MS = 420;
/** 신호만 라운드에서 화면에 보여 주는 문구 (동작 자막 대신) */
export const MEMORY_SIGNAL_ACTION_TEXT = '외운 시퀀스 실행!';
/** 익히기 라운드 첫 동작 전 화면 문구 */
export const MEMORY_GUIDE_READY_TEXT = '준비!';

export const MEMORY_ROUND_KIND_LABELS: Record<MemoryRoundKind, string> = {
  guide: '가이드',
  signal: '신호만',
};

/** 암기 드릴 전용 단어 큐 3종 문구 (= 자막 · TTS 폴백 문구) */
export const MEMORY_CUE_KEYS: MemoryCueKey[] = ['straight', 'hook', 'weave'];

export const MEMORY_CUE_TEXT: Record<MemoryCueKey, string> = {
  straight: '스트레이트!',
  hook: '훅!',
  weave: '위빙!',
};

export function isMemoryCueKey(value: unknown): value is MemoryCueKey {
  return typeof value === 'string' && (MEMORY_CUE_KEYS as string[]).includes(value);
}

// ---------------------------------------------------------------------------
// 시퀀스 동작 정의
// ---------------------------------------------------------------------------
export type MemoryStepKind = 'punch' | 'defense' | 'move' | 'guard';

/** 동작의 코치 음성 큐 — 기존 드릴 큐 · 기존 콤보 MP3 · 암기 전용 단어 큐 */
export type MemoryVoiceCue =
  | { kind: 'drill'; id: DrillCueKey }
  | { kind: 'combo'; id: string }
  | { kind: 'memory'; id: MemoryCueKey };

export interface MemoryDrillStep {
  /** 칩 라벨 (예: '잽', '스트레이트') */
  label: string;
  /** 칩 왼쪽 번호/약어 배지 (예: '1', 'SL', '←') */
  badge: string;
  kind: MemoryStepKind;
  /** 코치가 부르는 목소리 큐 */
  cue: MemoryVoiceCue;
  /** 동작 시간 계산용 토큰 — 비어 있으면 방어 1회(defenseMs) 로 계산한다 */
  tokens: PunchTokenId[];
  /** 가이드 라운드 한 줄 팁 */
  tip: string;
}

const STEP_LIBRARY: {
  jab: MemoryDrillStep;
  straight: MemoryDrillStep;
  hook: MemoryDrillStep;
  body_hook: MemoryDrillStep;
  one_two: MemoryDrillStep;
  slip: MemoryDrillStep;
  duck: MemoryDrillStep;
  roll: MemoryDrillStep;
  weave: MemoryDrillStep;
  step_back: MemoryDrillStep;
  guard: MemoryDrillStep;
} = {
  jab: {
    label: '잽',
    badge: '1',
    kind: 'punch',
    cue: { kind: 'drill', id: 'jab' },
    tokens: ['jab'],
    tip: '가볍게 앞으로 쭉!',
  },
  straight: {
    label: '스트레이트',
    badge: '2',
    kind: 'punch',
    cue: { kind: 'memory', id: 'straight' },
    tokens: ['straight'],
    tip: '뒷발로 밀고 직선으로!',
  },
  hook: {
    label: '훅',
    badge: '3',
    kind: 'punch',
    cue: { kind: 'memory', id: 'hook' },
    tokens: ['hook'],
    tip: '상체 회전으로 옆으로 감아!',
  },
  body_hook: {
    label: '바디 훅',
    badge: 'B',
    kind: 'punch',
    cue: { kind: 'drill', id: 'body_hook' },
    tokens: ['hook'],
    tip: '훅을 바디로 떨어뜨려!',
  },
  one_two: {
    label: '원투',
    badge: '1·2',
    kind: 'punch',
    cue: { kind: 'combo', id: 'b-1-2' },
    tokens: ['jab', 'straight'],
    tip: '잽-스트레이트, 한 호흡에!',
  },
  slip: {
    label: '슬립',
    badge: 'SL',
    kind: 'defense',
    cue: { kind: 'drill', id: 'slip' },
    tokens: ['slip'],
    tip: '머리를 살짝 옆으로 피해!',
  },
  duck: {
    label: '덕킹',
    badge: 'DK',
    kind: 'defense',
    cue: { kind: 'drill', id: 'duck' },
    tokens: ['slip'],
    tip: '무릎 굽혀 아래로 쏙!',
  },
  roll: {
    label: '롤링',
    badge: 'RL',
    kind: 'defense',
    cue: { kind: 'drill', id: 'roll' },
    tokens: ['weave'],
    tip: 'U자로 피해 반대편으로!',
  },
  weave: {
    label: '위빙',
    badge: 'WV',
    kind: 'defense',
    cue: { kind: 'memory', id: 'weave' },
    tokens: ['weave'],
    tip: 'U자로 숙였다 일어나!',
  },
  step_back: {
    label: '스텝백',
    badge: '←',
    kind: 'move',
    cue: { kind: 'drill', id: 'step_back' },
    tokens: [],
    tip: '뒷발로 빠르게 빠져!',
  },
  guard: {
    label: '가드',
    badge: 'G',
    kind: 'guard',
    cue: { kind: 'drill', id: 'guard_up' },
    tokens: [],
    tip: '턱 붙이고 가드!',
  },
};

// ---------------------------------------------------------------------------
// 암기 드릴 정의 4종
// ---------------------------------------------------------------------------
export interface MemoryDrillDefinition {
  id: MemoryDrillId;
  /** 카드 제목 */
  name: string;
  /** 카드 한 줄 설명 */
  subtitle: string;
  difficulty: Level;
  difficultyLabel: string;
  /** 추천 코치 (드릴 카드 태그) */
  recommendedCoachId: CoachId;
  /** 라운드 구성 배지 (예: '3R × 2분 · 익히기→암기→실전') */
  compositionBadge: string;
  /** Ionicons 아이콘 이름 */
  icon: string;
  /** 기본 타이머 설정 (mode: 'drill', drillId + 암기 설정 포함) */
  defaultConfig: TimerConfig;
  /** 외울 동작 시퀀스 (순서대로) */
  sequence: MemoryDrillStep[];
  /** 1R·2R·3R 기본 라운드 이름 (라운드 번호 3주기 순환) */
  roundTitles: string[];
}

const MEMORY_ROUND_TITLES = ['익히기', '암기 테스트', '실전 속도'];

function buildMemoryDefaultConfig(drillId: MemoryDrillId, level: Level, restSec: number): TimerConfig {
  return {
    rounds: 3,
    roundSec: 120,
    restSec,
    readySec: 5,
    sets: 1,
    comboIntervalSec: LEVEL_TEMPO_PROFILE[level].defaultGapSec,
    mode: 'drill',
    drillId,
    memoryRoundKinds: [...MEMORY_DEFAULT_ROUND_KINDS],
    memorySignalSec: MEMORY_DEFAULT_SIGNAL_SEC,
    memorySpeedSignalSec: MEMORY_DEFAULT_SPEED_SIGNAL_SEC,
  };
}

export const MEMORY_DRILLS: MemoryDrillDefinition[] = [
  {
    id: 'memory_basic',
    name: '기본 원투·회피 암기',
    subtitle: '잽 → 스트레이트 → 슬립 → 스트레이트 → 훅 → 가드, 6수 시퀀스를 외워 신호만 듣고 반복하는 입문 암기 드릴',
    difficulty: 'beginner',
    difficultyLabel: '입문',
    recommendedCoachId: 'sangmyung',
    compositionBadge: '3R × 2분 · 익히기→암기→실전',
    icon: 'layers-outline',
    defaultConfig: buildMemoryDefaultConfig('memory_basic', 'beginner', 45),
    sequence: [
      STEP_LIBRARY.jab,
      STEP_LIBRARY.straight,
      STEP_LIBRARY.slip,
      STEP_LIBRARY.straight,
      STEP_LIBRARY.hook,
      STEP_LIBRARY.guard,
    ],
    roundTitles: MEMORY_ROUND_TITLES,
  },
  {
    id: 'memory_counter',
    name: '카운터 체인 암기',
    subtitle: '슬립 → 스트레이트 → 훅 → 롤링 → 바디 훅 → 스트레이트, 피하고 받아치는 6수 카운터 체인을 외운다',
    difficulty: 'intermediate',
    difficultyLabel: '중급',
    recommendedCoachId: 'wonhyung',
    compositionBadge: '3R × 2분 · 익히기→암기→실전',
    icon: 'git-branch-outline',
    defaultConfig: buildMemoryDefaultConfig('memory_counter', 'intermediate', 60),
    sequence: [
      STEP_LIBRARY.slip,
      STEP_LIBRARY.straight,
      STEP_LIBRARY.hook,
      STEP_LIBRARY.roll,
      STEP_LIBRARY.body_hook,
      STEP_LIBRARY.straight,
    ],
    roundTitles: MEMORY_ROUND_TITLES,
  },
  {
    id: 'memory_combo7',
    name: '풀 콤보 7수 암기',
    subtitle: '잽 → 잽 → 스트레이트 → 훅 → 덕킹 → 스트레이트 → 훅, 공격과 방어가 섞인 7수 풀 콤보를 통째로 외운다',
    difficulty: 'intermediate',
    difficultyLabel: '중급',
    recommendedCoachId: 'gwanjang',
    compositionBadge: '3R × 2분 · 익히기→암기→실전',
    icon: 'list-outline',
    defaultConfig: buildMemoryDefaultConfig('memory_combo7', 'intermediate', 60),
    sequence: [
      STEP_LIBRARY.jab,
      STEP_LIBRARY.jab,
      STEP_LIBRARY.straight,
      STEP_LIBRARY.hook,
      STEP_LIBRARY.duck,
      STEP_LIBRARY.straight,
      STEP_LIBRARY.hook,
    ],
    roundTitles: MEMORY_ROUND_TITLES,
  },
  {
    id: 'memory_finish8',
    name: '시합용 8수 피니시',
    subtitle: '원투 → 바디 훅 → 훅 → 위빙 → 스트레이트 → 훅 → 스텝백 → 가드, 시합 마무리 8수 시퀀스를 실전 속도로',
    difficulty: 'advanced',
    difficultyLabel: '고급',
    recommendedCoachId: 'jinwoo',
    compositionBadge: '3R × 2분 · 익히기→암기→실전',
    icon: 'trophy-outline',
    defaultConfig: buildMemoryDefaultConfig('memory_finish8', 'advanced', 60),
    sequence: [
      STEP_LIBRARY.one_two,
      STEP_LIBRARY.body_hook,
      STEP_LIBRARY.hook,
      STEP_LIBRARY.weave,
      STEP_LIBRARY.straight,
      STEP_LIBRARY.hook,
      STEP_LIBRARY.step_back,
      STEP_LIBRARY.guard,
    ],
    roundTitles: MEMORY_ROUND_TITLES,
  },
];

export function getMemoryDrill(id: MemoryDrillId | string | null | undefined): MemoryDrillDefinition | undefined {
  if (!isMemoryDrillId(id)) return undefined;
  return MEMORY_DRILLS.find((d) => d.id === id);
}

export function getMemoryDrillOrDefault(id?: MemoryDrillId | string | null): MemoryDrillDefinition {
  return getMemoryDrill(id) ?? MEMORY_DRILLS[0];
}

/** 시퀀스를 한 줄 텍스트로 — '잽 → 스트레이트 → 슬립 …' */
export function memorySequenceText(sequence: MemoryDrillStep[]): string {
  return sequence.map((step) => step.label).join(' → ');
}

/** 설정이 암기 드릴인지 (mode === 'drill' 이고 drillId 가 암기 드릴 4종 중 하나) */
export function isMemoryDrillConfig(
  config: Pick<TimerConfig, 'mode' | 'drillId'> | null | undefined,
): boolean {
  return config?.mode === 'drill' && isMemoryDrillId(config.drillId);
}

// ---------------------------------------------------------------------------
// 설정 정규화 헬퍼
// ---------------------------------------------------------------------------
/** 신호 간격(초)을 3~10초 정수로 보정한다 */
export function clampMemorySignalSec(value: unknown, fallback: number): number {
  const base = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(MEMORY_SIGNAL_MIN_SEC, Math.min(MEMORY_SIGNAL_MAX_SEC, Math.round(base)));
}

/** 라운드별 진행 방식(길이 3)을 방어적으로 보정한다 — 잘못된 값은 기본값으로 */
export function normalizeMemoryRoundKinds(input: unknown): MemoryRoundKind[] {
  const arr = Array.isArray(input) ? input : [];
  return MEMORY_DEFAULT_ROUND_KINDS.map((fallback, i) => {
    const v = arr[i];
    return v === 'guide' || v === 'signal' ? v : fallback;
  });
}

/** 라운드 번호(1-based)에 해당하는 진행 방식 — 3라운드 주기로 순환한다 */
export function resolveMemoryRoundKind(
  roundKinds: MemoryRoundKind[] | null | undefined,
  roundNumber: number,
): MemoryRoundKind {
  const kinds = normalizeMemoryRoundKinds(roundKinds);
  const idx = ((Math.max(1, Math.round(roundNumber || 1)) - 1) % kinds.length + kinds.length) % kinds.length;
  return kinds[idx];
}

// ---------------------------------------------------------------------------
// 동작 시간·음성 길이
// ---------------------------------------------------------------------------
function resolveCoachId(coachId?: CoachId | string | null): CoachId {
  return isCoachId(coachId) ? coachId : DEFAULT_COACH_ID;
}

/** 동작이 부르는 코치 음성의 실측 길이(ms) — 없으면 글자 수 기반 추정 */
export function getMemoryStepVoiceDurationMs(
  step: MemoryDrillStep,
  coachId?: CoachId | string | null,
): number {
  const cue = step.cue;
  let measured: number | undefined;
  if (cue.kind === 'combo') measured = getComboVoiceDurationMs(cue.id, coachId);
  else if (cue.kind === 'memory') measured = getMemoryCueDurationMs(coachId, cue.id);
  else measured = getDrillCueDurationMs(coachId, cue.id);
  if (measured !== undefined) return measured;
  return Math.max(300, step.label.replace(/\s/g, '').length * 110);
}

/** 동작 1개의 수행 시간(ms) — 토큰이 있으면 토큰별, 없으면(스텝백·가드) 방어 1회 */
export function getMemoryStepExecuteMs(step: MemoryDrillStep, profile: LevelTempoProfile): number {
  if (step.tokens.length > 0) {
    return step.tokens.reduce(
      (sum, token) => sum + (token === 'slip' || token === 'weave' ? profile.defenseMs : profile.punchMs),
      0,
    );
  }
  return profile.defenseMs;
}

// ---------------------------------------------------------------------------
// 타임라인 타입
// ---------------------------------------------------------------------------
export type MemoryEventKind = 'guide' | 'signal' | 'final';
export type MemoryHaptic = 'light' | 'medium' | 'heavy' | 'success' | 'warning';

export interface MemoryDrillEvent {
  /** 라운드 시작 기준 시각(ms) */
  atMs: number;
  kind: MemoryEventKind;
  /** 자막 (가이드: 동작 라벨, 신호: '신호!', 마무리: '마지막 10초!') */
  text: string;
  detail: string;
  /** 가이드: 시퀀스 내 동작 인덱스(0-based), 그 외 null */
  stepIndex: number | null;
  stepTotal: number;
  /** 가이드: 몇 번째 반복 회차인지 (1-based) */
  cycleIndex: number | null;
  /** 신호: 몇 번째 신호인지 (1-based) */
  signalIndex: number | null;
  signalTotal: number;
  playBell: boolean;
  haptic: MemoryHaptic | null;
  /** 가이드 이벤트가 부르는 코치 음성 큐 — 신호·마무리 이벤트는 null(동작을 읽어 주지 않는다) */
  voice: MemoryVoiceCue | null;
}

export interface MemoryDrillRoundTimeline {
  drillId: MemoryDrillId;
  drillName: string;
  /** 1-based 라운드 번호 */
  roundNumber: number;
  /** 예: '1R · 익히기 · 가이드' */
  roundTitle: string;
  /** 이 라운드의 진행 방식 */
  roundKind: MemoryRoundKind;
  /** 신호 라운드의 신호 간격(ms) — 가이드 라운드는 null */
  signalIntervalMs: number | null;
  roundSec: number;
  level: Level;
  coachId: CoachId;
  steps: MemoryDrillStep[];
  events: MemoryDrillEvent[];
  /** 신호 라운드 전체 신호 수 (가이드 라운드는 0) */
  signalTotal: number;
}

export interface MemoryDrillSnapshot {
  roundTitle: string;
  roundKind: MemoryRoundKind;
  roundKindLabel: string;
  /**
   * 가이드: 현재 동작 라벨 (예: '슬립')
   * 신호만: 항상 '외운 시퀀스 실행!' — 동작 자막을 절대 노출하지 않는다
   */
  actionText: string;
  detail: string;
  /** 가이드: 현재 하이라이트할 시퀀스 칩 인덱스 (없으면 null) */
  stepIndex: number | null;
  stepTotal: number;
  /** 가이드: 반복 회차 (1-based) */
  guideCycle: number | null;
  /** 신호만: 지금까지 울린 신호 수 (0이면 아직 첫 신호 전) */
  signalCount: number;
  signalTotal: number;
  /** 신호만: 다음 신호까지 남은 ms (없으면 null) */
  msToNextSignal: number | null;
  /** 신호만: 현재 신호 주기 안에서 다음 신호까지의 진행률 0~1 */
  signalProgress: number | null;
  kind: MemoryEventKind | null;
  /** 라운드 시작 직후 아직 첫 이벤트 전인지 */
  beforeFirst: boolean;
}

export interface BuildMemoryRoundOptions {
  drillId: MemoryDrillId | string;
  /** 1-based 라운드 번호 (기본 1) */
  roundNumber?: number;
  /** 라운드 길이(초) */
  roundSec: number;
  /** 난이도 — 미지정 시 드릴 기본 난이도 */
  level?: Level | null;
  coachId?: CoachId | string | null;
  /** 1R 가이드 간격(초) — 미지정 시 난이도 기본 휴식 */
  guideGapSec?: number | null;
  /** 라운드별 진행 방식(길이 3 순환) — 미지정 시 ['guide','signal','signal'] */
  roundKinds?: MemoryRoundKind[] | null;
  /** 2R(암기 테스트) 신호 간격(초) */
  signalSec?: number | null;
  /** 3R(실전 속도) 신호 간격(초) */
  speedSignalSec?: number | null;
}

// ---------------------------------------------------------------------------
// 타임라인 빌더
// ---------------------------------------------------------------------------
function roundTitleOf(
  drill: MemoryDrillDefinition,
  roundNumber: number,
  kind: MemoryRoundKind,
): string {
  const titles = drill.roundTitles.length > 0 ? drill.roundTitles : ['익히기', '암기 테스트', '실전 속도'];
  const base = titles[(Math.max(1, roundNumber) - 1) % titles.length];
  return `${roundNumber}R · ${base} · ${MEMORY_ROUND_KIND_LABELS[kind]}`;
}

function guideEvent(
  atMs: number,
  step: MemoryDrillStep,
  stepIndex: number,
  stepTotal: number,
  cycleIndex: number,
): MemoryDrillEvent {
  return {
    atMs: Math.round(atMs),
    kind: 'guide',
    text: step.label,
    detail: step.tip,
    stepIndex,
    stepTotal,
    cycleIndex,
    signalIndex: null,
    signalTotal: 0,
    playBell: false,
    haptic: 'light',
    voice: step.cue,
  };
}

/** 1R 가이드 — 코치가 천천히 동작을 하나씩 불러 주며 시퀀스를 반복 */
function buildGuideEvents(
  steps: MemoryDrillStep[],
  roundMs: number,
  profile: LevelTempoProfile,
  coachId: CoachId,
  guideGapMs: number,
): MemoryDrillEvent[] {
  const events: MemoryDrillEvent[] = [];
  let at = MEMORY_GUIDE_FIRST_STEP_MS;
  let cycle = 1;
  let guard = 0;

  while (guard < 200) {
    guard += 1;
    // 이번 회차 전체가 라운드 안에 들어가는지 먼저 확인한다 (반쪽 시퀀스로 끝나지 않게)
    let cursor = at;
    const cycleEvents: MemoryDrillEvent[] = [];
    let fits = true;
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      const voiceMs = getMemoryStepVoiceDurationMs(step, coachId);
      const execMs = getMemoryStepExecuteMs(step, profile);
      if (cursor + voiceMs + execMs > roundMs - 200) {
        fits = false;
        break;
      }
      cycleEvents.push(guideEvent(cursor, step, i, steps.length, cycle));
      cursor += Math.round(voiceMs + execMs + guideGapMs);
    }
    if (!fits) break;
    events.push(...cycleEvents);
    at = cursor;
    cycle += 1;
  }
  return events;
}

/** 2R·3R 신호만 — 동작 자막·음성 없이 신호(비프/벨)만 일정 간격으로 울린다 */
function buildSignalEvents(
  roundMs: number,
  intervalMs: number,
  stepTotal: number,
): MemoryDrillEvent[] {
  const times: number[] = [];
  for (let at = MEMORY_SIGNAL_LEAD_MS; at <= roundMs - MEMORY_ROUND_CUTOFF_MS; at += intervalMs) {
    times.push(at);
  }
  const total = times.length;
  return times.map((at, i) => ({
    atMs: at,
    kind: 'signal' as const,
    text: '신호!',
    detail: i === 0 ? '첫 신호! 외운 시퀀스를 시작!' : `외운 시퀀스 ${i + 1}회차 — 처음부터!`,
    stepIndex: null,
    stepTotal,
    cycleIndex: null,
    signalIndex: i + 1,
    signalTotal: total,
    playBell: i === 0,
    haptic: 'medium' as const,
    voice: null,
  }));
}

export function buildMemoryRoundTimeline(options: BuildMemoryRoundOptions): MemoryDrillRoundTimeline {
  const drill = getMemoryDrillOrDefault(options.drillId);
  const rawRound = Number.isFinite(options.roundNumber ?? 1) ? options.roundNumber ?? 1 : 1;
  const roundNumber = Math.max(1, Math.round(rawRound));
  const roundSec =
    Number.isFinite(options.roundSec) && options.roundSec > 0
      ? Math.round(options.roundSec)
      : drill.defaultConfig.roundSec;
  const roundMs = roundSec * 1000;
  const level = resolveTempoLevel(options.level ?? drill.difficulty);
  const profile = LEVEL_TEMPO_PROFILE[level];
  const coachId = resolveCoachId(options.coachId);
  const roundKind = resolveMemoryRoundKind(options.roundKinds, roundNumber);

  let signalIntervalMs: number | null = null;
  let events: MemoryDrillEvent[] = [];

  if (roundKind === 'guide') {
    const fallbackGapMs = profile.defaultGapSec * 1000;
    const gapRaw =
      typeof options.guideGapSec === 'number' && Number.isFinite(options.guideGapSec)
        ? Math.max(0, options.guideGapSec) * 1000
        : fallbackGapMs;
    const guideGapMs = Math.max(0, Math.min(3500, gapRaw));
    events = buildGuideEvents(drill.sequence, roundMs, profile, coachId, guideGapMs);
  } else {
    const isSpeedSlot = (roundNumber - 1) % 3 === 2;
    const fallbackSec = isSpeedSlot ? MEMORY_DEFAULT_SPEED_SIGNAL_SEC : MEMORY_DEFAULT_SIGNAL_SEC;
    const sec = isSpeedSlot
      ? clampMemorySignalSec(options.speedSignalSec, fallbackSec)
      : clampMemorySignalSec(options.signalSec, fallbackSec);
    signalIntervalMs = sec * 1000;
    events = buildSignalEvents(roundMs, signalIntervalMs, drill.sequence.length);
  }

  // 라운드 종료 10초 전 마무리 벨
  if (roundMs >= 30_000) {
    events.push({
      atMs: roundMs - MEMORY_FINAL_LEAD_MS,
      kind: 'final',
      text: '마지막 10초!',
      detail: roundKind === 'signal' ? '마지막 신호까지 — 버텨!' : '곧 라운드 종료!',
      stepIndex: null,
      stepTotal: drill.sequence.length,
      cycleIndex: null,
      signalIndex: null,
      signalTotal: 0,
      playBell: true,
      haptic: 'light',
      voice: null,
    });
  }

  events.sort((a, b) => {
    if (a.atMs !== b.atMs) return a.atMs - b.atMs;
    // 같은 시각이면 마무리 벨을 뒤로
    return (a.kind === 'final' ? 1 : 0) - (b.kind === 'final' ? 1 : 0);
  });

  return {
    drillId: drill.id,
    drillName: drill.name,
    roundNumber,
    roundTitle: roundTitleOf(drill, roundNumber, roundKind),
    roundKind,
    signalIntervalMs,
    roundSec,
    level,
    coachId,
    steps: drill.sequence,
    events,
    signalTotal: roundKind === 'signal' ? events.filter((e) => e.kind === 'signal').length : 0,
  };
}

// ---------------------------------------------------------------------------
// 스냅샷 (화면 표시)
// ---------------------------------------------------------------------------
export function getMemoryDrillSnapshot(
  timeline: MemoryDrillRoundTimeline,
  elapsedMs: number,
): MemoryDrillSnapshot {
  const t = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  let lastAny: MemoryDrillEvent | null = null;
  let lastGuide: MemoryDrillEvent | null = null;
  const signalTimes: number[] = [];
  for (const ev of timeline.events) {
    if (ev.atMs > t) break;
    lastAny = ev;
    if (ev.kind === 'guide') lastGuide = ev;
    if (ev.kind === 'signal') signalTimes.push(ev.atMs);
  }

  const kindLabel = MEMORY_ROUND_KIND_LABELS[timeline.roundKind];
  const beforeFirst = lastAny === null;

  if (timeline.roundKind === 'signal') {
    const signalCount = signalTimes.length;
    const signalTotal = timeline.signalTotal;
    // 다음 신호 (아직 안 울린 첫 신호 포함)
    const next = timeline.events.find((e) => e.kind === 'signal' && e.atMs > t);
    let msToNextSignal: number | null = null;
    let signalProgress: number | null = null;
    if (next) {
      msToNextSignal = Math.max(0, next.atMs - t);
      const prevAt = signalCount > 0 ? signalTimes[signalCount - 1] : 0;
      const span = Math.max(1, next.atMs - prevAt);
      signalProgress = Math.max(0, Math.min(1, (t - prevAt) / span));
    } else if (signalTotal > 0) {
      signalProgress = 1;
    }

    let detail: string;
    if (signalCount === 0) {
      detail = '잠깐! 외운 시퀀스를 머릿속으로 확인 — 곧 첫 신호!';
    } else if (next) {
      detail = '외운 순서를 스스로 그려 — 신호마다 처음부터!';
    } else {
      detail = '마지막 신호까지 완주! 끝까지 버텨!';
    }

    return {
      roundTitle: timeline.roundTitle,
      roundKind: 'signal',
      roundKindLabel: kindLabel,
      actionText: MEMORY_SIGNAL_ACTION_TEXT,
      detail,
      stepIndex: null,
      stepTotal: timeline.steps.length,
      guideCycle: null,
      signalCount,
      signalTotal,
      msToNextSignal,
      signalProgress,
      kind: lastAny?.kind ?? null,
      beforeFirst,
    };
  }

  // 가이드 라운드
  if (lastGuide) {
    return {
      roundTitle: timeline.roundTitle,
      roundKind: 'guide',
      roundKindLabel: kindLabel,
      actionText: lastGuide.text,
      detail: lastGuide.detail,
      stepIndex: lastGuide.stepIndex,
      stepTotal: lastGuide.stepTotal,
      guideCycle: lastGuide.cycleIndex,
      signalCount: 0,
      signalTotal: 0,
      msToNextSignal: null,
      signalProgress: null,
      kind: lastAny?.kind ?? 'guide',
      beforeFirst,
    };
  }

  return {
    roundTitle: timeline.roundTitle,
    roundKind: 'guide',
    roundKindLabel: kindLabel,
    actionText: MEMORY_GUIDE_READY_TEXT,
    detail: '코치가 하나씩 불러 줘 — 순서를 귀로도 익혀!',
    stepIndex: null,
    stepTotal: timeline.steps.length,
    guideCycle: null,
    signalCount: 0,
    signalTotal: 0,
    msToNextSignal: null,
    signalProgress: null,
    kind: lastAny?.kind ?? null,
    beforeFirst,
  };
}

// ---------------------------------------------------------------------------
// 상태형 엔진 — 타임라인을 순서대로 소비하며 도래한 이벤트를 돌려준다
// ---------------------------------------------------------------------------
export class MemoryDrillEngine {
  readonly timeline: MemoryDrillRoundTimeline;
  private cursor = 0;

  constructor(options: BuildMemoryRoundOptions) {
    this.timeline = buildMemoryRoundTimeline(options);
  }

  /** elapsedMs 까지 도래한 이벤트를 시간순으로 돌려준다 (각 이벤트는 한 번만). */
  poll(elapsedMs: number): MemoryDrillEvent[] {
    const t = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
    const due: MemoryDrillEvent[] = [];
    while (this.cursor < this.timeline.events.length && this.timeline.events[this.cursor].atMs <= t) {
      due.push(this.timeline.events[this.cursor]);
      this.cursor += 1;
    }
    return due;
  }

  snapshot(elapsedMs: number): MemoryDrillSnapshot {
    return getMemoryDrillSnapshot(this.timeline, elapsedMs);
  }

  get cursorIndex(): number {
    return this.cursor;
  }

  get isDone(): boolean {
    return this.cursor >= this.timeline.events.length;
  }

  reset(): void {
    this.cursor = 0;
  }
}

// ---------------------------------------------------------------------------
// '미리 듣기' 순서표 (브리핑 모달)
// ---------------------------------------------------------------------------
export interface MemoryPreviewCue {
  index: number;
  atMs: number;
  durationMs: number;
  label: string;
}

/** 각 동작의 실측 코치 음성 길이 + 짧은 간격으로 순서대로 읽는 순서표 */
export function buildMemoryPreviewSchedule(
  steps: MemoryDrillStep[],
  coachId?: CoachId | string | null,
  gapMs: number = MEMORY_PREVIEW_GAP_MS,
): MemoryPreviewCue[] {
  const gap = Number.isFinite(gapMs) ? Math.max(0, gapMs) : MEMORY_PREVIEW_GAP_MS;
  let at = 0;
  return steps.map((step, index) => {
    const durationMs = getMemoryStepVoiceDurationMs(step, coachId);
    const cue: MemoryPreviewCue = { index, atMs: Math.round(at), durationMs, label: step.label };
    at += durationMs + gap;
    return cue;
  });
}

/** 미리 듣기 전체 길이(ms) */
export function getMemoryPreviewTotalMs(schedule: MemoryPreviewCue[], tailMs = 300): number {
  if (schedule.length === 0) return 0;
  const last = schedule[schedule.length - 1];
  return last.atMs + last.durationMs + Math.max(0, tailMs);
}
