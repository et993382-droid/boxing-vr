/** 앱 전역 색·간격 토큰 */
export const colors = {
  bg: '#0B1220',
  bgElevated: '#111A2E',
  card: '#16213A',
  cardAlt: '#1E2B48',
  border: '#2A3A5C',
  text: '#F8FAFC',
  textDim: '#94A3B8',
  textFaint: '#64748B',
  red: '#EF4444',
  redDark: '#991B1B',
  blue: '#3B82F6',
  gold: '#FACC15',
  green: '#22C55E',
  amber: '#F59E0B',
  purple: '#A78BFA',
  white: '#FFFFFF',
  black: '#000000',
  overlay: 'rgba(5, 8, 16, 0.72)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};

export const radius = {
  sm: 8,
  md: 12,
  lg: 18,
  pill: 999,
};

export function hpColor(ratio: number): string {
  if (ratio > 0.55) return colors.green;
  if (ratio > 0.25) return colors.amber;
  return colors.red;
}
