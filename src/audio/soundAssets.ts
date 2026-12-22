/**
 * 타격음 WAV 에셋 매핑 (Metro 번들러가 에셋으로 수집하도록 정적 require 사용).
 *
 * 네이티브(expo-audio) 의존이 없는 SoundEngine 과 분리해 두어,
 * 단위 테스트에서는 이 모듈만 mock 하고 지연 생성 로직을 검증할 수 있다.
 */

import type { SoundId } from './soundPlan';

export const SOUND_ASSETS: Record<SoundId, number> = {
  mitt_jab: require('../../assets/sounds/mitt_jab.wav'),
  mitt_power: require('../../assets/sounds/mitt_power.wav'),
  hit_clean: require('../../assets/sounds/hit_clean.wav'),
  hit_guard: require('../../assets/sounds/hit_guard.wav'),
  hurt_light: require('../../assets/sounds/hurt_light.wav'),
  hurt_heavy: require('../../assets/sounds/hurt_heavy.wav'),
  whoosh: require('../../assets/sounds/whoosh.wav'),
  bell_start: require('../../assets/sounds/bell_start.wav'),
  bell_end: require('../../assets/sounds/bell_end.wav'),
};
