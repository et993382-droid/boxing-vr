/**
 * English voice pack asset mapping (Metro static require) — mirrors assets/voices/ layout under assets/voices_en/.
 *
 * - gwanjang (Coach Doyeon Kwon, Puck)   : assets/voices_en/{combos,drills,memory}/*.mp3
 * - sangmyung (Coach Yuchan Nam, Aoede) · wonhyung (Coach Taeo Cha, Charon)
 *   · jinwoo (Coach Jaeha Ryu, Achird)  : assets/voices_en/packs/<coach>/...
 * - The 10-second clapper callout is language-neutral and reuses the existing Korean pack files (not regenerated).
 * - resolveCoachCueAudioEn(cueKey) resolves within the English packs; the locale-aware resolver
 *   (voiceCueResolver.resolveLocalizedCoachCueFromPacks) falls back to the Korean pack if an English clip is missing.
 */

import { COACH_IDS, DEFAULT_COACH_ID, isCoachId } from '../core/coaches';
import type { CoachId } from '../core/types';
import type { VoicePack } from './voiceAssets';
import { COACH_VOICE_LABELS_EN, COACH_VOICE_NAMES_EN } from './voiceDurationsEn';
import {
  resolveCoachCueFromPacks,
  type ResolvedCoachCueAudio,
} from './voiceCueResolver';


const GWANJANG_COMBO_ASSETS_EN: Record<string, number> = {
  'b-1-2': require('../../assets/voices_en/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices_en/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices_en/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices_en/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices_en/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices_en/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices_en/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices_en/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices_en/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices_en/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices_en/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices_en/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices_en/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices_en/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices_en/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices_en/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices_en/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices_en/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices_en/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices_en/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices_en/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices_en/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices_en/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices_en/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices_en/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices_en/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices_en/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices_en/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices_en/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices_en/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices_en/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices_en/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices_en/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices_en/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices_en/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices_en/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

const GWANJANG_DRILL_ASSETS_EN: Record<string, number> = {
  jab: require('../../assets/voices_en/drills/jab.mp3'),
  step_forward: require('../../assets/voices_en/drills/step_forward.mp3'),
  step_back: require('../../assets/voices_en/drills/step_back.mp3'),
  guard_up: require('../../assets/voices_en/drills/guard_up.mp3'),
  slip: require('../../assets/voices_en/drills/slip.mp3'),
  duck: require('../../assets/voices_en/drills/duck.mp3'),
  roll: require('../../assets/voices_en/drills/roll.mp3'),
  body_hook: require('../../assets/voices_en/drills/body_hook.mp3'),
  hook_cross: require('../../assets/voices_en/drills/hook_cross.mp3'),
  burst: require('../../assets/voices_en/drills/burst.mp3'),
  recover: require('../../assets/voices_en/drills/recover.mp3'),
  next_stage: require('../../assets/voices_en/drills/next_stage.mp3'),
  ladder_four: require('../../assets/voices_en/drills/ladder_four.mp3'),
};

const GWANJANG_MEMORY_ASSETS_EN: Record<string, number> = {
  straight: require('../../assets/voices_en/memory/straight.mp3'),
  hook: require('../../assets/voices_en/memory/hook.mp3'),
  weave: require('../../assets/voices_en/memory/weave.mp3'),
};

const SANGMYUNG_COMBO_ASSETS_EN: Record<string, number> = {
  'b-1-2': require('../../assets/voices_en/packs/sangmyung/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices_en/packs/sangmyung/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices_en/packs/sangmyung/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices_en/packs/sangmyung/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices_en/packs/sangmyung/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices_en/packs/sangmyung/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices_en/packs/sangmyung/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices_en/packs/sangmyung/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices_en/packs/sangmyung/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices_en/packs/sangmyung/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices_en/packs/sangmyung/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices_en/packs/sangmyung/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices_en/packs/sangmyung/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices_en/packs/sangmyung/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices_en/packs/sangmyung/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices_en/packs/sangmyung/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices_en/packs/sangmyung/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices_en/packs/sangmyung/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices_en/packs/sangmyung/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices_en/packs/sangmyung/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices_en/packs/sangmyung/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices_en/packs/sangmyung/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices_en/packs/sangmyung/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices_en/packs/sangmyung/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices_en/packs/sangmyung/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices_en/packs/sangmyung/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices_en/packs/sangmyung/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices_en/packs/sangmyung/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices_en/packs/sangmyung/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices_en/packs/sangmyung/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices_en/packs/sangmyung/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices_en/packs/sangmyung/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices_en/packs/sangmyung/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices_en/packs/sangmyung/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices_en/packs/sangmyung/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices_en/packs/sangmyung/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

const SANGMYUNG_DRILL_ASSETS_EN: Record<string, number> = {
  jab: require('../../assets/voices_en/packs/sangmyung/drills/jab.mp3'),
  step_forward: require('../../assets/voices_en/packs/sangmyung/drills/step_forward.mp3'),
  step_back: require('../../assets/voices_en/packs/sangmyung/drills/step_back.mp3'),
  guard_up: require('../../assets/voices_en/packs/sangmyung/drills/guard_up.mp3'),
  slip: require('../../assets/voices_en/packs/sangmyung/drills/slip.mp3'),
  duck: require('../../assets/voices_en/packs/sangmyung/drills/duck.mp3'),
  roll: require('../../assets/voices_en/packs/sangmyung/drills/roll.mp3'),
  body_hook: require('../../assets/voices_en/packs/sangmyung/drills/body_hook.mp3'),
  hook_cross: require('../../assets/voices_en/packs/sangmyung/drills/hook_cross.mp3'),
  burst: require('../../assets/voices_en/packs/sangmyung/drills/burst.mp3'),
  recover: require('../../assets/voices_en/packs/sangmyung/drills/recover.mp3'),
  next_stage: require('../../assets/voices_en/packs/sangmyung/drills/next_stage.mp3'),
  ladder_four: require('../../assets/voices_en/packs/sangmyung/drills/ladder_four.mp3'),
};

const SANGMYUNG_MEMORY_ASSETS_EN: Record<string, number> = {
  straight: require('../../assets/voices_en/packs/sangmyung/memory/straight.mp3'),
  hook: require('../../assets/voices_en/packs/sangmyung/memory/hook.mp3'),
  weave: require('../../assets/voices_en/packs/sangmyung/memory/weave.mp3'),
};

const WONHYUNG_COMBO_ASSETS_EN: Record<string, number> = {
  'b-1-2': require('../../assets/voices_en/packs/wonhyung/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices_en/packs/wonhyung/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices_en/packs/wonhyung/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices_en/packs/wonhyung/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices_en/packs/wonhyung/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices_en/packs/wonhyung/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices_en/packs/wonhyung/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices_en/packs/wonhyung/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices_en/packs/wonhyung/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices_en/packs/wonhyung/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices_en/packs/wonhyung/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices_en/packs/wonhyung/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices_en/packs/wonhyung/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices_en/packs/wonhyung/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices_en/packs/wonhyung/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices_en/packs/wonhyung/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices_en/packs/wonhyung/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices_en/packs/wonhyung/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices_en/packs/wonhyung/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices_en/packs/wonhyung/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices_en/packs/wonhyung/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices_en/packs/wonhyung/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices_en/packs/wonhyung/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices_en/packs/wonhyung/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices_en/packs/wonhyung/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices_en/packs/wonhyung/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices_en/packs/wonhyung/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices_en/packs/wonhyung/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices_en/packs/wonhyung/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices_en/packs/wonhyung/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices_en/packs/wonhyung/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices_en/packs/wonhyung/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices_en/packs/wonhyung/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices_en/packs/wonhyung/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices_en/packs/wonhyung/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices_en/packs/wonhyung/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

const WONHYUNG_DRILL_ASSETS_EN: Record<string, number> = {
  jab: require('../../assets/voices_en/packs/wonhyung/drills/jab.mp3'),
  step_forward: require('../../assets/voices_en/packs/wonhyung/drills/step_forward.mp3'),
  step_back: require('../../assets/voices_en/packs/wonhyung/drills/step_back.mp3'),
  guard_up: require('../../assets/voices_en/packs/wonhyung/drills/guard_up.mp3'),
  slip: require('../../assets/voices_en/packs/wonhyung/drills/slip.mp3'),
  duck: require('../../assets/voices_en/packs/wonhyung/drills/duck.mp3'),
  roll: require('../../assets/voices_en/packs/wonhyung/drills/roll.mp3'),
  body_hook: require('../../assets/voices_en/packs/wonhyung/drills/body_hook.mp3'),
  hook_cross: require('../../assets/voices_en/packs/wonhyung/drills/hook_cross.mp3'),
  burst: require('../../assets/voices_en/packs/wonhyung/drills/burst.mp3'),
  recover: require('../../assets/voices_en/packs/wonhyung/drills/recover.mp3'),
  next_stage: require('../../assets/voices_en/packs/wonhyung/drills/next_stage.mp3'),
  ladder_four: require('../../assets/voices_en/packs/wonhyung/drills/ladder_four.mp3'),
};

const WONHYUNG_MEMORY_ASSETS_EN: Record<string, number> = {
  straight: require('../../assets/voices_en/packs/wonhyung/memory/straight.mp3'),
  hook: require('../../assets/voices_en/packs/wonhyung/memory/hook.mp3'),
  weave: require('../../assets/voices_en/packs/wonhyung/memory/weave.mp3'),
};

const JINWOO_COMBO_ASSETS_EN: Record<string, number> = {
  'b-1-2': require('../../assets/voices_en/packs/jinwoo/combos/b-1-2.mp3'),
  'b-1-1': require('../../assets/voices_en/packs/jinwoo/combos/b-1-1.mp3'),
  'b-1-1-2': require('../../assets/voices_en/packs/jinwoo/combos/b-1-1-2.mp3'),
  'b-1-2-1': require('../../assets/voices_en/packs/jinwoo/combos/b-1-2-1.mp3'),
  'b-1-3': require('../../assets/voices_en/packs/jinwoo/combos/b-1-3.mp3'),
  'b-2-3': require('../../assets/voices_en/packs/jinwoo/combos/b-2-3.mp3'),
  'b-1-2-3': require('../../assets/voices_en/packs/jinwoo/combos/b-1-2-3.mp3'),
  'b-slip-2': require('../../assets/voices_en/packs/jinwoo/combos/b-slip-2.mp3'),
  'b-weave-3': require('../../assets/voices_en/packs/jinwoo/combos/b-weave-3.mp3'),
  'b-1-4': require('../../assets/voices_en/packs/jinwoo/combos/b-1-4.mp3'),
  'b-1-2-slip': require('../../assets/voices_en/packs/jinwoo/combos/b-1-2-slip.mp3'),
  'b-1-1-3': require('../../assets/voices_en/packs/jinwoo/combos/b-1-1-3.mp3'),
  'i-1-2-3-2': require('../../assets/voices_en/packs/jinwoo/combos/i-1-2-3-2.mp3'),
  'i-1-1-2-3': require('../../assets/voices_en/packs/jinwoo/combos/i-1-1-2-3.mp3'),
  'i-1-2-slip-2-3': require('../../assets/voices_en/packs/jinwoo/combos/i-1-2-slip-2-3.mp3'),
  'i-3-2-1': require('../../assets/voices_en/packs/jinwoo/combos/i-3-2-1.mp3'),
  'i-1-2-weave-3': require('../../assets/voices_en/packs/jinwoo/combos/i-1-2-weave-3.mp3'),
  'i-1-4-3-2': require('../../assets/voices_en/packs/jinwoo/combos/i-1-4-3-2.mp3'),
  'i-2-3-2': require('../../assets/voices_en/packs/jinwoo/combos/i-2-3-2.mp3'),
  'i-slip-2-3': require('../../assets/voices_en/packs/jinwoo/combos/i-slip-2-3.mp3'),
  'i-1-2-3-4': require('../../assets/voices_en/packs/jinwoo/combos/i-1-2-3-4.mp3'),
  'i-1-1-2-slip-3': require('../../assets/voices_en/packs/jinwoo/combos/i-1-1-2-slip-3.mp3'),
  'i-weave-2-3-2': require('../../assets/voices_en/packs/jinwoo/combos/i-weave-2-3-2.mp3'),
  'i-1-4-1-2': require('../../assets/voices_en/packs/jinwoo/combos/i-1-4-1-2.mp3'),
  'a-1-2-3-4-3-2': require('../../assets/voices_en/packs/jinwoo/combos/a-1-2-3-4-3-2.mp3'),
  'a-1-1-2-3-4': require('../../assets/voices_en/packs/jinwoo/combos/a-1-1-2-3-4.mp3'),
  'a-1-2-slip-3-4-2': require('../../assets/voices_en/packs/jinwoo/combos/a-1-2-slip-3-4-2.mp3'),
  'a-1-2-weave-1-4-3-2': require('../../assets/voices_en/packs/jinwoo/combos/a-1-2-weave-1-4-3-2.mp3'),
  'a-3-2-slip-3-4': require('../../assets/voices_en/packs/jinwoo/combos/a-3-2-slip-3-4.mp3'),
  'a-1-4-3-2-weave-2': require('../../assets/voices_en/packs/jinwoo/combos/a-1-4-3-2-weave-2.mp3'),
  'a-1-2-1-2-3-2-3': require('../../assets/voices_en/packs/jinwoo/combos/a-1-2-1-2-3-2-3.mp3'),
  'a-1-2-3-slip-2-4-3': require('../../assets/voices_en/packs/jinwoo/combos/a-1-2-3-slip-2-4-3.mp3'),
  'a-weave-3-2-1-4': require('../../assets/voices_en/packs/jinwoo/combos/a-weave-3-2-1-4.mp3'),
  'a-1-1-2-3-slip-4-3-2': require('../../assets/voices_en/packs/jinwoo/combos/a-1-1-2-3-slip-4-3-2.mp3'),
  'a-2-3-4-3-2-1': require('../../assets/voices_en/packs/jinwoo/combos/a-2-3-4-3-2-1.mp3'),
  'a-1-2-3-2-slip-weave-4-3': require('../../assets/voices_en/packs/jinwoo/combos/a-1-2-3-2-slip-weave-4-3.mp3'),
};

const JINWOO_DRILL_ASSETS_EN: Record<string, number> = {
  jab: require('../../assets/voices_en/packs/jinwoo/drills/jab.mp3'),
  step_forward: require('../../assets/voices_en/packs/jinwoo/drills/step_forward.mp3'),
  step_back: require('../../assets/voices_en/packs/jinwoo/drills/step_back.mp3'),
  guard_up: require('../../assets/voices_en/packs/jinwoo/drills/guard_up.mp3'),
  slip: require('../../assets/voices_en/packs/jinwoo/drills/slip.mp3'),
  duck: require('../../assets/voices_en/packs/jinwoo/drills/duck.mp3'),
  roll: require('../../assets/voices_en/packs/jinwoo/drills/roll.mp3'),
  body_hook: require('../../assets/voices_en/packs/jinwoo/drills/body_hook.mp3'),
  hook_cross: require('../../assets/voices_en/packs/jinwoo/drills/hook_cross.mp3'),
  burst: require('../../assets/voices_en/packs/jinwoo/drills/burst.mp3'),
  recover: require('../../assets/voices_en/packs/jinwoo/drills/recover.mp3'),
  next_stage: require('../../assets/voices_en/packs/jinwoo/drills/next_stage.mp3'),
  ladder_four: require('../../assets/voices_en/packs/jinwoo/drills/ladder_four.mp3'),
};

const JINWOO_MEMORY_ASSETS_EN: Record<string, number> = {
  straight: require('../../assets/voices_en/packs/jinwoo/memory/straight.mp3'),
  hook: require('../../assets/voices_en/packs/jinwoo/memory/hook.mp3'),
  weave: require('../../assets/voices_en/packs/jinwoo/memory/weave.mp3'),
};

export const VOICE_PACKS_EN: Record<CoachId, VoicePack> = {
  gwanjang: {
    coachId: 'gwanjang',
    voiceName: COACH_VOICE_NAMES_EN.gwanjang,
    voiceLabel: COACH_VOICE_LABELS_EN.gwanjang,
    combos: GWANJANG_COMBO_ASSETS_EN,
    clapper: require('../../assets/voices/clapper_10s.mp3'),
    drillCues: GWANJANG_DRILL_ASSETS_EN,
    memoryCues: GWANJANG_MEMORY_ASSETS_EN,
  },
  sangmyung: {
    coachId: 'sangmyung',
    voiceName: COACH_VOICE_NAMES_EN.sangmyung,
    voiceLabel: COACH_VOICE_LABELS_EN.sangmyung,
    combos: SANGMYUNG_COMBO_ASSETS_EN,
    clapper: require('../../assets/voices/packs/sangmyung/clapper_10s.mp3'),
    drillCues: SANGMYUNG_DRILL_ASSETS_EN,
    memoryCues: SANGMYUNG_MEMORY_ASSETS_EN,
  },
  wonhyung: {
    coachId: 'wonhyung',
    voiceName: COACH_VOICE_NAMES_EN.wonhyung,
    voiceLabel: COACH_VOICE_LABELS_EN.wonhyung,
    combos: WONHYUNG_COMBO_ASSETS_EN,
    clapper: require('../../assets/voices/packs/wonhyung/clapper_10s.mp3'),
    drillCues: WONHYUNG_DRILL_ASSETS_EN,
    memoryCues: WONHYUNG_MEMORY_ASSETS_EN,
  },
  jinwoo: {
    coachId: 'jinwoo',
    voiceName: COACH_VOICE_NAMES_EN.jinwoo,
    voiceLabel: COACH_VOICE_LABELS_EN.jinwoo,
    combos: JINWOO_COMBO_ASSETS_EN,
    clapper: require('../../assets/voices/packs/jinwoo/clapper_10s.mp3'),
    drillCues: JINWOO_DRILL_ASSETS_EN,
    memoryCues: JINWOO_MEMORY_ASSETS_EN,
  },
};

export const voicePackByCoachEn: Record<CoachId, VoicePack> = VOICE_PACKS_EN;
export const VOICE_PACK_LIST_EN: VoicePack[] = COACH_IDS.map((id) => VOICE_PACKS_EN[id]);

/** English pack lookup only (falls back to the English default coach pack if the requested coach pack lacks a cue). */
export function resolveCoachCueAudioEn(
  coachId: CoachId | string | null | undefined,
  cueKey: string | null | undefined,
): ResolvedCoachCueAudio<number> | null {
  return resolveCoachCueFromPacks(VOICE_PACKS_EN, coachId, cueKey);
}

export function getCoachVoicePackEn(coachId: CoachId | string | null | undefined): VoicePack {
  const id = isCoachId(coachId) ? coachId : DEFAULT_COACH_ID;
  return VOICE_PACKS_EN[id];
}
