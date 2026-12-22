/**
 * 타격음 오디오 엔진.
 *
 * - 앱 시작 시에는 오디오 모드 설정과 에셋 preload 만 하고, 플레이어는 만들지 않는다
 * - 각 사운드는 처음 재생될 때(또는 화면 진입 시 warmup 요청 시) 사운드별 보이스 풀(1~2개)만 지연 생성한다
 * - 재생 시 피치(playbackRate)·볼륨을 미세하게 랜덤화해 반복 타격이 기계적으로 들리지 않게 한다
 * - 재사용 시 seekTo(0) 으로 처음부터 다시 재생한다
 * - expo-haptics 로 타격 종류에 맞는 진동을 함께 울린다
 *
 * 참고: Expo SDK 58 에서는 기존 `expo-av` 가 제거되어 공식 후속 모듈인 `expo-audio` 를 사용한다.
 *       (preload / createAudioPlayer / playbackRate / seekTo / volume API 가 그대로 대응된다.)
 */

import { createAudioPlayer, preload, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { SOUND_ASSETS } from './soundAssets';
import {
  pickPlaybackParams,
  SOUND_IDS,
  SOUND_POOL_SIZES,
  VoiceAllocator,
  type HapticKind,
  type SoundId,
} from './soundPlan';

export { SOUND_ASSETS };

export interface SoundEngineOptions {
  muted?: boolean;
  hapticsEnabled?: boolean;
  rng?: () => number;
}

export class SoundEngine {
  private voices: Partial<Record<SoundId, AudioPlayer[]>> = {};
  private preloadRequested: Partial<Record<SoundId, boolean>> = {};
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

  /** 앱 시작 시 한 번 호출: 오디오 모드 설정 + 에셋 preload (플레이어 생성은 하지 않는다) */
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
      this.requestPreload(id);
    }
    this.ready = true;
  }

  /** 에셋 preload (사운드당 1회). 반환 Promise 를 버리지 않고 rejection 을 로그로 삼킨다 */
  private requestPreload(sound: SoundId): void {
    if (this.preloadRequested[sound]) return;
    this.preloadRequested[sound] = true;
    try {
      const pending = preload(SOUND_ASSETS[sound]);
      if (pending && typeof pending.catch === 'function') {
        void pending.catch((err: unknown) => console.warn('[SoundEngine] preload failed', sound, err));
      }
    } catch (err) {
      console.warn('[SoundEngine] preload failed', sound, err);
    }
  }

  /**
   * 사운드별 보이스 풀을 처음 필요할 때 생성한다(지연 생성).
   * 보이스 풀 크기는 SOUND_POOL_SIZES(1~2)로 제한해 ExoPlayer/MediaSession 이 과도하게
   * 만들어지지 않게 하고, 이후 재생은 같은 플레이어를 seekTo(0) 으로 재사용한다.
   */
  private ensureVoices(sound: SoundId): AudioPlayer[] {
    const existing = this.voices[sound];
    if (existing) return existing;

    this.requestPreload(sound);
    const source = SOUND_ASSETS[sound];
    const pool: AudioPlayer[] = [];
    const size = Math.max(1, SOUND_POOL_SIZES[sound]);
    for (let i = 0; i < size; i++) {
      try {
        const player = createAudioPlayer(source);
        player.volume = 1;
        pool.push(player);
      } catch (err) {
        console.warn('[SoundEngine] createAudioPlayer failed', sound, i, err);
        break;
      }
    }
    this.voices[sound] = pool;
    return pool;
  }

  /**
   * 화면 진입 시 그 화면에서 쓸 사운드만 미리 생성한다.
   * 앱 시작 시 22개 플레이어를 한꺼번에 만들지 않기 위한 warmup 진입점.
   */
  warmup(sounds: readonly SoundId[] = SOUND_IDS): void {
    if (this.muted) return;
    for (const sound of sounds) this.ensureVoices(sound);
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
    const pool = this.ensureVoices(sound);
    if (pool.length > 0) {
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
    this.preloadRequested = {};
    this.ready = false;
  }
}

/** 앱 전역에서 공유하는 사운드 엔진 인스턴스 */
export const soundEngine = new SoundEngine();
