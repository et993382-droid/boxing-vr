/**
 * 라운드 중 콤보 콜아웃 스케줄러 (순수 모듈).
 *
 * 라운드 시작 후 첫 콜아웃(2~5초) → comboIntervalSec 간격으로
 * 라운드 종료 1.5초 전까지 콤보를 호출한다.
 */

import { defaultComboIntervalSec } from './timerMachine';
import type { ComboPicker } from './comboPicker';
import type { Combo } from './types';

/** 라운드 중 콤보 콜아웃 시각(ms, 라운드 시작 기준) */
export function buildComboTimesMs(roundSec: number, intervalSec: number): number[] {
  if (!Number.isFinite(roundSec) || roundSec <= 1) return [];
  const safeInterval = Number.isFinite(intervalSec) && intervalSec > 0 ? intervalSec : defaultComboIntervalSec(roundSec);
  const roundMs = roundSec * 1000;
  const intervalMs = Math.max(1000, Math.round(safeInterval * 1000));
  const firstSec = Math.max(2, Math.min(5, Math.floor(roundSec / 4)));
  const firstMs = firstSec * 1000;
  const cutoffMs = roundMs - 1500;

  const times: number[] = [];
  if (firstMs > cutoffMs) {
    // 아주 짧은 라운드는 한 번만
    return roundMs >= 2000 ? [Math.max(0, roundMs - 500)] : [];
  }
  for (let t = firstMs; t <= cutoffMs; t += intervalMs) {
    times.push(t);
  }
  return times;
}

export class ComboCalloutController {
  private timesMs: number[] = [];
  private cursor = 0;
  private current: Combo | null = null;
  private readonly picker: ComboPicker;
  readonly roundSec: number;
  readonly intervalSec: number;

  constructor(picker: ComboPicker, roundSec: number, intervalSec: number = defaultComboIntervalSec(roundSec)) {
    this.picker = picker;
    this.roundSec = roundSec;
    this.intervalSec = intervalSec;
  }

  /** 새 라운드 시작 시 호출: 스케줄을 다시 만들고 직전 콤보를 비운다. */
  startRound(): void {
    this.timesMs = buildComboTimesMs(this.roundSec, this.intervalSec);
    this.cursor = 0;
    this.current = null;
  }

  /**
   * 라운드 경과 시간(ms)을 넘기면, 그 사이에 도래한 콜아웃이 있으면
   * 가장 최근 콤보를 뽑아 반환한다. 없으면 null.
   */
  poll(roundElapsedMs: number): Combo | null {
    if (!Number.isFinite(roundElapsedMs) || roundElapsedMs < 0) return null;
    let due: Combo | null = null;
    while (this.cursor < this.timesMs.length && roundElapsedMs >= this.timesMs[this.cursor]) {
      due = this.picker.pick();
      this.cursor += 1;
    }
    if (due) this.current = due;
    return due;
  }

  get currentCombo(): Combo | null {
    return this.current;
  }

  get schedule(): readonly number[] {
    return this.timesMs;
  }

  get remainingCount(): number {
    return Math.max(0, this.timesMs.length - this.cursor);
  }

  get nextAtMs(): number | null {
    return this.cursor < this.timesMs.length ? this.timesMs[this.cursor] : null;
  }

  reset(): void {
    this.timesMs = [];
    this.cursor = 0;
    this.current = null;
  }
}
