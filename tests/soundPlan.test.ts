import { describe, expect, it } from 'vitest';
import {
  pickPlaybackParams,
  SOUND_IDS,
  SOUND_POOL_SIZES,
  SOUND_PROFILES,
  soundForAiPunchResult,
  soundForBell,
  soundForHurt,
  soundForMittPunch,
  soundForPlayerPunchResult,
  VoiceAllocator,
} from '../src/audio/soundPlan';

describe('soundPlan — 사운드 큐잉 규칙', () => {
  it('미트 펀치: 잽은 찰진 스냅, 나머지는 파워 미트', () => {
    expect(soundForMittPunch('jab')).toBe('mitt_jab');
    expect(soundForMittPunch('straight')).toBe('mitt_power');
    expect(soundForMittPunch('hook')).toBe('mitt_power');
    expect(soundForMittPunch('uppercut')).toBe('mitt_power');
  });

  it('플레이어 펀치 결과 매핑', () => {
    expect(soundForPlayerPunchResult('cleanHit')).toBe('hit_clean');
    expect(soundForPlayerPunchResult('counter')).toBe('hit_clean');
    expect(soundForPlayerPunchResult('guardBlock')).toBe('hit_guard');
    expect(soundForPlayerPunchResult('miss')).toBe('whoosh');
    expect(soundForPlayerPunchResult('feint')).toBeNull();
    expect(soundForPlayerPunchResult('dodged')).toBeNull();
  });

  it('AI 펀치 결과 매핑: 피해량에 따라 가벼운/무거운 피격음', () => {
    expect(soundForAiPunchResult('cleanHit', 6)).toBe('hurt_light');
    expect(soundForAiPunchResult('cleanHit', 9.4)).toBe('hurt_light');
    expect(soundForAiPunchResult('cleanHit', 9.5)).toBe('hurt_heavy');
    expect(soundForAiPunchResult('counter', 13)).toBe('hurt_heavy');
    expect(soundForAiPunchResult('guardBlock', 1)).toBe('hit_guard');
    expect(soundForAiPunchResult('dodged', 0)).toBe('whoosh');
    expect(soundForAiPunchResult('miss', 0)).toBe('whoosh');
    expect(soundForAiPunchResult('feint', 0)).toBeNull();
    expect(soundForHurt(11)).toBe('hurt_heavy');
    expect(soundForHurt(5)).toBe('hurt_light');
  });

  it('라운드 벨 매핑', () => {
    expect(soundForBell('start')).toBe('bell_start');
    expect(soundForBell('end')).toBe('bell_end');
  });

  it('pickPlaybackParams 는 프로파일 범위 안의 값과 햅틱을 돌려준다', () => {
    for (const id of SOUND_IDS) {
      const p0 = pickPlaybackParams(id, () => 0);
      const p1 = pickPlaybackParams(id, () => 1);
      const prof = SOUND_PROFILES[id];
      expect(p0.volume).toBeCloseTo(prof.volumeRange[0], 3);
      expect(p1.volume).toBeCloseTo(prof.volumeRange[1], 3);
      expect(p0.rate).toBeCloseTo(prof.rateRange[0], 3);
      expect(p1.rate).toBeCloseTo(prof.rateRange[1], 3);
      expect(p0.haptic).toBe(prof.haptic);
      expect(p0.volume).toBeGreaterThanOrEqual(0);
      expect(p0.volume).toBeLessThanOrEqual(1);
    }
    const heavy = pickPlaybackParams('hurt_heavy', () => 0.5);
    expect(heavy.haptic).toBe('heavy');
    const bell = pickPlaybackParams('bell_start', () => 0.5);
    expect(bell.haptic).toBe('none');
  });

  it('VoiceAllocator 는 보이스 풀을 라운드 로빈으로 순환한다', () => {
    const alloc = new VoiceAllocator();
    const size = SOUND_POOL_SIZES.mitt_jab;
    const seq = Array.from({ length: size * 2 + 1 }, () => alloc.allocate('mitt_jab'));
    expect(seq.slice(0, size)).toEqual(Array.from({ length: size }, (_, i) => i));
    expect(seq[size]).toBe(0);
    expect(seq[size * 2]).toBe(0);
    // 서로 다른 사운드는 커서가 독립적
    expect(alloc.allocate('hit_clean')).toBe(0);
    expect(alloc.peek('hit_clean')).toBe(1);
    // 풀 크기 1인 사운드는 항상 0번 보이스만 순환한다
    expect(alloc.allocate('whoosh')).toBe(0);
    expect(alloc.allocate('whoosh')).toBe(0);
    alloc.reset();
    expect(alloc.peek('hit_clean')).toBe(0);
    expect(alloc.allocate('mitt_jab')).toBe(0);
  });

  it('모든 사운드에 보이스 풀 크기와 프로파일이 정의되어 있다 (풀은 1~2개로 제한)', () => {
    for (const id of SOUND_IDS) {
      expect(SOUND_POOL_SIZES[id]).toBeGreaterThanOrEqual(1);
      expect(SOUND_POOL_SIZES[id]).toBeLessThanOrEqual(2);
      expect(SOUND_PROFILES[id].volumeRange[1]).toBeGreaterThanOrEqual(SOUND_PROFILES[id].volumeRange[0]);
      expect(SOUND_PROFILES[id].rateRange[1]).toBeGreaterThanOrEqual(SOUND_PROFILES[id].rateRange[0]);
    }
  });
});
