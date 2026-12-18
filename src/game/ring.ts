/**
 * 링 좌표 유틸리티.
 *
 * 탑뷰(복기 화면)와 3D 링(Three.js) 모두 같은 정규화 좌표를 쓴다.
 *  - x: -1(왼쪽) .. +1(오른쪽)
 *  - z: 0(플레이어 베이스라인) .. 1(상대 베이스라인)
 */

export interface RingPos {
  x: number;
  z: number;
}

export const MIN_DISTANCE_CM = 45;
export const MAX_DISTANCE_CM = 150;

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

/** 거리(cm)·좌우 오프셋(-1..1)으로 탑뷰 좌표를 계산한다. */
export function ringPositions(distanceCm: number, playerX: number, aiX: number): { player: RingPos; ai: RingPos } {
  const d = clamp(distanceCm, MIN_DISTANCE_CM, MAX_DISTANCE_CM);
  const t = (d - MIN_DISTANCE_CM) / (MAX_DISTANCE_CM - MIN_DISTANCE_CM);
  return {
    player: { x: clamp(playerX, -1, 1), z: 0.22 },
    ai: { x: clamp(aiX, -1, 1), z: 0.22 + t * 0.56 },
  };
}

/** 탑뷰 좌표에서 두 선수 사이 거리(cm)를 역산한다. */
export function distanceFromPositions(player: RingPos, ai: RingPos): number {
  const t = clamp((ai.z - 0.22) / 0.56, 0, 1);
  return MIN_DISTANCE_CM + t * (MAX_DISTANCE_CM - MIN_DISTANCE_CM);
}
