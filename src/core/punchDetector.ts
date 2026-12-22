/**
 * 가속도계 펀치 스파이크 감지기 (순수 모듈).
 *
 * expo-sensors 의 Accelerometer 값은 g 단위(정지 시 합성 크기 ≈ 1g).
 * - 합성 가속도 크기에서 저역통과로 추정한 중력 성분을 빼서 고역 스파이크를 얻는다.
 * - 스파이크가 threshold 이상이고 쿨다운이 지났으면 펀치 1회로 센다.
 * - 한 번 감지하면 고역값이 rearmThreshold 아래로 내려와야 다시 무장한다
 *   (연속 진동으로 과다 카운트되는 것을 막는다).
 */

export interface AccelSample {
  x: number;
  y: number;
  z: number;
}

export interface PunchDetectorOptions {
  /** 중력 추정 저역통과 계수 (0 < alpha <= 1). 기본 0.08 */
  gravityAlpha?: number;
  /** 펀치 판정 고역 임계값 (g). 기본 1.4 */
  threshold?: number;
  /** 연속 감지 최소 간격(ms). 기본 140 */
  cooldownMs?: number;
  /** 감지 후 재무장에 필요한 고역값 하한 (g). 기본 0.5 */
  rearmThreshold?: number;
  /** 초기 중력 추정값 (g). 기본 1.0 */
  initialGravity?: number;
}

export type ResolvedPunchDetectorOptions = Required<PunchDetectorOptions>;

export const DEFAULT_PUNCH_DETECTOR_OPTIONS: ResolvedPunchDetectorOptions = {
  gravityAlpha: 0.08,
  threshold: 1.4,
  cooldownMs: 140,
  rearmThreshold: 0.5,
  initialGravity: 1.0,
};

export function vectorMagnitude(sample: AccelSample): number {
  return Math.sqrt(sample.x * sample.x + sample.y * sample.y + sample.z * sample.z);
}

function isFiniteSample(sample: AccelSample): boolean {
  return (
    Number.isFinite(sample.x) && Number.isFinite(sample.y) && Number.isFinite(sample.z)
  );
}

export class PunchDetector {
  readonly options: ResolvedPunchDetectorOptions;
  private gravity: number;
  private armed = true;
  private lastPunchAtMs: number | null = null;
  private punchCount = 0;
  private lastHighPass = 0;

  constructor(options: PunchDetectorOptions = {}) {
    this.options = {
      gravityAlpha: options.gravityAlpha ?? DEFAULT_PUNCH_DETECTOR_OPTIONS.gravityAlpha,
      threshold: options.threshold ?? DEFAULT_PUNCH_DETECTOR_OPTIONS.threshold,
      cooldownMs: options.cooldownMs ?? DEFAULT_PUNCH_DETECTOR_OPTIONS.cooldownMs,
      rearmThreshold: options.rearmThreshold ?? DEFAULT_PUNCH_DETECTOR_OPTIONS.rearmThreshold,
      initialGravity: options.initialGravity ?? DEFAULT_PUNCH_DETECTOR_OPTIONS.initialGravity,
    };
    this.gravity = this.options.initialGravity;
  }

  reset(initialGravity?: number): void {
    this.gravity = initialGravity ?? this.options.initialGravity;
    this.armed = true;
    this.lastPunchAtMs = null;
    this.punchCount = 0;
    this.lastHighPass = 0;
  }

  /** 샘플 하나를 넣고 펀치가 감지되면 true */
  push(sample: AccelSample, nowMs: number): boolean {
    if (!isFiniteSample(sample) || !Number.isFinite(nowMs)) return false;

    const mag = vectorMagnitude(sample);
    const highPass = mag - this.gravity;

    // 중력 추정은 천천히 따라간다
    const alpha = Math.max(0.001, Math.min(1, this.options.gravityAlpha));
    this.gravity += alpha * (mag - this.gravity);
    this.lastHighPass = highPass;

    if (highPass <= this.options.rearmThreshold) {
      this.armed = true;
    }

    const cooldownElapsed =
      this.lastPunchAtMs === null || nowMs - this.lastPunchAtMs >= this.options.cooldownMs;

    if (this.armed && cooldownElapsed && highPass >= this.options.threshold) {
      this.armed = false;
      this.lastPunchAtMs = nowMs;
      this.punchCount += 1;
      return true;
    }
    return false;
  }

  get punches(): number {
    return this.punchCount;
  }

  get snapshot(): {
    gravity: number;
    armed: boolean;
    lastPunchAtMs: number | null;
    punches: number;
    highPass: number;
  } {
    return {
      gravity: this.gravity,
      armed: this.armed,
      lastPunchAtMs: this.lastPunchAtMs,
      punches: this.punchCount,
      highPass: this.lastHighPass,
    };
  }
}
