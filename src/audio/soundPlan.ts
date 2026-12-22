/**
 * 사운드 큐잉 규칙 (순수 로직 — expo-audio/네이티브 의존 없음).
 *
 * - 어떤 게임 이벤트가 어떤 WAV를 재생할지
 * - 미세한 피치·볼륨 랜덤화 범위
 * - 진동(햅틱) 종류
 * - 동시 재생용 보이스 풀 할당(라운드 로빈)
 */

import type { ExchangeResult } from '../game/SparringEngine';
import type { PunchType } from '../types';

export type SoundId =
  | 'mitt_jab'
  | 'mitt_power'
  | 'hit_clean'
  | 'hit_guard'
  | 'hurt_light'
  | 'hurt_heavy'
  | 'whoosh'
  | 'bell_start'
  | 'bell_end';

export const SOUND_IDS: readonly SoundId[] = [
  'mitt_jab',
  'mitt_power',
  'hit_clean',
  'hit_guard',
  'hurt_light',
  'hurt_heavy',
  'whoosh',
  'bell_start',
  'bell_end',
];

/** assets/sounds/ 아래의 파일 이름 */
export const SOUND_FILES: Record<SoundId, string> = {
  mitt_jab: 'mitt_jab.wav',
  mitt_power: 'mitt_power.wav',
  hit_clean: 'hit_clean.wav',
  hit_guard: 'hit_guard.wav',
  hurt_light: 'hurt_light.wav',
  hurt_heavy: 'hurt_heavy.wav',
  whoosh: 'whoosh.wav',
  bell_start: 'bell_start.wav',
  bell_end: 'bell_end.wav',
};

/** 파일 재생 길이(초) — scripts/validate_sounds.py 와 동일해야 한다 */
export const SOUND_DURATIONS: Record<SoundId, number> = {
  mitt_jab: 0.28,
  mitt_power: 0.5,
  hit_clean: 0.42,
  hit_guard: 0.36,
  hurt_light: 0.7,
  hurt_heavy: 1.25,
  whoosh: 0.32,
  bell_start: 1.8,
  bell_end: 2.2,
};

/**
 * 동시 재생 채널(보이스) 수.
 *
 * expo-audio 플레이어 하나가 ExoPlayer + MediaSession 을 만들기 때문에 과도하게 늘리지 않는다.
 * 겹침이 잦은 짧은 타격음(잽·파워·클린·가드)만 2개, 나머지는 1개를 재사용(seekTo(0))한다.
 */
export const SOUND_POOL_SIZES: Record<SoundId, number> = {
  mitt_jab: 2,
  mitt_power: 2,
  hit_clean: 2,
  hit_guard: 2,
  hurt_light: 1,
  hurt_heavy: 1,
  whoosh: 1,
  bell_start: 1,
  bell_end: 1,
};

export type HapticKind = 'light' | 'medium' | 'heavy' | 'success' | 'none';

export interface PlaybackProfile {
  volumeRange: [number, number];
  rateRange: [number, number];
  haptic: HapticKind;
}

/** 사운드별 볼륨·피치 랜덤 범위와 진동 강도 */
export const SOUND_PROFILES: Record<SoundId, PlaybackProfile> = {
  mitt_jab: { volumeRange: [0.78, 0.95], rateRange: [0.97, 1.06], haptic: 'light' },
  mitt_power: { volumeRange: [0.88, 1.0], rateRange: [0.95, 1.03], haptic: 'medium' },
  hit_clean: { volumeRange: [0.9, 1.0], rateRange: [0.96, 1.04], haptic: 'medium' },
  hit_guard: { volumeRange: [0.75, 0.9], rateRange: [0.95, 1.02], haptic: 'light' },
  hurt_light: { volumeRange: [0.8, 0.95], rateRange: [0.96, 1.03], haptic: 'medium' },
  hurt_heavy: { volumeRange: [0.92, 1.0], rateRange: [0.95, 1.02], haptic: 'heavy' },
  whoosh: { volumeRange: [0.5, 0.72], rateRange: [0.92, 1.08], haptic: 'none' },
  bell_start: { volumeRange: [0.9, 1.0], rateRange: [1.0, 1.0], haptic: 'none' },
  bell_end: { volumeRange: [0.9, 1.0], rateRange: [1.0, 1.0], haptic: 'none' },
};

function lerpRange(range: [number, number], r: number): number {
  const clamped = Math.max(0, Math.min(1, r));
  return range[0] + (range[1] - range[0]) * clamped;
}

export function pickPlaybackParams(
  sound: SoundId,
  rng: () => number,
): { volume: number; rate: number; haptic: HapticKind } {
  const profile = SOUND_PROFILES[sound];
  return {
    volume: Math.round(lerpRange(profile.volumeRange, rng()) * 1000) / 1000,
    rate: Math.round(lerpRange(profile.rateRange, rng()) * 1000) / 1000,
    haptic: profile.haptic,
  };
}

/** 미트 트레이닝: 잽은 찰진 스냅, 나머지 파워 펀치는 두툼한 미트 소리 */
export function soundForMittPunch(punch: PunchType): SoundId {
  return punch === 'jab' ? 'mitt_jab' : 'mitt_power';
}

/** 플레이어 펀치 결과 → 타격음 */
export function soundForPlayerPunchResult(result: ExchangeResult): SoundId | null {
  switch (result) {
    case 'cleanHit':
    case 'counter':
      return 'hit_clean';
    case 'guardBlock':
      return 'hit_guard';
    case 'miss':
      return 'whoosh';
    case 'feint':
    case 'dodged':
      return null;
  }
}

/** AI 펀치 결과 → 타격음 (맞으면 묵직한 피격음 + 링잉) */
export function soundForAiPunchResult(result: ExchangeResult, damage: number): SoundId | null {
  switch (result) {
    case 'cleanHit':
    case 'counter':
      return damage >= 9.5 ? 'hurt_heavy' : 'hurt_light';
    case 'guardBlock':
      return 'hit_guard';
    case 'dodged':
    case 'miss':
      return 'whoosh';
    case 'feint':
      return null;
  }
}

/** 피해량 기준 피격음 선택 (직접 호출용) */
export function soundForHurt(damage: number): SoundId {
  return damage >= 9.5 ? 'hurt_heavy' : 'hurt_light';
}

/** 라운드 시작/종료 벨 */
export function soundForBell(kind: 'start' | 'end'): SoundId {
  return kind === 'start' ? 'bell_start' : 'bell_end';
}

/**
 * 같은 사운드를 동시에 겹쳐 재생하기 위한 라운드 로빈 보이스 할당기.
 * allocate() 는 0 .. poolSize-1 을 순환한다.
 */
export class VoiceAllocator {
  private readonly poolSizes: Record<SoundId, number>;
  private readonly cursors: Record<SoundId, number>;

  constructor(poolSizes: Record<SoundId, number> = SOUND_POOL_SIZES) {
    this.poolSizes = { ...poolSizes };
    this.cursors = {} as Record<SoundId, number>;
    for (const id of SOUND_IDS) this.cursors[id] = 0;
  }

  allocate(sound: SoundId): number {
    const size = Math.max(1, this.poolSizes[sound] ?? 1);
    const idx = this.cursors[sound] % size;
    this.cursors[sound] = (idx + 1) % size;
    return idx;
  }

  peek(sound: SoundId): number {
    return this.cursors[sound] ?? 0;
  }

  reset(): void {
    for (const id of SOUND_IDS) this.cursors[id] = 0;
  }
}
