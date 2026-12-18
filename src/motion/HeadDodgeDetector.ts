/**
 * 자이로·가속도 기반 머리 회피(슬립·더킹·리닝백) 감지기.
 *
 * 카드보드 VR을 쓰고 있을 때 머리 회전을 적분해 좌/우 슬립, 더킹(아래로),
 * 리닝백(뒤로 젖힘)을 감지한다.
 *
 * 축 규약(휴대폰을 세로로 VR 헤드셋에 끼운 상태):
 *   gy: 수직축(좌우 회전) 각속도 rad/s — 양수(+)면 왼쪽으로 고개를 돌림
 *   gx: 가로축(끄덕임) 각속도 rad/s — 양수(+)면 턱을 당겨 아래를 내려다봄
 *   gz: 화면 법선축(기울임) — 보조 신호
 * 임계값을 넘는 순간 이벤트를 내보내고, 머리가 중립으로 돌아와야 다시 무장(re-arm)한다.
 */

import type { DodgeDirection } from '../types';

export interface HeadMotionSample {
  tMs: number;
  /** rad/s */
  gx: number;
  gy: number;
  gz: number;
  /** m/s² (중력 포함) — 좌우 가속 보조 판정 */
  ax?: number;
  ay?: number;
  az?: number;
}

export interface DodgeDetectorConfig {
  /** 좌우 슬립 임계 회전각(rad) */
  yawThreshold: number;
  /** 더킹(아래) 임계 회전각(rad) */
  pitchDownThreshold: number;
  /** 리닝백(뒤) 임계 회전각(rad) */
  pitchUpThreshold: number;
  /** 이 비율 밑으로 돌아오면 다음 동작을 위해 무장 */
  returnRatio: number;
  /** 최대 적분 각도(rad) — 폭주 방지 */
  clampRad: number;
  /** 같은 방향 연속 이벤트 최소 간격(ms) */
  cooldownMs: number;
  /** 정지 시 각도 드리프트 보정 (샘플당 0..1) */
  driftAlpha: number;
  /** 드리프트 보정을 시작하는 정지 시간(ms) */
  driftHoldMs: number;
  /** 정지로 보는 각속도 크기(rad/s) */
  stillRate: number;
}

export const DEFAULT_DODGE_CONFIG: DodgeDetectorConfig = {
  yawThreshold: 0.3,
  pitchDownThreshold: 0.24,
  pitchUpThreshold: 0.26,
  returnRatio: 0.35,
  clampRad: 1.4,
  cooldownMs: 240,
  driftAlpha: 0.08,
  driftHoldMs: 160,
  stillRate: 0.06,
};

export interface DodgeDetection {
  direction: DodgeDirection;
  /** 0..1 깊이 (임계값 대비 초과분) */
  amount: number;
  /** 0..1 신뢰도 */
  confidence: number;
  /** 회전각(rad) */
  peakRad: number;
  tMs: number;
}

export class HeadDodgeDetector {
  readonly config: DodgeDetectorConfig;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private armed = true;
  private lastEmitMs = -Infinity;
  private lastTMs: number | null = null;
  private stillSinceMs: number | null = null;
  private peakThisGesture: { yaw: number; pitch: number } | null = null;

  constructor(config: Partial<DodgeDetectorConfig> = {}) {
    this.config = { ...DEFAULT_DODGE_CONFIG, ...config };
  }

  reset(): void {
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.armed = true;
    this.lastEmitMs = -Infinity;
    this.lastTMs = null;
    this.stillSinceMs = null;
    this.peakThisGesture = null;
  }

  /** 현재 적분된 머리 각도(rad) — 렌더링 시선용으로도 쓴다. */
  getAngles(): { yaw: number; pitch: number; roll: number } {
    return { yaw: this.yaw, pitch: this.pitch, roll: this.roll };
  }

  /** 테스트/디버그용 무장 상태 */
  isArmed(): boolean {
    return this.armed;
  }

  push(sample: HeadMotionSample): DodgeDetection | null {
    const cfg = this.config;
    const dt = this.lastTMs === null ? 0.016 : Math.max(0.001, Math.min(0.1, (sample.tMs - this.lastTMs) / 1000));
    this.lastTMs = sample.tMs;

    const rate = Math.sqrt(sample.gx * sample.gx + sample.gy * sample.gy + sample.gz * sample.gz);
    if (rate < cfg.stillRate) {
      if (this.stillSinceMs === null) this.stillSinceMs = sample.tMs;
      if (sample.tMs - this.stillSinceMs >= cfg.driftHoldMs) {
        // 정지 중이면 미세 드리프트를 0 쪽으로 당긴다 (펀치 중 회전은 빠르므로 영향 적음)
        this.yaw *= 1 - cfg.driftAlpha;
        this.pitch *= 1 - cfg.driftAlpha;
        this.roll *= 1 - cfg.driftAlpha;
      }
    } else {
      this.stillSinceMs = null;
      this.yaw += sample.gy * dt;
      this.pitch += sample.gx * dt;
      this.roll += sample.gz * dt;
    }

    this.yaw = Math.max(-cfg.clampRad, Math.min(cfg.clampRad, this.yaw));
    this.pitch = Math.max(-cfg.clampRad, Math.min(cfg.clampRad, this.pitch));
    this.roll = Math.max(-cfg.clampRad, Math.min(cfg.clampRad, this.roll));

    // 무장 해제 상태에서는 중립으로 돌아왔는지 확인
    if (!this.armed) {
      const backYaw = Math.abs(this.yaw) <= cfg.yawThreshold * cfg.returnRatio;
      const backPitchDown = this.pitch <= cfg.pitchDownThreshold * cfg.returnRatio;
      const backPitchUp = this.pitch >= -cfg.pitchUpThreshold * cfg.returnRatio;
      if (backYaw && backPitchDown && backPitchUp) {
        this.armed = true;
        this.peakThisGesture = null;
      }
      return null;
    }

    if (sample.tMs - this.lastEmitMs < cfg.cooldownMs) return null;

    const candidates: Array<{ direction: DodgeDirection; score: number; threshold: number; value: number }> = [
      { direction: 'left', score: this.yaw / cfg.yawThreshold, threshold: cfg.yawThreshold, value: this.yaw },
      { direction: 'right', score: -this.yaw / cfg.yawThreshold, threshold: cfg.yawThreshold, value: -this.yaw },
      { direction: 'duck', score: this.pitch / cfg.pitchDownThreshold, threshold: cfg.pitchDownThreshold, value: this.pitch },
      { direction: 'leanBack', score: -this.pitch / cfg.pitchUpThreshold, threshold: cfg.pitchUpThreshold, value: -this.pitch },
    ];
    let best: (typeof candidates)[number] | null = null;
    for (const c of candidates) {
      if (c.score >= 1 && (!best || c.score > best.score)) best = c;
    }
    if (!best) return null;

    this.armed = false;
    this.lastEmitMs = sample.tMs;
    this.peakThisGesture = { yaw: this.yaw, pitch: this.pitch };

    const amount = Math.max(0, Math.min(1, (best.score - 1) / 1.2));
    const confidence = Math.max(0.5, Math.min(0.99, 0.7 + amount * 0.25));

    return {
      direction: best.direction,
      amount,
      confidence,
      peakRad: Math.abs(best.value),
      tMs: sample.tMs,
    };
  }

  /** 회피로 판정된 뒤 현재 머리 위치(복기/디버그용) */
  getLastGesturePeak(): { yaw: number; pitch: number } | null {
    return this.peakThisGesture ? { ...this.peakThisGesture } : null;
  }
}
