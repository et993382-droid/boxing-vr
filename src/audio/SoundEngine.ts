/**
 * 타격음 오디오 엔진.
 *
 * - 앱 시작 시 모든 WAV를 expo-audio 로 프리로드하고, 사운드별 보이스 풀(다중 채널)을 만든다
 * - 재생 시 피치(playbackRate)·볼륨을 미세하게 랜덤화해 반복 타격이 기계적으로 들리지 않게 한다
 * - expo-haptics 로 타격 종류에 맞는 진동을 함께 울린다
 *
 * 참고: Expo SDK 58 에서는 기존 `expo-av` 가 제거되어 공식 후속 모듈인 `expo-audio` 를 사용한다.
 *       (preload / createAudioPlayer / playbackRate / seekTo / volume API 가 그대로 대응된다.)
 */

import { createAudioPlayer, preload, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import {
  pickPlaybackParams,
  SOUND_IDS,
  SOUND_POOL_SIZES,
  VoiceAllocator,
  type HapticKind,
  type SoundId,
} from './soundPlan';

/** Metro 번들러가 에셋으로 수집하도록 정적 require 를 사용한다 */
export const SOUND_ASSETS: Record<SoundId, number> = {
  mitt_jab: require('../../assets/sounds/mitt_jab.wav'),
  mitt_power: require('../../assets/sounds/mitt_power.wav'),
  hit_clean: require('../../assets/sounds/hit_clean.wav'),
  hit_guard: require('../../assets/sounds/hit_guard.wav'),
  hurt_light: require('../../assets/sounds/hurt_light.wav'),
  hurt_heavy: require('../../assets/sounds/hurt_heavy.wav'),
  whoosh: require('../../assets/sounds/whoosh.wav'),
  bell_start: require('../../assets/sounds/bell_start.wav'),
  bell_end: require('../../assets/sounds/bell_end.wav'),
};

export interface SoundEngineOptions {
  muted?: boolean;
  hapticsEnabled?: boolean;
  rng?: () => number;
}

export class SoundEngine {
  private voices: Partial<Record<SoundId, AudioPlayer[]>> = {};
  private readonly allocator = new VoiceAllocator(SOUND_POOL_SIZES);
  private rng: () => number;
  private ready = false;
  private initializing: Promise<void> | null = null;
  private muted: boolean;
  private hapticsEnabled: boolean;
  private lastHapticAtMs = 0;

  constructor(options: SoundEngineOptions = {}) {
    this.muted = options.muted ?? false;
    this.hapticsEnabled = options.hapticsEnabled ?? true;
    this.rng = options.rng ?? Math.random;
  }

  get isReady(): boolean {
    return this.ready;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** 앱 시작 시 한 번 호출: 오디오 모드 설정, 프리로드, 보이스 풀 생성 */
  init(): Promise<void> {
    if (this.ready) return Promise.resolve();
    if (this.initializing) return this.initializing;
    this.initializing = this.doInit().finally(() => {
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

    for (const id of SOUND_IDS) {
      const source = SOUND_ASSETS[id];
      try {
        preload(source);
      } catch (err) {
        console.warn('[SoundEngine] preload failed', id, err);
      }
      const pool: AudioPlayer[] = [];
      const size = SOUND_POOL_SIZES[id];
      for (let i = 0; i < size; i++) {
        try {
          const player = createAudioPlayer(source);
          player.volume = 1;
          pool.push(player);
        } catch (err) {
          console.warn('[SoundEngine] createAudioPlayer failed', id, i, err);
          break;
        }
      }
      this.voices[id] = pool;
    }
    this.ready = true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  setHapticsEnabled(enabled: boolean): void {
    this.hapticsEnabled = enabled;
  }

  /** 사운드 한 번 재생 + 진동 */
  play(sound: SoundId): void {
    if (this.muted) return;
    const params = pickPlaybackParams(sound, this.rng);
    const pool = this.voices[sound];
    if (pool && pool.length > 0) {
      const idx = this.allocator.allocate(sound) % pool.length;
      const player = pool[idx];
      try {
        player.volume = params.volume;
        player.playbackRate = params.rate;
        void player.seekTo(0).catch(() => {});
        player.play();
      } catch (err) {
        console.warn('[SoundEngine] play failed', sound, err);
      }
    }
    this.haptic(params.haptic);
  }

  /** 타격음 없이 진동만 */
  haptic(kind: HapticKind): void {
    if (!this.hapticsEnabled || kind === 'none') return;
    const now = Date.now();
    if (now - this.lastHapticAtMs < 35) return; // 과도한 진동 방지
    this.lastHapticAtMs = now;
    try {
      if (kind === 'light') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      else if (kind === 'medium') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      else if (kind === 'heavy') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
      else if (kind === 'success') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch {
      // 웹/지원하지 않는 기기에서는 무시
    }
  }

  /** 화면 전환 등에서 모든 보이스를 멈춘다 */
  stopAll(): void {
    for (const id of SOUND_IDS) {
      const pool = this.voices[id];
      if (!pool) continue;
      for (const player of pool) {
        try {
          player.pause();
        } catch {
          // ignore
        }
      }
    }
  }

  /** 앱 종료 시 리소스 해제 */
  dispose(): void {
    for (const id of SOUND_IDS) {
      const pool = this.voices[id];
      if (!pool) continue;
      for (const player of pool) {
        try {
          player.release();
        } catch {
          // ignore
        }
      }
    }
    this.voices = {};
    this.ready = false;
  }
}

/** 앱 전역에서 공유하는 사운드 엔진 인스턴스 */
export const soundEngine = new SoundEngine();
