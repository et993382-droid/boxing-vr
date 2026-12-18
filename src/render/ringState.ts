/**
 * 3D 링 렌더러에 매 프레임 전달되는 상태 모델.
 */

import type { HandSide, PunchType } from '../types';
import type { RingPos } from '../game/ring';
import { idlePose, type BoxerPose } from './pose';

export interface MittTargetState {
  visible: boolean;
  /** 플레이어 기준 오프셋: x 좌우(-), y 높이(월드 기준), z 앞쪽은 음수 */
  x: number;
  y: number;
  z: number;
  /** 맞은 직후 플래시 0..1 */
  flash: number;
}

export interface RingRenderState {
  mode: 'mitt' | 'sparring' | 'replay';
  /** firstPerson: 플레이어 시점(카드보드 VR/일반), replay: 3인칭 복기 시점 */
  cameraMode: 'firstPerson' | 'replay';
  playerPos: RingPos;
  aiPos: RingPos;
  distanceCm: number;
  playerPose: BoxerPose;
  aiPose: BoxerPose;
  /** 라디안. +yaw = 왼쪽 회전, +pitch = 아래(턱 당김) */
  headYaw: number;
  headPitch: number;
  mitt: MittTargetState;
  /** 3인칭에서 플레이어 전신 표시 */
  showPlayerFigure: boolean;
  /** 미트 모드에서 코치(상대) 숨김 */
  showAI: boolean;
}

export function createDefaultRenderState(): RingRenderState {
  return {
    mode: 'mitt',
    cameraMode: 'firstPerson',
    playerPos: { x: 0, z: 0.22 },
    aiPos: { x: 0, z: 0.75 },
    distanceCm: 100,
    playerPose: idlePose('high'),
    aiPose: idlePose('high'),
    headYaw: 0,
    headPitch: 0,
    mitt: { visible: false, x: 0, y: 1.3, z: -0.62, flash: 0 },
    showPlayerFigure: false,
    showAI: true,
  };
}

/** 미트 콜(펀치 종류·손)에 맞는 미트 타깃 위치를 돌려준다. */
export function mittTargetForPunch(punch: PunchType, side: HandSide): MittTargetState {
  switch (punch) {
    case 'jab':
      return { visible: true, x: side === 'L' ? -0.26 : 0.26, y: 1.34, z: -0.62, flash: 0 };
    case 'straight':
      return { visible: true, x: side === 'L' ? -0.16 : 0.16, y: 1.32, z: -0.78, flash: 0 };
    case 'hook':
      return { visible: true, x: side === 'L' ? -0.46 : 0.46, y: 1.26, z: -0.5, flash: 0 };
    case 'uppercut':
      return { visible: true, x: side === 'L' ? -0.16 : 0.16, y: 1.0, z: -0.52, flash: 0 };
  }
}
