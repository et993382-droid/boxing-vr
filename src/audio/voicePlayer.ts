/**
 * 실제 코치 음성 재생기 (expo-audio).
 *
 * - `assets/voices/` 에 내장된 코치별 사전 녹음 MP3(콤보 · 10초 콜아웃 · 드릴 큐)를
 *   `resolveCoachCueAudio(coachId, cueKey)` 로 찾아 `createAudioPlayer` 로 즉시 재생한다.
 * - 4인 코치마다 보이스 팩이 다르다 (권도건 관장님=Charon · 남유찬=Sadachbia ·
 *   차태오=ko-kr-storyteller-1 · 류재하=ko-kr-podcaster-9).
 * - 해당 코치 팩에 큐가 없으면 기본(권도건 관장님 · Charon) 팩으로 안전하게 폴백한다.
 * - 새 콜아웃이 오면 직전 재생을 멈추고 바로 다음 음성을 재생한다.
 * - 플레이어는 지연 생성 + LRU 캐시(최대 6개)로 ExoPlayer/AudioPlayer 를 과도하게 만들지 않는다.
 * - 내 콤보(매핑에 없는 id)나 재생 실패 시에만 기존 expo-speech(speakKo)로 폴백한다.
 */

import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { getDrillCueText, isDrillCueKey } from '../core/drills';
import { getMemoryCueText, isMemoryCueKey, type MemoryDrillStep } from '../core/memoryDrills';
import { comboSpeechText } from '../core/combos';
import { getActiveLocale, t } from '../i18n';
import type { CoachId, Combo, DrillCueKey, MemoryCueKey } from '../core/types';
import { speakCallout, speakKo, stopSpeaking } from './tts';
import { resolveCoachCueAudio } from './voiceAssets';

const MAX_CACHED_PLAYERS = 6;
const CLAPPER_KEY = 'clapper_10s';

export const CLAPPER_CALLOUT_TEXT = '10초 남았어요! 마무리!';

/** 로케일에 맞는 TTS 폴백 — 'en' 이면 speakCallout(en-US), 한국어면 기존 speakKo */
function speakLocalized(text: string): void {
  if (getActiveLocale() === 'en') speakCallout(text);
  else speakKo(text);
}

class CoachVoicePlayer {
  private players = new Map<string, AudioPlayer>();
  private lru: string[] = [];
  private currentKey: string | null = null;

  private touch(key: string): void {
    const idx = this.lru.indexOf(key);
    if (idx >= 0) this.lru.splice(idx, 1);
    this.lru.push(key);
  }

  private evictIfNeeded(): void {
    while (this.lru.length > MAX_CACHED_PLAYERS) {
      const candidate = this.lru.find((key) => key !== this.currentKey);
      if (!candidate) break;
      this.lru.splice(this.lru.indexOf(candidate), 1);
      const old = this.players.get(candidate);
      this.players.delete(candidate);
      if (old) {
        try {
          old.release();
        } catch {
          // ignore
        }
      }
    }
  }

  private getOrCreatePlayer(key: string, asset: number): AudioPlayer | null {
    const existing = this.players.get(key);
    if (existing) {
      this.touch(key);
      return existing;
    }
    try {
      const player = createAudioPlayer(asset);
      player.volume = 1;
      this.players.set(key, player);
      this.lru.push(key);
      this.evictIfNeeded();
      return player;
    } catch (err) {
      console.warn('[voicePlayer] createAudioPlayer failed', key, err);
      return null;
    }
  }

  private stopCurrent(): void {
    if (!this.currentKey) return;
    const player = this.players.get(this.currentKey);
    this.currentKey = null;
    if (!player) return;
    try {
      player.pause();
    } catch {
      // ignore
    }
  }

  private playAsset(key: string, asset: number): boolean {
    this.stopCurrent();
    const player = this.getOrCreatePlayer(key, asset);
    if (!player) return false;
    try {
      // 이전 TTS 폴백 발화가 남아 있으면 겹치지 않게 멈춘다.
      stopSpeaking();
      void player.seekTo(0).catch(() => {});
      player.play();
      this.currentKey = key;
      return true;
    } catch (err) {
      console.warn('[voicePlayer] play failed', key, err);
      return false;
    }
  }

  /**
   * 코치 + 큐키로 사전 녹음 음성을 재생한다.
   * - cueKey: 'combo:<id>' · 'clapper_10s' · 'drill:<cueKey>'
   * - 해당 코치 팩에 없으면 기본(권도건 관장님 · Charon) 팩으로 폴백한다.
   */
  playCue(coachId: CoachId | string | null | undefined, cueKey: string): boolean {
    const resolved = resolveCoachCueAudio(coachId, cueKey);
    if (!resolved) return false;
    const cacheKey = `${resolved.coachId}|${resolved.kind}|${resolved.id}`;
    return this.playAsset(cacheKey, resolved.asset);
  }

  /** 기본 콤보 녹음 음성 재생 (선택한 코치 보이스 팩). 매핑에 없으면(내 콤보) false. */
  playCombo(comboId: string, coachId?: CoachId | string | null): boolean {
    return this.playCue(coachId, `combo:${comboId}`);
  }

  /** "10초 남았어요! 마무리!" 녹음 음성 재생 (선택한 코치 보이스 팩) */
  playClapper(coachId?: CoachId | string | null): boolean {
    return this.playCue(coachId, CLAPPER_KEY);
  }

  /** 드릴 전용 큐 재생 (선택한 코치 보이스 팩) */
  playDrillCue(cueKey: DrillCueKey | string, coachId?: CoachId | string | null): boolean {
    return this.playCue(coachId, `drill:${cueKey}`);
  }

  /** 암기 드릴 전용 단어 큐 재생 (선택한 코치 보이스 팩 — 투! · 훅! · 위빙!) */
  playMemoryCue(cueKey: MemoryCueKey | string, coachId?: CoachId | string | null): boolean {
    return this.playCue(coachId, `memory:${cueKey}`);
  }

  stop(): void {
    this.stopCurrent();
  }

  dispose(): void {
    this.currentKey = null;
    for (const player of this.players.values()) {
      try {
        player.release();
      } catch {
        // ignore
      }
    }
    this.players.clear();
    this.lru = [];
  }
}

export const coachVoicePlayer = new CoachVoicePlayer();

/** 콤보 콜아웃: 코치 팩에 녹음 음성이 있으면 재생, 없으면(내 콤보 등) TTS 폴백 */
export function announceComboCallout(
  combo: Pick<Combo, 'id' | 'tokens'>,
  coachId?: CoachId | string | null,
): void {
  if (coachVoicePlayer.playCombo(combo.id, coachId)) return;
  speakLocalized(comboSpeechText(combo));
}

/** 10초 전 콜아웃: 코치 팩 녹음 음성이 있으면 재생, 실패 시 TTS 폴백 */
export function announceClapperCallout(coachId?: CoachId | string | null): void {
  if (coachVoicePlayer.playClapper(coachId)) return;
  speakLocalized(t('timer.clapperCue'));
}

/** 드릴 큐 콜아웃: 코치 팩 녹음 음성이 있으면 재생, 없으면 TTS 폴백 */
export function announceDrillCue(
  cueKey: DrillCueKey | string,
  coachId?: CoachId | string | null,
): void {
  if (coachVoicePlayer.playDrillCue(cueKey, coachId)) return;
  if (isDrillCueKey(cueKey)) speakLocalized(getDrillCueText(cueKey));
  else speakLocalized(cueKey);
}

/** 암기 드릴 단어 큐 콜아웃: 코치 팩 녹음 음성이 있으면 재생, 없으면 TTS 폴백 */
export function announceMemoryCue(
  cueKey: MemoryCueKey | string,
  coachId?: CoachId | string | null,
): void {
  if (coachVoicePlayer.playMemoryCue(cueKey, coachId)) return;
  if (isMemoryCueKey(cueKey)) speakLocalized(getMemoryCueText(cueKey));
  else speakLocalized(cueKey);
}

/**
 * 암기 드릴 동작 하나의 코치 음성을 재생한다.
 * cue.kind 가 'drill' 이면 기존 드릴 큐, 'combo' 면 기존 콤보 MP3, 'memory' 면 암기 전용 단어 큐.
 */
export function announceMemoryStep(
  step: Pick<MemoryDrillStep, 'cue' | 'tokens'>,
  coachId?: CoachId | string | null,
): void {
  const cue = step.cue;
  if (cue.kind === 'combo') {
    announceComboCallout({ id: cue.id, tokens: step.tokens }, coachId);
  } else if (cue.kind === 'drill') {
    announceDrillCue(cue.id, coachId);
  } else {
    announceMemoryCue(cue.id, coachId);
  }
}

/** 재생 중인 코치 음성과 TTS 를 모두 멈춘다. */
export function stopVoiceCallout(): void {
  coachVoicePlayer.stop();
  stopSpeaking();
}
