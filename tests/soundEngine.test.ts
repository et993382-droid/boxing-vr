import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const makePlayer = () => ({
    volume: 1,
    playbackRate: 1,
    play: vi.fn(),
    pause: vi.fn(),
    seekTo: vi.fn(() => Promise.resolve()),
    release: vi.fn(),
  });
  type MockPlayer = ReturnType<typeof makePlayer>;
  const created: MockPlayer[] = [];
  return {
    makePlayer,
    created,
    createAudioPlayer: vi.fn((_source: number) => {
      const p = makePlayer();
      created.push(p);
      return p;
    }),
    preload: vi.fn((_source: number) => Promise.resolve()),
    setAudioModeAsync: vi.fn((_opts: unknown) => Promise.resolve()),
    impactAsync: vi.fn(() => Promise.resolve()),
    notificationAsync: vi.fn(() => Promise.resolve()),
  };
});

vi.mock('expo-audio', () => ({
  createAudioPlayer: mocks.createAudioPlayer,
  preload: mocks.preload,
  setAudioModeAsync: mocks.setAudioModeAsync,
}));

vi.mock('expo-haptics', () => ({
  impactAsync: mocks.impactAsync,
  notificationAsync: mocks.notificationAsync,
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success' },
}));

// .wav require 는 Vitest(Node)에서 해석할 수 없으므로 에셋 매핑만 mock 한다
vi.mock('../src/audio/soundAssets', () => ({
  SOUND_ASSETS: {
    mitt_jab: 1,
    mitt_power: 2,
    hit_clean: 3,
    hit_guard: 4,
    hurt_light: 5,
    hurt_heavy: 6,
    whoosh: 7,
    bell_start: 8,
    bell_end: 9,
  },
}));

import { SoundEngine } from '../src/audio/SoundEngine';
import { SOUND_IDS, SOUND_POOL_SIZES } from '../src/audio/soundPlan';

describe('SoundEngine — 지연 생성(lazy init)과 보이스 풀 재사용', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.created.length = 0;
    mocks.preload.mockImplementation(() => Promise.resolve());
    mocks.createAudioPlayer.mockImplementation((source: number) => {
      const p = mocks.makePlayer();
      mocks.created.push(p);
      return p;
    });
  });

  it('init() 은 오디오 모드 설정과 preload 만 하고 플레이어는 만들지 않는다', async () => {
    const engine = new SoundEngine();
    await engine.init();
    expect(mocks.setAudioModeAsync).toHaveBeenCalledTimes(1);
    expect(mocks.createAudioPlayer).not.toHaveBeenCalled();
    expect(mocks.preload).toHaveBeenCalledTimes(SOUND_IDS.length);
    expect(engine.isReady).toBe(true);
    // init 은 멱등
    await engine.init();
    expect(mocks.setAudioModeAsync).toHaveBeenCalledTimes(1);
    expect(mocks.preload).toHaveBeenCalledTimes(SOUND_IDS.length);
  });

  it('play() 는 그 사운드의 보이스 풀만 지연 생성하고, 이후에는 seekTo(0) 로 재사용한다', () => {
    const engine = new SoundEngine({ rng: () => 0.5 });
    engine.play('mitt_jab');

    const poolSize = SOUND_POOL_SIZES.mitt_jab;
    expect(mocks.createAudioPlayer).toHaveBeenCalledTimes(poolSize);
    expect(mocks.createAudioPlayer.mock.calls.every((c) => c[0] === 1)).toBe(true);
    expect(mocks.created[0].play).toHaveBeenCalledTimes(1);
    expect(mocks.created[0].seekTo).toHaveBeenCalledWith(0);

    // 두 번째 재생: 새로 만들지 않고 라운드 로빈으로 다음 보이스를 재사용
    engine.play('mitt_jab');
    expect(mocks.createAudioPlayer).toHaveBeenCalledTimes(poolSize);
    expect(mocks.created[1].play).toHaveBeenCalledTimes(1);

    // 풀을 한 바퀴 돌면 첫 보이스를 다시 쓴다
    for (let i = 0; i < poolSize; i++) engine.play('mitt_jab');
    expect(mocks.createAudioPlayer).toHaveBeenCalledTimes(poolSize);
    expect(mocks.created[0].play).toHaveBeenCalledTimes(2);
    expect(mocks.created[1].play).toHaveBeenCalledTimes(2);

    // 다른 사운드는 아직 만들지 않는다
    engine.play('hurt_heavy');
    expect(mocks.createAudioPlayer).toHaveBeenCalledTimes(poolSize + SOUND_POOL_SIZES.hurt_heavy);
    expect(mocks.createAudioPlayer.mock.calls.at(-1)?.[0]).toBe(6);
  });

  it('warmup() 은 요청한 사운드만 미리 생성한다', () => {
    const engine = new SoundEngine();
    engine.warmup(['bell_start', 'bell_end']);
    expect(mocks.createAudioPlayer).toHaveBeenCalledTimes(SOUND_POOL_SIZES.bell_start + SOUND_POOL_SIZES.bell_end);
    expect(mocks.createAudioPlayer.mock.calls.map((c) => c[0])).toEqual([8, 9]);
  });

  it('muted 상태에서는 play()·warmup() 이 플레이어를 만들지 않는다', () => {
    const engine = new SoundEngine({ muted: true });
    engine.play('hurt_heavy');
    engine.warmup();
    expect(mocks.createAudioPlayer).not.toHaveBeenCalled();
  });

  it('preload 가 거부되어도 unhandled rejection 을 만들지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.preload.mockImplementation(() => Promise.reject(new Error('preload boom')));
    const engine = new SoundEngine();
    await engine.init();
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.preload).toHaveBeenCalledTimes(SOUND_IDS.length);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('seekTo 가 거부되어도 재생 예외가 밖으로 새지 않는다', async () => {
    mocks.createAudioPlayer.mockImplementation((_source: number) => {
      const p = mocks.makePlayer();
      p.seekTo.mockImplementation(() => Promise.reject(new Error('seek fail')));
      mocks.created.push(p);
      return p;
    });
    const engine = new SoundEngine();
    expect(() => engine.play('whoosh')).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });

  it('dispose() 는 생성된 플레이어만 해제하고 다음 재생 때 다시 생성한다', () => {
    const engine = new SoundEngine();
    engine.play('bell_start');
    const player = mocks.created[0];
    engine.dispose();
    expect(player.release).toHaveBeenCalledTimes(1);
    expect(engine.isReady).toBe(false);
    engine.play('bell_start');
    expect(mocks.createAudioPlayer).toHaveBeenCalledTimes(2);
  });
});
