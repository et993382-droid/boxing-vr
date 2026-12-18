/**
 * 거치 모드·시뮬레이터 폴백용 터치 제스처 해석.
 * - 스와이프: 회피 (왼쪽/오른쪽/아래=더킹/위=리닝백)
 * - 펀치는 화면의 펀치 버튼으로 입력한다.
 */

import type { DodgeDirection } from '../types';

export interface SwipeThresholds {
  /** 스와이프로 인정할 최소 이동 거리(px) */
  minDistance: number;
  /** 스와이프 최대 지속 시간(ms) */
  maxDurationMs: number;
  /** 좌우와 상하 중 우세축 판정 비율 */
  dominance: number;
}

export const DEFAULT_SWIPE_THRESHOLDS: SwipeThresholds = {
  minDistance: 56,
  maxDurationMs: 420,
  dominance: 1.2,
};

/**
 * 손가락 이동 벡터로 회피 방향을 판정한다.
 * dx: 오른쪽이 +, dy: 아래쪽이 + (React Native 좌표계)
 */
export function classifySwipe(
  dx: number,
  dy: number,
  durationMs: number,
  thresholds: Partial<SwipeThresholds> = {},
): DodgeDirection | null {
  const t = { ...DEFAULT_SWIPE_THRESHOLDS, ...thresholds };
  if (durationMs <= 0 || durationMs > t.maxDurationMs) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < t.minDistance) return null;

  if (ax >= ay * t.dominance) {
    return dx < 0 ? 'left' : 'right';
  }
  if (ay >= ax * t.dominance) {
    return dy > 0 ? 'duck' : 'leanBack';
  }
  return null;
}

/** 연속 탭 감지: 짧은 시간 안에 같은 버튼을 연타한 횟수를 센다 (원투 콤보 가속용). */
export function countQuickTaps(timestamps: number[], nowMs: number, windowMs = 450): number {
  return timestamps.filter((t) => nowMs - t <= windowMs).length;
}
