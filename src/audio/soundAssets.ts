/** 오프라인 사운드 5종 WAV 에셋 매핑 (48kHz 16bit mono) */

export type SoundEffect =
  | 'bell_start'
  | 'bell_end'
  | 'clapper_10s'
  | 'combo_tick'
  | 'bell_transition';

export const SOUND_EFFECTS: SoundEffect[] = [
  'bell_start',
  'bell_end',
  'clapper_10s',
  'combo_tick',
  'bell_transition',
];

export const SOUND_ASSETS: Record<SoundEffect, number> = {
  bell_start: require('../../assets/sounds/bell_start.wav'),
  bell_end: require('../../assets/sounds/bell_end.wav'),
  clapper_10s: require('../../assets/sounds/clapper_10s.wav'),
  combo_tick: require('../../assets/sounds/combo_tick.wav'),
  bell_transition: require('../../assets/sounds/bell_transition.wav'),
};
