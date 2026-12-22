import { describe, expect, it } from 'vitest';
import {
  ComboCalloutController,
  DEFENSE_EXECUTE_MS,
  FIRST_CALLOUT_MS,
  MIN_COMBO_WINDOW_MS,
  PUNCH_EXECUTE_MS,
  ROUND_END_CUTOFF_MS,
  estimateComboWindowMs,
} from '../src/core/comboCallout';
import { createComboPicker, createSeededRng, type ComboPicker } from '../src/core/comboPicker';
import { getComboById } from '../src/core/combos';
import { COMBO_VOICE_DURATION_MS } from '../src/audio/voiceDurations';
import type { Combo } from '../src/core/types';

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

const SHORT = combo('b-1-2'); // 원투! (2펀치)
const LONG = combo('a-1-2-3-2-slip-weave-4-3'); // 8연타 (펀치 6 + 슬립·위빙 2)
const CUSTOM: Combo = {
  id: 'custom-test',
  level: 'beginner',
  name: '내 콤보',
  tokens: ['jab', 'straight'],
  hint: '힌트',
  custom: true,
};

describe('comboCallout — 콤보 소요 시간 공식', () => {
  it('짧은 원투(원투!)는 음성 0.6초 + 동작 0.7초 + 휴식 1.1초 ≈ 2.4초를 확보한다', () => {
    const windowMs = estimateComboWindowMs(SHORT, 1.1);
    expect(windowMs).toBe(COMBO_VOICE_DURATION_MS['b-1-2'] + 2 * PUNCH_EXECUTE_MS + 1100);
    expect(windowMs).toBeGreaterThanOrEqual(2000);
    expect(windowMs).toBeLessThanOrEqual(3000);
  });

  it('긴 6~8타 콤보는 짧은 콤보보다 훨씬 긴 시간(5~6초대)을 확보한다', () => {
    const shortMs = estimateComboWindowMs(SHORT, 1.1);
    const longMs = estimateComboWindowMs(LONG, 1.1);
    expect(LONG.tokens.filter((t) => t === 'slip' || t === 'weave')).toHaveLength(2);
    expect(longMs).toBe(
      COMBO_VOICE_DURATION_MS[LONG.id] + 6 * PUNCH_EXECUTE_MS + 2 * DEFENSE_EXECUTE_MS + 1100,
    );
    expect(longMs).toBeGreaterThan(shortMs + 2500);
    expect(longMs).toBeLessThanOrEqual(8000);
  });

  it('내 콤보(녹음 없음)는 토큰당 420ms 로 음성 길이를 추정한다', () => {
    expect(estimateComboWindowMs(CUSTOM, 1.1)).toBe(2 * 420 + 2 * PUNCH_EXECUTE_MS + 1100);
  });

  it('최소 1800ms 를 항상 보장한다', () => {
    expect(estimateComboWindowMs(CUSTOM, 0)).toBe(MIN_COMBO_WINDOW_MS);
    expect(estimateComboWindowMs(SHORT, 0)).toBe(MIN_COMBO_WINDOW_MS); // 612 + 700 = 1312 → 1800
    expect(MIN_COMBO_WINDOW_MS).toBe(1800);
  });

  it('휴식 값이 잘못됐으면 기본 1.1초로 계산하고, 0.6/2.0/3.0초 설정을 반영한다', () => {
    const base = COMBO_VOICE_DURATION_MS['b-1-2'] + 2 * PUNCH_EXECUTE_MS;
    expect(estimateComboWindowMs(SHORT, Number.NaN)).toBe(base + 1100);
    expect(estimateComboWindowMs(SHORT, 0.6)).toBe(base + 600);
    expect(estimateComboWindowMs(SHORT, 2.0)).toBe(base + 2000);
    expect(estimateComboWindowMs(SHORT, 3.0)).toBe(base + 3000);
    // 음수 휴식은 0으로 취급
    expect(estimateComboWindowMs(SHORT, -5)).toBe(Math.max(MIN_COMBO_WINDOW_MS, base));
  });
});

describe('comboCallout — 동적·타이트한 콜아웃 컨트롤러', () => {
  it('startRound 전에는 poll 해도 아무것도 나오지 않고 nextAtMs 도 없다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60);
    expect(controller.poll(10000)).toBeNull();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.currentCombo).toBeNull();
  });

  it('첫 콜아웃은 라운드 시작 1.5초 뒤에 나오고, 그 콤보의 소요 시간으로 다음 시각을 정한다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60, 1.1);
    controller.startRound();
    expect(controller.nextAtMs).toBe(FIRST_CALLOUT_MS);
    expect(FIRST_CALLOUT_MS).toBe(1500);

    expect(controller.poll(0)).toBeNull();
    expect(controller.poll(1499)).toBeNull();

    const first = controller.poll(1500);
    expect(first).toBe(SHORT);
    expect(controller.currentCombo).toBe(first);
    expect(controller.lastComboWindowMs).toBe(estimateComboWindowMs(SHORT, 1.1));
    expect(controller.nextAtMs).toBe(1500 + estimateComboWindowMs(SHORT, 1.1));

    // 같은 시각 다시 호출하면 다음 콜아웃 전이므로 null
    expect(controller.poll(1500)).toBeNull();
    expect(controller.poll((controller.nextAtMs ?? 0) - 1)).toBeNull();
    expect(controller.poll(controller.nextAtMs ?? 0)).toBe(SHORT);
  });

  it('짧은 원투(원투!)는 ~2.4초 뒤, 긴 8연타는 ~5.8초 뒤에 다음 콤보가 나온다', () => {
    const shortCtrl = new ComboCalloutController(fixedPicker(SHORT), 60, 1.1);
    shortCtrl.startRound();
    shortCtrl.poll(1500);
    const shortInterval = (shortCtrl.nextAtMs ?? 0) - 1500;

    const longCtrl = new ComboCalloutController(fixedPicker(LONG), 60, 1.1);
    longCtrl.startRound();
    longCtrl.poll(1500);
    const longInterval = (longCtrl.nextAtMs ?? 0) - 1500;

    expect(shortInterval).toBeGreaterThanOrEqual(2000);
    expect(shortInterval).toBeLessThanOrEqual(3000);
    expect(longInterval).toBeGreaterThan(shortInterval + 2500);
    expect(longInterval).toBeGreaterThanOrEqual(5000);
  });

  it('poll 간격이 벌어져도 콤보는 한 번만 뽑고, 다음 시각은 실제 호출 시점 기준으로 계산한다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 60, 1.1);
    controller.startRound();
    const due = controller.poll(10000); // 1.5초 시각을 한참 넘겨 도착
    expect(due).toBe(SHORT);
    expect(controller.nextAtMs).toBe(10000 + estimateComboWindowMs(SHORT, 1.1));
    expect(controller.poll(10000)).toBeNull();
  });

  it('라운드 종료 1.8초 전을 넘긴 poll 은 콤보를 부르지 않는다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 10, 1.1); // cutoff = 8200
    controller.startRound();
    const tooLate = controller.poll(10000 - ROUND_END_CUTOFF_MS + 1); // 8201ms
    expect(tooLate).toBeNull();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.poll(8100)).toBeNull();
  });

  it('다음 콜아웃 시각이 라운드 종료 1.8초 전을 넘으면 nextAtMs 가 null 이 된다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 10, 1.1); // cutoff 8200
    controller.startRound();
    expect(controller.poll(1500)).toBe(SHORT); // next = 3912
    expect(controller.nextAtMs).toBe(1500 + estimateComboWindowMs(SHORT, 1.1));
    expect(controller.poll(controller.nextAtMs ?? 0)).toBe(SHORT); // next = 6324
    expect(controller.nextAtMs).toBe(6324);
    expect(controller.poll(6324)).toBe(SHORT); // next = 8736 > 8200
    expect(controller.nextAtMs).toBeNull();
    expect(controller.poll(8736)).toBeNull();
  });

  it('아주 짧은 라운드(3초 이하)는 콜아웃 일정이 없다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 3, 1.1);
    controller.startRound();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.poll(2000)).toBeNull();
    expect(new ComboCalloutController(fixedPicker(SHORT), 1, 1.1).nextAtMs).toBeNull();
  });

  it('시드 선택기로 60초 라운드를 돌리면 매번 직전 콤보의 소요 시간만큼만 쉬고, 종료 1.8초 전에 멈춘다', () => {
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'sangmyung',
      rng: createSeededRng(11),
    });
    const controller = new ComboCalloutController(picker, 60, 1.1);
    controller.startRound();

    const calls: { at: number; combo: Combo }[] = [];
    for (let t = 0; t <= 60000; t += 100) {
      const picked = controller.poll(t);
      if (picked) calls.push({ at: t, combo: picked });
    }

    expect(calls.length).toBeGreaterThanOrEqual(10);
    expect(calls[0].at).toBe(1500);
    for (let i = 1; i < calls.length; i++) {
      const windowMs = estimateComboWindowMs(calls[i - 1].combo, 1.1);
      const gap = calls[i].at - calls[i - 1].at;
      // 100ms 폴링 오차를 감안해도 소요 시간보다 짧게 다음 콤보가 나오지 않는다
      expect(gap).toBeGreaterThanOrEqual(windowMs);
      expect(gap).toBeLessThan(windowMs + 100);
      expect(calls[i].combo.id).not.toBe(calls[i - 1].combo.id);
    }
    for (const call of calls) {
      expect(call.at).toBeLessThanOrEqual(60000 - ROUND_END_CUTOFF_MS);
    }
    expect(controller.nextAtMs).toBeNull();
  });

  it('startRound 를 다시 부르면 첫 시각/현재 콤보가 초기화되고, reset() 은 전부 비운다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 30, 1.1);
    controller.startRound();
    controller.poll(1500);
    expect(controller.currentCombo).toBe(SHORT);
    controller.startRound();
    expect(controller.currentCombo).toBeNull();
    expect(controller.nextAtMs).toBe(FIRST_CALLOUT_MS);
    expect(controller.lastComboWindowMs).toBe(0);

    controller.poll(1500);
    controller.reset();
    expect(controller.currentCombo).toBeNull();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.poll(60000)).toBeNull();
  });

  it('음수/NaN 경과 시간은 무시하고, 잘못된 휴식 값은 기본 1.1초로 보정한다', () => {
    const controller = new ComboCalloutController(fixedPicker(SHORT), 30, Number.NaN);
    expect(controller.recoveryGapSec).toBe(1.1);
    controller.startRound();
    expect(controller.poll(-100)).toBeNull();
    expect(controller.poll(Number.NaN)).toBeNull();
    expect(controller.nextAtMs).toBe(FIRST_CALLOUT_MS);
    expect(controller.poll(1500)).toBe(SHORT);
    expect(controller.nextAtMs).toBe(1500 + estimateComboWindowMs(SHORT, 1.1));
  });

  it('내 콤보(녹음 없음)도 토큰 추정 음성 길이로 동적으로 스케줄된다', () => {
    const controller = new ComboCalloutController(fixedPicker(CUSTOM), 60, 1.1);
    controller.startRound();
    expect(controller.poll(1500)).toBe(CUSTOM);
    expect(controller.nextAtMs).toBe(1500 + estimateComboWindowMs(CUSTOM, 1.1));
  });
});
