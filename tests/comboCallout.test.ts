import { describe, expect, it } from 'vitest';
import { ComboCalloutController, buildComboTimesMs } from '../src/core/comboCallout';
import { createComboPicker, createSeededRng } from '../src/core/comboPicker';

describe('comboCallout — 콜아웃 시각 스케줄', () => {
  it('라운드 길이/간격별 콜아웃 시각이 명세대로 계산된다', () => {
    expect(buildComboTimesMs(60, 15)).toEqual([5000, 20000, 35000, 50000]);
    expect(buildComboTimesMs(30, 10)).toEqual([5000, 15000, 25000]);
    expect(buildComboTimesMs(120, 20)).toEqual([5000, 25000, 45000, 65000, 85000, 105000]);
    expect(buildComboTimesMs(180, 20)).toEqual([5000, 25000, 45000, 65000, 85000, 105000, 125000, 145000, 165000]);
    expect(buildComboTimesMs(15, 10)).toEqual([3000, 13000]);
    expect(buildComboTimesMs(10, 10)).toEqual([2000]);
  });

  it('아주 짧거나 잘못된 라운드 길이는 빈 스케줄을 낸다', () => {
    expect(buildComboTimesMs(1, 10)).toEqual([]);
    expect(buildComboTimesMs(0, 10)).toEqual([]);
    expect(buildComboTimesMs(-5, 10)).toEqual([]);
    expect(buildComboTimesMs(Number.NaN, 10)).toEqual([]);
  });

  it('모든 시각은 라운드 종료 1.5초 전 이내이며 오름차순이다', () => {
    for (const roundSec of [15, 30, 45, 60, 90, 120, 180, 300]) {
      for (const interval of [5, 10, 15, 20, 30]) {
        const times = buildComboTimesMs(roundSec, interval);
        expect(times.length).toBeGreaterThanOrEqual(1);
        for (let i = 0; i < times.length; i++) {
          expect(times[i]).toBeLessThanOrEqual(roundSec * 1000 - 1500);
          if (i > 0) expect(times[i]).toBeGreaterThan(times[i - 1]);
        }
      }
    }
  });

  it('간격이 1초 미만이면 최소 1초 간격으로 보정한다', () => {
    const times = buildComboTimesMs(6, 0.2);
    expect(times).toEqual([2000, 3000, 4000]);
  });
});

describe('comboCallout — 콜아웃 컨트롤러', () => {
  function makeController(roundSec = 60, intervalSec = 15) {
    const picker = createComboPicker({
      level: 'beginner',
      coachId: 'sangmyung',
      rng: createSeededRng(11),
    });
    return { picker, controller: new ComboCalloutController(picker, roundSec, intervalSec) };
  }

  it('startRound 전에는 poll 해도 아무것도 나오지 않는다', () => {
    const { controller } = makeController();
    expect(controller.poll(10000)).toBeNull();
    expect(controller.schedule).toEqual([]);
  });

  it('도래한 시각에만 콤보를 반환하고 같은 시각을 반복 호출해도 다시 뽑지 않는다', () => {
    const { controller } = makeController(60, 15);
    controller.startRound();
    expect(controller.schedule).toEqual([5000, 20000, 35000, 50000]);
    expect(controller.nextAtMs).toBe(5000);
    expect(controller.remainingCount).toBe(4);

    expect(controller.poll(0)).toBeNull();
    expect(controller.poll(4999)).toBeNull();

    const first = controller.poll(5000);
    expect(first).not.toBeNull();
    expect(controller.currentCombo).toBe(first);
    expect(controller.nextAtMs).toBe(20000);
    expect(controller.remainingCount).toBe(3);

    // 같은 시각 재호출 → null
    expect(controller.poll(5000)).toBeNull();
    expect(controller.poll(19999)).toBeNull();

    const second = controller.poll(20000);
    expect(second).not.toBeNull();
    expect(second!.id).not.toBe(first!.id);
    expect(controller.currentCombo).toBe(second);
  });

  it('poll 간격이 벌어지면 그 사이 도래한 콜아웃 중 가장 최근 콤보 하나만 돌려준다', () => {
    const { controller } = makeController(60, 15);
    controller.startRound();
    const due = controller.poll(40000); // 5s, 20s, 35s 세 번 도래
    expect(due).not.toBeNull();
    expect(controller.nextAtMs).toBe(50000);
    expect(controller.remainingCount).toBe(1);
    expect(controller.currentCombo).toBe(due);
  });

  it('스케줄을 모두 소진하면 null 을 반환한다', () => {
    const { controller } = makeController(30, 10);
    controller.startRound();
    expect(controller.poll(5000)).not.toBeNull();
    expect(controller.poll(15000)).not.toBeNull();
    expect(controller.poll(25000)).not.toBeNull();
    expect(controller.poll(29000)).toBeNull();
    expect(controller.nextAtMs).toBeNull();
    expect(controller.remainingCount).toBe(0);
  });

  it('startRound 를 다시 부르면 커서/현재 콤보/스케줄이 새로 시작된다', () => {
    const { controller } = makeController(30, 10);
    controller.startRound();
    controller.poll(5000);
    controller.startRound();
    expect(controller.currentCombo).toBeNull();
    expect(controller.nextAtMs).toBe(5000);
    expect(controller.remainingCount).toBe(3);
  });

  it('reset() 은 스케줄과 현재 콤보를 모두 비운다', () => {
    const { controller } = makeController(30, 10);
    controller.startRound();
    controller.poll(5000);
    controller.reset();
    expect(controller.schedule).toEqual([]);
    expect(controller.currentCombo).toBeNull();
    expect(controller.poll(60000)).toBeNull();
  });

  it('음수/NaN 경과 시간은 무시한다', () => {
    const { controller } = makeController(30, 10);
    controller.startRound();
    expect(controller.poll(-100)).toBeNull();
    expect(controller.poll(Number.NaN)).toBeNull();
    expect(controller.remainingCount).toBe(3);
  });
});
