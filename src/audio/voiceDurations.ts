/**
 * 사전 녹음 코치 음성 37종의 실측 길이(ms) 메타데이터 (순수 데이터, RN 의존 없음).
 *
 * - `assets/voices/combos/<combo.id>.mp3` — 기본 콤보 36종 (ko-kr-podcaster-9)
 * - `assets/voices/clapper_10s.mp3` — "10초 남았어요! 마무리!"
 *
 * 각 MP3의 실제 재생 길이를 ffprobe로 측정해 기록한다.
 * 콤보 콜아웃 스케줄러가 "음성 길이 + 동작 시간 + 휴식"만큼만 확보하고
 * 바로 다음 콤보를 부르는 타이트한 템포를 계산할 때 사용한다.
 */

export const COMBO_VOICE_DURATION_MS: Record<string, number> = {
  'b-1-2': 612,
  'b-1-1': 475,
  'b-1-1-2': 590,
  'b-1-2-1': 520,
  'b-1-3': 448,
  'b-2-3': 366,
  'b-1-2-3': 515,
  'b-slip-2': 593,
  'b-weave-3': 525,
  'b-1-4': 602,
  'b-1-2-slip': 663,
  'b-1-1-3': 587,
  'i-1-2-3-2': 897,
  'i-1-1-2-3': 770,
  'i-1-2-slip-2-3': 1152,
  'i-3-2-1': 746,
  'i-1-2-weave-3': 906,
  'i-1-4-3-2': 1031,
  'i-2-3-2': 709,
  'i-slip-2-3': 786,
  'i-1-2-3-4': 959,
  'i-1-1-2-slip-3': 1267,
  'i-weave-2-3-2': 1203,
  'i-1-4-1-2': 1130,
  'a-1-2-3-4-3-2': 1587,
  'a-1-1-2-3-4': 1250,
  'a-1-2-slip-3-4-2': 1491,
  'a-1-2-weave-1-4-3-2': 1735,
  'a-3-2-slip-3-4': 1371,
  'a-1-4-3-2-weave-2': 1548,
  'a-1-2-1-2-3-2-3': 1055,
  'a-1-2-3-slip-2-4-3': 1816,
  'a-weave-3-2-1-4': 1387,
  'a-1-1-2-3-slip-4-3-2': 1722,
  'a-2-3-4-3-2-1': 1192,
  'a-1-2-3-2-slip-weave-4-3': 1590,
};

export const CLAPPER_VOICE_DURATION_MS = 1550;

/** 실측 녹음 음성이 있는 기본 콤보의 길이(ms). 없으면 undefined (내 콤보). */
export function getComboVoiceDurationMs(comboId: string): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(COMBO_VOICE_DURATION_MS, comboId)) return undefined;
  return COMBO_VOICE_DURATION_MS[comboId];
}
