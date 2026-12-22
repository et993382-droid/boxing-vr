/**
 * 실제 코치 음성 재생기 (expo-audio).
 *
 * - `assets/voices/`에 내장된 사전 녹음 MP3를 `createAudioPlayer` 로 즉시 재생한다.
 * - 새 콜아웃이 오면 직전 재생을 멈추고 바로 다음 음성을 재생한다.
 * - 플레이어는 지연 생성 + LRU 캐시(최대 6개)로 ExoPlayer/AudioPlayer 를 과도하게 만들지 않는다.
 * - 내 콤보(매핑에 없는 id)나 재생 실패 시에만 기존 expo-speech(speakKo)로 폴백한다.
 */

import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { comboSpeechText } from '../core/combos';
import type { Combo } from '../core/types';
import { speakKo, stopSpeaking } from './tts';
import { CLAPPER_VOICE_ASSET, getComboVoiceAsset } from './voiceAssets';

const MAX_CACHED_PLAYERS = 6;
const CLAPPER_KEY = '__clapper_10s__';

export const CLAPPER_CALLOUT_TEXT = '10초 남았어요! 마무리!';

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

  /** 기본 콤보 녹음 음성 재생. 매핑에 없으면(내 콤보) false. */
  playCombo(comboId: string): boolean {
    const asset = getComboVoiceAsset(comboId);
    if (asset === undefined) return false;
    return this.playAsset(comboId, asset);
  }

  /** "10초 남았어요! 마무리!" 녹음 음성 재생 */
  playClapper(): boolean {
    return this.playAsset(CLAPPER_KEY, CLAPPER_VOICE_ASSET);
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

/** 콤보 콜아웃: 녹음 음성이 있으면 재생, 없으면(내 콤보 등) TTS 폴백 */
export function announceComboCallout(combo: Pick<Combo, 'id' | 'tokens'>): void {
  if (coachVoicePlayer.playCombo(combo.id)) return;
  speakKo(comboSpeechText(combo));
}

/** 10초 전 콜아웃: 녹음 음성이 있으면 재생, 실패 시 TTS 폴백 */
export function announceClapperCallout(): void {
  if (coachVoicePlayer.playClapper()) return;
  speakKo(CLAPPER_CALLOUT_TEXT);
}

/** 재생 중인 코치 음성과 TTS 를 모두 멈춘다. */
export function stopVoiceCallout(): void {
  coachVoicePlayer.stop();
  stopSpeaking();
}
