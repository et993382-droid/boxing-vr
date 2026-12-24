/**
 * OK복싱 데일리 트레이너 — 공용 도메인 타입.
 * 모든 순수 로직 모듈이 공유하며 React Native 에 의존하지 않는다.
 */

export type Level = 'beginner' | 'intermediate' | 'advanced';

export type CoachId = 'gwanjang' | 'sangmyung' | 'wonhyung' | 'jinwoo';

export type PunchTokenId = 'jab' | 'straight' | 'hook' | 'upper' | 'slip' | 'weave';

export type Phase = 'idle' | 'ready' | 'round' | 'rest' | 'finished';

/**
 * 타이머 훈련 모드
 * - coach: 코치 콤보 콜아웃·코치 음성·콤보 자막 배너가 나오는 기본 모드
 * - free: 자율 쉐도우(코치 없음) — 코치 개입을 모두 끄고 벨/카운트다운 신호만 유지
 */
export type TimerMode = 'coach' | 'free';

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
  /** 훈련 모드 — 'coach'(기본, 코치 콤보 콜아웃) 또는 'free'(자율 쉐도우 · 코치 없음) */
  mode: TimerMode;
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
}
