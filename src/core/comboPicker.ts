/**
 * 코치·레벨별 콤보 선택기 (순수 모듈).
 *
 * - 레벨에 맞는 기본 콤보 + 같은 레벨의 '내 콤보' 풀에서 고른다.
 * - coachBias 확률로 선택 코치가 추천하는 콤보(또는 내 콤보)를 우선 선택한다.
 * - 직전 콤보는 풀에 다른 콤보가 있는 한 절대 연속으로 고르지 않는다.
 */

import { getCombosForLevel, isCoachRecommended } from './combos';
import type { CoachId, Combo, Level } from './types';

export const DEFAULT_COACH_BIAS = 0.55;

export interface ComboPickerOptions {
  level: Level;
  coachId: CoachId;
  customCombos?: Combo[];
  /** 0~1. 기본 0.55 */
  coachBias?: number;
  /** 0 이상 1 미만 값을 내는 난수 생성기 (기본 Math.random) */
  rng?: () => number;
}

export interface ComboPicker {
  /** 레벨 풀 전체 (내 콤보 포함) */
  readonly pool: Combo[];
  /** 코치 추천 + 내 콤보 (없으면 pool 과 동일) */
  readonly preferred: Combo[];
  readonly coachBias: number;
  /** 다음 콤보를 뽑는다 (직전 콤보 회피) */
  pick(): Combo;
  /** 직전에 뽑은 콤보 id (없으면 null) */
  lastId(): string | null;
  /** 직전 선택 이력 초기화 */
  reset(): void;
}

/** mulberry32 — 결정적 테스트/리플레이용 시드 난수기 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_COACH_BIAS;
  return Math.max(0, Math.min(1, v));
}

export function createComboPicker(options: ComboPickerOptions): ComboPicker {
  const { level, coachId, customCombos = [], rng = Math.random } = options;
  const coachBias = clamp01(options.coachBias ?? DEFAULT_COACH_BIAS);

  const pool = getCombosForLevel(level, customCombos);
  if (pool.length === 0) {
    throw new Error(`콤보 풀이 비어 있습니다: level=${level}`);
  }
  const preferredFound = pool.filter((c) => isCoachRecommended(c, coachId));
  const preferred = preferredFound.length > 0 ? preferredFound : pool;

  let last: string | null = null;

  const drawFrom = (source: Combo[]): Combo => {
    // 직전 콤보 제외 (풀이 2개 이상일 때 보장)
    let candidates = source.length > 1 ? source.filter((c) => c.id !== last) : source;
    if (candidates.length === 0) {
      // 선호 풀이 직전 콤보 하나뿐 → 전체 풀에서 직전 콤보만 빼고 고른다
      candidates = pool.length > 1 ? pool.filter((c) => c.id !== last) : pool;
      if (candidates.length === 0) candidates = pool;
    }
    const r = rng();
    const safe = Number.isFinite(r) ? Math.max(0, Math.min(0.999999999, r)) : 0;
    const idx = Math.floor(safe * candidates.length);
    const chosen = candidates[idx];
    last = chosen.id;
    return chosen;
  };

  return {
    pool,
    preferred,
    coachBias,
    pick(): Combo {
      const usePreferred = preferred.length > 0 && rng() < coachBias;
      const source = usePreferred ? preferred : pool;
      return drawFrom(source);
    },
    lastId(): string | null {
      return last;
    },
    reset(): void {
      last = null;
    },
  };
}

/**
 * 코치 추천 우선 선택 + 전체 풀 순환을 섞은 기본 선택기.
 * (createComboPicker 를 그대로 쓰지만 문서화를 위해 별칭 제공)
 */
export function createDefaultComboPicker(
  level: Level,
  coachId: CoachId,
  customCombos: Combo[] = [],
  seed?: number,
): ComboPicker {
  return createComboPicker({
    level,
    coachId,
    customCombos,
    rng: seed === undefined ? Math.random : createSeededRng(seed),
  });
}
