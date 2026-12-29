/**
 * OK복싱 데일리 트레이너 — 공용 도메인 타입.
 * 모든 순수 로직 모듈이 공유하며 React Native 에 의존하지 않는다.
 */

export type Level = 'beginner' | 'intermediate' | 'advanced';

export type CoachId = 'gwanjang' | 'sangmyung' | 'wonhyung' | 'jinwoo';

export type PunchTokenId = 'jab' | 'straight' | 'hook' | 'upper' | 'slip' | 'weave';

/**
 * 복싱 드릴 id
 * - 가이드 드릴 4종(실시간 콜아웃 — PR #13): jab_step · defense_counter · combo_ladder · finish_burst
 * - 암기 드릴 4종(시퀀스 먼저 보여 주고 신호만): memory_basic · memory_counter · memory_combo7 · memory_finish8
 */
export type DrillId =
  | 'jab_step'
  | 'defense_counter'
  | 'combo_ladder'
  | 'finish_burst'
  | 'memory_basic'
  | 'memory_counter'
  | 'memory_combo7'
  | 'memory_finish8';

/** 암기 드릴 4종 id */
export type MemoryDrillId = 'memory_basic' | 'memory_counter' | 'memory_combo7' | 'memory_finish8';

/** 암기 드릴 라운드 진행 방식 — 'guide'(가이드 ON) | 'signal'(자막·음성 힌트 OFF, 신호만) */
export type MemoryRoundKind = 'guide' | 'signal';

/** 암기 드릴 전용 단어 큐 3종 key (스트레이트! · 훅! · 위빙!) */
export type MemoryCueKey = 'straight' | 'hook' | 'weave';

/** 드릴 전용 음성 큐 13종 key */
export type DrillCueKey =
  | 'jab'
  | 'step_forward'
  | 'step_back'
  | 'guard_up'
  | 'slip'
  | 'duck'
  | 'roll'
  | 'body_hook'
  | 'hook_cross'
  | 'burst'
  | 'recover'
  | 'next_stage'
  | 'ladder_four';

export type Phase = 'idle' | 'ready' | 'round' | 'rest' | 'finished';

/**
 * 타이머 훈련 모드
 * - coach: 코치 콤보 콜아웃·코치 음성·콤보 자막 배너가 나오는 기본 모드
 * - free: 자율 쉐도우(코치 없음) — 코치 개입을 모두 끄고 벨/카운트다운 신호만 유지
 * - drill: 복싱 드릴 4종(잽·스텝 · 디펜스 카운터 · 콤보 사다리 · 피니시 버스트) 모드
 */
export type TimerMode = 'coach' | 'free' | 'drill';

export type TabKey = 'home' | 'timer' | 'coach' | 'history';

export interface Combo {
  id: string;
  level: Level;
  /** 표시용 이름 (예: '원 · 투 · 훅') */
  name: string;
  /** 펀치/방어 동작 순서 */
  tokens: PunchTokenId[];
  /** 짧은 한 줄 팁 */
  hint: string;
  /** 사용자가 직접 만든 콤보 여부 */
  custom?: boolean;
  /** 이 콤보를 특히 추천하는 코치들 */
  coachIds?: CoachId[];
}

export interface TimerConfig {
  /** 세트당 라운드 수 */
  rounds: number;
  /** 라운드 길이(초) */
  roundSec: number;
  /** 라운드 사이 휴식(초) — 마지막 라운드 뒤에는 쉬지 않는다 */
  restSec: number;
  /** 시작 전 준비 카운트다운(초) */
  readySec: number;
  /** 세트 수 (총 라운드 = rounds × sets) */
  sets: number;
  /** 콤보 간 휴식(초) — 콤보 음성+동작 뒤에만 이만큼 쉬고 다음 콤보로 넘어간다 (난이도별 기본: 입문 2.0 · 중급 1.2 · 고급 0.7초) */
  comboIntervalSec: number;
  /** 훈련 모드 — 'coach'(기본, 코치 콤보 콜아웃) · 'free'(자율 쉐도우 · 코치 없음) · 'drill'(복싱 드릴) */
  mode: TimerMode;
  /** 드릴 모드일 때 실행할 드릴 id (mode === 'drill' 일 때만 존재) */
  drillId?: DrillId;
  /** 암기 드릴일 때만: 라운드별 진행 방식 (1R·2R·3R 순환, 기본 ['guide','signal','signal']) */
  memoryRoundKinds?: MemoryRoundKind[];
  /** 암기 드릴 2R(암기 테스트) 신호 간격(초, 3~10) */
  memorySignalSec?: number;
  /** 암기 드릴 3R(실전 속도) 신호 간격(초, 3~10) */
  memorySpeedSignalSec?: number;
}

export interface Session {
  id: string;
  /** ISO 시각 */
  startedAt: string;
  endedAt: string;
  /** 로컬 날짜 키 YYYY-MM-DD (종료 시각 기준) */
  dateKey: string;
  routineName: string;
  level: Level;
  coachId: CoachId;
  /** 완료한 라운드 수 */
  rounds: number;
  /** 계획했던 총 라운드 수 */
  totalPlannedRounds: number;
  /** 총 소요 시간(초, 준비·휴식 포함) */
  durationSec: number;
  /** 추정 소모 칼로리(kcal) */
  calories: number;
  /** 펀치 카운터로 감지한 펀치 수 */
  punches: number;
  /** 계획한 라운드를 모두 완료했는지 */
  completed: boolean;
  /** 드릴 모드로 수행한 세션이면 드릴 id (옵셔널 — 기존 저장·동기화 스키마와 호환) */
  drillId?: DrillId;
  /** 드릴 표시 이름 (옵셔널) */
  drillName?: string;
}
