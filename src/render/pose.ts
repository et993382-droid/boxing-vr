/**
 * 3D/2D 복서 자세 모델 (렌더러·복기 공용, Three.js 비의존).
 */

import type { GuardState, PunchType } from '../types';

export interface BoxerPose {
  guard: GuardState;
  /** 왼손(앞손) 뻗음 0..1 */
  leftExtend: number;
  /** 오른손(뒷손) 뻗음 0..1 */
  rightExtend: number;
  /** 좌우 기울임 -1..1 */
  leanX: number;
  /** 앞뒤 기울임 -1(뒤로 젖힘)..1(앞으로) */
  leanZ: number;
  /** 무릎 굽힘(더킹) 0..1 */
  crouch: number;
  /** 피격 플래시 0..1 */
  flash: number;
  /** 이번 자세에서 뻗은 펀치 종류 */
  punch: PunchType | null;
}

export function idlePose(guard: GuardState = 'high'): BoxerPose {
  return {
    guard,
    leftExtend: 0,
    rightExtend: 0,
    leanX: 0,
    leanZ: 0,
    crouch: 0,
    flash: 0,
    punch: null,
  };
}

export function punchPose(punch: PunchType, side: 'L' | 'R', guard: GuardState = 'recovering'): BoxerPose {
  const pose = idlePose(guard);
  pose.punch = punch;
  if (side === 'L') pose.leftExtend = 1;
  else pose.rightExtend = 1;
  return pose;
}
