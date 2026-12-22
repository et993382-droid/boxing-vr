/**
 * OK복싱 트레이너 — 다크 스튜디오 디자인 토큰.
 * (Nike Training Club / 요즘 복싱 스튜디오 앱 톤)
 */

export const colors = {
  /** 배경 */
  bg: '#0E0F12',
  /** 카드 서피스 */
  surface: '#17191E',
  /** 보조 서피스 */
  surfaceAlt: '#1E2128',
  /** 테두리 */
  border: '#2A2E38',
  /** 주 포인트 (액티브/CTA/타이머 링) */
  accent: '#C6FF00',
  /** 라임 위 텍스트 */
  accentText: '#0E0F12',
  /** 라임 반투명 배경 */
  accentMuted: 'rgba(198, 255, 0, 0.14)',
  /** 보조 포인트 (휴식/HIIT/경고) */
  danger: '#FF4D4D',
  /** 레드 반투명 배경 */
  dangerMuted: 'rgba(255, 77, 77, 0.15)',
  /** 기본 텍스트 */
  text: '#FFFFFF',
  /** 보조 텍스트 */
  textDim: '#8B92A2',
  /** 희미한 텍스트 */
  textFaint: '#5E6472',
  /** 오버레이 */
  overlay: 'rgba(0, 0, 0, 0.68)',
  /** 차트 트랙 */
  track: '#1E2128',
  white: '#FFFFFF',
  black: '#000000',
  transparent: 'transparent',
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  xxxl: 36,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

/** 굵은 tabular 숫자 스타일 */
export const tabularNums = {
  fontVariant: ['tabular-nums' as const],
};
