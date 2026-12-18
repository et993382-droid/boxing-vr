/**
 * 바둑 복기식 타임라인 커서 유틸리티.
 * [◀ 이전 수] [▶ 다음 수] [자동 재생] [0.5x / 1x] 동작을 순수 함수로 모델링한다.
 */

export type ReplaySpeed = 0.5 | 1;

export const BASE_AUTOPLAY_MS = 1600;

export interface ReplayCursorState {
  index: number;
  speed: ReplaySpeed;
  playing: boolean;
}

/** 배속에 따른 자동 재생 간격(ms): 1x=1600ms, 0.5x=3200ms */
export function autoPlayIntervalMs(speed: ReplaySpeed): number {
  return Math.round(BASE_AUTOPLAY_MS / speed);
}

export function clampIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  const i = Math.floor(index);
  if (!Number.isFinite(i)) return 0;
  return Math.max(0, Math.min(total - 1, i));
}

export function createCursor(total: number): ReplayCursorState {
  return { index: clampIndex(total - 1, total), speed: 1, playing: false };
}

export function stepCursor(state: ReplayCursorState, delta: number, total: number): ReplayCursorState {
  return { ...state, index: clampIndex(state.index + delta, total) };
}

export function seekCursor(state: ReplayCursorState, index: number, total: number): ReplayCursorState {
  return { ...state, index: clampIndex(index, total) };
}

export function togglePlay(state: ReplayCursorState): ReplayCursorState {
  return { ...state, playing: !state.playing };
}

export function setPlaying(state: ReplayCursorState, playing: boolean): ReplayCursorState {
  return { ...state, playing };
}

export function setSpeed(state: ReplayCursorState, speed: ReplaySpeed): ReplayCursorState {
  return { ...state, speed };
}

/** 1x ↔ 0.5x 토글 */
export function cycleSpeed(state: ReplayCursorState): ReplayCursorState {
  return { ...state, speed: state.speed === 1 ? 0.5 : 1 };
}

/** 자동 재생 한 스텝: 다음 수로 이동. 마지막 수에 도달하면 playing=false. */
export function advanceAuto(state: ReplayCursorState, total: number): ReplayCursorState {
  if (total <= 0) return { ...state, playing: false };
  const next = state.index + 1;
  if (next >= total) {
    return { ...state, index: total - 1, playing: false };
  }
  return { ...state, index: next };
}

/** 슬라이더 좌표(0..1)를 수 인덱스로 변환 */
export function ratioToIndex(ratio: number, total: number): number {
  if (total <= 0) return 0;
  const r = Math.max(0, Math.min(1, ratio));
  return Math.round(r * (total - 1));
}

/** 수 인덱스를 슬라이더 좌표(0..1)로 변환 */
export function indexToRatio(index: number, total: number): number {
  if (total <= 1) return 0;
  return clampIndex(index, total) / (total - 1);
}
