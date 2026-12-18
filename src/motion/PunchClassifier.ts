/**
 * 휴대폰 가속도계·자이로스코프 기반 펀치 분류기.
 *
 * 폰을 글러브처럼 쥐고(세로, 화면이 사용자 쪽) 친다고 가정한다.
 * 축 규약(휴대폰 좌표계, Android/iOS 공통):
 *   +x: 화면 오른쪽, +y: 화면 위쪽, +z: 화면 밖(사용자 쪽)
 *   가속도 단위 m/s²(중력 포함), 자이로 단위 rad/s.
 *   정면으로 나가는 펀치는 −z 방향 가속도, 훅은 x축 성분 + y축(수직축) 회전,
 *   어퍼컷은 +y 성분 + x축(전후축) 회전으로 나타난다.
 *
 * 동작:
 *   1) 정지 구간에서 중력 기준선(baseline)을 저역통과로 추정
 *   2) 선형 가속도 크기가 minPeak 이상이면 펀치 윈도우 시작
 *   3) 윈도우 안의 피크 가속도 벡터·자이로 적분값으로 잽/스트레이트/훅/어퍼컷 분류
 *   4) 가속도가 quietMs 동안 잦아들면 윈도우를 닫고 결과를 반환
 */

import type { PunchType } from '../types';

export interface ImuSample {
  /** 밀리초 단위 타임스탬프 */
  tMs: number;
  /** 가속도계 (m/s², 중력 포함) */
  ax: number;
  ay: number;
  az: number;
  /** 자이로스코프 (rad/s) */
  gx: number;
  gy: number;
  gz: number;
}

export interface PunchClassifierConfig {
  /** 중력 기준선 저역통과 계수 (샘플당) */
  gravityAlpha: number;
  /** 윈도우를 시작하는 최소 선형 가속도 (m/s²) */
  minPeak: number;
  /** 윈도우를 닫는 '잦아듦' 배수 (minPeak * 이 값 미만이 quietMs 지속) */
  quietRatio: number;
  quietMs: number;
  /** 윈도우 최대 지속 시간(ms) */
  maxWindowMs: number;
  /** 스트레이트로 판정하는 피크 임계값 (m/s²) */
  straightThreshold: number;
  /** 훅 판정 최소 측면 비율 (|x| / peak) */
  hookLateralRatio: number;
  /** 어퍼컷 판정 최소 상향 비율 (y / peak) */
  uppercutUpRatio: number;
  /** 어퍼컷 판정 최소 x축 자이로 적분 (rad) */
  uppercutMinPitchRot: number;
  /** 훅 판정 최소 y축 자이로 적분 (rad) */
  hookMinYawRot: number;
  /** 파워 정규화 상한 가속도 (m/s²) */
  maxPowerAccel: number;
  /** 분류에 쓸 최소 윈도우 지속 시간(ms) — 진동 노이즈 무시 */
  minWindowMs: number;
}

export const DEFAULT_PUNCH_CONFIG: PunchClassifierConfig = {
  gravityAlpha: 0.03,
  minPeak: 12,
  quietRatio: 0.45,
  quietMs: 70,
  maxWindowMs: 480,
  straightThreshold: 27,
  hookLateralRatio: 0.55,
  uppercutUpRatio: 0.55,
  uppercutMinPitchRot: 1.1,
  hookMinYawRot: 1.6,
  maxPowerAccel: 55,
  minWindowMs: 25,
};

export interface PunchClassification {
  type: PunchType;
  /** 0..1 */
  power: number;
  /** 0..1 */
  confidence: number;
  peakAccel: number;
  peakDirection: { x: number; y: number; z: number };
  durationMs: number;
}

interface ActiveWindow {
  startMs: number;
  lastAboveMs: number;
  baseline: { x: number; y: number; z: number };
  peakMag: number;
  peakLin: { x: number; y: number; z: number };
  peakTMs: number;
  maxLinMag: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  lastTMs: number;
}

export class PunchClassifier {
  readonly config: PunchClassifierConfig;
  private baseline: { x: number; y: number; z: number } | null = null;
  private window: ActiveWindow | null = null;
  private lastTMs: number | null = null;

  constructor(config: Partial<PunchClassifierConfig> = {}) {
    this.config = { ...DEFAULT_PUNCH_CONFIG, ...config };
  }

  reset(): void {
    this.baseline = null;
    this.window = null;
    this.lastTMs = null;
  }

  /** 현재 추정 중력 기준선(테스트/디버그용) */
  getBaseline(): { x: number; y: number; z: number } | null {
    return this.baseline ? { ...this.baseline } : null;
  }

  push(sample: ImuSample): PunchClassification | null {
    const cfg = this.config;
    const dt = this.lastTMs === null ? 0.016 : Math.max(0.001, Math.min(0.1, (sample.tMs - this.lastTMs) / 1000));
    this.lastTMs = sample.tMs;

    // 1) 초기 기준선
    if (this.baseline === null) {
      this.baseline = { x: sample.ax, y: sample.ay, z: sample.az };
    }
    const b = this.baseline;

    const linX = sample.ax - b.x;
    const linY = sample.ay - b.y;
    const linZ = sample.az - b.z;
    const linMag = Math.sqrt(linX * linX + linY * linY + linZ * linZ);
    const gyroMag = Math.sqrt(sample.gx * sample.gx + sample.gy * sample.gy + sample.gz * sample.gz);

    // 2) 윈도우 밖: 정지 상태면 중력 기준선을 갱신하고, 피크가 오면 윈도우 시작
    if (this.window === null) {
      const rawMag = Math.sqrt(sample.ax * sample.ax + sample.ay * sample.ay + sample.az * sample.az);
      const nearGravity = Math.abs(rawMag - 9.81) < 1.2 && gyroMag < 0.35;
      if (nearGravity) {
        b.x += cfg.gravityAlpha * (sample.ax - b.x);
        b.y += cfg.gravityAlpha * (sample.ay - b.y);
        b.z += cfg.gravityAlpha * (sample.az - b.z);
      }
      if (linMag >= cfg.minPeak) {
        this.window = {
          startMs: sample.tMs,
          lastAboveMs: sample.tMs,
          baseline: { ...b },
          peakMag: linMag,
          peakLin: { x: linX, y: linY, z: linZ },
          peakTMs: sample.tMs,
          maxLinMag: linMag,
          rotX: sample.gx * dt,
          rotY: sample.gy * dt,
          rotZ: sample.gz * dt,
          lastTMs: sample.tMs,
        };
      }
      return null;
    }

    // 3) 윈도우 진행 중: 누적
    const w = this.window;
    w.rotX += sample.gx * dt;
    w.rotY += sample.gy * dt;
    w.rotZ += sample.gz * dt;
    w.lastTMs = sample.tMs;
    w.maxLinMag = Math.max(w.maxLinMag, linMag);

    // 기준선은 윈도우 시작 시점 것을 유지한다(펀치 중 중력 추정 오염 방지)
    const wLinX = sample.ax - w.baseline.x;
    const wLinY = sample.ay - w.baseline.y;
    const wLinZ = sample.az - w.baseline.z;
    const wMag = Math.sqrt(wLinX * wLinX + wLinY * wLinY + wLinZ * wLinZ);
    if (wMag > w.peakMag) {
      w.peakMag = wMag;
      w.peakLin = { x: wLinX, y: wLinY, z: wLinZ };
      w.peakTMs = sample.tMs;
    }

    const duration = sample.tMs - w.startMs;
    if (wMag >= cfg.minPeak * cfg.quietRatio) {
      w.lastAboveMs = sample.tMs;
    }
    const quietFor = sample.tMs - w.lastAboveMs;
    const closed = quietFor >= cfg.quietMs || duration >= cfg.maxWindowMs;
    if (!closed) return null;

    this.window = null;
    return this.finalize(w, sample.tMs);
  }

  private finalize(w: ActiveWindow, endMs: number): PunchClassification | null {
    const cfg = this.config;
    const durationMs = endMs - w.startMs;
    if (durationMs < cfg.minWindowMs || w.peakMag < cfg.minPeak) return null;

    const peak = w.peakMag;
    const dir = {
      x: w.peakLin.x / peak,
      y: w.peakLin.y / peak,
      z: w.peakLin.z / peak,
    };
    const forward = -dir.z; // +z는 사용자 쪽 → 정면 펀치는 −z
    const lateral = Math.abs(dir.x);
    const upward = dir.y;
    const absRotY = Math.abs(w.rotY);
    const absRotX = Math.abs(w.rotX);

    const upScore = upward / cfg.uppercutUpRatio + absRotX / cfg.uppercutMinPitchRot;
    const hookScore = lateral / cfg.hookLateralRatio + (absRotY / cfg.hookMinYawRot) * 0.8;
    const straightScore = forward > 0 ? peak / cfg.straightThreshold + forward : 0;

    let type: PunchType;
    let margin: number;

    const uppercutDominant =
      upward >= cfg.uppercutUpRatio && (absRotX >= cfg.uppercutMinPitchRot || upward >= 0.8) && upScore >= hookScore;
    const hookDominant = lateral >= cfg.hookLateralRatio && (absRotY >= cfg.hookMinYawRot || lateral >= 0.75);

    if (uppercutDominant) {
      type = 'uppercut';
      margin = upScore - Math.max(hookScore, straightScore);
    } else if (hookDominant) {
      type = 'hook';
      margin = hookScore - Math.max(upScore, straightScore * 0.6);
    } else if (forward > 0.35) {
      // 잽 vs 스트레이트: 피크 가속도와 어깨 회전량으로 구분
      if (peak >= cfg.straightThreshold || w.rotZ * -1 >= 2.4 && peak >= cfg.straightThreshold * 0.8) {
        type = 'straight';
      } else {
        type = 'jab';
      }
      margin = straightScore - Math.max(upScore, hookScore);
    } else if (lateral >= upward) {
      type = 'hook';
      margin = hookScore - upScore;
    } else {
      type = 'uppercut';
      margin = upScore - hookScore;
    }

    const power = Math.max(0.05, Math.min(1, (peak - cfg.minPeak) / (cfg.maxPowerAccel - cfg.minPeak)));
    const confidence = Math.max(0.35, Math.min(0.99, 0.6 + Math.max(0, margin) * 0.12));

    return {
      type,
      power,
      confidence,
      peakAccel: peak,
      peakDirection: dir,
      durationMs,
    };
  }
}
