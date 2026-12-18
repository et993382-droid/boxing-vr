/**
 * 앱 전체에서 공유하는 기본 타입.
 */

/** 펀치 종류 (미트 콜·스파링·복기에서 공통 사용) */
export type PunchType = 'jab' | 'straight' | 'hook' | 'uppercut';

/** 머리 회피 방향 */
export type DodgeDirection = 'left' | 'right' | 'duck' | 'leanBack';

/** 손 구분 */
export type HandSide = 'L' | 'R';

/** 입력 소스 */
export type InputSource = 'sensor' | 'camera' | 'touch' | 'simulator' | 'ai';

/** 플레이어 가드 상태 */
export type GuardState = 'high' | 'low' | 'open' | 'recovering';

/** AI 복서 스타일 */
export type BoxerStyle = 'infighter' | 'outboxer' | 'counter';

/** 동작 인식으로 만들어진 펀치 이벤트 */
export interface PunchEvent {
  type: PunchType;
  side: HandSide;
  /** 0..1 정규화된 파워 */
  power: number;
  /** 0..1 분류 신뢰도 */
  confidence: number;
  timestamp: number;
  source: InputSource;
}

/** 동작 인식으로 만들어진 회피 이벤트 */
export interface DodgeEvent {
  direction: DodgeDirection;
  /** 0..1 회피 깊이 */
  amount: number;
  confidence: number;
  timestamp: number;
  source: InputSource;
}

/** 동작 인식 입력 모드 */
export type InputMode =
  /** 카드보드 VR 착용: 자이로·가속도계 머리 회피 + 후면 카메라 손 추적 */
  | 'cardboard'
  /** 거치 모드: 전면 카메라 + 터치/테스트 폴백 */
  | 'stand'
  /** 폰을 글러브처럼 들고: 가속도계 펀치 분류 + 터치 회피 */
  | 'handheld'
  /** 실내/에뮬레이터 테스트: 터치 버튼·스와이프만 사용 */
  | 'simulator';

export const PUNCH_LABELS: Record<PunchType, string> = {
  jab: '잽',
  straight: '스트레이트',
  hook: '훅',
  uppercut: '어퍼컷',
};

export const DODGE_LABELS: Record<DodgeDirection, string> = {
  left: '왼쪽 슬립',
  right: '오른쪽 슬립',
  duck: '더킹',
  leanBack: '리닝백',
};

export const GUARD_LABELS: Record<GuardState, string> = {
  high: '가드 하이',
  low: '가드 로우',
  open: '가드 오픈',
  recovering: '회수 중',
};

export const STYLE_LABELS: Record<BoxerStyle, string> = {
  infighter: '인파이터',
  outboxer: '아웃복서',
  counter: '카운터',
};

export const HAND_LABELS: Record<HandSide, string> = {
  L: '왼손',
  R: '오른손',
};

/** 펀치별 사거리(cm) — 스파링 거리 판정에 사용 */
export const PUNCH_REACH_CM: Record<PunchType, number> = {
  jab: 108,
  straight: 112,
  hook: 80,
  uppercut: 74,
};

/** 펀치별 기본 데미지 */
export const PUNCH_BASE_DAMAGE: Record<PunchType, number> = {
  jab: 5,
  straight: 9,
  hook: 11,
  uppercut: 13,
};

/** 펀치별 기본 스태미나 소모 */
export const PUNCH_STAMINA_COST: Record<PunchType, number> = {
  jab: 3,
  straight: 6,
  hook: 7,
  uppercut: 9,
};

/** 펀치별 팔 회수(가드 복귀) 시간(ms) */
export const PUNCH_RECOVERY_MS: Record<PunchType, number> = {
  jab: 300,
  straight: 440,
  hook: 460,
  uppercut: 520,
};
