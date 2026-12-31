/**
 * 코치별 보이스 팩 큐 해석기 (순수 모듈, RN·에셋 require 의존 없음).
 *
 * `voiceAssets.ts` 가 실제 MP3 에셋(require)을 채운 팩을 넘기고,
 * 테스트에서는 같은 구조의 경로 문자열 팩을 넘겨 로직을 검증한다.
 *
 * cueKey 형식
 *   - 'combo:<comboId>'  예) 'combo:b-1-2'
 *   - 'drill:<cueKey>'   예) 'drill:slip'
 *   - 'memory:<cueKey>'  예) 'memory:straight' (암기 드릴 전용 단어 큐 3종 — PR #13 큐 13종과 별도)
 *   - 'clapper_10s' (또는 'clapper')
 *   - 접두사 없는 맨몸 키는 콤보 id → 드릴 큐 키 → 암기 단어 큐 키 순으로 해석한다.
 *
 * 해당 코치 팩에 큐가 없거나 coachId 가 잘못됐으면 기본(권도건 관장님 · Charon) 팩으로 안전하게 폴백한다.
 */

import { DEFAULT_COACH_ID, isCoachId } from '../core/coaches';
import type { CoachId } from '../core/types';

export type VoiceCueKind = 'combo' | 'clapper' | 'drill' | 'memory';

export interface ParsedVoiceCueKey {
  kind: VoiceCueKind;
  id: string;
}

export interface VoicePackBase<T = number> {
  coachId: CoachId;
  voiceName: string;
  voiceLabel: string;
  combos: Record<string, T>;
  clapper: T;
  drillCues: Record<string, T>;
  /** 암기 드릴 전용 단어 큐 3종 (선택 — 없으면 암기 큐만 폴백 불가) */
  memoryCues?: Record<string, T>;
}

export interface ResolvedCoachCueAudio<T = number> {
  /** 요청한 코치 id (잘못된 값이면 기본 코치) */
  requestedCoachId: CoachId;
  /** 실제로 재생될 에셋이 들어 있는 보이스 팩의 코치 id (폴백 시 gwanjang) */
  coachId: CoachId;
  voiceName: string;
  voiceLabel: string;
  cueKey: string;
  kind: VoiceCueKind;
  id: string;
  asset: T;
  /** 요청 코치 팩에 없어 기본(권도건 관장님 · Charon) 팩으로 폴백했는지 */
  fallback: boolean;
}

/** 로케일까지 반영한 해석 결과 — 영어 팩에 해당 클립이 없으면 한국어 팩으로 폴백한다 */
export interface LocalizedCoachCueAudio<T = number> extends ResolvedCoachCueAudio<T> {
  /** 실제로 재생되는 팩의 언어 */
  locale: 'ko' | 'en';
  /** 영어 팩이 아니라 한국어 팩으로 폴백했는지 */
  fallbackToKo: boolean;
}

export function resolveLocalizedCoachCueFromPacks<T>(
  koPacks: Record<CoachId, VoicePackBase<T>>,
  enPacks: Record<CoachId, VoicePackBase<T>> | null | undefined,
  locale: 'ko' | 'en',
  coachId: CoachId | string | null | undefined,
  cueKey: string | null | undefined,
): LocalizedCoachCueAudio<T> | null {
  if (locale === 'en' && enPacks) {
    const en = resolveCoachCueFromPacks(enPacks, coachId, cueKey);
    if (en) return { ...en, locale: 'en', fallbackToKo: false };
    const ko = resolveCoachCueFromPacks(koPacks, coachId, cueKey);
    if (!ko) return null;
    return { ...ko, locale: 'ko', fallbackToKo: true };
  }
  const ko = resolveCoachCueFromPacks(koPacks, coachId, cueKey);
  if (!ko) return null;
  return { ...ko, locale: 'ko', fallbackToKo: false };
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function parseVoiceCueKey(
  cueKey: string | null | undefined,
  defaultPack?: Pick<VoicePackBase<unknown>, 'combos' | 'drillCues' | 'memoryCues'>,
): ParsedVoiceCueKey | null {
  if (typeof cueKey !== 'string') return null;
  const key = cueKey.trim();
  if (!key) return null;
  if (key === 'clapper' || key === 'clapper_10s' || key === 'clapper:10s') {
    return { kind: 'clapper', id: 'clapper_10s' };
  }
  if (key.startsWith('combo:')) {
    const id = key.slice('combo:'.length);
    if (!id) return null;
    if (defaultPack && !hasOwn(defaultPack.combos, id)) return null;
    return { kind: 'combo', id };
  }
  if (key.startsWith('drill:')) {
    const id = key.slice('drill:'.length);
    if (!id) return null;
    if (defaultPack && !hasOwn(defaultPack.drillCues, id)) return null;
    return { kind: 'drill', id };
  }
  if (key.startsWith('memory:')) {
    const id = key.slice('memory:'.length);
    if (!id) return null;
    if (defaultPack && !hasOwn(defaultPack.memoryCues ?? {}, id)) return null;
    return { kind: 'memory', id };
  }
  if (!defaultPack) return null;
  if (hasOwn(defaultPack.combos, key)) return { kind: 'combo', id: key };
  if (hasOwn(defaultPack.drillCues, key)) return { kind: 'drill', id: key };
  if (hasOwn(defaultPack.memoryCues ?? {}, key)) return { kind: 'memory', id: key };
  return null;
}

function lookupPackAsset<T>(
  pack: VoicePackBase<T>,
  parsed: ParsedVoiceCueKey,
): T | undefined {
  if (parsed.kind === 'clapper') return pack.clapper;
  if (parsed.kind === 'memory') {
    const mem = pack.memoryCues;
    return mem && hasOwn(mem as Record<string, unknown>, parsed.id) ? mem[parsed.id] : undefined;
  }
  const map = parsed.kind === 'combo' ? pack.combos : pack.drillCues;
  return hasOwn(map as Record<string, unknown>, parsed.id) ? map[parsed.id] : undefined;
}

export function resolveCoachCueFromPacks<T>(
  packs: Record<CoachId, VoicePackBase<T>>,
  coachId: CoachId | string | null | undefined,
  cueKey: string | null | undefined,
): ResolvedCoachCueAudio<T> | null {
  const defaultPack = packs[DEFAULT_COACH_ID];
  if (!defaultPack) return null;
  const parsed = parseVoiceCueKey(cueKey, defaultPack);
  if (!parsed) return null;

  const requestedValid = isCoachId(coachId);
  const requestedCoachId: CoachId = requestedValid ? (coachId as CoachId) : DEFAULT_COACH_ID;
  const requestedPack = packs[requestedCoachId] ?? defaultPack;
  const key = typeof cueKey === 'string' ? cueKey.trim() : String(cueKey ?? '');
  const direct = lookupPackAsset(requestedPack, parsed);

  if (direct !== undefined && requestedValid) {
    return {
      requestedCoachId,
      coachId: requestedPack.coachId,
      voiceName: requestedPack.voiceName,
      voiceLabel: requestedPack.voiceLabel,
      cueKey: key,
      kind: parsed.kind,
      id: parsed.id,
      asset: direct,
      fallback: false,
    };
  }

  // 잘못된 coachId 이거나 해당 코치 팩에 큐가 없으면 기본(권도건 관장님 · Charon) 팩으로 폴백
  const fallbackAsset = lookupPackAsset(defaultPack, parsed);
  if (fallbackAsset === undefined) return null;
  return {
    requestedCoachId,
    coachId: defaultPack.coachId,
    voiceName: defaultPack.voiceName,
    voiceLabel: defaultPack.voiceLabel,
    cueKey: key,
    kind: parsed.kind,
    id: parsed.id,
    asset: fallbackAsset,
    fallback: true,
  };
}
