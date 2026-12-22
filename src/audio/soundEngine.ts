/**
 * OK복싱 트레이너 사운드·햅틱 엔진 (expo-audio + expo-haptics).
 *
 * - 앱 시작 시 오디오 모드 설정 + 4종 WAV preload 만 하고 플레이어는 지연 생성한다.
 * - 사운드별 플레이어 1개를 seekTo(0) 으로 재사용해 ExoPlayer 를 과도하게 만들지 않는다.
 * - 사운드 ON/OFF 토글은 setEnabled 로 제어하며, 꺼져 있으면 재생하지 않는다.
 */

import { createAudioPlayer, preload, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { SOUND_ASSETS, SOUND_EFFECTS, type SoundEffect } from './soundAssets';

export type HapticKind = 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'none';

export class TrainerSoundEngine {
  private players: Partial<Record<SoundEffect, AudioPlayer>> = {};
  private enabled = true;
  private hapticsEnabled = true;
  private initialized = false;
  private initializing: Promise<void> | null = null;
  private lastHapticAtMs = 0;

  init(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (this.initializing) return this.initializing;
    this.initializing = this
      .doInit()
      .finally(() => {
        this.initializing = null;
      });
    return this.initializing;
  }

  private async doInit(): Promise<void> {
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        interruptionMode: 'mixWithOthers',
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
      });
    } catch (err) {
      console.warn('[SoundEngine] setAudioModeAsync failed', err);
    }
    for (const effect of SOUND_EFFECTS) {
      try {
        const pending = preload(SOUND_ASSETS[effect]);
        if (pending && typeof pending.catch === 'function') {
          void pending.catch((err: unknown) => console.warn('[SoundEngine] preload failed', effect, err));
        }
      } catch (err) {
        console.warn('[SoundEngine] preload failed', effect, err);
      }
    }
    this.initialized = true;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.stopAll();
  }

  setHapticsEnabled(enabled: boolean): void {
    this.hapticsEnabled = enabled;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  private ensurePlayer(effect: SoundEffect): AudioPlayer | null {
    const existing = this.players[effect];
    if (existing) return existing;
    try {
      const player = createAudioPlayer(SOUND_ASSETS[effect]);
      player.volume = 1;
      this.players[effect] = player;
      return player;
    } catch (err) {
      console.warn('[SoundEngine] createAudioPlayer failed', effect, err);
      return null;
    }
  }

  /** 효과음 재생 (지연 초기화 포함) */
  play(effect: SoundEffect): void {
    if (!this.enabled) return;
    if (!this.initialized) void this.init();
    const player = this.ensurePlayer(effect);
    if (!player) return;
    try {
      void player.seekTo(0).catch(() => {});
      player.play();
    } catch (err) {
      console.warn('[SoundEngine] play failed', effect, err);
    }
  }

  /** 햅틱 피드백 (지원하지 않는 환경에서는 조용히 무시) */
  haptic(kind: HapticKind): void {
    if (!this.hapticsEnabled || kind === 'none') return;
    const now = Date.now();
    if (now - this.lastHapticAtMs < 40) return;
    this.lastHapticAtMs = now;
    try {
      if (kind === 'light') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      else if (kind === 'medium') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      else if (kind === 'heavy') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
      else if (kind === 'success') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      else if (kind === 'warning') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    } catch {
      // 웹/미지원 기기 무시
    }
  }

  stopAll(): void {
    for (const effect of SOUND_EFFECTS) {
      const player = this.players[effect];
      if (!player) continue;
      try {
        player.pause();
      } catch {
        // ignore
      }
    }
  }

  dispose(): void {
    for (const effect of SOUND_EFFECTS) {
      const player = this.players[effect];
      if (!player) continue;
      try {
        player.release();
      } catch {
        // ignore
      }
    }
    this.players = {};
    this.initialized = false;
  }
}

export const soundEngine = new TrainerSoundEngine();
