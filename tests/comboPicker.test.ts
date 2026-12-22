import { describe, expect, it } from 'vitest';
import {
  createComboPicker,
  createDefaultComboPicker,
  createSeededRng,
} from '../src/core/comboPicker';
import { getCombosForLevel, isCoachRecommended } from '../src/core/combos';
import type { CoachId, Combo, Level } from '../src/core/types';

const CUSTOM_BEGINNER: Combo = {
  id: 'custom-beginner',
  level: 'beginner',
  name: '원 · 위빙 · 훅',
  tokens: ['jab', 'weave', 'hook'],
  hint: '내 콤보',
  custom: true,
};

describe('comboPicker — 기본 동작', () => {
  it('레벨 풀과 코치 추천 풀을 올바르게 만든다', () => {
    const picker = createComboPicker({ level: 'beginner', coachId: 'sangmyung', rng: createSeededRng(1) });
    expect(picker.pool).toHaveLength(12);
    expect(picker.pool.every((c) => c.level === 'beginner')).toBe(true);
    expect(picker.preferred.length).toBeGreaterThan(0);
    expect(picker.preferred.length).toBeLessThan(picker.pool.length);
    expect(picker.preferred.every((c) => c.coachIds?.includes('sangmyung'))).toBe(true);
    expect(picker.coachBias).toBe(0.55);
  });

  it('내 콤보가 풀과 선호 풀에 포함된다', () => {
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'jinwoo',
      customCombos: [CUSTOM_BEGINNER],
      rng: createSeededRng(2),
    });
    expect(picker.pool).toHaveLength(13);
    expect(picker.pool[0].id).toBe('custom-beginner');
    expect(picker.preferred.some((c) => c.id === 'custom-beginner')).toBe(true);
  });

  it('내 콤보는 코치 추천 확률 100%에서도 선택될 수 있다', () => {
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'jinwoo',
      customCombos: [CUSTOM_BEGINNER],
      coachBias: 1,
      rng: createSeededRng(42),
    });
    const ids = new Set<string>();
    for (let i = 0; i < 60; i++) ids.add(picker.pick().id);
    expect(ids.has('custom-beginner')).toBe(true);
    // 모든 선택이 선호 풀 안에 있어야 한다
    for (const id of ids) {
      expect(picker.preferred.some((c) => c.id === id)).toBe(true);
    }
  });

  it('다른 레벨의 내 콤보는 풀에 들어오지 않는다', () => {
    const advancedCustom: Combo = { ...CUSTOM_BEGINNER, id: 'custom-adv', level: 'advanced' };
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'gwanjang',
      customCombos: [advancedCustom],
      rng: createSeededRng(3),
    });
    expect(picker.pool.some((c) => c.id === 'custom-adv')).toBe(false);
    expect(picker.pool).toHaveLength(12);
  });

  it('직전 콤보를 연속으로 뽑지 않는다 (모든 레벨·코치)', () => {
    const levels: Level[] = ['beginner', 'intermediate', 'advanced'];
    const coaches: CoachId[] = ['gwanjang', 'sangmyung', 'wonhyung', 'jinwoo'];
    for (const level of levels) {
      for (const coachId of coaches) {
        const picker = createComboPicker({ level, coachId, rng: createSeededRng(level.length * 17 + coachId.length) });
        let prev: string | null = null;
        for (let i = 0; i < 80; i++) {
          const c = picker.pick();
          expect(c.level).toBe(level);
          expect(c.id).not.toBe(prev);
          expect(picker.lastId()).toBe(c.id);
          prev = c.id;
        }
      }
    }
  });

  it('같은 시드 → 같은 결과 시퀀스 (결정적)', () => {
    const a = createComboPicker({ level: 'intermediate', coachId: 'wonhyung', rng: createSeededRng(123) });
    const b = createComboPicker({ level: 'intermediate', coachId: 'wonhyung', rng: createSeededRng(123) });
    const seqA = Array.from({ length: 20 }, () => a.pick().id);
    const seqB = Array.from({ length: 20 }, () => b.pick().id);
    expect(seqA).toEqual(seqB);
  });

  it('reset() 후에는 직전 콤보 제한이 풀린다', () => {
    const picker = createComboPicker({ level: 'beginner', coachId: 'sangmyung', rng: createSeededRng(9) });
    const first = picker.pick();
    expect(picker.lastId()).toBe(first.id);
    picker.reset();
    expect(picker.lastId()).toBeNull();
  });

  it('coachBias=1 이면 항상 코치 추천/내 콤보 중에서 고른다', () => {
    const picker = createComboPicker({
      level: 'advanced',
      coachId: 'gwanjang',
      coachBias: 1,
      rng: createSeededRng(77),
    });
    for (let i = 0; i < 50; i++) {
      const c = picker.pick();
      expect(isCoachRecommended(c, 'gwanjang')).toBe(true);
    }
  });

  it('coachBias=0 이면 전체 풀에서 고른다 (추천이 아닌 콤보도 나온다)', () => {
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'jinwoo',
      coachBias: 0,
      rng: createSeededRng(5),
    });
    const poolIds = new Set(picker.pool.map((c) => c.id));
    let sawNonPreferred = false;
    for (let i = 0; i < 60; i++) {
      const c = picker.pick();
      expect(poolIds.has(c.id)).toBe(true);
      if (!isCoachRecommended(c, 'jinwoo')) sawNonPreferred = true;
    }
    expect(sawNonPreferred).toBe(true);
  });

  it('bias/rng 가 잘못되어도 안전하게 동작한다', () => {
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'sangmyung',
      coachBias: Number.NaN,
      rng: () => Number.NaN,
    });
    expect(picker.coachBias).toBe(0.55);
    const c = picker.pick();
    expect(picker.pool.some((p) => p.id === c.id)).toBe(true);
  });

  it('풀이 비어 있으면 예외를 던진다', () => {
    expect(() => createComboPicker({ level: 'unknown' as Level, coachId: 'gwanjang' })).toThrow();
  });
});

describe('comboPicker — 시드 난수기 & 기본 선택기', () => {
  it('createSeededRng 는 [0,1) 범위의 결정적 값을 낸다', () => {
    const a = createSeededRng(1);
    const b = createSeededRng(1);
    const c = createSeededRng(2);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    const seqC = Array.from({ length: 10 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('createDefaultComboPicker 는 시드 지정 시 결정적이다', () => {
    const a = createDefaultComboPicker('beginner', 'sangmyung', [], 55);
    const b = createDefaultComboPicker('beginner', 'sangmyung', [], 55);
    expect(Array.from({ length: 10 }, () => a.pick().id)).toEqual(Array.from({ length: 10 }, () => b.pick().id));
    expect(a.pool).toEqual(getCombosForLevel('beginner', []));
  });
});
