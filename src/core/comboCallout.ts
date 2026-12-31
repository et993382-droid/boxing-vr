/**
 * 라운드 중 콤보 콜아웃 스케줄러 (순수 모듈).
 *
 * 고정 간격으로 시각을 미리 찍어 두지 않는다.
 * - 라운드 시작 뒤 난이도별 첫 콜아웃 시각(입문 2.2초 · 중급 1.5초 · 고급 1.2초)에 첫 콤보를 부른다.
 * - 방금 부른 콤보의 실제 소요 시간(녹음 음성 길이 + 난이도별 동작 시간 + 콤보 간 휴식)만큼만
 *   확보하고 곧바로 다음 콤보를 부른다. (난이도에 따른 템포 조절)
 * - 음성 재생 속도는 건드리지 않고(항상 1.0x), 동작·휴식 간격만 난이도에 맞춰 조절한다.
 * - 라운드 종료 1.8초 전까지만 호출한다.
 */

import { DEFAULT_COACH_ID, isCoachId } from './coaches';
import { PUNCH_TOKENS } from './combos';
import { getComboVoiceDurationMs } from '../audio/voiceDurations';
import { t } from '../i18n';
import type { ComboPicker } from './comboPicker';
import type { CoachId, Combo, Level } from './types';

export interface LevelTempoProfile {
  /** 펀치 1개를 치는 데 걸리는 동작 시간(ms) */
  punchMs: number;
  /** 슬립·위빙 1개를 하는 데 걸리는 동작 시간(ms) */
  defenseMs: number;
  /** 콤보 음성+동작 뒤에 쉬는 기본 휴식(초) */
  defaultGapSec: number;
  /** 어떤 콤보라도 최소한 확보하는 시간(ms) */
  minWindowMs: number;
  /** UI에 표시하는 템포 이름 */
  label: string;
}

/**
 * 난이도별 콤보 템포 프로필.
 * - 입문: 여유 템포 (펀치 550ms · 방어 720ms · 기본 휴식 2.0초 · 최소 3.2초)
 * - 중급: 보통 템포 (펀치 390ms · 방어 520ms · 기본 휴식 1.2초 · 최소 2.2초)
 * - 고급: 빠른 템포 (펀치 300ms · 방어 420ms · 기본 휴식 0.7초 · 최소 1.8초)
 */
export const LEVEL_TEMPO_PROFILE: Record<Level, LevelTempoProfile> = {
  beginner: { punchMs: 550, defenseMs: 720, defaultGapSec: 2.0, minWindowMs: 3200, label: '여유 템포' },
  intermediate: { punchMs: 390, defenseMs: 520, defaultGapSec: 1.2, minWindowMs: 2200, label: '보통 템포' },
  advanced: { punchMs: 300, defenseMs: 420, defaultGapSec: 0.7, minWindowMs: 1800, label: '빠른 템포' },
};

/** 난이도별 라운드 시작 후 첫 콤보 콜아웃 시각(ms) */
export const LEVEL_FIRST_CALLOUT_MS: Record<Level, number> = {
  beginner: 2200,
  intermediate: 1500,
  advanced: 1200,
};

/** 현재 로케일의 템포 라벨 ('여유 템포' / 'Easy tempo' …) */
export function getTempoLabel(level?: Level | null): string {
  return t(`tempo.${resolveTempoLevel(level)}`);
}

/** 레벨 미지정 호출 호환용 기본 첫 콜아웃 시각(중급 1.5초) */
export const FIRST_CALLOUT_MS = LEVEL_FIRST_CALLOUT_MS.intermediate;
/** 라운드 종료 전 콜아웃을 멈추는 여유(ms) */
export const ROUND_END_CUTOFF_MS = 1800;
/** 녹음 음성이 없는 내 콤보의 토큰당 추정 발화 시간(ms) */
export const CUSTOM_VOICE_TOKEN_MS = 420;

export type CalloutCombo = Pick<Combo, 'id' | 'tokens'> & { level?: Level };

export interface EstimateComboWindowOptions {
  /** 템포 프로필 난이도. 미지정 시 combo.level, 그것도 없으면 'intermediate' */
  level?: Level;
  /** 코치별 보이스 팩 길이(ms)를 쓸 코치 id. 미지정 시 기본(권도건 관장님 · Charon) */
  coachId?: CoachId | string | null;
}

/** 난이도 문자열을 안전하게 프로필 레벨로 바꾼다. */
export function resolveTempoLevel(level?: Level | null): Level {
  return level === 'beginner' || level === 'intermediate' || level === 'advanced' ? level : 'intermediate';
}

/** 해당 난이도의 템포 프로필을 반환한다. */
export function getLevelTempoProfile(level?: Level | null): LevelTempoProfile {
  return LEVEL_TEMPO_PROFILE[resolveTempoLevel(level)];
}

/**
 * 콤보 하나가 차지하는 시간(ms) = 음성 길이 + 실제 동작 시간 + 콤보 간 휴식.
 *
 * - 레벨: options.level → combo.level → 'intermediate' 순으로 결정
 * - 음성: 기본 콤보는 실측 durationMs, 내 콤보는 tokens.length * 420ms 추정
 * - 동작: 해당 난이도 프로필의 punchMs / defenseMs
 * - 휴식: recoveryGapSec(수동 오버라이드) 또는 해당 난이도의 defaultGapSec
 * - 최소 해당 난이도의 minWindowMs 보장
 */
export function estimateComboWindowMs(
  combo: CalloutCombo,
  recoveryGapSec?: number,
  options: EstimateComboWindowOptions = {},
): number {
  const level = resolveTempoLevel(options.level ?? combo.level);
  const profile = LEVEL_TEMPO_PROFILE[level];
  const voiceMs = getComboVoiceDurationMs(combo.id, options.coachId) ?? combo.tokens.length * CUSTOM_VOICE_TOKEN_MS;
  const executeMs = combo.tokens.reduce(
    (sum, token) => sum + (PUNCH_TOKENS[token].kind === 'defense' ? profile.defenseMs : profile.punchMs),
    0,
  );
  const gapSec =
    typeof recoveryGapSec === 'number' && Number.isFinite(recoveryGapSec)
      ? Math.max(0, recoveryGapSec)
      : profile.defaultGapSec;
  return Math.max(profile.minWindowMs, Math.round(voiceMs + executeMs + gapSec * 1000));
}

export interface ComboCalloutControllerOptions {
  /** 훈련 난이도 — 동작 시간·기본 휴식·첫 콜아웃 시각을 결정한다 (미지정 시 'intermediate') */
  level?: Level;
  /** 코치별 보이스 팩 길이(ms)를 쓸 코치 id. 미지정 시 기본(권도건 관장님 · Charon) */
  coachId?: CoachId | string | null;
  /**
   * 콤보 간 휴식(초) 수동 오버라이드.
   * 지정하지 않으면(또는 유효하지 않으면) 해당 난이도의 defaultGapSec 를 쓴다.
   */
  recoveryGapSec?: number;
}

function normalizeRecoveryGapSec(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : fallback;
}

export class ComboCalloutController {
  private nextAt: number | null = null;
  private current: Combo | null = null;
  private lastWindowMs = 0;
  private readonly picker: ComboPicker;
  private readonly roundMs: number;
  private readonly cutoffMs: number;
  readonly roundSec: number;
  /** 이 컨트롤러가 사용하는 난이도 */
  readonly level: Level;
  /** 이 컨트롤러가 사용하는 템포 프로필 */
  readonly profile: LevelTempoProfile;
  /** 라운드 시작 후 첫 콜아웃 시각(ms) */
  readonly firstCalloutMs: number;
  /** 콤보 간 휴식(초) — 콤보 음성+동작 뒤에만 이만큼 쉰다 */
  readonly recoveryGapSec: number;
  /** 이 컨트롤러가 사용하는 코치 보이스 id */
  readonly coachId: CoachId;

  constructor(
    picker: ComboPicker,
    roundSec: number,
    options: ComboCalloutControllerOptions | number = {},
  ) {
    const opts: ComboCalloutControllerOptions = typeof options === 'number' ? { recoveryGapSec: options } : options;
    this.picker = picker;
    this.roundSec = roundSec;
    this.roundMs = Number.isFinite(roundSec) && roundSec > 0 ? roundSec * 1000 : 0;
    this.level = resolveTempoLevel(opts.level);
    this.profile = LEVEL_TEMPO_PROFILE[this.level];
    this.firstCalloutMs = LEVEL_FIRST_CALLOUT_MS[this.level];
    this.recoveryGapSec = normalizeRecoveryGapSec(opts.recoveryGapSec, this.profile.defaultGapSec);
    this.coachId = isCoachId(opts.coachId) ? opts.coachId : DEFAULT_COACH_ID;
    this.cutoffMs = this.roundMs - ROUND_END_CUTOFF_MS;
  }

  /** 새 라운드 시작 시 호출: 난이도별 첫 콜아웃 시각으로 되돌리고 직전 콤보를 비운다. */
  startRound(): void {
    this.current = null;
    this.lastWindowMs = 0;
    this.nextAt = this.firstCalloutMs <= this.cutoffMs ? this.firstCalloutMs : null;
  }

  /**
   * 라운드 경과 시간(ms)을 넘기면, 다음 콜아웃 시각에 도달했을 때 콤보를 하나 뽑아
   * 방금 뽑은 콤보의 실제 소요 시간(난이도별 동작 시간 + 휴식 포함)으로 다음 콜아웃 시각을 다시 계산한다.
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
    const windowMs = estimateComboWindowMs(combo, this.recoveryGapSec, { level: this.level, coachId: this.coachId });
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
