/**
 * 휴대폰 센서 구독 훅.
 *
 * - 카드보드 모드: DeviceMotion(자이로)으로 머리 회피 + 시선(VR 카메라 회전)을 갱신
 * - 손에 들고 모드: Accelerometer + Gyroscope 으로 펀치 분류
 * - 거치/시뮬레이터 모드: 센서 미사용(카메라 WebView + 터치 폴백)
 */

import { useEffect, useRef } from 'react';
import { Accelerometer, DeviceMotion, Gyroscope } from 'expo-sensors';
import type { DodgeDirection, InputMode, PunchType } from '../types';
import { HeadDodgeDetector } from './HeadDodgeDetector';
import { PunchClassifier } from './PunchClassifier';

export interface SensorCallbacks {
  onPunch?: (p: { type: PunchType; side: 'L' | 'R'; power: number; confidence: number; source: 'sensor' }) => void;
  onDodge?: (d: { direction: DodgeDirection; amount: number; confidence: number; source: 'sensor' }) => void;
}

export interface LookAngles {
  yaw: number;
  pitch: number;
}

export interface UseSensorMotionOptions {
  mode: InputMode;
  active: boolean;
  callbacks: SensorCallbacks;
  lookRef: React.MutableRefObject<LookAngles>;
}

const DEG2RAD = Math.PI / 180;

export function useSensorMotion(options: UseSensorMotionOptions): void {
  const { mode, active } = options;
  const callbacksRef = useRef(options.callbacks);
  callbacksRef.current = options.callbacks;
  const lookRef = options.lookRef;

  useEffect(() => {
    if (!active) return;
    if (mode !== 'cardboard' && mode !== 'handheld') return;

    const subs: Array<{ remove: () => void }> = [];
    let cancelled = false;

    if (mode === 'cardboard') {
      const detector = new HeadDodgeDetector();
      let lastEmit = 0;
      DeviceMotion.setUpdateInterval(16);
      (async () => {
        try {
          await DeviceMotion.requestPermissionsAsync();
        } catch {
          // Android 는 권한 요청 없음
        }
        if (cancelled) return;
        subs.push(
          DeviceMotion.addListener((m) => {
            const rr = m.rotationRate;
            // DeviceMotion rotationRate: alpha=z축, beta=x축, gamma=y축 (deg/s)
            const gx = (rr?.beta ?? 0) * DEG2RAD;
            const gy = (rr?.gamma ?? 0) * DEG2RAD;
            const gz = (rr?.alpha ?? 0) * DEG2RAD;
            const now = Date.now();
            const detection = detector.push({ tMs: now, gx, gy, gz });
            const angles = detector.getAngles();
            lookRef.current = { yaw: angles.yaw, pitch: angles.pitch };
            if (detection && now - lastEmit > 120) {
              lastEmit = now;
              callbacksRef.current.onDodge?.({
                direction: detection.direction,
                amount: detection.amount,
                confidence: detection.confidence,
                source: 'sensor',
              });
            }
          }),
        );
      })();
    }

    if (mode === 'handheld') {
      const classifier = new PunchClassifier();
      let gyro = { x: 0, y: 0, z: 0 };
      let lastPunchAt = 0;
      Accelerometer.setUpdateInterval(16);
      Gyroscope.setUpdateInterval(16);
      subs.push(
        Gyroscope.addListener((g) => {
          gyro = { x: g.x, y: g.y, z: g.z };
        }),
      );
      subs.push(
        Accelerometer.addListener((a) => {
          const now = Date.now();
          const result = classifier.push({
            tMs: now,
            ax: a.x * 9.80665,
            ay: a.y * 9.80665,
            az: a.z * 9.80665,
            gx: gyro.x,
            gy: gyro.y,
            gz: gyro.z,
          });
          if (result && now - lastPunchAt > 120) {
            lastPunchAt = now;
            callbacksRef.current.onPunch?.({
              type: result.type,
              side: 'R',
              power: result.power,
              confidence: result.confidence,
              source: 'sensor',
            });
          }
        }),
      );
    }

    return () => {
      cancelled = true;
      for (const s of subs) {
        try {
          s.remove();
        } catch {
          // ignore
        }
      }
    };
  }, [mode, active, lookRef]);
}
