/**
 * 사전 녹음 코치 음성 실측 길이(ms) 메타데이터 (순수 데이터, RN 의존 없음).
 *
 * - 4인 코치별 보이스 팩(36 콤보 + 10초 콜아웃 + 드릴 큐 13종)의 ffprobe 실측 길이를 기록한다.
 *   · gwanjang(권도건 관장님) : Charon — 기존 37종(assets/voices/combos · clapper_10s.mp3) 그대로 + 드릴 큐 추가
 *   · sangmyung(남유찬)  : Sadachbia — 생기발랄하고 또렷한 톤
 *   · wonhyung(차태오)   : ko-kr-storyteller-1 — 중후하고 여유 있는 톤
 *   · jinwoo(류재하)     : ko-kr-podcaster-9 — 친근하고 경쾌한 톤
 * - 콤보 콜아웃 스케줄러(comboCallout)·드릴 엔진(drills)이 '음성 길이 + 동작 시간 + 휴식'으로
 *   다음 콜아웃 시각을 계산할 때 쓴다.
 * - 기존 호출부 호환: coachId 를 생략하면 기본 보이스(Charon · 권도건 관장님) 길이를 돌려준다.
 */

import { isCoachId } from '../core/coaches';
import { getActiveLocale } from '../i18n';
import type { CoachId, DrillCueKey, MemoryCueKey } from '../core/types';
import {
  COACH_COMBO_VOICE_DURATION_MS_EN,
  COACH_VOICE_LABELS_EN,
  COACH_VOICE_NAMES_EN,
  DRILL_CUE_DURATION_MS_EN,
  MEMORY_CUE_DURATION_MS_EN,
} from './voiceDurationsEn';

export const DEFAULT_VOICE_COACH_ID: CoachId = 'gwanjang';

export const COACH_VOICE_NAMES: Record<CoachId, string> = {
  gwanjang: 'Charon',
  sangmyung: 'Sadachbia',
  wonhyung: 'ko-kr-storyteller-1',
  jinwoo: 'ko-kr-podcaster-9',
};

export const COACH_VOICE_LABELS: Record<CoachId, string> = {
  gwanjang: '낮고 묵직·시크',
  sangmyung: '생기발랄·또렷',
  wonhyung: '중후하고 여유',
  jinwoo: '친근하고 경쾌',
};

/** 기본(권도건 관장님 · Charon) 콤보 36종 길이 — 기존 export 이름 유지 */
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

/** 코치별 콤보 36종 실측 길이(ms) */
export const COACH_COMBO_VOICE_DURATION_MS: Record<CoachId, Record<string, number>> = {
  gwanjang: {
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
  },
  sangmyung: {
    'b-1-2': 410,
    'b-1-1': 470,
    'b-1-1-2': 1170,
    'b-1-2-1': 906,
    'b-1-3': 400,
    'b-2-3': 283,
    'b-1-2-3': 1010,
    'b-slip-2': 750,
    'b-weave-3': 1131,
    'b-1-4': 690,
    'b-1-2-slip': 1080,
    'b-1-1-3': 853,
    'i-1-2-3-2': 996,
    'i-1-1-2-3': 1540,
    'i-1-2-slip-2-3': 2200,
    'i-3-2-1': 840,
    'i-1-2-weave-3': 1560,
    'i-1-4-3-2': 1230,
    'i-2-3-2': 704,
    'i-slip-2-3': 1090,
    'i-1-2-3-4': 1420,
    'i-1-1-2-slip-3': 2269,
    'i-weave-2-3-2': 1876,
    'i-1-4-1-2': 1180,
    'a-1-2-3-4-3-2': 1740,
    'a-1-1-2-3-4': 1660,
    'a-1-2-slip-3-4-2': 2460,
    'a-1-2-weave-1-4-3-2': 3430,
    'a-3-2-slip-3-4': 2139,
    'a-1-4-3-2-weave-2': 3500,
    'a-1-2-1-2-3-2-3': 1521,
    'a-1-2-3-slip-2-4-3': 2010,
    'a-weave-3-2-1-4': 1630,
    'a-1-1-2-3-slip-4-3-2': 2050,
    'a-2-3-4-3-2-1': 1360,
    'a-1-2-3-2-slip-weave-4-3': 2508,
  },
  wonhyung: {
    'b-1-2': 383,
    'b-1-1': 504,
    'b-1-1-2': 805,
    'b-1-2-1': 570,
    'b-1-3': 477,
    'b-2-3': 402,
    'b-1-2-3': 587,
    'b-slip-2': 603,
    'b-weave-3': 585,
    'b-1-4': 567,
    'b-1-2-slip': 623,
    'b-1-1-3': 633,
    'i-1-2-3-2': 984,
    'i-1-1-2-3': 660,
    'i-1-2-slip-2-3': 905,
    'i-3-2-1': 600,
    'i-1-2-weave-3': 834,
    'i-1-4-3-2': 921,
    'i-2-3-2': 618,
    'i-slip-2-3': 621,
    'i-1-2-3-4': 1001,
    'i-1-1-2-slip-3': 1231,
    'i-weave-2-3-2': 1130,
    'i-1-4-1-2': 810,
    'a-1-2-3-4-3-2': 1452,
    'a-1-1-2-3-4': 1131,
    'a-1-2-slip-3-4-2': 1325,
    'a-1-2-weave-1-4-3-2': 1641,
    'a-3-2-slip-3-4': 1274,
    'a-1-4-3-2-weave-2': 1363,
    'a-1-2-1-2-3-2-3': 995,
    'a-1-2-3-slip-2-4-3': 1251,
    'a-weave-3-2-1-4': 1083,
    'a-1-1-2-3-slip-4-3-2': 1534,
    'a-2-3-4-3-2-1': 929,
    'a-1-2-3-2-slip-weave-4-3': 1503,
  },
  jinwoo: {
    'b-1-2': 329,
    'b-1-1': 345,
    'b-1-1-2': 552,
    'b-1-2-1': 705,
    'b-1-3': 394,
    'b-2-3': 327,
    'b-1-2-3': 550,
    'b-slip-2': 578,
    'b-weave-3': 476,
    'b-1-4': 575,
    'b-1-2-slip': 660,
    'b-1-1-3': 760,
    'i-1-2-3-2': 846,
    'i-1-1-2-3': 858,
    'i-1-2-slip-2-3': 931,
    'i-3-2-1': 610,
    'i-1-2-weave-3': 1049,
    'i-1-4-3-2': 847,
    'i-2-3-2': 618,
    'i-slip-2-3': 720,
    'i-1-2-3-4': 914,
    'i-1-1-2-slip-3': 1037,
    'i-weave-2-3-2': 959,
    'i-1-4-1-2': 867,
    'a-1-2-3-4-3-2': 1251,
    'a-1-1-2-3-4': 1072,
    'a-1-2-slip-3-4-2': 1257,
    'a-1-2-weave-1-4-3-2': 1494,
    'a-3-2-slip-3-4': 1035,
    'a-1-4-3-2-weave-2': 1333,
    'a-1-2-1-2-3-2-3': 1359,
    'a-1-2-3-slip-2-4-3': 1701,
    'a-weave-3-2-1-4': 2003,
    'a-1-1-2-3-slip-4-3-2': 1700,
    'a-2-3-4-3-2-1': 1195,
    'a-1-2-3-2-slip-weave-4-3': 1888,
  },
};

/** 코치별 '10초 남았어요! 마무리!' 길이(ms) */
export const COACH_CLAPPER_VOICE_DURATION_MS: Record<CoachId, number> = {
  gwanjang: 1261,
  sangmyung: 1520,
  wonhyung: 1191,
  jinwoo: 1376,
};

/** 코치별 드릴 전용 큐 13종 실측 길이(ms) */
export const DRILL_CUE_DURATION_MS: Record<CoachId, Record<DrillCueKey, number>> = {
  gwanjang: {
    jab: 229,
    step_forward: 764,
    step_back: 626,
    guard_up: 556,
    slip: 342,
    duck: 471,
    roll: 472,
    body_hook: 482,
    hook_cross: 682,
    burst: 1349,
    recover: 536,
    next_stage: 722,
    ladder_four: 991,
  },
  sangmyung: {
    jab: 165,
    step_forward: 930,
    step_back: 630,
    guard_up: 930,
    slip: 440,
    duck: 460,
    roll: 389,
    body_hook: 700,
    hook_cross: 880,
    burst: 2320,
    recover: 680,
    next_stage: 1030,
    ladder_four: 1310,
  },
  wonhyung: {
    jab: 242,
    step_forward: 557,
    step_back: 540,
    guard_up: 640,
    slip: 548,
    duck: 402,
    roll: 628,
    body_hook: 449,
    hook_cross: 781,
    burst: 1406,
    recover: 662,
    next_stage: 594,
    ladder_four: 863,
  },
  jinwoo: {
    jab: 175,
    step_forward: 542,
    step_back: 489,
    guard_up: 700,
    slip: 399,
    duck: 460,
    roll: 432,
    body_hook: 631,
    hook_cross: 644,
    burst: 1268,
    recover: 557,
    next_stage: 560,
    ladder_four: 876,
  },
};

/**
 * 코치별 암기 드릴 전용 단어 큐 3종 실측 길이(ms)
 * (기존 드릴 큐 13종과 별도 네임스페이스 — PR #13 보이스 팩 200파일은 그대로 둔다)
 */
export const MEMORY_CUE_DURATION_MS: Record<CoachId, Record<MemoryCueKey, number>> = {
  gwanjang: { straight: 250, hook: 190, weave: 590 },
  sangmyung: { straight: 279, hook: 460, weave: 390 },
  wonhyung: { straight: 267, hook: 240, weave: 400 },
  jinwoo: { straight: 332, hook: 270, weave: 490 },
};

function resolveCoachId(coachId?: CoachId | string | null): CoachId {
  return isCoachId(coachId) ? coachId : DEFAULT_VOICE_COACH_ID;
}

/** 지금 로케일에 맞는 코치 보이스 이름 (ko: Charon / en: Puck …) */
export function getCoachVoiceName(coachId?: CoachId | string | null): string {
  const coach = resolveCoachId(coachId);
  return getActiveLocale() === 'en' ? COACH_VOICE_NAMES_EN[coach] : COACH_VOICE_NAMES[coach];
}

/** 지금 로케일에 맞는 코치 보이스 톤 라벨 */
export function getCoachVoiceLabel(coachId?: CoachId | string | null): string {
  const coach = resolveCoachId(coachId);
  return getActiveLocale() === 'en' ? COACH_VOICE_LABELS_EN[coach] : COACH_VOICE_LABELS[coach];
}

/** 실측 녹음 음성이 있는 기본 콤보의 길이(ms). 없으면 undefined (내 콤보). */
export function getComboVoiceDurationMs(
  comboId: string,
  coachId?: CoachId | string | null,
): number | undefined {
  const coach = resolveCoachId(coachId);
  const table = getActiveLocale() === 'en' ? COACH_COMBO_VOICE_DURATION_MS_EN : COACH_COMBO_VOICE_DURATION_MS;
  const pack = table[coach] ?? table[DEFAULT_VOICE_COACH_ID];
  if (!Object.prototype.hasOwnProperty.call(pack, comboId)) {
    if (coach !== DEFAULT_VOICE_COACH_ID) {
      const def = table[DEFAULT_VOICE_COACH_ID];
      return Object.prototype.hasOwnProperty.call(def, comboId) ? def[comboId] : undefined;
    }
    return undefined;
  }
  return pack[comboId];
}

/** 코치별 10초 전 콜아웃 길이(ms) — 클래퍼는 언어 공용이라 한국어 팩 파일을 그대로 쓴다 */
export function getClapperVoiceDurationMs(coachId?: CoachId | string | null): number {
  const coach = resolveCoachId(coachId);
  return COACH_CLAPPER_VOICE_DURATION_MS[coach] ?? CLAPPER_VOICE_DURATION_MS;
}

/** 코치별 드릴 큐 길이(ms) — 없으면 기본(권도건 관장님) 팩에서 찾는다 */
export function getDrillCueDurationMs(
  coachId: CoachId | string | null | undefined,
  cueKey: DrillCueKey | string,
): number | undefined {
  const coach = resolveCoachId(coachId);
  const table = getActiveLocale() === 'en' ? DRILL_CUE_DURATION_MS_EN : DRILL_CUE_DURATION_MS;
  const pack = table[coach] ?? table[DEFAULT_VOICE_COACH_ID];
  if (Object.prototype.hasOwnProperty.call(pack, cueKey)) return (pack as Record<string, number>)[cueKey];
  if (coach !== DEFAULT_VOICE_COACH_ID) {
    const def = table[DEFAULT_VOICE_COACH_ID] as Record<string, number>;
    return Object.prototype.hasOwnProperty.call(def, cueKey) ? def[cueKey] : undefined;
  }
  return undefined;
}

/** 코치별 암기 드릴 단어 큐 길이(ms) — 없으면 기본(권도건 관장님) 팩에서 찾는다 */
export function getMemoryCueDurationMs(
  coachId: CoachId | string | null | undefined,
  cueKey: MemoryCueKey | string,
): number | undefined {
  const coach = resolveCoachId(coachId);
  const table = getActiveLocale() === 'en' ? MEMORY_CUE_DURATION_MS_EN : MEMORY_CUE_DURATION_MS;
  const pack = table[coach] ?? table[DEFAULT_VOICE_COACH_ID];
  if (Object.prototype.hasOwnProperty.call(pack, cueKey)) return (pack as Record<string, number>)[cueKey];
  if (coach !== DEFAULT_VOICE_COACH_ID) {
    const def = table[DEFAULT_VOICE_COACH_ID] as Record<string, number>;
    return Object.prototype.hasOwnProperty.call(def, cueKey) ? def[cueKey] : undefined;
  }
  return undefined;
}
