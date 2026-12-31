/**
 * 오프라인 코치 음성 에셋 매핑 — 4인 코치별 보이스 팩 (24kHz mono 64kbps MP3).
 *
 * - voicePackByCoach[coachId] : 그 코치의 콤보 36 + 10초 콜아웃 + 드릴 큐 13종 에셋 모음
 *   · gwanjang(권도건 관장님, Charon)  : 기존 assets/voices/combos/*.mp3 · clapper_10s.mp3 (기존 37종 그대로)
 *                                  + assets/voices/drills/*.mp3 (드릴 큐 13종 추가)
 *   · sangmyung(남유찬, Sadachbia) · wonhyung(차태오, ko-kr-storyteller-1)
 *     · jinwoo(류재하, ko-kr-podcaster-9) : assets/voices/packs/<coach>/ 아래 전체 팩
 * - resolveCoachCueAudio(coachId, cueKey) : 코치 팩에서 큐 에셋을 찾는다.
 *   cueKey 형식: 'combo:<comboId>' · 'clapper_10s' · 'drill:<cueKey>' (맨몸 id 도 허용)
 *   해당 코치 팩에 없으면 기본(권도건 관장님 · Charon) 팩으로 안전하게 폴백한다 (fallback: true).
 * - 큐 해석 로직은 voiceCueResolver.ts (순수 모듈), 실측 길이는 voiceDurations.ts.
 */

import { COACH_IDS, DEFAULT_COACH_ID, isCoachId } from '../core/coaches';
import type { CoachId } from '../core/types';
import { getActiveLocale } from '../i18n';
import { COACH_VOICE_LABELS, COACH_VOICE_NAMES } from './voiceDurations';
import { VOICE_PACKS_EN } from './voiceAssetsEn';
import {
  parseVoiceCueKey,
  resolveCoachCueFromPacks,
  resolveLocalizedCoachCueFromPacks,
  type ParsedVoiceCueKey,
  type ResolvedCoachCueAudio,
  type VoiceCueKind,
  type VoicePackBase,
} from './voiceCueResolver';

export type { ParsedVoiceCueKey, ResolvedCoachCueAudio, VoiceCueKind };
export { parseVoiceCueKey };

const GWANJANG_COMBO_ASSETS: Record<string, number> = {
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

const GWANJANG_DRILL_ASSETS: Record<string, number> = {
  'jab': require('../../assets/voices/drills/jab.mp3'),
  'step_forward': require('../../assets/voices/drills/step_forward.mp3'),
  'step_back': require('../../assets/voices/drills/step_back.mp3'),
  'guard_up': require('../../assets/voices/drills/guard_up.mp3'),
  'slip': require('../../assets/voices/drills/slip.mp3'),
  'duck': require('../../assets/voices/drills/duck.mp3'),
  'roll': require('../../assets/voices/drills/roll.mp3'),
  'body_hook': require('../../assets/voices/drills/body_hook.mp3'),
  'hook_cross': require('../../assets/voices/drills/hook_cross.mp3'),
  'burst': require('../../assets/voices/drills/burst.mp3'),
  'recover': require('../../assets/voices/drills/recover.mp3'),
  'next_stage': require('../../assets/voices/drills/next_stage.mp3'),
  'ladder_four': require('../../assets/voices/drills/ladder_four.mp3'),
};

const GWANJANG_CLAPPER_ASSET: number = require('../../assets/voices/clapper_10s.mp3');

// 암기 드릴 전용 단어 큐 3종 (기존 드릴 큐 13종·200파일과 별도 네임스페이스)
const GWANJANG_MEMORY_ASSETS: Record<string, number> = {
  straight: require('../../assets/voices/memory/straight.mp3'),
  hook: require('../../assets/voices/memory/hook.mp3'),
  weave: require('../../assets/voices/memory/weave.mp3'),
};

const SANGMYUNG_COMBO_ASSETS: Record<string, number> = {
  'b-1-2': require('../../assets/voices/packs/sangmyung/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices/packs/sangmyung/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices/packs/sangmyung/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices/packs/sangmyung/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices/packs/sangmyung/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices/packs/sangmyung/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices/packs/sangmyung/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices/packs/sangmyung/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices/packs/sangmyung/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices/packs/sangmyung/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices/packs/sangmyung/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices/packs/sangmyung/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices/packs/sangmyung/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices/packs/sangmyung/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices/packs/sangmyung/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices/packs/sangmyung/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices/packs/sangmyung/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices/packs/sangmyung/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices/packs/sangmyung/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices/packs/sangmyung/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices/packs/sangmyung/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices/packs/sangmyung/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices/packs/sangmyung/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices/packs/sangmyung/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices/packs/sangmyung/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices/packs/sangmyung/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices/packs/sangmyung/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices/packs/sangmyung/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices/packs/sangmyung/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices/packs/sangmyung/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices/packs/sangmyung/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices/packs/sangmyung/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices/packs/sangmyung/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices/packs/sangmyung/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices/packs/sangmyung/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices/packs/sangmyung/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

const SANGMYUNG_DRILL_ASSETS: Record<string, number> = {
  'jab': require('../../assets/voices/packs/sangmyung/drills/jab.mp3'),
  'step_forward': require('../../assets/voices/packs/sangmyung/drills/step_forward.mp3'),
  'step_back': require('../../assets/voices/packs/sangmyung/drills/step_back.mp3'),
  'guard_up': require('../../assets/voices/packs/sangmyung/drills/guard_up.mp3'),
  'slip': require('../../assets/voices/packs/sangmyung/drills/slip.mp3'),
  'duck': require('../../assets/voices/packs/sangmyung/drills/duck.mp3'),
  'roll': require('../../assets/voices/packs/sangmyung/drills/roll.mp3'),
  'body_hook': require('../../assets/voices/packs/sangmyung/drills/body_hook.mp3'),
  'hook_cross': require('../../assets/voices/packs/sangmyung/drills/hook_cross.mp3'),
  'burst': require('../../assets/voices/packs/sangmyung/drills/burst.mp3'),
  'recover': require('../../assets/voices/packs/sangmyung/drills/recover.mp3'),
  'next_stage': require('../../assets/voices/packs/sangmyung/drills/next_stage.mp3'),
  'ladder_four': require('../../assets/voices/packs/sangmyung/drills/ladder_four.mp3'),
};

const SANGMYUNG_CLAPPER_ASSET: number = require('../../assets/voices/packs/sangmyung/clapper_10s.mp3');

const SANGMYUNG_MEMORY_ASSETS: Record<string, number> = {
  straight: require('../../assets/voices/packs/sangmyung/memory/straight.mp3'),
  hook: require('../../assets/voices/packs/sangmyung/memory/hook.mp3'),
  weave: require('../../assets/voices/packs/sangmyung/memory/weave.mp3'),
};

const WONHYUNG_COMBO_ASSETS: Record<string, number> = {
  'b-1-2': require('../../assets/voices/packs/wonhyung/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices/packs/wonhyung/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices/packs/wonhyung/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices/packs/wonhyung/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices/packs/wonhyung/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices/packs/wonhyung/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices/packs/wonhyung/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices/packs/wonhyung/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices/packs/wonhyung/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices/packs/wonhyung/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices/packs/wonhyung/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices/packs/wonhyung/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices/packs/wonhyung/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices/packs/wonhyung/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices/packs/wonhyung/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices/packs/wonhyung/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices/packs/wonhyung/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices/packs/wonhyung/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices/packs/wonhyung/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices/packs/wonhyung/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices/packs/wonhyung/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices/packs/wonhyung/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices/packs/wonhyung/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices/packs/wonhyung/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices/packs/wonhyung/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices/packs/wonhyung/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices/packs/wonhyung/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices/packs/wonhyung/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices/packs/wonhyung/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices/packs/wonhyung/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices/packs/wonhyung/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices/packs/wonhyung/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices/packs/wonhyung/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices/packs/wonhyung/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices/packs/wonhyung/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices/packs/wonhyung/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

const WONHYUNG_DRILL_ASSETS: Record<string, number> = {
  'jab': require('../../assets/voices/packs/wonhyung/drills/jab.mp3'),
  'step_forward': require('../../assets/voices/packs/wonhyung/drills/step_forward.mp3'),
  'step_back': require('../../assets/voices/packs/wonhyung/drills/step_back.mp3'),
  'guard_up': require('../../assets/voices/packs/wonhyung/drills/guard_up.mp3'),
  'slip': require('../../assets/voices/packs/wonhyung/drills/slip.mp3'),
  'duck': require('../../assets/voices/packs/wonhyung/drills/duck.mp3'),
  'roll': require('../../assets/voices/packs/wonhyung/drills/roll.mp3'),
  'body_hook': require('../../assets/voices/packs/wonhyung/drills/body_hook.mp3'),
  'hook_cross': require('../../assets/voices/packs/wonhyung/drills/hook_cross.mp3'),
  'burst': require('../../assets/voices/packs/wonhyung/drills/burst.mp3'),
  'recover': require('../../assets/voices/packs/wonhyung/drills/recover.mp3'),
  'next_stage': require('../../assets/voices/packs/wonhyung/drills/next_stage.mp3'),
  'ladder_four': require('../../assets/voices/packs/wonhyung/drills/ladder_four.mp3'),
};

const WONHYUNG_CLAPPER_ASSET: number = require('../../assets/voices/packs/wonhyung/clapper_10s.mp3');

const WONHYUNG_MEMORY_ASSETS: Record<string, number> = {
  straight: require('../../assets/voices/packs/wonhyung/memory/straight.mp3'),
  hook: require('../../assets/voices/packs/wonhyung/memory/hook.mp3'),
  weave: require('../../assets/voices/packs/wonhyung/memory/weave.mp3'),
};

const JINWOO_COMBO_ASSETS: Record<string, number> = {
  'b-1-2': require('../../assets/voices/packs/jinwoo/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices/packs/jinwoo/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices/packs/jinwoo/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices/packs/jinwoo/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices/packs/jinwoo/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices/packs/jinwoo/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices/packs/jinwoo/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices/packs/jinwoo/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices/packs/jinwoo/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices/packs/jinwoo/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices/packs/jinwoo/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices/packs/jinwoo/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices/packs/jinwoo/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices/packs/jinwoo/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices/packs/jinwoo/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices/packs/jinwoo/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices/packs/jinwoo/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices/packs/jinwoo/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices/packs/jinwoo/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices/packs/jinwoo/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices/packs/jinwoo/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices/packs/jinwoo/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices/packs/jinwoo/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices/packs/jinwoo/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices/packs/jinwoo/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices/packs/jinwoo/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices/packs/jinwoo/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices/packs/jinwoo/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices/packs/jinwoo/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices/packs/jinwoo/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices/packs/jinwoo/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices/packs/jinwoo/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices/packs/jinwoo/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices/packs/jinwoo/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices/packs/jinwoo/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices/packs/jinwoo/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

const JINWOO_DRILL_ASSETS: Record<string, number> = {
  'jab': require('../../assets/voices/packs/jinwoo/drills/jab.mp3'),
  'step_forward': require('../../assets/voices/packs/jinwoo/drills/step_forward.mp3'),
  'step_back': require('../../assets/voices/packs/jinwoo/drills/step_back.mp3'),
  'guard_up': require('../../assets/voices/packs/jinwoo/drills/guard_up.mp3'),
  'slip': require('../../assets/voices/packs/jinwoo/drills/slip.mp3'),
  'duck': require('../../assets/voices/packs/jinwoo/drills/duck.mp3'),
  'roll': require('../../assets/voices/packs/jinwoo/drills/roll.mp3'),
  'body_hook': require('../../assets/voices/packs/jinwoo/drills/body_hook.mp3'),
  'hook_cross': require('../../assets/voices/packs/jinwoo/drills/hook_cross.mp3'),
  'burst': require('../../assets/voices/packs/jinwoo/drills/burst.mp3'),
  'recover': require('../../assets/voices/packs/jinwoo/drills/recover.mp3'),
  'next_stage': require('../../assets/voices/packs/jinwoo/drills/next_stage.mp3'),
  'ladder_four': require('../../assets/voices/packs/jinwoo/drills/ladder_four.mp3'),
};

const JINWOO_CLAPPER_ASSET: number = require('../../assets/voices/packs/jinwoo/clapper_10s.mp3');

const JINWOO_MEMORY_ASSETS: Record<string, number> = {
  straight: require('../../assets/voices/packs/jinwoo/memory/straight.mp3'),
  hook: require('../../assets/voices/packs/jinwoo/memory/hook.mp3'),
  weave: require('../../assets/voices/packs/jinwoo/memory/weave.mp3'),
};

export type VoicePack = VoicePackBase<number>;

export const VOICE_PACKS: Record<CoachId, VoicePack> = {
  gwanjang: {
    coachId: 'gwanjang',
    voiceName: COACH_VOICE_NAMES.gwanjang,
    voiceLabel: COACH_VOICE_LABELS.gwanjang,
    combos: GWANJANG_COMBO_ASSETS,
    clapper: GWANJANG_CLAPPER_ASSET,
    drillCues: GWANJANG_DRILL_ASSETS,
    memoryCues: GWANJANG_MEMORY_ASSETS,
  },
  sangmyung: {
    coachId: 'sangmyung',
    voiceName: COACH_VOICE_NAMES.sangmyung,
    voiceLabel: COACH_VOICE_LABELS.sangmyung,
    combos: SANGMYUNG_COMBO_ASSETS,
    clapper: SANGMYUNG_CLAPPER_ASSET,
    drillCues: SANGMYUNG_DRILL_ASSETS,
    memoryCues: SANGMYUNG_MEMORY_ASSETS,
  },
  wonhyung: {
    coachId: 'wonhyung',
    voiceName: COACH_VOICE_NAMES.wonhyung,
    voiceLabel: COACH_VOICE_LABELS.wonhyung,
    combos: WONHYUNG_COMBO_ASSETS,
    clapper: WONHYUNG_CLAPPER_ASSET,
    drillCues: WONHYUNG_DRILL_ASSETS,
    memoryCues: WONHYUNG_MEMORY_ASSETS,
  },
  jinwoo: {
    coachId: 'jinwoo',
    voiceName: COACH_VOICE_NAMES.jinwoo,
    voiceLabel: COACH_VOICE_LABELS.jinwoo,
    combos: JINWOO_COMBO_ASSETS,
    clapper: JINWOO_CLAPPER_ASSET,
    drillCues: JINWOO_DRILL_ASSETS,
    memoryCues: JINWOO_MEMORY_ASSETS,
  },
};

/** 확장용 별칭 — 코치 id → 보이스 팩 */
export const voicePackByCoach: Record<CoachId, VoicePack> = VOICE_PACKS;

export const VOICE_PACK_LIST: VoicePack[] = COACH_IDS.map((id) => VOICE_PACKS[id]);

// ---- 기존 호출부 호환 (기본 보이스 = 권도건 관장님 · Charon) -------------------------
export const COMBO_VOICE_ASSETS: Record<string, number> = GWANJANG_COMBO_ASSETS;
export const CLAPPER_VOICE_ASSET: number = GWANJANG_CLAPPER_ASSET;
export const COMBO_VOICE_IDS: string[] = Object.keys(COMBO_VOICE_ASSETS);

export function getComboVoiceAsset(comboId: string): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(COMBO_VOICE_ASSETS, comboId)) return undefined;
  return COMBO_VOICE_ASSETS[comboId];
}

export function hasComboVoice(comboId: string): boolean {
  return getComboVoiceAsset(comboId) !== undefined;
}

// ---- 코치별 조회 -----------------------------------------------------------
export function getCoachVoicePack(coachId: CoachId | string | null | undefined): VoicePack {
  const id = isCoachId(coachId) ? coachId : DEFAULT_COACH_ID;
  return VOICE_PACKS[id];
}

export function getCoachComboVoiceAsset(
  coachId: CoachId | string | null | undefined,
  comboId: string,
): number | undefined {
  const pack = getCoachVoicePack(coachId);
  return Object.prototype.hasOwnProperty.call(pack.combos, comboId) ? pack.combos[comboId] : undefined;
}

export function getCoachClapperVoiceAsset(coachId: CoachId | string | null | undefined): number {
  return getCoachVoicePack(coachId).clapper;
}

export function getCoachDrillCueAsset(
  coachId: CoachId | string | null | undefined,
  cueKey: string,
): number | undefined {
  const pack = getCoachVoicePack(coachId);
  return Object.prototype.hasOwnProperty.call(pack.drillCues, cueKey) ? pack.drillCues[cueKey] : undefined;
}

/**
 * coachId 코치의 보이스 팩에서 cueKey 에 해당하는 에셋을 찾는다.
 * - 현재 로케일이 'en' 이면 assets/voices_en/ 영어 팩에서 먼저 찾는다.
 *   · 영어 팩에 해당 클립이 없으면 (clean fallback) 한국어 팩으로 폴백한다.
 * - 'ko' 는 기존과 100% 동일하게 한국어 팩만 쓴다.
 * - 해당 코치 팩에 없거나 coachId 가 잘못됐으면 기본(권도건 관장님 · Charon) 팩으로 폴백한다.
 * - 큐 자체가 없으면 null.
 */
export function resolveCoachCueAudio(
  coachId: CoachId | string | null | undefined,
  cueKey: string | null | undefined,
): ResolvedCoachCueAudio<number> | null {
  if (getActiveLocale() === 'en') {
    return resolveLocalizedCoachCueFromPacks(VOICE_PACKS, VOICE_PACKS_EN, 'en', coachId, cueKey);
  }
  return resolveCoachCueFromPacks(VOICE_PACKS, coachId, cueKey);
}
