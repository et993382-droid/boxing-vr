/**
 * 복싱 드릴 4종 엔진 (순수 TypeScript, React Native 의존 없음).
 *
 * 1. jab_step        — 잽·스텝 기본기 (1R 잽 집중 · 2R 잽+전진/후진 스텝 · 3R 원투+가드 복귀)
 * 2. defense_counter — 디펜스·카운터 (슬립·덕킹·롤링 → 짧은 회피 대기 → 즉시 카운터 콤보)
 * 3. combo_ladder    — 콤보 사다리 (30초 단위 1→4→1타 피라미드, 기존 콤보 음성 최대 재사용)
 * 4. finish_burst    — 피니시 버스트 (20초 전력 연타 / 10초 가드 회복 × 6세트 = 3분 1라운드)
 *
 * 각 드릴은 라운드 시작 시점(0ms) 기준 타임라인(DrillEvent[])을 미리 계산해 둔다.
 * - 음성 길이는 코치별 실측값(voiceDurations.ts)을 사용하므로 코치를 바꾸면 템포도 그 목소리에 맞춰진다.
 * - 난이도별 동작 시간·기본 휴식·첫 콜아웃 간격은 기존 콤보 템포 프로필(LEVEL_TEMPO_PROFILE)을 그대로 공유한다.
 * - DrillEngine.poll(elapsedMs) 이 도래한 이벤트를 순서대로 돌려주고,
 *   getDrillSnapshot(timeline, elapsedMs) 이 화면 표시(단계/세트·현재 동작 자막·진행바·카운트다운)를 만든다.
 */

import { DEFAULT_COACH_ID, isCoachId } from './coaches';
import { LEVEL_TEMPO_PROFILE, resolveTempoLevel, type LevelTempoProfile } from './comboCallout';
import { comboSpeechText, getComboById } from './combos';
import { DRILL_IDS, GUIDE_DRILL_IDS, isDrillId } from './drillIds';
import { getComboVoiceDurationMs, getDrillCueDurationMs } from '../audio/voiceDurations';
import { t, tKey } from '../i18n';
import type { CoachId, DrillCueKey, DrillId, Level, PunchTokenId, TimerConfig } from './types';

// 드릴 id 판별은 drillIds.ts 로 분리했다 (가이드 4종 + 암기 4종 = 8종).
// 기존 호출부 호환을 위해 DRILL_IDS · isDrillId 를 그대로 재수출한다.
export { DRILL_IDS, GUIDE_DRILL_IDS, isDrillId };
export const DEFAULT_DRILL_ID: DrillId = 'jab_step';

export const DRILL_CUE_KEYS: DrillCueKey[] = [
  'jab',
  'step_forward',
  'step_back',
  'guard_up',
  'slip',
  'duck',
  'roll',
  'body_hook',
  'hook_cross',
  'burst',
  'recover',
  'next_stage',
  'ladder_four',
];

/** 드릴 전용 짧은 큐의 발화 문구 (= 자막) */
export const DRILL_CUE_TEXT: Record<DrillCueKey, string> = {
  jab: '잽!',
  step_forward: '앞으로 스텝!',
  step_back: '뒤로 스텝!',
  guard_up: '가드 올려!',
  slip: '슬립!',
  duck: '덕킹!',
  roll: '롤링!',
  body_hook: '바디 훅!',
  hook_cross: '훅 크로스!',
  burst: '버스트! 전력 연타!',
  recover: '가드 회복!',
  next_stage: '다음 단계!',
  ladder_four: '원투훅 바디!',
};

/** 드릴 큐가 동작하는 펀치 수(토큰). 없으면 방어 동작 1회(defenseMs)로 계산한다. */
const DRILL_CUE_TOKENS: Partial<Record<DrillCueKey, PunchTokenId[]>> = {
  jab: ['jab'],
  body_hook: ['hook'],
  hook_cross: ['hook', 'straight'],
  ladder_four: ['jab', 'straight', 'hook', 'hook'],
};

export function isDrillCueKey(value: unknown): value is DrillCueKey {
  return typeof value === 'string' && (DRILL_CUE_KEYS as string[]).includes(value);
}

/** 현재 로케일의 드릴 큐 문구 (= 자막 · TTS 폴백 문구) */
export function getDrillCueText(cueKey: DrillCueKey | string): string {
  return tKey(`drillCue.${cueKey}`);
}

export function isDrillMode(mode: unknown): boolean {
  return mode === 'drill';
}

export function isDrillConfig(
  config: Pick<TimerConfig, 'mode'> | null | undefined,
): boolean {
  return config?.mode === 'drill';
}

// ---------------------------------------------------------------------------
// 드릴 정의 4종
// ---------------------------------------------------------------------------
export interface DrillDefinition {
  id: DrillId;
  /** 카드 제목 */
  name: string;
  /** 한 줄 설명 */
  subtitle: string;
  difficulty: Level;
  difficultyLabel: string;
  /** 추천 코치 (드릴 카드 태그) */
  recommendedCoachId: CoachId;
  /** 라운드/세트 구성 배지 (예: '3R × 2분') */
  compositionBadge: string;
  /** Ionicons 아이콘 이름 */
  icon: string;
  /** 기본 타이머 설정 (mode: 'drill', drillId 포함) */
  defaultConfig: TimerConfig;
  /** 라운드별 제목 (config.rounds 순환) */
  roundTitles: string[];
}

export const DRILLS: DrillDefinition[] = [
  {
    id: 'jab_step',
    name: '잽·스텝 기본기',
    subtitle: '잽 집중 → 잽+전진/후진 스텝 → 원투+가드 복귀, 일정 템포로 반복하는 기본기 워밍업',
    difficulty: 'beginner',
    difficultyLabel: '입문',
    recommendedCoachId: 'sangmyung',
    compositionBadge: '3R × 2분 · 45초 휴식',
    icon: 'hand-left-outline',
    defaultConfig: {
      rounds: 3,
      roundSec: 120,
      restSec: 45,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.beginner.defaultGapSec,
      mode: 'drill',
      drillId: 'jab_step',
    },
    roundTitles: ['잽 집중', '잽 + 전진·후진 스텝', '원투 + 가드 복귀'],
  },
  {
    id: 'defense_counter',
    name: '디펜스·카운터',
    subtitle: '슬립·덕킹·롤링으로 피한 뒤 짧은 회피 대기, 즉시 카운터 콤보로 받아치는 회피·반격 드릴',
    difficulty: 'intermediate',
    difficultyLabel: '중급',
    recommendedCoachId: 'wonhyung',
    compositionBadge: '3R × 2분 · 60초 휴식',
    icon: 'shield-checkmark-outline',
    defaultConfig: {
      rounds: 3,
      roundSec: 120,
      restSec: 60,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.intermediate.defaultGapSec,
      mode: 'drill',
      drillId: 'defense_counter',
    },
    roundTitles: ['기본 카운터', '디펜스 → 카운터 콤보', '풀 카운터 래더'],
  },
  {
    id: 'combo_ladder',
    name: '콤보 사다리',
    subtitle: '30초마다 1→2→3→4→3→2→1타 피라미드 — 리듬과 지구력을 함께 올리는 사다리 드릴',
    difficulty: 'intermediate',
    difficultyLabel: '중급',
    recommendedCoachId: 'gwanjang',
    compositionBadge: '7단계 × 30초 · 3분 30초',
    icon: 'trending-up-outline',
    defaultConfig: {
      rounds: 1,
      roundSec: 210,
      restSec: 60,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.intermediate.defaultGapSec,
      mode: 'drill',
      drillId: 'combo_ladder',
    },
    roundTitles: ['1 → 4 → 1타 사다리'],
  },
  {
    id: 'finish_burst',
    name: '피니시 버스트',
    subtitle: '20초 전력 연타 / 10초 가드 회복 × 6세트 — 3분 한 라운드를 6번 스퍼트로 마무리',
    difficulty: 'advanced',
    difficultyLabel: '고급',
    recommendedCoachId: 'jinwoo',
    compositionBadge: '20초×6 버스트 · 3분',
    icon: 'flash-outline',
    defaultConfig: {
      rounds: 1,
      roundSec: 180,
      restSec: 60,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.advanced.defaultGapSec,
      mode: 'drill',
      drillId: 'finish_burst',
    },
    roundTitles: ['20초 버스트 / 10초 회복 × 6'],
  },
];

/** 기본 드릴 정의(한국어)를 현재 로케일 문구로 바꾼다. */
function localizeDrill(base: DrillDefinition): DrillDefinition {
  return {
    ...base,
    name: tKey(`drill.${base.id}.name`),
    subtitle: tKey(`drill.${base.id}.subtitle`),
    difficultyLabel: t(`level.${base.difficulty}`),
    compositionBadge: tKey(`drill.${base.id}.compositionBadge`),
    roundTitles: base.roundTitles.map((_, i) => tKey(`drill.${base.id}.roundTitle.${i}`)),
  };
}

export function getDrill(id: DrillId | string | null | undefined): DrillDefinition | undefined {
  if (!isDrillId(id)) return undefined;
  const found = DRILLS.find((d) => d.id === id);
  return found ? localizeDrill(found) : undefined;
}

export function getDrillOrDefault(id?: DrillId | string | null): DrillDefinition {
  return getDrill(id) ?? localizeDrill(DRILLS[0]);
}

/** 드릴 기본 설정을 정규화 없이 복사한다 (normalizeConfig 를 timerMachine 에서 적용). */
export function getDrillDefaultConfig(id: DrillId): TimerConfig {
  return { ...getDrillOrDefault(id).defaultConfig };
}

// ---------------------------------------------------------------------------
// 타임라인 타입
// ---------------------------------------------------------------------------
export interface DrillCueRef {
  kind: 'combo' | 'drill';
  /** combo id (예: 'b-1-2') 또는 드릴 큐 key (예: 'slip') */
  id: string;
  /** 동작 시간 계산·TTS 폴백용 펀치 토큰 */
  tokens?: PunchTokenId[];
}

export type DrillEventKind = 'cue' | 'stage' | 'burst' | 'recover' | 'countdown';
export type DrillBadge = 'BURST' | 'RECOVER';
export type DrillHaptic = 'light' | 'medium' | 'heavy' | 'success' | 'warning';

export interface DrillEvent {
  /** 라운드 시작 기준 시각(ms) */
  atMs: number;
  kind: DrillEventKind;
  /** 현재 동작 자막 (카운트다운이면 '3' 등 숫자) */
  text: string;
  /** 단계/세트 라벨 (예: '버스트 3/6', '사다리 3타 구간', '1R · 잽 집중') */
  stepLabel: string;
  /** 보조 설명 */
  detail: string;
  badge: DrillBadge | null;
  cue: DrillCueRef | null;
  playBell: boolean;
  haptic: DrillHaptic | null;
  countdown?: number;
  segmentStartMs?: number;
  segmentEndMs?: number;
  setIndex?: number;
  setTotal?: number;
  stageIndex?: number;
  stageTotal?: number;
}

export interface DrillSegment {
  kind: 'burst' | 'recover';
  startMs: number;
  endMs: number;
  setIndex: number;
  setTotal: number;
  badge: DrillBadge;
  /** 예: '버스트 3/6' · '회복 3/6' */
  label: string;
}

export interface DrillRoundTimeline {
  drillId: DrillId;
  drillName: string;
  /** 1-based 라운드 번호 (config.rounds 범위 안에서 반복) */
  roundNumber: number;
  roundTitle: string;
  roundSec: number;
  level: Level;
  coachId: CoachId;
  events: DrillEvent[];
  segments: DrillSegment[];
  /** 사다리 단계 수 (해당 라운드 기준) */
  stageTotal?: number;
  /** 피니시 버스트 세트 수 (해당 라운드 기준) */
  setTotal?: number;
}

export interface DrillSnapshot {
  roundTitle: string;
  /** 단계/세트 라벨 */
  stepLabel: string;
  /** 현재 동작 자막 */
  actionText: string;
  /** 보조 설명 */
  detail: string;
  badge: DrillBadge | null;
  /** 버스트/회복 구간 진행률 0~1 (없으면 null) */
  segmentProgress: number | null;
  segmentRemainingMs: number | null;
  /** 3·2·1 카운트다운 (없으면 null) */
  countdown: number | null;
  stageIndex?: number;
  stageTotal?: number;
  setIndex?: number;
  setTotal?: number;
  kind: DrillEventKind | null;
}

export interface BuildDrillRoundOptions {
  drillId: DrillId | string;
  /** 1-based 라운드 번호 (기본 1) */
  roundNumber?: number;
  /** 라운드 길이(초) */
  roundSec: number;
  /** 난이도 — 미지정 시 드릴 기본 난이도 */
  level?: Level | null;
  coachId?: CoachId | string | null;
  /** 동작 간 휴식(초) — 미지정 시 난이도 기본값 */
  recoveryGapSec?: number;
}

// ---------------------------------------------------------------------------
// 타이밍 상수
// ---------------------------------------------------------------------------
/** 드릴 라운드에서 새 큐를 시작하지 않는 종료 여유(ms) */
export const DRILL_ROUND_CUTOFF_MS = 1200;
/** 콤보 사다리 단계 길이(동료 30초) */
export const LADDER_STAGE_MS = 30_000;
/** 피니시 버스트: 20초 전력 연타 */
export const BURST_MS = 20_000;
/** 피니시 버스트: 10초 가드 회복 */
export const RECOVER_MS = 10_000;
export const BURST_CYCLE_MS = BURST_MS + RECOVER_MS;
/** 구간 종료 전 카운트다운 비프 3·2·1 시작 시점(ms) */
export const COUNTDOWN_LEAD_MS = 3_000;
/** 디펜스 큐 음성 종료 + 회피 동작 뒤 카운터까지의 짧은 여유(ms) */
export const COUNTER_DELAY_MS: Record<Level, number> = {
  beginner: 260,
  intermediate: 200,
  advanced: 140,
};
/** 카운터 콤보 첫 호출 전 사다리 다음 단계 안내 뒤 여유(ms) */
export const STAGE_NEXT_DELAY_MS = 180;

const DEFAULT_CUSTOM_TOKEN_MS = 420;

function clampGapMs(recoveryGapSec: number | undefined, profile: LevelTempoProfile): number {
  if (typeof recoveryGapSec === 'number' && Number.isFinite(recoveryGapSec)) {
    return Math.max(0, recoveryGapSec) * 1000;
  }
  return profile.defaultGapSec * 1000;
}

function drillCueRef(cueKey: DrillCueKey): DrillCueRef {
  return { kind: 'drill', id: cueKey, tokens: DRILL_CUE_TOKENS[cueKey] };
}

function comboRef(comboId: string): DrillCueRef {
  const combo = getComboById(comboId);
  return { kind: 'combo', id: comboId, tokens: combo ? [...combo.tokens] : undefined };
}

/** 큐가 실제로 발화되는 음성 길이(ms) — 코치별 실측값, 없으면 추정 */
export function getDrillCueVoiceDurationMs(
  cue: DrillCueRef,
  coachId?: CoachId | string | null,
): number {
  if (cue.kind === 'combo') {
    const measured = getComboVoiceDurationMs(cue.id, coachId);
    if (measured !== undefined) return measured;
    return (cue.tokens?.length ?? 2) * DEFAULT_CUSTOM_TOKEN_MS;
  }
  const measured = getDrillCueDurationMs(coachId, cue.id);
  if (measured !== undefined) return measured;
  const text = getDrillCueText(cue.id);
  const chars = text.replace(/[\s!·]/g, '').length;
  return Math.max(300, chars * 110);
}

/** 큐에 해당하는 동작 시간(ms) — combo·드릴 모두 토큰이 있으면 토큰별, 없으면 방어 1회 */
export function getDrillCueExecuteMs(cue: DrillCueRef, profile: LevelTempoProfile): number {
  if (cue.tokens && cue.tokens.length > 0) {
    return cue.tokens.reduce(
      (sum, token) => sum + (token === 'slip' || token === 'weave' ? profile.defenseMs : profile.punchMs),
      0,
    );
  }
  return profile.defenseMs;
}

function cueTextOf(cue: DrillCueRef): string {
  if (cue.kind === 'drill') return getDrillCueText(cue.id);
  return comboSpeechText({ tokens: (cue.tokens ?? []) as PunchTokenId[] });
}

function stripBang(text: string): string {
  return text.replace(/!$/, '').trim();
}

function roundTitleFor(drill: DrillDefinition, roundNumber: number): string {
  const titles = drill.roundTitles;
  if (titles.length === 0) return drill.name;
  const idx = ((Math.max(1, roundNumber) - 1) % titles.length + titles.length) % titles.length;
  return titles[idx];
}

// ---------------------------------------------------------------------------
// 드릴별 타임라인 빌더
// ---------------------------------------------------------------------------
interface CueCycleItem {
  cue: DrillCueRef;
  text: string;
  detail: string;
}

interface TimelineContext {
  drill: DrillDefinition;
  roundNumber: number;
  roundTitle: string;
  roundMs: number;
  level: Level;
  profile: LevelTempoProfile;
  coachId: CoachId;
  gapMs: number;
}

function baseEvent(partial: Omit<DrillEvent, 'badge' | 'playBell' | 'haptic'> & Partial<Pick<DrillEvent, 'badge' | 'playBell' | 'haptic'>>): DrillEvent {
  return {
    badge: partial.badge ?? null,
    playBell: partial.playBell ?? false,
    haptic: partial.haptic ?? null,
    ...partial,
  };
}

/** 1) 잽·스텝 기본기 — 라운드별 고정 시퀀스를 일정 템포로 반복 */
function buildJabStepTimeline(ctx: TimelineContext): { events: DrillEvent[]; segments: DrillSegment[] } {
  const { roundNumber, roundTitle, roundMs, profile, coachId, gapMs } = ctx;
  const roundIdx = (Math.max(1, roundNumber) - 1) % 3;
  const stepLabel = `${roundNumber}R · ${roundTitle}`;

  const guard: CueCycleItem = {
    cue: drillCueRef('guard_up'),
    text: getDrillCueText('guard_up'),
    detail: t('drill.jabStep.detail.guard'),
  };
  const jab: CueCycleItem = {
    cue: drillCueRef('jab'),
    text: getDrillCueText('jab'),
    detail: t('drill.jabStep.detail.jab'),
  };
  let cycle: CueCycleItem[];
  if (roundIdx === 0) {
    // 1R: 잽 집중 (잽-잽-가드)
    cycle = [jab, jab, guard];
  } else if (roundIdx === 1) {
    // 2R: 잽 + 전진/후진 스텝
    cycle = [
      { cue: drillCueRef('step_forward'), text: getDrillCueText('step_forward'), detail: t('drill.jabStep.detail.stepForward') },
      jab,
      { cue: drillCueRef('step_back'), text: getDrillCueText('step_back'), detail: t('drill.jabStep.detail.stepBack') },
      jab,
    ];
  } else {
    // 3R: 원투 + 가드 복귀
    const oneTwo = comboRef('b-1-2');
    const combo = getComboById('b-1-2');
    cycle = [
      { cue: oneTwo, text: cueTextOf(oneTwo), detail: combo?.hint ?? t('drill.jabStep.detail.oneTwoFallback') },
      guard,
    ];
  }

  const events: DrillEvent[] = [];
  let at = 0;
  let guardLoop = 0;
  while (at <= roundMs - DRILL_ROUND_CUTOFF_MS && guardLoop < 500) {
    guardLoop += 1;
    for (const item of cycle) {
      if (at > roundMs - DRILL_ROUND_CUTOFF_MS) break;
      const voiceMs = getDrillCueVoiceDurationMs(item.cue, coachId);
      const execMs = getDrillCueExecuteMs(item.cue, profile);
      if (at + voiceMs + execMs > roundMs - 200) break;
      events.push(
        baseEvent({
          atMs: Math.round(at),
          kind: 'cue',
          text: item.text,
          stepLabel,
          detail: item.detail,
          cue: item.cue,
          haptic: 'light',
        }),
      );
      at += voiceMs + execMs + gapMs;
    }
  }
  return { events, segments: [] };
}

/** 2) 디펜스·카운터 — 방어 큐 → 짧은 회피 대기 → 즉시 카운터 콜아웃 */
type DefenseCueKey = 'slip' | 'duck' | 'roll';

interface CounterPattern {
  defense: DefenseCueKey;
  counter: DrillCueRef;
}

const DEFENSE_PATTERNS: CounterPattern[][] = [
  [
    { defense: 'slip', counter: comboRef('b-1-2') },
    { defense: 'duck', counter: drillCueRef('body_hook') },
    { defense: 'roll', counter: drillCueRef('hook_cross') },
  ],
  [
    { defense: 'slip', counter: comboRef('b-1-2-3') },
    { defense: 'duck', counter: drillCueRef('hook_cross') },
    { defense: 'roll', counter: comboRef('i-2-3-2') },
  ],
  [
    { defense: 'slip', counter: comboRef('i-2-3-2') },
    { defense: 'duck', counter: comboRef('b-1-2-3') },
    { defense: 'roll', counter: comboRef('i-1-2-3-4') },
  ],
];

function defenseLabel(key: DefenseCueKey): string {
  return tKey(`drill.defense.${key}`);
}

function buildDefenseCounterTimeline(ctx: TimelineContext): { events: DrillEvent[]; segments: DrillSegment[] } {
  const { roundNumber, roundTitle, roundMs, level, profile, coachId, gapMs } = ctx;
  const roundIdx = (Math.max(1, roundNumber) - 1) % DEFENSE_PATTERNS.length;
  const patterns = DEFENSE_PATTERNS[roundIdx];
  const events: DrillEvent[] = [];
  let at = 0;
  let loop = 0;
  let pIdx = 0;

  while (at <= roundMs - DRILL_ROUND_CUTOFF_MS && loop < 500) {
    loop += 1;
    const pattern = patterns[pIdx % patterns.length];
    const defenseCue = drillCueRef(pattern.defense);
    const defenseText = getDrillCueText(pattern.defense);
    const defenseVoiceMs = getDrillCueVoiceDurationMs(defenseCue, coachId);
    const defenseExecMs = profile.defenseMs;
    const counterText = cueTextOf(pattern.counter);
    const counterVoiceMs = getDrillCueVoiceDurationMs(pattern.counter, coachId);
    const counterExecMs = getDrillCueExecuteMs(pattern.counter, profile);

    // 방어 큐 → (음성 종료 + 회피 동작 + 짧은 여유) → 카운터
    const counterAt = at + defenseVoiceMs + defenseExecMs + COUNTER_DELAY_MS[level];
    if (counterAt + counterVoiceMs + counterExecMs > roundMs - 200) break;

    const stepLabel = t('drill.defense.stepLabel', { defense: defenseLabel(pattern.defense), counter: stripBang(counterText) });
    const stageIndex = (pIdx % patterns.length) + 1;
    const stageTotal = patterns.length;

    events.push(
      baseEvent({
        atMs: Math.round(at),
        kind: 'cue',
        text: defenseText,
        stepLabel,
        detail: t('drill.defense.counterDetail', { defense: defenseLabel(pattern.defense) }),
        cue: defenseCue,
        haptic: 'light',
        stageIndex,
        stageTotal,
      }),
    );
    events.push(
      baseEvent({
        atMs: Math.round(counterAt),
        kind: 'cue',
        text: counterText,
        stepLabel,
        detail: t('drill.defense.counterNow', { roundTitle }),
        cue: pattern.counter,
        haptic: 'medium',
        stageIndex,
        stageTotal,
      }),
    );

    at = counterAt + counterVoiceMs + counterExecMs + gapMs;
    pIdx += 1;
  }
  return { events, segments: [] };
}

/** 3) 콤보 사다리 — 30초 단위 피라미드 (원 → 원투 → 원투훅 → 원투훅바디 → 원투훅 → 원투 → 원) */
interface LadderStage {
  punches: number;
  label: string;
  cue: DrillCueRef;
  text: string;
  detail: string;
}

function buildLadderStages(): LadderStage[] {
  const one = drillCueRef('jab');
  const two = comboRef('b-1-2');
  const three = comboRef('b-1-2-3');
  const four = drillCueRef('ladder_four');
  const stage = (punches: number, idx: number, cue: DrillCueRef, text: string): LadderStage => ({
    punches,
    label: t('drill.ladder.stageLabel', { n: punches }),
    cue,
    text,
    detail: tKey(`drill.ladder.detail.${idx}`),
  });
  return [
    stage(1, 1, one, getDrillCueText('jab')),
    stage(2, 2, two, cueTextOf(two)),
    stage(3, 3, three, cueTextOf(three)),
    stage(4, 4, four, getDrillCueText('ladder_four')),
    stage(3, 5, three, cueTextOf(three)),
    stage(2, 6, two, cueTextOf(two)),
    stage(1, 7, one, getDrillCueText('jab')),
  ];
}

export const LADDER_STAGE_COUNT = 7;

function buildComboLadderTimeline(ctx: TimelineContext): {
  events: DrillEvent[];
  segments: DrillSegment[];
  stageTotal: number;
} {
  const { roundMs, profile, coachId, gapMs } = ctx;
  const stageTotal = Math.max(1, Math.ceil(roundMs / LADDER_STAGE_MS));
  const ladderStages = buildLadderStages();
  const events: DrillEvent[] = [];
  const nextStageCue = drillCueRef('next_stage');
  const nextStageVoiceMs = getDrillCueVoiceDurationMs(nextStageCue, coachId);

  for (let k = 0; k < stageTotal; k += 1) {
    const stageStart = k * LADDER_STAGE_MS;
    const stageEnd = Math.min(roundMs, stageStart + LADDER_STAGE_MS);
    if (stageEnd - stageStart < 800) break;
    const stage = ladderStages[k % ladderStages.length];
    const stageIndex = k + 1;
    const voiceMs = getDrillCueVoiceDurationMs(stage.cue, coachId);
    const execMs = getDrillCueExecuteMs(stage.cue, profile);
    let cueAt = stageStart + 600;

    if (k > 0) {
      // 단계 전환: "다음 단계!" 안내 뒤 바로 새 콤보 반복
      events.push(
        baseEvent({
          atMs: Math.round(stageStart),
          kind: 'stage',
          text: getDrillCueText('next_stage'),
          stepLabel: stage.label,
          detail: stage.detail,
          cue: nextStageCue,
          playBell: true,
          haptic: 'medium',
          stageIndex,
          stageTotal,
        }),
      );
      cueAt = stageStart + nextStageVoiceMs + STAGE_NEXT_DELAY_MS;
    }

    let guard = 0;
    while (guard < 100) {
      guard += 1;
      if (cueAt + voiceMs + execMs > stageEnd - 100) break;
      if (cueAt > stageEnd - 800) break;
      events.push(
        baseEvent({
          atMs: Math.round(cueAt),
          kind: 'cue',
          text: stage.text,
          stepLabel: stage.label,
          detail: stage.detail,
          cue: stage.cue,
          haptic: 'light',
          stageIndex,
          stageTotal,
        }),
      );
      cueAt += voiceMs + execMs + gapMs;
    }
  }
  return { events, segments: [], stageTotal };
}

/** 4) 피니시 버스트 — 20초 전력 연타 / 10초 가드 회복 × 세트 */
function buildFinishBurstTimeline(ctx: TimelineContext): {
  events: DrillEvent[];
  segments: DrillSegment[];
  setTotal: number;
} {
  const { roundMs } = ctx;
  const events: DrillEvent[] = [];
  const segments: DrillSegment[] = [];
  const setTotal = Math.max(1, Math.ceil(roundMs / BURST_CYCLE_MS));
  const burstCue = drillCueRef('burst');
  const recoverCue = drillCueRef('recover');

  for (let i = 0; i < setTotal; i += 1) {
    const setIndex = i + 1;
    const cycleStart = i * BURST_CYCLE_MS;
    if (cycleStart >= roundMs) break;
    const burstStart = cycleStart;
    const burstEnd = Math.min(cycleStart + BURST_MS, roundMs);
    const recoverStart = burstEnd;
    const recoverEnd = Math.min(cycleStart + BURST_CYCLE_MS, roundMs);
    if (burstEnd - burstStart < 500) break;

    const burstLabel = t('drill.burst.label', { set: setIndex, total: setTotal });
    segments.push({
      kind: 'burst',
      startMs: burstStart,
      endMs: burstEnd,
      setIndex,
      setTotal,
      badge: 'BURST',
      label: burstLabel,
    });
    events.push(
      baseEvent({
        atMs: burstStart,
        kind: 'burst',
        text: getDrillCueText('burst'),
        stepLabel: burstLabel,
        detail: t('drill.burst.detail'),
        badge: 'BURST',
        cue: burstCue,
        playBell: true,
        haptic: 'heavy',
        segmentStartMs: burstStart,
        segmentEndMs: burstEnd,
        setIndex,
        setTotal,
      }),
    );
    for (const c of [3, 2, 1]) {
      const at = burstEnd - c * 1000;
      if (at < burstStart + 200) continue;
      events.push(
        baseEvent({
          atMs: at,
          kind: 'countdown',
          text: String(c),
          stepLabel: burstLabel,
          detail: t('drill.burst.detail'),
          badge: 'BURST',
          cue: null,
          haptic: 'light',
          countdown: c,
          segmentStartMs: burstStart,
          segmentEndMs: burstEnd,
          setIndex,
          setTotal,
        }),
      );
    }

    if (recoverEnd - recoverStart >= 500) {
      const recoverLabel = t('drill.recover.label', { set: setIndex, total: setTotal });
      segments.push({
        kind: 'recover',
        startMs: recoverStart,
        endMs: recoverEnd,
        setIndex,
        setTotal,
        badge: 'RECOVER',
        label: recoverLabel,
      });
      events.push(
        baseEvent({
          atMs: recoverStart,
          kind: 'recover',
          text: getDrillCueText('recover'),
          stepLabel: recoverLabel,
          detail: t('drill.recover.detail'),
          badge: 'RECOVER',
          cue: recoverCue,
          playBell: true,
          haptic: 'medium',
          segmentStartMs: recoverStart,
          segmentEndMs: recoverEnd,
          setIndex,
          setTotal,
        }),
      );
      for (const c of [3, 2, 1]) {
        const at = recoverEnd - c * 1000;
        if (at < recoverStart + 200) continue;
        events.push(
          baseEvent({
            atMs: at,
            kind: 'countdown',
            text: String(c),
            stepLabel: recoverLabel,
            detail: t('drill.recover.detail'),
            badge: 'RECOVER',
            cue: null,
            haptic: 'light',
            countdown: c,
            segmentStartMs: recoverStart,
            segmentEndMs: recoverEnd,
            setIndex,
            setTotal,
          }),
        );
      }
    }
  }

  events.sort((a, b) => a.atMs - b.atMs);
  return { events, segments, setTotal };
}

// ---------------------------------------------------------------------------
// 타임라인 빌더 (공개)
// ---------------------------------------------------------------------------
export function buildDrillRoundTimeline(options: BuildDrillRoundOptions): DrillRoundTimeline {
  const drill = getDrillOrDefault(options.drillId);
  const roundNumber = Math.max(1, Math.round(Number.isFinite(options.roundNumber ?? 1) ? options.roundNumber ?? 1 : 1));
  const roundSec = Number.isFinite(options.roundSec) && options.roundSec > 0 ? Math.round(options.roundSec) : drill.defaultConfig.roundSec;
  const roundMs = roundSec * 1000;
  const level = resolveTempoLevel(options.level ?? drill.difficulty);
  const profile = LEVEL_TEMPO_PROFILE[level];
  const coachId: CoachId = isCoachId(options.coachId) ? options.coachId : DEFAULT_COACH_ID;
  const roundTitle = roundTitleFor(drill, roundNumber);
  const ctx: TimelineContext = {
    drill,
    roundNumber,
    roundTitle,
    roundMs,
    level,
    profile,
    coachId,
    gapMs: clampGapMs(options.recoveryGapSec, profile),
  };

  let result: { events: DrillEvent[]; segments: DrillSegment[]; stageTotal?: number; setTotal?: number };
  switch (drill.id) {
    case 'jab_step':
      result = buildJabStepTimeline(ctx);
      break;
    case 'defense_counter':
      result = buildDefenseCounterTimeline(ctx);
      break;
    case 'combo_ladder':
      result = buildComboLadderTimeline(ctx);
      break;
    case 'finish_burst':
      result = buildFinishBurstTimeline(ctx);
      break;
    default:
      result = { events: [], segments: [] };
  }

  return {
    drillId: drill.id,
    drillName: drill.name,
    roundNumber,
    roundTitle,
    roundSec,
    level,
    coachId,
    events: result.events,
    segments: result.segments,
    stageTotal: result.stageTotal,
    setTotal: result.setTotal,
  };
}

// ---------------------------------------------------------------------------
// 스냅샷 (화면 표시)
// ---------------------------------------------------------------------------
export function getDrillSnapshot(timeline: DrillRoundTimeline, elapsedMs: number): DrillSnapshot {
  const ms = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  let lastAny: DrillEvent | null = null;
  let lastPrimary: DrillEvent | null = null;
  for (const ev of timeline.events) {
    if (ev.atMs > ms) break;
    lastAny = ev;
    if (ev.kind !== 'countdown') lastPrimary = ev;
  }

  const segment =
    timeline.segments.find((s) => ms >= s.startMs && ms < s.endMs) ?? null;

  let stepLabel: string;
  let actionText: string;
  let detail: string;
  let badge: DrillBadge | null;
  let countdown: number | null = null;
  let stageIndex: number | undefined;
  let stageTotal: number | undefined;
  let setIndex: number | undefined;
  let setTotal: number | undefined;

  if (!lastPrimary) {
    const first = timeline.events[0];
    stepLabel = first?.stepLabel ?? timeline.roundTitle;
    actionText = t('drill.snapshot.ready');
    detail = timeline.roundTitle;
    badge = null;
    if (first) {
      stageIndex = first.stageIndex;
      stageTotal = first.stageTotal;
      setIndex = first.setIndex;
      setTotal = first.setTotal;
    }
  } else {
    actionText = lastPrimary.text;
    detail = lastPrimary.detail;
    stepLabel = lastPrimary.stepLabel;
    badge = lastPrimary.badge;
    stageIndex = lastPrimary.stageIndex;
    stageTotal = lastPrimary.stageTotal;
    setIndex = lastPrimary.setIndex;
    setTotal = lastPrimary.setTotal;
  }

  let segmentProgress: number | null = null;
  let segmentRemainingMs: number | null = null;
  if (segment) {
    const span = Math.max(1, segment.endMs - segment.startMs);
    segmentProgress = Math.max(0, Math.min(1, (ms - segment.startMs) / span));
    segmentRemainingMs = Math.max(0, segment.endMs - ms);
    stepLabel = segment.label;
    badge = segment.badge;
    setIndex = segment.setIndex;
    setTotal = segment.setTotal;
    if (
      lastAny &&
      lastAny.kind === 'countdown' &&
      lastAny.segmentStartMs === segment.startMs &&
      lastAny.segmentEndMs === segment.endMs
    ) {
      countdown = lastAny.countdown ?? null;
    }
  }

  return {
    roundTitle: timeline.roundTitle,
    stepLabel,
    actionText,
    detail,
    badge,
    segmentProgress,
    segmentRemainingMs,
    countdown,
    stageIndex,
    stageTotal,
    setIndex,
    setTotal,
    kind: lastPrimary?.kind ?? null,
  };
}

// ---------------------------------------------------------------------------
// 상태형 엔진 — 타임라인을 순서대로 소비하며 도래한 이벤트를 돌려준다
// ---------------------------------------------------------------------------
export class DrillEngine {
  readonly timeline: DrillRoundTimeline;
  private cursor = 0;

  constructor(options: BuildDrillRoundOptions) {
    this.timeline = buildDrillRoundTimeline(options);
  }

  /** elapsedMs 까지 도래한 이벤트를 시간순으로 돌려준다 (각 이벤트는 한 번만). */
  poll(elapsedMs: number): DrillEvent[] {
    const t = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
    const due: DrillEvent[] = [];
    while (this.cursor < this.timeline.events.length && this.timeline.events[this.cursor].atMs <= t) {
      due.push(this.timeline.events[this.cursor]);
      this.cursor += 1;
    }
    return due;
  }

  snapshot(elapsedMs: number): DrillSnapshot {
    return getDrillSnapshot(this.timeline, elapsedMs);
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
