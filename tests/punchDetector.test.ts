import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PUNCH_DETECTOR_OPTIONS,
  PunchDetector,
  vectorMagnitude,
  type AccelSample,
} from '../src/core/punchDetector';

const REST: AccelSample = { x: 0, y: 0, z: 1 };

describe('punchDetector — 기본 동작', () => {
  it('벡터 크기를 3D 합성으로 계산한다', () => {
    expect(vectorMagnitude({ x: 3, y: 4, z: 0 })).toBe(5);
    expect(vectorMagnitude({ x: 0, y: 0, z: -1 })).toBeCloseTo(1, 6);
  });

  it('기본 옵션 값이 명세대로다', () => {
    expect(DEFAULT_PUNCH_DETECTOR_OPTIONS).toEqual({
      gravityAlpha: 0.08,
      threshold: 1.4,
      cooldownMs: 140,
      rearmThreshold: 0.5,
      initialGravity: 1.0,
    });
  });

  it('정지 상태의 미세한 흔들림은 펀치로 세지 않는다', () => {
    const d = new PunchDetector();
    const jitter = [0.02, -0.03, 0.04, -0.01, 0.0, 0.03, -0.02];
    for (let i = 0; i < 120; i++) {
      const j = jitter[i % jitter.length];
      const hit = d.push({ x: j, y: -j * 0.5, z: 1 + j * 0.6 }, i * 20);
      expect(hit).toBe(false);
    }
    expect(d.punches).toBe(0);
  });

  it('임계값 이상의 스파이크를 펀치로 감지한다', () => {
    const d = new PunchDetector();
    // 안정화
    d.push(REST, 0);
    d.push(REST, 50);
    const hit = d.push({ x: 0, y: 0, z: 2.8 }, 1000);
    expect(hit).toBe(true);
    expect(d.punches).toBe(1);
    const snap = d.snapshot;
    expect(snap.lastPunchAtMs).toBe(1000);
    expect(snap.armed).toBe(false);
    expect(snap.punches).toBe(1);
  });

  it('3D 어느 축의 큰 가속도도 합성 크기로 감지한다', () => {
    const d = new PunchDetector();
    expect(d.push({ x: 0, y: -2.7, z: 0.2 }, 100)).toBe(true);
    expect(d.punches).toBe(1);
  });

  it('임계값 미만의 약한 스파이크는 감지하지 않는다', () => {
    const d = new PunchDetector();
    expect(d.push({ x: 0, y: 0, z: 2.2 }, 100)).toBe(false); // highPass 1.2 < 1.4
    expect(d.push(REST, 150)).toBe(false);
    expect(d.punches).toBe(0);
  });

  it('임계값과 정확히 같으면 감지한다 (>=)', () => {
    const d = new PunchDetector({ initialGravity: 1, threshold: 1.4 });
    expect(d.push({ x: 0, y: 0, z: 2.4 }, 100)).toBe(true); // highPass 1.4
    expect(d.punches).toBe(1);
  });
});

describe('punchDetector — 쿨다운과 재무장', () => {
  it('쿨다운 안의 연속 스파이크는 무시한다', () => {
    const d = new PunchDetector({ cooldownMs: 140 });
    expect(d.push({ x: 0, y: 0, z: 2.8 }, 1000)).toBe(true);
    expect(d.push(REST, 1020)).toBe(false); // 재무장은 되지만 쿨다운 중
    expect(d.push({ x: 0, y: 0, z: 2.8 }, 1100)).toBe(false); // 100ms < 140ms
    expect(d.punches).toBe(1);
  });

  it('쿨다운이 지나고 재무장되면 다시 감지한다', () => {
    const d = new PunchDetector({ cooldownMs: 140 });
    expect(d.push({ x: 0, y: 0, z: 2.8 }, 1000)).toBe(true);
    expect(d.push(REST, 1050)).toBe(false);
    expect(d.push(REST, 1100)).toBe(false);
    expect(d.push({ x: 0, y: 0, z: 2.8 }, 1140)).toBe(true); // 정확히 140ms 경과
    expect(d.punches).toBe(2);
  });

  it('고역값이 rearmThreshold 아래로 내려오지 않으면 다시 무장하지 않는다', () => {
    const d = new PunchDetector({ cooldownMs: 0 });
    expect(d.push({ x: 0, y: 0, z: 2.8 }, 0)).toBe(true);
    // 계속 높은 가속도(2.6g)를 유지 → armed=false 유지
    for (let i = 1; i <= 8; i++) {
      expect(d.push({ x: 0, y: 0, z: 2.6 }, i * 30)).toBe(false);
    }
    expect(d.punches).toBe(1);
    // 고역값이 내려오면 재무장 — 중력 추정이 안정될 때까지 잠시 정지 상태 유지
    expect(d.push(REST, 400)).toBe(false);
    expect(d.snapshot.armed).toBe(true);
    for (let i = 0; i < 45; i++) expect(d.push(REST, 410 + i * 20)).toBe(false);
    expect(d.push({ x: 0, y: 0, z: 2.8 }, 1400)).toBe(true);
    expect(d.punches).toBe(2);
  });

  it('지속적인 진동(고역값이 계속 높음)은 한 번만 카운트한다', () => {
    const d = new PunchDetector({ cooldownMs: 100 });
    let hits = 0;
    for (let i = 0; i < 40; i++) {
      const z = i % 2 === 0 ? 2.7 : 2.4;
      if (d.push({ x: 0, y: 0, z }, i * 40)) hits += 1;
    }
    expect(hits).toBe(1);
  });
});

describe('punchDetector — 옵션/리셋/방어', () => {
  it('커스텀 임계값과 쿨다운을 따른다', () => {
    const d = new PunchDetector({ threshold: 0.8, cooldownMs: 300, initialGravity: 1 });
    expect(d.push({ x: 0, y: 0, z: 2.0 }, 0)).toBe(true); // hp 1.0
    expect(d.push(REST, 100)).toBe(false);
    expect(d.push({ x: 0, y: 0, z: 2.0 }, 200)).toBe(false); // 쿨다운 300ms 미경과
    expect(d.push(REST, 250)).toBe(false);
    expect(d.push({ x: 0, y: 0, z: 2.0 }, 310)).toBe(true);
    expect(d.punches).toBe(2);
  });

  it('reset 은 카운트·중력 추정·무장 상태를 초기화한다', () => {
    const d = new PunchDetector({ initialGravity: 1 });
    d.push({ x: 0, y: 0, z: 2.8 }, 100);
    expect(d.punches).toBe(1);
    expect(d.snapshot.gravity).toBeGreaterThan(1);
    d.reset();
    expect(d.punches).toBe(0);
    expect(d.snapshot.gravity).toBe(1);
    expect(d.snapshot.armed).toBe(true);
    expect(d.snapshot.lastPunchAtMs).toBeNull();
    expect(d.push({ x: 0, y: 0, z: 2.8 }, 200)).toBe(true);
  });

  it('reset 에 초기 중력값을 넘기면 그 값으로 다시 시작한다', () => {
    const d = new PunchDetector();
    d.reset(1.8);
    expect(d.snapshot.gravity).toBe(1.8);
    expect(d.push({ x: 0, y: 0, z: 1.8 }, 0)).toBe(false);
    expect(d.push({ x: 0, y: 0, z: 3.2 }, 100)).toBe(true);
  });

  it('NaN/Infinity 샘플이나 시각은 무시한다', () => {
    const d = new PunchDetector();
    expect(d.push({ x: Number.NaN, y: 0, z: 2.8 }, 100)).toBe(false);
    expect(d.push({ x: 0, y: 0, z: 2.8 }, Number.NaN)).toBe(false);
    expect(d.push({ x: Infinity, y: 0, z: 0 }, 200)).toBe(false);
    expect(d.punches).toBe(0);
  });

  it('중력 방향이 바뀌어도(기기 기울기 변화) 합성 크기 기준이라 정상 동작한다', () => {
    const d = new PunchDetector();
    // 기기를 눕혀 z=0, x=1 로 안정
    for (let i = 0; i < 30; i++) expect(d.push({ x: 1, y: 0, z: 0 }, i * 20)).toBe(false);
    expect(d.push({ x: 2.6, y: 0, z: 0 }, 700)).toBe(true);
    expect(d.punches).toBe(1);
  });
});
