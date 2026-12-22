/**
 * 오프라인 코치 음성 37종 MP3 에셋 매핑 (24kHz mono 64kbps).
 *
 * - `assets/voices/combos/<combo.id>.mp3` — 기본 콤보 36종 (comboSpeechText 그대로 녹음)
 * - `assets/voices/clapper_10s.mp3` — "10초 남았어요! 마무리!"
 *
 * 실측 길이(ms) 메타데이터는 voiceDurations.ts 에서 가져온다.
 */

import {
  CLAPPER_VOICE_DURATION_MS,
  COMBO_VOICE_DURATION_MS,
  getComboVoiceDurationMs,
} from './voiceDurations';

export { CLAPPER_VOICE_DURATION_MS, COMBO_VOICE_DURATION_MS, getComboVoiceDurationMs };

export const COMBO_VOICE_ASSETS: Record<string, number> = {
  'b-1-2': require('../../assets/voices/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

export const CLAPPER_VOICE_ASSET: number = require('../../assets/voices/clapper_10s.mp3');

export const COMBO_VOICE_IDS: string[] = Object.keys(COMBO_VOICE_ASSETS);

export function getComboVoiceAsset(comboId: string): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(COMBO_VOICE_ASSETS, comboId)) return undefined;
  return COMBO_VOICE_ASSETS[comboId];
}

export function hasComboVoice(comboId: string): boolean {
  return getComboVoiceAsset(comboId) !== undefined;
}
