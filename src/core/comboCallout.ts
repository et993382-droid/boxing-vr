/**
 * 라운드 중 콤보 콜아웃 스케줄러 (순수 모듈).
 *
 * 고정 간격으로 시각을 미리 찍어 두지 않는다.
 * - 라운드 시작 1.5초 뒤 첫 콤보를 부른다.
 * - 방금 부른 콤보의 실제 소요 시간(녹음 음성 길이 + 동작 시간 + 설정된 휴식)만큼만
 *   확보하고 곧바로 다음 콤보를 부른다. (타이트한 템포)
 * - 라운드 종료 1.8초 전까지만 호출한다.
 */

import { PUNCH_TOKENS } from './combos';
import { defaultComboIntervalSec } from './timerMachine';
import { getComboVoiceDurationMs } from '../audio/voiceDurations';
import type { ComboPicker } from './comboPicker';
import type { Combo } from './types';

/** 라운드 시작 후 첫 콤보 콜아웃 시각(ms) */
export const FIRST_CALLOUT_MS = 1500;
/** 라운드 종료 전 콜아웃을 멈추는 여유(ms) */
export const ROUND_END_CUTOFF_MS = 1800;
/** 어떤 콤보라도 최소한 확보하는 시간(ms) */
export const MIN_COMBO_WINDOW_MS = 1800;
/** 펀치 1개를 치는 데 걸리는 동작 시간(ms) */
export const PUNCH_EXECUTE_MS = 350;
/** 슬립·위빙 1개를 하는 데 걸리는 동작 시간(ms) */
export const DEFENSE_EXECUTE_MS = 480;
/** 녹음 음성이 없는 내 콤보의 토큰당 추정 발화 시간(ms) */
export const CUSTOM_VOICE_TOKEN_MS = 420;

export type CalloutCombo = Pick<Combo, 'id' | 'tokens'>;

/**
 * 콤보 하나가 차지하는 시간(ms) = 음성 길이 + 실제 동작 시간 + 콤보 간 휴식.
 *
 * - 음성: 기본 콤보는 실측 durationMs, 내 콤보는 tokens.length * 420ms 추정
 * - 동작: punch 350ms, defense 480ms
 * - 휴식: 사용자 설정(기본 1.1초)
 * - 최소 MIN_COMBO_WINDOW_MS(1800ms) 보장
 */
export function estimateComboWindowMs(
  combo: CalloutCombo,
  recoveryGapSec: number = defaultComboIntervalSec(),
): number {
  const voiceMs = getComboVoiceDurationMs(combo.id) ?? combo.tokens.length * CUSTOM_VOICE_TOKEN_MS;
  const executeMs = combo.tokens.reduce(
    (sum, token) => sum + (PUNCH_TOKENS[token].kind === 'defense' ? DEFENSE_EXECUTE_MS : PUNCH_EXECUTE_MS),
    0,
  );
  const gapMs = Number.isFinite(recoveryGapSec)
    ? Math.max(0, recoveryGapSec) * 1000
    : defaultComboIntervalSec() * 1000;
  return Math.max(MIN_COMBO_WINDOW_MS, Math.round(voiceMs + executeMs + gapMs));
}

export class ComboCalloutController {
  private nextAt: number | null = null;
  private current: Combo | null = null;
  private lastWindowMs = 0;
  private readonly picker: ComboPicker;
  private readonly roundMs: number;
  private readonly cutoffMs: number;
  readonly roundSec: number;
  /** 콤보 간 휴식(초) — 콤보 음성+동작 뒤에만 이만큼 쉰다 */
  readonly recoveryGapSec: number;

  constructor(
    picker: ComboPicker,
    roundSec: number,
    recoveryGapSec: number = defaultComboIntervalSec(roundSec),
  ) {
    this.picker = picker;
    this.roundSec = roundSec;
    this.roundMs = Number.isFinite(roundSec) && roundSec > 0 ? roundSec * 1000 : 0;
    this.recoveryGapSec =
      Number.isFinite(recoveryGapSec) && recoveryGapSec >= 0
        ? recoveryGapSec
        : defaultComboIntervalSec(roundSec);
    this.cutoffMs = this.roundMs - ROUND_END_CUTOFF_MS;
  }

  /** 새 라운드 시작 시 호출: 첫 콜아웃 시각(1.5초)으로 되돌리고 직전 콤보를 비운다. */
  startRound(): void {
    this.current = null;
    this.lastWindowMs = 0;
    this.nextAt = FIRST_CALLOUT_MS <= this.cutoffMs ? FIRST_CALLOUT_MS : null;
  }

  /**
   * 라운드 경과 시간(ms)을 넘기면, 다음 콜아웃 시각에 도달했을 때 콤보를 하나 뽑아
   * 방금 뽑은 콤보의 실제 소요 시간으로 다음 콜아웃 시각을 다시 계산한다.
   * 아직 도래하지 않았거나 라운드 종료 1.8초 전을 넘겼으면 null.
   */
  poll(roundElapsedMs: number): Combo | null {
    if (!Number.isFinite(roundElapsedMs) || roundElapsedMs < 0) return null;
    if (this.nextAt === null) return null;
    if (roundElapsedMs < this.nextAt) return null;
    if (roundElapsedMs > this.cutoffMs) {
      this.nextAt = null;
      return null;
    }

    const combo = this.picker.pick();
    this.current = combo;
    const windowMs = estimateComboWindowMs(combo, this.recoveryGapSec);
    this.lastWindowMs = windowMs;
    const next = roundElapsedMs + windowMs;
    this.nextAt = next <= this.cutoffMs ? next : null;
    return combo;
  }

  get currentCombo(): Combo | null {
    return this.current;
  }

  /** 직전에 뽑은 콤보가 확보한 소요 시간(ms) */
  get lastComboWindowMs(): number {
    return this.lastWindowMs;
  }

  /** 다음 콜아웃 시각(ms). 라운드가 끝났거나 아직 startRound 전이면 null */
  get nextAtMs(): number | null {
    return this.nextAt;
  }

  reset(): void {
    this.nextAt = null;
    this.current = null;
    this.lastWindowMs = 0;
  }
}
