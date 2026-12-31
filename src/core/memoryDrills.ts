/**
 * 복싱 '암기 드릴 모드(Memory Drill)' 4종 엔진 (순수 TypeScript, RN 의존 없음).
 *
 * 체육관에서 외워서 치는 드릴 — 시퀀스를 먼저 보여 주고, 2R·3R 은 동작을 하나도 읽어 주지 않고
 * 신호(비프/벨)만 울리면 회원이 머릿속에 외운 전체 시퀀스를 혼자 반복한다.
 *
 * 1. memory_basic   — 기본 원투·회피 암기 (입문)  : 잽 → 투 → 슬립 → 투 → 훅 → 가드
 * 2. memory_counter — 카운터 체인 암기   (중급)  : 슬립 → 투 → 훅 → 롤링 → 바디 훅 → 투
 * 3. memory_combo7  — 풀 콤보 7수 암기   (중급)  : 잽 → 잽 → 투 → 훅 → 덕킹 → 투 → 훅
 * 4. memory_finish8 — 시합용 8수 피니시   (고급)  : 원투 → 바디 훅 → 훅 → 위빙 → 투 → 훅 → 스텝백 → 가드
 *
 * 라운드 진행 (기본 3R, 라운드 번호는 3R 주기로 순환):
 *   1R — 익히기 (가이드 ON)       : 시퀀스 칩 표시 + 코치가 천천히 동작을 하나씩 불러 주며 리듬 익히기
 *   2R — 암기 테스트 (신호만!)     : 동작 자막·음성 OFF. 라운드 시작 후 잠깐 확인 뒤 '신호'만 울리면
 *                                   외운 전체 시퀀스를 혼자 반복 (기본 신호 간격 6초)
 *   3R — 실전 속도 (신호만 + 빠른) : 신호 간격을 더 타이트하게 (기본 4초)
 *
 * 음성은 기존 PR #13 보이스 팩을 최대한 재사용한다 — 잽·슬립·덕킹·롤링·바디 훅·가드·스텝백은
 * 기존 드릴 큐 13종, 원투는 기존 콤보 MP3(b-1-2). 기존에 없던 단어 3개(투! · 훅! · 위빙!)만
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
import { t, tKey } from '../i18n';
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
  straight: '투!',
  hook: '훅!',
  weave: '위빙!',
};

export function isMemoryCueKey(value: unknown): value is MemoryCueKey {
  return typeof value === 'string' && (MEMORY_CUE_KEYS as string[]).includes(value);
}

/** 현재 로케일의 암기 드릴 전용 단어 큐 문구 ('투!' / 'Cross!' …) */
export function getMemoryCueText(cueKey: MemoryCueKey | string): string {
  return tKey(`memory.cue.${cueKey}`);
}

/** 현재 로케일의 라운드 진행 방식 라벨 ('가이드' / 'Guide' …) */
export function getMemoryRoundKindLabel(kind: MemoryRoundKind): string {
  return tKey(`memory.roundKind.${kind}`);
}

/** 현재 로케일의 신호만 라운드 문구 */
export function getMemorySignalActionText(): string {
  return t('memory.signalActionText');
}

/** 현재 로케일의 익히기 라운드 첫 동작 전 문구 */
export function getMemoryGuideReadyText(): string {
  return t('memory.guideReadyText');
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
  /** 칩 라벨 (예: '잽', '투') */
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
    label: '투',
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
    tip: '잽-투, 한 호흡에!',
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

/** 한국어 원본 STEP_LIBRARY 라벨 → 번역 키 (로직은 한국어 라벨을 기준으로 동작한다) */
const STEP_KEY_BY_LABEL: Record<string, string> = {
  잽: 'jab',
  투: 'straight',
  훅: 'hook',
  '바디 훅': 'body_hook',
  원투: 'one_two',
  슬립: 'slip',
  덕킹: 'duck',
  롤링: 'roll',
  위빙: 'weave',
  스텝백: 'step_back',
  가드: 'guard',
};

/** 표시용으로 동작 라벨·팁을 현재 로케일로 바꾼다 (이미 번역된 스텝은 그대로 둔다). */
export function localizeMemoryStep(step: MemoryDrillStep): MemoryDrillStep {
  const key = STEP_KEY_BY_LABEL[step.label];
  if (!key) return step;
  return {
    ...step,
    label: tKey(`memory.step.${key}.label`),
    tip: tKey(`memory.step.${key}.tip`),
  };
}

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
    subtitle: '잽 → 투 → 슬립 → 투 → 훅 → 가드, 6수 시퀀스를 외워 신호만 듣고 반복하는 입문 암기 드릴',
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
    subtitle: '슬립 → 투 → 훅 → 롤링 → 바디 훅 → 투, 피하고 받아치는 6수 카운터 체인을 외운다',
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
    subtitle: '잽 → 잽 → 투 → 훅 → 덕킹 → 투 → 훅, 공격과 방어가 섞인 7수 풀 콤보를 통째로 외운다',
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
    subtitle: '원투 → 바디 훅 → 훅 → 위빙 → 투 → 훅 → 스텝백 → 가드, 시합 마무리 8수 시퀀스를 실전 속도로',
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

function localizeMemoryDrill(base: MemoryDrillDefinition): MemoryDrillDefinition {
  return {
    ...base,
    name: tKey(`memory.drill.${base.id}.name`),
    subtitle: tKey(`memory.drill.${base.id}.subtitle`),
    difficultyLabel: t(`level.${base.difficulty}`),
    compositionBadge: t('memory.compositionBadge'),
    sequence: base.sequence.map(localizeMemoryStep),
    roundTitles: base.roundTitles.map((_, i) => tKey(`memory.roundTitle.${i}`)),
  };
}

export function getMemoryDrill(id: MemoryDrillId | string | null | undefined): MemoryDrillDefinition | undefined {
  if (!isMemoryDrillId(id)) return undefined;
  const found = MEMORY_DRILLS.find((d) => d.id === id);
  return found ? localizeMemoryDrill(found) : undefined;
}

export function getMemoryDrillOrDefault(id?: MemoryDrillId | string | null): MemoryDrillDefinition {
  return getMemoryDrill(id) ?? localizeMemoryDrill(MEMORY_DRILLS[0]);
}

/** 시퀀스를 한 줄 텍스트로 — '잽 → 투 → 슬립 …' */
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
// '오늘의 암기 드릴' — 날짜 시드 결정론적 시퀀스 생성기
// ---------------------------------------------------------------------------
/** 오늘의 암기 드릴 난이도 — 입문 6수(easy) · 중급 7수(normal) · 고급 8수(hard) */
export type DailyMemoryDifficulty = 'easy' | 'normal' | 'hard';

export interface DailyMemoryDifficultySpec {
  key: DailyMemoryDifficulty;
  /** 난이도 라벨 (입문 · 중급 · 고급) */
  label: string;
  /** 카드 난이도 칩 라벨 (예: '입문 6수') */
  chipLabel: string;
  /** 시퀀스 길이 (6 · 7 · 8수) */
  length: number;
  /** 타이머 난이도 (가이드 템포 프로필) */
  level: Level;
  /** 라운드 사이 휴식(초) */
  restSec: number;
  /** 방어/스텝(비공격) 동작 최소 횟수 */
  minDefense: number;
  /** 방어/스텝(비공격) 동작 최대 횟수 */
  maxDefense: number;
}

export const DAILY_MEMORY_DIFFICULTY_SPECS: Record<DailyMemoryDifficulty, DailyMemoryDifficultySpec> = {
  easy: {
    key: 'easy',
    label: '입문',
    chipLabel: '입문 6수',
    length: 6,
    level: 'beginner',
    restSec: 45,
    minDefense: 2,
    maxDefense: 2,
  },
  normal: {
    key: 'normal',
    label: '중급',
    chipLabel: '중급 7수',
    length: 7,
    level: 'intermediate',
    restSec: 60,
    minDefense: 2,
    maxDefense: 3,
  },
  hard: {
    key: 'hard',
    label: '고급',
    chipLabel: '고급 8수',
    length: 8,
    level: 'advanced',
    restSec: 60,
    minDefense: 2,
    maxDefense: 3,
  },
};

export const DAILY_MEMORY_DIFFICULTIES: DailyMemoryDifficulty[] = ['easy', 'normal', 'hard'];

/** 현재 로케일로 라벨을 바꾼 오늘의 암기 드릴 난이도 스펙 */
export function getDailyMemoryDifficultySpec(key: DailyMemoryDifficulty): DailyMemoryDifficultySpec {
  const spec = DAILY_MEMORY_DIFFICULTY_SPECS[key];
  return {
    ...spec,
    label: tKey(`memory.difficulty.${key}.label`),
    chipLabel: tKey(`memory.difficulty.${key}.chipLabel`),
  };
}
/** 카드 제목 앞에 붙는 이모지 포함 표시명 */
export const DAILY_MEMORY_DRILL_TITLE = '📅 오늘의 암기 드릴';
export const DAILY_MEMORY_DRILL_NAME = '오늘의 암기 드릴';
export const DAILY_MEMORY_DRILL_ICON = 'calendar-outline';
/**
 * 오늘의 드릴이 빌려 쓰는 기존 암기 드릴 id.
 * 설정 정규화(normalizeConfig)·잠금 정책(resolveDrillAccess)·세션 기록·동기화가 모두 이 id 로 동작한다.
 */
export const DAILY_MEMORY_BASE_DRILL_ID: MemoryDrillId = 'memory_basic';

/** 방어/스텝/가드 = 비공격(균형) 그룹. kind === 'punch' 가 공격이다. */
export const DAILY_MEMORY_DEFENSE_MIN = 2;
export const DAILY_MEMORY_DEFENSE_MAX = 3;
/** 공격 연속 최대 횟수 (잽·투·훅 3연타까지 자연스럽다) */
export const DAILY_MEMORY_MAX_ATTACK_RUN = 3;
/** 같은 동작은 연속 금지 — 잽만 2회 연속 허용(3연속 금지) */
export const DAILY_MEMORY_JAB_MAX_RUN = 2;

/** KST(UTC+9) 달력 기준 'YYYY-MM-DD' 날짜 키 — 기기 시간대와 무관하게 한국 날짜를 쓴다 */
export function toKstDateKey(date: Date = new Date()): string {
  const t = Number.isFinite(date.getTime()) ? date.getTime() : Date.now();
  const kst = new Date(t + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 'YYYY-MM-DD' 날짜 키 검증 (실재하는 날짜인지까지 확인) */
export function isValidDailyDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// 동작 key — STEP_LIBRARY 의 11종을 그대로 재사용한다 (새 오디오 합성 없음)
type DailyStepKey =
  | 'jab'
  | 'straight'
  | 'hook'
  | 'body_hook'
  | 'one_two'
  | 'slip'
  | 'duck'
  | 'roll'
  | 'weave'
  | 'step_back'
  | 'guard';

/** 공격 동작 5종 (투 = straight, '스트레이트' 표기는 쓰지 않는다) */
const DAILY_ATTACK_KEYS: DailyStepKey[] = ['jab', 'straight', 'hook', 'body_hook', 'one_two'];
/** 공격 가중치 — 잽을 살짝 자주, 원투·투·훅은 고르게 */
const DAILY_ATTACK_WEIGHTS: Record<string, number> = {
  jab: 3,
  straight: 2,
  hook: 2,
  body_hook: 1,
  one_two: 2,
};
/** 중간에 끼는 방어(헤드무브) 4종 — 가드·스텝백은 마무리 전용 */
const DAILY_HEAD_MOVE_KEYS: DailyStepKey[] = ['slip', 'duck', 'roll', 'weave'];
/** 마무리 공격 4종 (잽은 마무리로 쓰지 않는다) */
const DAILY_FINISHER_ATTACK_KEYS: DailyStepKey[] = ['straight', 'hook', 'body_hook', 'one_two'];
/** 마무리 방어/스텝 2종 */
const DAILY_FINISHER_DEFENSE_KEYS: DailyStepKey[] = ['guard', 'step_back'];

const DAILY_FINISHER_LABELS = new Set(['투', '훅', '바디 훅', '원투', '가드', '스텝백']);
const DAILY_END_ONLY_LABELS = new Set(['가드', '스텝백']);

function hashDailySeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 — 시드가 같으면 언제나 같은 수열을 내는 결정론적 난수 */
function createDailyRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng: () => number, min: number, max: number): number {
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

function pickOne<T>(rng: () => number, items: T[]): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

function shuffleInPlace<T>(rng: () => number, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

/**
 * 복싱 현실성 규칙 검사 — 생성된(또는 손으로 만든) 오늘의 드릴 시퀀스가 규칙을 지키는지 확인한다.
 *  1) 방어/스텝(슬립·덕킹·롤링·위빙·스텝백·가드) 2~3회 포함, 공격과 균형
 *  2) 같은 동작 연속 금지 (잽만 2회 연속 허용 · 잽 3연속 금지)
 *  3) 공격은 최대 3연속 · 방어/스텝끼리 연달아 오지 않는다
 *  4) 마지막은 마무리 공격(투·훅·바디 훅·원투) 또는 가드·스텝백
 *  5) 가드·스텝백은 마지막에만 · 원투 바로 뒤에 잽·투 금지 · 동작당 최대 2회
 *  6) '스트레이트' 표기 금지 ('투'만 사용)
 */
export function checkDailyMemorySequence(sequence: MemoryDrillStep[]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const n = Array.isArray(sequence) ? sequence.length : 0;
  if (n < 4) return { ok: false, errors: [t('memory.check.tooShort')] };

  const labels = sequence.map((s) => s.label);
  if (labels.some((l) => l.includes('스트레이트'))) {
    errors.push(t('memory.check.noStraightWord'));
  }

  const nonPunchCount = sequence.filter((s) => s.kind !== 'punch').length;
  if (nonPunchCount < DAILY_MEMORY_DEFENSE_MIN || nonPunchCount > DAILY_MEMORY_DEFENSE_MAX) {
    errors.push(t('memory.check.defenseRange', { min: DAILY_MEMORY_DEFENSE_MIN, max: DAILY_MEMORY_DEFENSE_MAX, count: nonPunchCount }));
  }

  const last = sequence[n - 1];
  if (!last || !DAILY_FINISHER_LABELS.has(last.label)) {
    errors.push(t('memory.check.lastMove'));
  }

  const counts: Record<string, number> = {};
  let attackRun = 0;
  let nonPunchRun = 0;
  let jabRun = 0;
  for (let i = 0; i < n; i += 1) {
    const label = labels[i];
    const isPunch = sequence[i].kind === 'punch';
    counts[label] = (counts[label] ?? 0) + 1;
    if (counts[label] > 2) errors.push(t('memory.check.maxRepeat', { label }));

    if (isPunch) {
      attackRun += 1;
      nonPunchRun = 0;
      if (attackRun > DAILY_MEMORY_MAX_ATTACK_RUN) {
        errors.push(t('memory.check.attackRun', { n: DAILY_MEMORY_MAX_ATTACK_RUN + 1, max: DAILY_MEMORY_MAX_ATTACK_RUN }));
      }
      if (label === '잽') {
        jabRun += 1;
        if (jabRun > DAILY_MEMORY_JAB_MAX_RUN) {
          errors.push(t('memory.check.jabRun', { n: DAILY_MEMORY_JAB_MAX_RUN + 1, max: DAILY_MEMORY_JAB_MAX_RUN }));
        }
      } else {
        jabRun = 0;
      }
    } else {
      nonPunchRun += 1;
      attackRun = 0;
      jabRun = 0;
      if (nonPunchRun > 1) {
        errors.push(t('memory.check.defenseConsecutive'));
      }
    }

    if (i > 0 && label === labels[i - 1] && label !== '잽') {
      errors.push(t('memory.check.sameTwice', { label }));
    }
    if (i > 0 && labels[i - 1] === '원투' && (label === '잽' || label === '투')) {
      errors.push(t('memory.check.afterOneTwo'));
    }
    if (i < n - 1 && DAILY_END_ONLY_LABELS.has(label)) {
      errors.push(t('memory.check.endOnly', { label }));
    }
  }

  return { ok: errors.length === 0, errors };
}

/** 한 번의 시도로 규칙을 지키는 시퀀스를 만든다 — 실패하면 null (다음 시도 시드로 재시도) */
function buildDailySequenceOnce(rng: () => number, spec: DailyMemoryDifficultySpec): MemoryDrillStep[] | null {
  const n = spec.length;
  const finalIsDefense = rng() < 0.22;
  const finalKey: DailyStepKey = finalIsDefense
    ? pickOne(rng, DAILY_FINISHER_DEFENSE_KEYS)
    : pickOne(rng, DAILY_FINISHER_ATTACK_KEYS);
  const defenseTarget = randomInt(rng, spec.minDefense, spec.maxDefense);
  const midDefenseCount = Math.max(0, defenseTarget - (finalIsDefense ? 1 : 0));

  // 중간 방어 자리 고르기: 0..n-2 (마지막은 이미 정해짐), 인접 금지, 마지막이 방어면 n-2 제외
  const candidateSlots: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    if (finalIsDefense && i === n - 2) continue;
    candidateSlots.push(i);
  }
  shuffleInPlace(rng, candidateSlots);
  const defenseSlots: number[] = [];
  for (const slot of candidateSlots) {
    if (defenseSlots.length >= midDefenseCount) break;
    if (defenseSlots.some((s) => Math.abs(s - slot) === 1)) continue;
    defenseSlots.push(slot);
  }
  if (defenseSlots.length < midDefenseCount) return null;
  const defenseSlotSet = new Set(defenseSlots);

  const keys: DailyStepKey[] = new Array(n);
  keys[n - 1] = finalKey;
  const counts: Record<string, number> = { [finalKey]: 1 };
  let prev: DailyStepKey | null = null;
  let jabRun = 0;

  for (let i = 0; i < n - 1; i += 1) {
    if (defenseSlotSet.has(i)) {
      const pool = DAILY_HEAD_MOVE_KEYS.filter((k) => k !== prev && (counts[k] ?? 0) < 2);
      if (pool.length === 0) return null;
      const key = pickOne(rng, pool);
      keys[i] = key;
      counts[key] = (counts[key] ?? 0) + 1;
      prev = key;
      jabRun = 0;
      continue;
    }

    // 공격 자리 — 가중치 풀을 규칙으로 거른다
    const bag: DailyStepKey[] = [];
    for (const key of DAILY_ATTACK_KEYS) {
      if ((counts[key] ?? 0) >= 2) continue;
      if (prev === key && !(key === 'jab' && jabRun < DAILY_MEMORY_JAB_MAX_RUN)) continue;
      if (prev === 'one_two' && (key === 'jab' || key === 'straight')) continue;
      const w = DAILY_ATTACK_WEIGHTS[key] ?? 1;
      for (let wIdx = 0; wIdx < w; wIdx += 1) bag.push(key);
    }
    if (bag.length === 0) return null;
    const key = pickOne(rng, bag);
    keys[i] = key;
    counts[key] = (counts[key] ?? 0) + 1;
    jabRun = key === 'jab' ? (prev === 'jab' ? jabRun + 1 : 1) : 0;
    prev = key;
  }

  return keys.map((key) => STEP_LIBRARY[key]);
}

/** 재시도가 모두 실패할 때를 대비한 안전망 — 규칙을 만족하는 고정 시퀀스 */
function buildDailyFallbackSequence(spec: DailyMemoryDifficultySpec): MemoryDrillStep[] {
  const byLength: Record<number, DailyStepKey[]> = {
    6: ['jab', 'straight', 'slip', 'hook', 'one_two', 'guard'],
    7: ['slip', 'straight', 'hook', 'duck', 'jab', 'body_hook', 'one_two'],
    8: ['jab', 'jab', 'straight', 'roll', 'hook', 'body_hook', 'weave', 'one_two'],
  };
  const keys = byLength[spec.length] ?? byLength[7];
  return keys.map((key) => STEP_LIBRARY[key]);
}

export interface DailyMemoryDrill {
  /** KST 달력 날짜 키 YYYY-MM-DD */
  dateKey: string;
  difficulty: DailyMemoryDifficulty;
  /** 입문 · 중급 · 고급 */
  difficultyLabel: string;
  /** 입문 6수 · 중급 7수 · 고급 8수 */
  chipLabel: string;
  /** 시퀀스 길이 (6 · 7 · 8) */
  length: number;
  /** 0 = 오늘의 기본 시퀀스, 1 이상 = '새 시퀀스 뽑기' 리롤 횟수 */
  rerollIndex: number;
  /** 결정론적 32-bit 시드 (날짜+난이도+리롤에서 유도) */
  seed: number;
  sequence: MemoryDrillStep[];
  /** 브리핑 모달 · 타이머 엔진 · 설정 패널에 그대로 넘기는 암기 드릴 정의 */
  drill: MemoryDrillDefinition;
}

function buildDailyMemoryDrillDefinition(
  dateKey: string,
  difficulty: DailyMemoryDifficulty,
  sequence: MemoryDrillStep[],
): MemoryDrillDefinition {
  const spec = DAILY_MEMORY_DIFFICULTY_SPECS[difficulty];
  const difficultyLabel = tKey(`memory.difficulty.${difficulty}.label`);
  return {
    id: DAILY_MEMORY_BASE_DRILL_ID,
    name: t('memory.daily.name'),
    subtitle: t('memory.daily.subtitle', {
      dateKey,
      label: difficultyLabel,
      length: spec.length,
      sequence: memorySequenceText(sequence),
    }),
    difficulty: spec.level,
    difficultyLabel,
    recommendedCoachId: DEFAULT_COACH_ID,
    compositionBadge: t('memory.compositionBadge'),
    icon: DAILY_MEMORY_DRILL_ICON,
    defaultConfig: buildMemoryDefaultConfig(DAILY_MEMORY_BASE_DRILL_ID, spec.level, spec.restSec),
    sequence,
    roundTitles: MEMORY_ROUND_TITLES.map((_, i) => tKey(`memory.roundTitle.${i}`)),
  };
}

/**
 * '오늘의 암기 드릴' 시퀀스를 결정론적으로 생성한다.
 *   - 같은 날짜 키(YYYY-MM-DD, KST) · 같은 난이도 · 같은 리롤 횟수 → 언제나 같은 시퀀스
 *   - 날짜가 바뀌거나 리롤 횟수가 바뀌면 다른 시퀀스
 *   - 규칙(방어 2~3회 · 같은 동작 연속 제한 · 마무리 동작 · 투 표기)을 만족하는 시퀀스만 돌려준다
 */
export function generateDailyMemoryDrill(
  dateKey: string,
  difficulty: DailyMemoryDifficulty = 'normal',
  rerollIndex: number = 0,
): DailyMemoryDrill {
  if (!isValidDailyDateKey(dateKey)) {
    throw new Error(t('memory.daily.invalidDateKey', { value: String(dateKey) }));
  }
  const key = dateKey.trim();
  const diff: DailyMemoryDifficulty = (DAILY_MEMORY_DIFFICULTIES as string[]).includes(difficulty)
    ? difficulty
    : 'normal';
  const reroll = typeof rerollIndex === 'number' && Number.isFinite(rerollIndex)
    ? Math.max(0, Math.floor(rerollIndex))
    : 0;
  const spec = DAILY_MEMORY_DIFFICULTY_SPECS[diff];
  const baseSeedInput = `okboxing:daily-memory-drill:v1:${key}:${diff}:${reroll}`;

  let sequence: MemoryDrillStep[] | null = null;
  let seed = hashDailySeed(baseSeedInput);
  for (let attempt = 0; attempt < 500; attempt += 1) {
    seed = hashDailySeed(attempt === 0 ? baseSeedInput : `${baseSeedInput}:attempt-${attempt}`);
    const rng = createDailyRng(seed);
    const candidate = buildDailySequenceOnce(rng, spec);
    if (candidate && checkDailyMemorySequence(candidate).ok) {
      sequence = candidate;
      break;
    }
  }
  if (!sequence) sequence = buildDailyFallbackSequence(spec);

  // 검증·생성 로직은 한국어 원본 시퀀스로 돌리고, 화면에 넘기는 값만 현재 로케일로 바꾼다.
  const localizedSequence = sequence.map(localizeMemoryStep);
  const drill = buildDailyMemoryDrillDefinition(key, diff, localizedSequence);
  return {
    dateKey: key,
    difficulty: diff,
    difficultyLabel: tKey(`memory.difficulty.${diff}.label`),
    chipLabel: tKey(`memory.difficulty.${diff}.chipLabel`),
    length: spec.length,
    rerollIndex: reroll,
    seed,
    sequence: localizedSequence,
    drill,
  };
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
  /**
   * 시퀀스 오버라이드 — '오늘의 암기 드릴'(날짜 시드 결정론 생성)처럼 drillId 의 고정 시퀀스 대신
   * 그때그때 만들어진 시퀀스로 타임라인을 만들 때 넘긴다. 없으면 drill.sequence 를 쓴다.
   */
  sequence?: MemoryDrillStep[] | null;
}

// ---------------------------------------------------------------------------
// 타임라인 빌더
// ---------------------------------------------------------------------------
function roundTitleOf(
  drill: MemoryDrillDefinition,
  roundNumber: number,
  kind: MemoryRoundKind,
): string {
  const titles =
    drill.roundTitles.length > 0
      ? drill.roundTitles
      : [0, 1, 2].map((i) => tKey(`memory.roundTitle.${i}`));
  const base = titles[(Math.max(1, roundNumber) - 1) % titles.length];
  return t('memory.roundTitleFormat', { round: roundNumber, title: base, kind: getMemoryRoundKindLabel(kind) });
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
    text: t('memory.timeline.signalText'),
    detail: i === 0 ? t('memory.timeline.signalDetailFirst') : t('memory.timeline.signalDetailNext', { n: i + 1 }),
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
  // 시퀀스 오버라이드(오늘의 암기 드릴)가 있으면 그 시퀀스로 타임라인을 만든다 — 고정 드릴 4종은 그대로
  const steps =
    Array.isArray(options.sequence) && options.sequence.length > 0 ? options.sequence : drill.sequence;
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
    events = buildGuideEvents(steps, roundMs, profile, coachId, guideGapMs);
  } else {
    const isSpeedSlot = (roundNumber - 1) % 3 === 2;
    const fallbackSec = isSpeedSlot ? MEMORY_DEFAULT_SPEED_SIGNAL_SEC : MEMORY_DEFAULT_SIGNAL_SEC;
    const sec = isSpeedSlot
      ? clampMemorySignalSec(options.speedSignalSec, fallbackSec)
      : clampMemorySignalSec(options.signalSec, fallbackSec);
    signalIntervalMs = sec * 1000;
    events = buildSignalEvents(roundMs, signalIntervalMs, steps.length);
  }

  // 라운드 종료 10초 전 마무리 벨
  if (roundMs >= 30_000) {
    events.push({
      atMs: roundMs - MEMORY_FINAL_LEAD_MS,
      kind: 'final',
      text: t('memory.timeline.finalText'),
      detail: roundKind === 'signal' ? t('memory.timeline.finalDetailSignal') : t('memory.timeline.finalDetailGuide'),
      stepIndex: null,
      stepTotal: steps.length,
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
    steps,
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
  const ms = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  let lastAny: MemoryDrillEvent | null = null;
  let lastGuide: MemoryDrillEvent | null = null;
  const signalTimes: number[] = [];
  for (const ev of timeline.events) {
    if (ev.atMs > ms) break;
    lastAny = ev;
    if (ev.kind === 'guide') lastGuide = ev;
    if (ev.kind === 'signal') signalTimes.push(ev.atMs);
  }

  const kindLabel = getMemoryRoundKindLabel(timeline.roundKind);
  const beforeFirst = lastAny === null;

  if (timeline.roundKind === 'signal') {
    const signalCount = signalTimes.length;
    const signalTotal = timeline.signalTotal;
    // 다음 신호 (아직 안 울린 첫 신호 포함)
    const next = timeline.events.find((e) => e.kind === 'signal' && e.atMs > ms);
    let msToNextSignal: number | null = null;
    let signalProgress: number | null = null;
    if (next) {
      msToNextSignal = Math.max(0, next.atMs - ms);
      const prevAt = signalCount > 0 ? signalTimes[signalCount - 1] : 0;
      const span = Math.max(1, next.atMs - prevAt);
      signalProgress = Math.max(0, Math.min(1, (ms - prevAt) / span));
    } else if (signalTotal > 0) {
      signalProgress = 1;
    }

    let detail: string;
    if (signalCount === 0) {
      detail = t('memory.snapshot.signalDetail.0');
    } else if (next) {
      detail = t('memory.snapshot.signalDetail.1');
    } else {
      detail = t('memory.snapshot.signalDetail.2');
    }

    return {
      roundTitle: timeline.roundTitle,
      roundKind: 'signal',
      roundKindLabel: kindLabel,
      actionText: getMemorySignalActionText(),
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
    actionText: getMemoryGuideReadyText(),
    detail: t('memory.snapshot.guideDetailBefore'),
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
