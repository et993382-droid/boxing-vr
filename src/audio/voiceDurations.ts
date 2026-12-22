/**
 * 사전 녹음 코치 음성 37종의 실측 길이(ms) 메타데이터 (순수 데이터, RN 의존 없음).
 *
 * - `assets/voices/combos/<combo.id>.mp3` — 기본 콤보 36종 (Charon — 낮고 묵직·시크한 톤)
 * - `assets/voices/clapper_10s.mp3` — "10초 남았어요! 마무리!"
 *
 * 각 MP3의 실제 재생 길이를 ffprobe로 측정해 기록한다.
 * 콤보 콜아웃 스케줄러가 "음성 길이 + 동작 시간 + 휴식"만큼만 확보하고
 * 바로 다음 콤보를 부르는 타이트한 템포를 계산할 때 사용한다.
 */

export const COMBO_VOICE_DURATION_MS: Record<string, number> = {
  'b-1-2': 470,
  'b-1-1': 642,
  'b-1-1-2': 728,
  'b-1-2-1': 614,
  'b-1-3': 610,
  'b-2-3': 410,
  'b-1-2-3': 551,
  'b-slip-2': 698,
  'b-weave-3': 534,
  'b-1-4': 518,
  'b-1-2-slip': 698,
  'b-1-1-3': 617,
  'i-1-2-3-2': 839,
  'i-1-1-2-3': 757,
  'i-1-2-slip-2-3': 1092,
  'i-3-2-1': 585,
  'i-1-2-weave-3': 876,
  'i-1-4-3-2': 862,
  'i-2-3-2': 629,
  'i-slip-2-3': 711,
  'i-1-2-3-4': 880,
  'i-1-1-2-slip-3': 1138,
  'i-weave-2-3-2': 1028,
  'i-1-4-1-2': 952,
  'a-1-2-3-4-3-2': 1277,
  'a-1-1-2-3-4': 1147,
  'a-1-2-slip-3-4-2': 1437,
  'a-1-2-weave-1-4-3-2': 1665,
  'a-3-2-slip-3-4': 1222,
  'a-1-4-3-2-weave-2': 1474,
  'a-1-2-1-2-3-2-3': 1015,
  'a-1-2-3-slip-2-4-3': 1450,
  'a-weave-3-2-1-4': 1202,
  'a-1-1-2-3-slip-4-3-2': 1718,
  'a-2-3-4-3-2-1': 1114,
  'a-1-2-3-2-slip-weave-4-3': 1905,
};

export const CLAPPER_VOICE_DURATION_MS = 1261;

/** 실측 녹음 음성이 있는 기본 콤보의 길이(ms). 없으면 undefined (내 콤보). */
export function getComboVoiceDurationMs(comboId: string): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(COMBO_VOICE_DURATION_MS, comboId)) return undefined;
  return COMBO_VOICE_DURATION_MS[comboId];
}
