import { describe, expect, it } from 'vitest';
import {
  ComboCalloutController,
  CUSTOM_VOICE_TOKEN_MS,
  LEVEL_FIRST_CALLOUT_MS,
  LEVEL_TEMPO_PROFILE,
  ROUND_END_CUTOFF_MS,
  estimateComboWindowMs,
} from '../src/core/comboCallout';
import { createComboPicker, createSeededRng, type ComboPicker } from '../src/core/comboPicker';
import { getComboById } from '../src/core/combos';
import { COMBO_VOICE_DURATION_MS } from '../src/audio/voiceDurations';
import type { Combo, Level } from '../src/core/types';

function combo(id: string): Combo {
  const found = getComboById(id);
  if (!found) throw new Error(`missing combo ${id}`);
  return found;
}

function fixedPicker(picked: Combo): ComboPicker {
  return {
    pool: [picked],
    preferred: [picked],
    coachBias: 1,
    pick: () => picked,
    lastId: () => picked.id,
    reset: () => {},
  };
}

const SHORT = combo('b-1-2'); // 원투! (2펀치, 음성 470ms)
const TRIO = combo('b-1-2-3'); // 원투훅! (3펀치, 음성 551ms)
const SIX = combo('a-1-2-3-4-3-2'); // 6연타 (6펀치, 음성 1277ms)
const LONG = combo('a-1-2-3-2-slip-weave-4-3'); // 8연타 (펀치 6 + 슬립·위빙 2, 음성 1905ms)
const MID = combo('i-3-2-1'); // 중급 3펀치 (음성 585ms)
const TINY = combo('b-2-3'); // 투·훅! (2펀치, 음성 410ms — 최소 시간 클램프 확인용)
const CUSTOM: Combo = {
  id: 'custom-test',
  level: 'beginner',
  name: '내 콤보',
  tokens: ['jab', 'straight'],
  hint: '힌트',
  custom: true,
};

const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];

describe('LEVEL_TEMPO_PROFILE — 난이도별 템포 프로필', () => {
  it('입문·중급·고급 프로필 값과 라벨이 명세와 정확히 일치한다', () => {
    expect(LEVEL_TEMPO_PROFILE).toEqual({
      beginner: { punchMs: 550, defenseMs: 720, defaultGapSec: 2.0, minWindowMs: 3200, label: '여유 템포' },
      intermediate: { punchMs: 390, defenseMs: 520, defaultGapSec: 1.2, minWindowMs: 2200, label: '보통 템포' },
      advanced: { punchMs: 300, defenseMs: 420, defaultGapSec: 0.7, minWindowMs: 1800, label: '빠른 템포' },
    });
    expect(LEVEL_TEMPO_PROFILE.beginner.punchMs).toBeGreaterThan(LEVEL_TEMPO_PROFILE.intermediate.punchMs);
    expect(LEVEL_TEMPO_PROFILE.intermediate.punchMs).toBeGreaterThan(LEVEL_TEMPO_PROFILE.advanced.punchMs);
    expect(LEVEL_TEMPO_PROFILE.beginner.defaultGapSec).toBeGreaterThan(LEVEL_TEMPO_PROFILE.intermediate.defaultGapSec);
    expect(LEVEL_TEMPO_PROFILE.intermediate.defaultGapSec).toBeGreaterThan(LEVEL_TEMPO_PROFILE.advanced.defaultGapSec);
  });

  it('첫 콜아웃 시각은 입문 2.2초 · 중급 1.5초 · 고급 1.2초다', () => {
    expect(LEVEL_FIRST_CALLOUT_MS).toEqual({ beginner: 2200, intermediate: 1500, advanced: 1200 });
    expect(LEVEL_FIRST_CALLOUT_MS.beginner).toBeGreaterThan(LEVEL_FIRST_CALLOUT_MS.intermediate);
    expect(LEVEL_FIRST_CALLOUT_MS.intermediate).toBeGreaterThan(LEVEL_FIRST_CALLOUT_MS.advanced);
  });
});

describe('estimateComboWindowMs — 난이도별 소요 시간 공식', () => {
  it('입문: 원투! 3.57초 · 원투훅! 4.20초 (음성 + 펀치 550ms + 휴식 2.0초)', () => {
    expect(estimateComboWindowMs(SHORT, undefined, { level: 'beginner' })).toBe(3570);
    expect(estimateComboWindowMs(SHORT, undefined, { level: 'beginner' })).toBe(
      COMBO_VOICE_DURATION_MS['b-1-2'] + 2 * 550 + 2000,
    );
    expect(estimateComboWindowMs(TRIO, undefined, { level: 'beginner' })).toBe(4201);
    expect(estimateComboWindowMs(TRIO, undefined, { level: 'beginner' })).toBe(
      COMBO_VOICE_DURATION_MS['b-1-2-3'] + 3 * 550 + 2000,
    );
  });

  it('중급: 원투! 2.45초 · 원투훅! 2.92초 (음성 + 펀치 390ms + 휴식 1.2초)', () => {
    expect(estimateComboWindowMs(SHORT, undefined, { level: 'intermediate' })).toBe(2450);
    expect(estimateComboWindowMs(TRIO, undefined, { level: 'intermediate' })).toBe(2921);
  });

  it('고급: 원투! 1.80초(최소 시간 클램프) · 원투훅! 2.15초 (음성 + 펀치 300ms + 휴식 0.7초)', () => {
    expect(estimateComboWindowMs(SHORT, undefined, { level: 'advanced' })).toBe(1800);
    expect(estimateComboWindowMs(TRIO, undefined, { level: 'advanced' })).toBe(2151);
  });

  it('동일 콤보의 소요 시간은 입문 > 중급 > 고급 순서로 정확히 넓어진다 (원투! · 원투훅! · 6연타)', () => {
    const expected: Record<string, Record<Level, number>> = {
      'b-1-2': { beginner: 3570, intermediate: 2450, advanced: 1800 },
      'b-1-2-3': { beginner: 4201, intermediate: 2921, advanced: 2151 },
      'a-1-2-3-4-3-2': { beginner: 6577, intermediate: 4817, advanced: 3777 },
    };
    for (const target of [SHORT, TRIO, SIX]) {
      const windows = LEVELS.map((level) => estimateComboWindowMs(target, undefined, { level }));
      expect(windows).toEqual(LEVELS.map((level) => expected[target.id][level]));
      expect(windows[0]).toBeGreaterThan(windows[1]);
      expect(windows[1]).toBeGreaterThan(windows[2]);
    }
    // 6연타 = 1277ms + 펀치 6개(난이도별) + 기본 휴식(난이도별)
    expect(estimateComboWindowMs(SIX, undefined, { level: 'beginner' })).toBe(1277 + 6 * 550 + 2000);
    expect(estimateComboWindowMs(SIX, undefined, { level: 'intermediate' })).toBe(1277 + 6 * 390 + 1200);
    expect(estimateComboWindowMs(SIX, undefined, { level: 'advanced' })).toBe(1277 + 6 * 300 + 700);
  });

  it('슬립·위빙(방어 동작)은 난이도별 defenseMs 로 계산한다 (8연타)', () => {
    expect(estimateComboWindowMs(LONG, undefined, { level: 'beginner' })).toBe(1905 + 6 * 550 + 2 * 720 + 2000); // 8645
    expect(estimateComboWindowMs(LONG, undefined, { level: 'intermediate' })).toBe(1905 + 6 * 390 + 2 * 520 + 1200); // 6485
    expect(estimateComboWindowMs(LONG, undefined, { level: 'advanced' })).toBe(1905 + 6 * 300 + 2 * 420 + 700); // 5245
    expect([8645, 6485, 5245]).toEqual(
      LEVELS.map((level) => estimateComboWindowMs(LONG, undefined, { level })),
    );
  });

  it('level 옵션을 생략하면 combo.level 을 쓰고, 둘 다 없으면 intermediate 로 계산한다', () => {
    // SHORT 는 beginner 콤보 → 옵션 없이도 입문 프로필(3570)
    expect(estimateComboWindowMs(SHORT)).toBe(3570);
    // MID 는 intermediate 콤보 → 중급 프로필 (585 + 3*390 + 1200 = 2955)
    expect(estimateComboWindowMs(MID)).toBe(2955);
    // 레벨이 없는 콤보 객체는 intermediate 폴백 (470 + 2*390 + 1200 = 2450)
    const noLevel = { id: SHORT.id, tokens: SHORT.tokens };
    expect(estimateComboWindowMs(noLevel)).toBe(2450);
    // 옵션이 combo.level 보다 우선한다
    expect(estimateComboWindowMs(SHORT, undefined, { level: 'advanced' })).toBe(1800);
  });

  it('내 콤보(녹음 없음)는 토큰당 420ms 로 음성 길이를 추정하고 난이도 프로필을 적용한다', () => {
    expect(CUSTOM_VOICE_TOKEN_MS).toBe(420);
    // 내 콤보(level: beginner) 기본: 2*420 + 2*550 + 2000 = 3940
    expect(estimateComboWindowMs(CUSTOM)).toBe(3940);
    // 옵션으로 고급 적용: 840 + 2*300 + 700 = 2140
    expect(estimateComboWindowMs(CUSTOM, undefined, { level: 'advanced' })).toBe(2140);
  });

  it('난이도별 최소 시간(입문 3.2초 · 중급 2.2초 · 고급 1.8초)을 항상 보장한다', () => {
    // 투·훅! (410ms, 2펀치) 에 휴식 0초
    expect(estimateComboWindowMs(TINY, 0, { level: 'beginner' })).toBe(3200);
    expect(estimateComboWindowMs(TINY, 0, { level: 'intermediate' })).toBe(2200);
    expect(estimateComboWindowMs(TINY, 0, { level: 'advanced' })).toBe(1800);
    // 고급 기본 휴식 0.7초: 410 + 600 + 700 = 1710 → 최소 1800
    expect(estimateComboWindowMs(TINY, undefined, { level: 'advanced' })).toBe(1800);
    // 입문 최소 3200 은 휴식을 0.6초로 줄여도 유지된다: 470 + 1100 + 600 = 2170 → 3200
    expect(estimateComboWindowMs(SHORT, 0.6, { level: 'beginner' })).toBe(3200);
  });

  it('휴식 수동 오버라이드(0초·0.6초·3.5초)를 반영하고, NaN 은 난이도 기본 휴식으로 계산한다', () => {
    const base = COMBO_VOICE_DURATION_MS['b-1-2'] + 2 * 550; // 1570
    expect(estimateComboWindowMs(SHORT, 3.5, { level: 'beginner' })).toBe(base + 3500); // 5070
    expect(estimateComboWindowMs(SHORT, 2.0, { level: 'beginner' })).toBe(base + 2000); // 3570
    expect(estimateComboWindowMs(SHORT, Number.NaN, { level: 'beginner' })).toBe(base + 2000); // 3570
    // 음수 휴식은 0으로 취급 → 최소 시간 클램프
    expect(estimateComboWindowMs(SHORT, -5, { level: 'beginner' })).toBe(3200);
    // 6연타 고급: 1277 + 1800 + 600 = 3677 (0.6초), +0 = 3077
    expect(estimateComboWindowMs(SIX, 0.6, { level: 'advanced' })).toBe(3677);
    expect(estimateComboWindowMs(SIX, 0, { level: 'advanced' })).toBe(3077);
  });
});

describe('comboCallout — 난이도별 동적 콜아웃 컨트롤러', () => {
  it('startRound 전에는 poll 해도 아무것도 나오지 않고 nextAtMs 도 없다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60);
    expect(controller.poll(10000)).toBeNull();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.currentCombo).toBeNull();
  });

  it('레벨을 생략하면 중급으로 동작한다: 첫 콜아웃 1.5초 · 휴식 1.2초 · 원투! 2.45초', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60);
    expect(controller.level).toBe('intermediate');
    expect(controller.profile).toBe(LEVEL_TEMPO_PROFILE.intermediate);
    expect(controller.firstCalloutMs).toBe(1500);
    expect(controller.recoveryGapSec).toBe(1.2);

    controller.startRound();
    expect(controller.nextAtMs).toBe(1500);
    expect(controller.poll(0)).toBeNull();
    expect(controller.poll(1499)).toBeNull();

    const first = controller.poll(1500);
    expect(first).toBe(SHORT);
    expect(controller.currentCombo).toBe(first);
    expect(controller.lastComboWindowMs).toBe(2450);
    expect(controller.nextAtMs).toBe(1500 + 2450);

    // 같은 시각 다시 호출하면 다음 콜아웃 전이므로 null
    expect(controller.poll(1500)).toBeNull();
    expect(controller.poll(3949)).toBeNull();
    expect(controller.poll(3950)).toBe(SHORT);
  });

  it('입문 컨트롤러: 첫 콜아웃 2.2초 · 원투! 간격 3.57초', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60, { level: 'beginner' });
    expect(controller.level).toBe('beginner');
    expect(controller.profile.label).toBe('여유 템포');
    expect(controller.firstCalloutMs).toBe(2200);
    expect(controller.recoveryGapSec).toBe(2.0);

    controller.startRound();
    expect(controller.nextAtMs).toBe(2200);
    expect(controller.poll(2199)).toBeNull();
    expect(controller.poll(2200)).toBe(SHORT);
    expect(controller.lastComboWindowMs).toBe(3570);
    expect(controller.nextAtMs).toBe(2200 + 3570);
  });

  it('고급 컨트롤러: 첫 콜아웃 1.2초 · 원투! 간격 1.80초', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60, { level: 'advanced' });
    expect(controller.level).toBe('advanced');
    expect(controller.profile.label).toBe('빠른 템포');
    expect(controller.firstCalloutMs).toBe(1200);
    expect(controller.recoveryGapSec).toBe(0.7);

    controller.startRound();
    expect(controller.nextAtMs).toBe(1200);
    expect(controller.poll(1200)).toBe(SHORT);
    expect(controller.lastComboWindowMs).toBe(1800);
    expect(controller.nextAtMs).toBe(1200 + 1800);
  });

  it('컨트롤러가 뽑은 동일 콤보의 간격이 입문 > 중급 > 고급 순으로 정확히 넓어진다', () => {
    const expected: Record<string, Record<Level, number>> = {
      'b-1-2': { beginner: 3570, intermediate: 2450, advanced: 1800 },
      'b-1-2-3': { beginner: 4201, intermediate: 2921, advanced: 2151 },
      'a-1-2-3-4-3-2': { beginner: 6577, intermediate: 4817, advanced: 3777 },
    };
    for (const target of [SHORT, TRIO, SIX]) {
      const intervals = LEVELS.map((level) => {
        const controller = new ComboCalloutController(fixedPicker(target), 60, { level });
        controller.startRound();
        expect(controller.poll(controller.firstCalloutMs)).toBe(target);
        expect(controller.nextAtMs).toBe(controller.firstCalloutMs + controller.lastComboWindowMs);
        return controller.lastComboWindowMs;
      });
      expect(intervals).toEqual(LEVELS.map((level) => expected[target.id][level]));
      expect(intervals[0]).toBeGreaterThan(intervals[1]);
      expect(intervals[1]).toBeGreaterThan(intervals[2]);
    }
  });

  it('recoveryGapSec 수동 오버라이드가 있으면 난이도 기본 휴식 대신 그 값을 쓴다', () => {
    const auto = new ComboCalloutController(fixedPicker(SIX), 60, { level: 'beginner' });
    auto.startRound();
    auto.poll(2200);
    expect(auto.lastComboWindowMs).toBe(6577); // 기본 휴식 2.0초

    const manual = new ComboCalloutController(fixedPicker(SIX), 60, { level: 'beginner', recoveryGapSec: 0.6 });
    expect(manual.recoveryGapSec).toBe(0.6);
    manual.startRound();
    manual.poll(2200);
    expect(manual.lastComboWindowMs).toBe(1277 + 6 * 550 + 600); // 5177
    expect(manual.nextAtMs).toBe(2200 + 5177);
  });

  it('poll 간격이 벌어져도 콤보는 한 번만 뽑고, 다음 시각은 실제 호출 시점 기준으로 계산한다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60); // 중급 2450
    controller.startRound();
    const due = controller.poll(10000); // 1.5초 시각을 한참 넘겨 도착
    expect(due).toBe(SHORT);
    expect(controller.nextAtMs).toBe(10000 + 2450);
    expect(controller.poll(10000)).toBeNull();
  });

  it('라운드 종료 1.8초 전을 넘긴 poll 은 콤보를 부르지 않는다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 10); // cutoff = 8200
    controller.startRound();
    const tooLate = controller.poll(10000 - ROUND_END_CUTOFF_MS + 1); // 8201ms
    expect(tooLate).toBeNull();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.poll(8100)).toBeNull();
  });

  it('다음 콜아웃 시각이 라운드 종료 1.8초 전을 넘으면 nextAtMs 가 null 이 된다 (중급·휴식 1.1초)', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 10, {
      level: 'intermediate',
      recoveryGapSec: 1.1,
    }); // cutoff 8200, 원투! 간격 2350
    controller.startRound();
    expect(controller.poll(1500)).toBe(SHORT); // next = 3850
    expect(controller.nextAtMs).toBe(3850);
    expect(controller.poll(3850)).toBe(SHORT); // next = 6200
    expect(controller.nextAtMs).toBe(6200);
    expect(controller.poll(6200)).toBe(SHORT); // next = 8550 > 8200
    expect(controller.nextAtMs).toBeNull();
    expect(controller.poll(8550)).toBeNull();
  });

  it('아주 짧은 라운드는 난이도별 첫 콜아웃 시각조차 확보되지 않으면 일정이 없다', () => {
    // 입문은 첫 콜아웃 2200ms → 3초 라운드(cutoff 1200)에는 콜아웃 없음
    const beginnerShort = new ComboCalloutController(fixedPicker(SHORT), 3, { level: 'beginner' });
    beginnerShort.startRound();
    expect(beginnerShort.nextAtMs).toBeNull();
    expect(beginnerShort.poll(2000)).toBeNull();

    // 고급은 첫 콜아웃 1200ms → 3초 라운드(cutoff 1200)에 정확히 첫 콜아웃이 들어온다
    const advancedShort = new ComboCalloutController(fixedPicker(SHORT), 3, { level: 'advanced' });
    advancedShort.startRound();
    expect(advancedShort.nextAtMs).toBe(1200);
    expect(advancedShort.poll(1200)).toBe(SHORT);

    expect(new ComboCalloutController(fixedPicker(SHORT), 1, { level: 'beginner' }).nextAtMs).toBeNull();
  });

  it('시드 선택기로 60초 입문 라운드를 돌리면 매번 직전 콤보의 소요 시간만큼만 쉬고, 종료 1.8초 전에 멈춘다', () => {
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'sangmyung',
      rng: createSeededRng(11),
    });
    const controller = new ComboCalloutController(picker, 60, { level: 'beginner' });
    controller.startRound();

    const calls: { at: number; combo: Combo }[] = [];
    for (let t = 0; t <= 60000; t += 100) {
      const picked = controller.poll(t);
      if (picked) calls.push({ at: t, combo: picked });
    }

    expect(calls.length).toBeGreaterThanOrEqual(10);
    expect(calls[0].at).toBe(2200);
    for (let i = 1; i < calls.length; i++) {
      const windowMs = estimateComboWindowMs(calls[i - 1].combo, 2.0, { level: 'beginner' });
      const gap = calls[i].at - calls[i - 1].at;
      // 100ms 폴링 오차를 감안해도 소요 시간보다 짧게 다음 콤보가 나오지 않는다
      expect(gap).toBeGreaterThanOrEqual(windowMs);
      expect(gap).toBeLessThan(windowMs + 100);
      expect(calls[i].combo.level).toBe('beginner');
      expect(calls[i].combo.id).not.toBe(calls[i - 1].combo.id);
    }
    for (const call of calls) {
      expect(call.at).toBeLessThanOrEqual(60000 - ROUND_END_CUTOFF_MS);
    }
    expect(controller.nextAtMs).toBeNull();
  });

  it('startRound 를 다시 부르면 첫 시각/현재 콤보가 초기화되고, reset() 은 전부 비운다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 30, { level: 'beginner' });
    controller.startRound();
    controller.poll(2200);
    expect(controller.currentCombo).toBe(SHORT);
    controller.startRound();
    expect(controller.currentCombo).toBeNull();
    expect(controller.nextAtMs).toBe(2200);
    expect(controller.lastComboWindowMs).toBe(0);

    controller.poll(2200);
    controller.reset();
    expect(controller.currentCombo).toBeNull();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.poll(60000)).toBeNull();
  });

  it('음수/NaN 경과 시간은 무시하고, 잘못된 휴식 값은 해당 난이도 기본 휴식으로 보정한다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 30, {
      level: 'intermediate',
      recoveryGapSec: Number.NaN,
    });
    expect(controller.recoveryGapSec).toBe(1.2);
    controller.startRound();
    expect(controller.poll(-100)).toBeNull();
    expect(controller.poll(Number.NaN)).toBeNull();
    expect(controller.nextAtMs).toBe(1500);
    expect(controller.poll(1500)).toBe(SHORT);
    expect(controller.nextAtMs).toBe(1500 + 2450);

    // 음수 휴식은 0으로 취급 → 중급 최소 2.2초 보장: 1500 + 2200
    const negative = new ComboCalloutController(fixedPicker(SHORT), 30, {
      level: 'intermediate',
      recoveryGapSec: -5,
    });
    expect(negative.recoveryGapSec).toBe(0);
    negative.startRound();
    expect(negative.poll(1500)).toBe(SHORT);
    expect(negative.nextAtMs).toBe(1500 + 2200);
  });

  it('내 콤보(녹음 없음)도 토큰 추정 음성 길이와 난이도 프로필로 동적으로 스케줄된다', () => {
    const controller = new ComboCalloutController(fixedPicker(CUSTOM), 60, { level: 'beginner' });
    controller.startRound();
    expect(controller.poll(2200)).toBe(CUSTOM);
    expect(controller.nextAtMs).toBe(2200 + 3940);
  });
});
