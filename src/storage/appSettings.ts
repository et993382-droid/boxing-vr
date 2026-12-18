/** 앱 설정 모델·파싱 (순수 로직 — AsyncStorage 비의존, 테스트 가능) */

import type { InputMode } from '../types';

export type CameraEngineSetting = 'diff' | 'mediapipe';

export interface AppSettings {
  /** Cardboard SBS 스테레오 VR 모드 */
  vrMode: boolean;
  inputMode: InputMode;
  muted: boolean;
  haptics: boolean;
  cameraEngine: CameraEngineSetting;
}

export const DEFAULT_SETTINGS: AppSettings = {
  vrMode: false,
  inputMode: 'simulator',
  muted: false,
  haptics: true,
  cameraEngine: 'diff',
};

export const SETTINGS_KEY = '@boxing-vr/settings:v1';

const INPUT_MODES: InputMode[] = ['cardboard', 'stand', 'handheld', 'simulator'];

/** 저장된 설정 JSON을 관대하게 해석한다 (잘못된 필드는 기본값). */
export function parseSettings(raw: string | null): AppSettings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (typeof data !== 'object' || data === null) return { ...DEFAULT_SETTINGS };
    return {
      vrMode: typeof data.vrMode === 'boolean' ? data.vrMode : DEFAULT_SETTINGS.vrMode,
      inputMode: INPUT_MODES.includes(data.inputMode as InputMode)
        ? (data.inputMode as InputMode)
        : DEFAULT_SETTINGS.inputMode,
      muted: typeof data.muted === 'boolean' ? data.muted : DEFAULT_SETTINGS.muted,
      haptics: typeof data.haptics === 'boolean' ? data.haptics : DEFAULT_SETTINGS.haptics,
      cameraEngine: data.cameraEngine === 'mediapipe' ? 'mediapipe' : 'diff',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function serializeSettings(settings: AppSettings): string {
  return JSON.stringify(settings);
}
