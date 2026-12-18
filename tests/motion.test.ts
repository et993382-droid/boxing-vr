import { describe, expect, it } from 'vitest';
import { PunchClassifier, type ImuSample, type PunchClassification } from '../src/motion/PunchClassifier';
import { HeadDodgeDetector, type HeadMotionSample, type DodgeDetection } from '../src/motion/HeadDodgeDetector';
import { classifySwipe, countQuickTaps } from '../src/motion/TouchGesture';
import { buildCameraTrackerHtml, parseCameraMessage } from '../src/motion/CameraTracker';
import { distanceFromPositions, ringPositions } from '../src/game/ring';

// ---------------------------------------------------------------------------
// 합성 IMU 스트림 헬퍼 (10ms 간격 = 100Hz)
// ---------------------------------------------------------------------------
const G = 9.81;
const STEP = 10;

function imuIdle(t: number): ImuSample {
  return { tMs: t, ax: 0, ay: G, az: 0, gx: 0, gy: 0, gz: 0 };
}

function buildStream(
  startMs: number,
  durationMs: number,
  fn: (tMs: number, elapsedMs: number) => Partial<ImuSample>,
): ImuSample[] {
  const out: ImuSample[] = [];
  for (let t = startMs; t <= startMs + durationMs; t += STEP) {
    out.push({ ...imuIdle(t), ...fn(t, t - startMs) });
  }
  return out;
}

function runClassifier(stream: ImuSample[], classifier = new PunchClassifier()): PunchClassification[] {
  const results: PunchClassification[] = [];
  for (const s of stream) {
    const r = classifier.push(s);
    if (r) results.push(r);
  }
  return results;
}

describe('PunchClassifier — 가속도 피크 펀치 분류', () => {
  it('정지 상태에서는 아무것도 분류하지 않는다', () => {
    const stream = buildStream(0, 1500, (_t, e) => ({
      ax: Math.sin(e / 90) * 0.3,
      ay: G + Math.cos(e / 70) * 0.3,
      az: Math.sin(e / 110) * 0.2,
    }));
    expect(runClassifier(stream)).toEqual([]);
  });

  it('잽: 가볍고 빠른 정면(−z) 가속도', () => {
    const stream = buildStream(0, 900, (_t, e) => {
      if (e >= 200 && e < 260) return { az: -18 };
      return {};
    });
    const results = runClassifier(stream);
    expect(results).toHaveLength(1);
    expect(results[0].type).toBe('jab');
    expect(results[0].power).toBeGreaterThan(0.05);
    expect(results[0].power).toBeLessThan(0.4);
    expect(results[0].confidence).toBeGreaterThan(0.5);
  });

  it('스트레이트: 강한 정면 가속도 (피크 ≥ 27 m/s²)', () => {
    const stream = buildStream(0, 900, (_t, e) => {
      if (e >= 200 && e < 270) return { az: -36 };
      return {};
    });
    const results = runClassifier(stream);
    expect(results).toHaveLength(1);
    expect(results[0].type).toBe('straight');
    expect(results[0].power).toBeGreaterThan(0.4);
  });

  it('훅: 측면(x) 가속도 + 수직축(y) 회전', () => {
    const stream = buildStream(0, 900, (_t, e) => {
      if (e >= 200 && e < 300) return { ax: 30, az: -4, gy: 24 };
      return {};
    });
    const results = runClassifier(stream);
    expect(results).toHaveLength(1);
    expect(results[0].type).toBe('hook');
  });

  it('어퍼컷: 상향(+y) 가속도 + 전후축(x) 회전', () => {
    const stream = buildStream(0, 900, (_t, e) => {
      if (e >= 200 && e < 300) return { ay: G + 34, gx: 18 };
      return {};
    });
    const results = runClassifier(stream);
    expect(results).toHaveLength(1);
    expect(results[0].type).toBe('uppercut');
  });

  it('연속 펀치 두 번을 각각 분류한다 (잽 → 스트레이트)', () => {
    const stream = buildStream(0, 1600, (_t, e) => {
      if (e >= 200 && e < 260) return { az: -17 };
      if (e >= 900 && e < 960) return { az: -34 };
      return {};
    });
    const results = runClassifier(stream);
    expect(results.map((r) => r.type)).toEqual(['jab', 'straight']);
  });

  it('reset() 후에는 다시 기준선을 잡는다', () => {
    const c = new PunchClassifier();
    runClassifier(
      buildStream(0, 500, (_t, e) => (e >= 200 && e < 250 ? { az: -20 } : {})),
      c,
    );
    c.reset();
    expect(c.getBaseline()).toBeNull();
    const second = runClassifier(
      buildStream(1000, 700, (_t, e) => (e >= 200 && e < 260 ? { az: -32 } : {})),
      c,
    );
    expect(second).toHaveLength(1);
    expect(second[0].type).toBe('straight');
  });
});

// ---------------------------------------------------------------------------
// 머리 회피 감지
// ---------------------------------------------------------------------------
function buildHeadStream(startMs: number, durationMs: number, fn: (e: number) => Partial<HeadMotionSample>): HeadMotionSample[] {
  const out: HeadMotionSample[] = [];
  for (let t = startMs; t <= startMs + durationMs; t += STEP) {
    out.push({ tMs: t, gx: 0, gy: 0, gz: 0, ...fn(t - startMs) });
  }
  return out;
}

function runDodge(stream: HeadMotionSample[], detector = new HeadDodgeDetector()): DodgeDetection[] {
  const out: DodgeDetection[] = [];
  for (const s of stream) {
    const d = detector.push(s);
    if (d) out.push(d);
  }
  return out;
}

describe('HeadDodgeDetector — 자이로 머리 회피', () => {
  it('왼쪽 슬립: yaw +0.3rad 이상', () => {
    const stream = buildHeadStream(0, 700, (e) => (e >= 100 && e < 300 ? { gy: 3 } : {}));
    const det = runDodge(stream);
    expect(det).toHaveLength(1);
    expect(det[0].direction).toBe('left');
    expect(det[0].peakRad).toBeGreaterThanOrEqual(0.3);
  });

  it('오른쪽 슬립: 반대 방향 yaw', () => {
    const stream = buildHeadStream(0, 700, (e) => (e >= 100 && e < 300 ? { gy: -3 } : {}));
    const det = runDodge(stream);
    expect(det).toHaveLength(1);
    expect(det[0].direction).toBe('right');
  });

  it('더킹: 아래로 끄덕임(pitch +)', () => {
    const stream = buildHeadStream(0, 700, (e) => (e >= 100 && e < 260 ? { gx: 2.5 } : {}));
    const det = runDodge(stream);
    expect(det).toHaveLength(1);
    expect(det[0].direction).toBe('duck');
  });

  it('리닝백: 위로 젖힘(pitch −)', () => {
    const stream = buildHeadStream(0, 700, (e) => (e >= 100 && e < 280 ? { gx: -2.5 } : {}));
    const det = runDodge(stream);
    expect(det).toHaveLength(1);
    expect(det[0].direction).toBe('leanBack');
  });

  it('중립으로 돌아오기 전에는 같은 동작을 다시 내보내지 않는다', () => {
    const stream = buildHeadStream(0, 1400, (e) => {
      if (e >= 100 && e < 700) return { gy: 3 }; // 계속 왼쪽으로 고개를 돌린 채 유지
      return {};
    });
    const det = runDodge(stream);
    expect(det).toHaveLength(1);
    expect(det[0].direction).toBe('left');
  });

  it('중립 복귀 후 반대 방향으로 꺾으면 다시 감지한다 (왼쪽 → 오른쪽)', () => {
    const stream = buildHeadStream(0, 1600, (e) => {
      if (e >= 100 && e < 300) return { gy: 3 }; // 왼쪽으로 0.45
      if (e >= 400 && e < 700) return { gy: -3 }; // 중립 복귀 + 오른쪽
      if (e >= 700 && e < 900) return { gy: -3 };
      return {};
    });
    const det = runDodge(stream);
    expect(det.length).toBeGreaterThanOrEqual(2);
    expect(det[0].direction).toBe('left');
    expect(det[1].direction).toBe('right');
  });

  it('정지 상태에서 미세 각도 드리프트가 보정된다', () => {
    const detector = new HeadDodgeDetector();
    const stream = buildHeadStream(0, 2000, (e) => (e >= 50 && e < 200 ? { gy: 1.5 } : {})); // 0.225rad (임계 미만)
    for (const s of stream) detector.push(s);
    const anglesAfterMove = detector.getAngles().yaw;
    // 정지 유지 후 드리프트 보정으로 줄어든다
    const still = buildHeadStream(2100, 2500, () => ({}));
    for (const s of still) detector.push(s);
    expect(Math.abs(detector.getAngles().yaw)).toBeLessThan(Math.abs(anglesAfterMove));
    expect(detector.isArmed()).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 터치 스와이프 / 카메라 메시지 / 링 좌표
// ---------------------------------------------------------------------------
describe('TouchGesture.classifySwipe', () => {
  it('스와이프 방향을 회피로 매핑한다', () => {
    expect(classifySwipe(-80, 6, 150)).toBe('left');
    expect(classifySwipe(80, -6, 150)).toBe('right');
    expect(classifySwipe(8, 90, 150)).toBe('duck');
    expect(classifySwipe(-4, -90, 150)).toBe('leanBack');
  });
  it('짧은 탭·느린 드래그·대각선은 무시한다', () => {
    expect(classifySwipe(10, 10, 100)).toBeNull();
    expect(classifySwipe(90, 0, 700)).toBeNull();
    expect(classifySwipe(60, 60, 150)).toBeNull();
    expect(classifySwipe(0, 0, 0)).toBeNull();
  });
  it('countQuickTaps 는 최근 창 안의 탭만 센다', () => {
    expect(countQuickTaps([1000, 1100, 1200, 1300], 1400, 450)).toBe(4);
    expect(countQuickTaps([1000, 1100, 1200, 1300], 1600, 450)).toBe(2);
    expect(countQuickTaps([1000, 1100, 1200, 1300], 1800, 450)).toBe(0);
  });
});

describe('CameraTracker 메시지 파싱·HTML 생성', () => {
  it('유효한 punch/dodge/status 메시지를 파싱한다', () => {
    expect(parseCameraMessage('{"type":"punch","punch":"hook","side":"L","power":0.7,"confidence":0.8}')).toEqual({
      type: 'punch',
      punch: 'hook',
      side: 'L',
      power: 0.7,
      confidence: 0.8,
    });
    expect(parseCameraMessage('{"type":"punch","punch":"uppercut","side":"R","power":5,"confidence":-1}')).toEqual({
      type: 'punch',
      punch: 'uppercut',
      side: 'R',
      power: 1,
      confidence: 0,
    });
    expect(parseCameraMessage('{"type":"dodge","direction":"duck","amount":0.5,"confidence":0.6}')).toEqual({
      type: 'dodge',
      direction: 'duck',
      amount: 0.5,
      confidence: 0.6,
    });
    expect(parseCameraMessage('{"type":"status","engine":"mediapipe","ok":true}')).toEqual({
      type: 'status',
      engine: 'mediapipe',
      ok: true,
      error: undefined,
    });
  });
  it('잘못된 메시지는 null 을 돌려준다', () => {
    expect(parseCameraMessage('not json')).toBeNull();
    expect(parseCameraMessage('')).toBeNull();
    expect(parseCameraMessage('null')).toBeNull();
    expect(parseCameraMessage('{"type":"punch","punch":"kick"}')).toBeNull();
    expect(parseCameraMessage('{"type":"dodge","direction":"up"}')).toBeNull();
    expect(parseCameraMessage('{"type":"unknown"}')).toBeNull();
    expect(parseCameraMessage('[1,2,3]')).toBeNull();
  });
  it('카메라 방향·엔진이 HTML 에 반영된다', () => {
    const back = buildCameraTrackerHtml('environment', 'mediapipe');
    expect(back).toContain("var FACING = 'environment'");
    expect(back).toContain("var ENGINE = 'mediapipe'");
    expect(back).not.toContain('__FACING__');
    expect(back).not.toContain('__ENGINE__');
    const front = buildCameraTrackerHtml('user', 'diff');
    expect(front).toContain("var FACING = 'user'");
    expect(front).toContain("var ENGINE = 'diff'");
    expect(front).toContain('getUserMedia');
    expect(front).toContain('ReactNativeWebView');
  });
});

describe('ring 좌표 유틸리티', () => {
  it('거리와 좌우 오프셋으로 탑뷰 좌표를 만들고 역산한다', () => {
    const { player, ai } = ringPositions(100, 0.2, -0.1);
    expect(player.x).toBeCloseTo(0.2, 5);
    expect(player.z).toBeCloseTo(0.22, 5);
    expect(ai.x).toBeCloseTo(-0.1, 5);
    expect(distanceFromPositions(player, ai)).toBeCloseTo(100, 1);
    // 범위 클램프
    const clamped = ringPositions(999, 5, -5);
    expect(clamped.player.x).toBe(1);
    expect(clamped.ai.x).toBe(-1);
    expect(distanceFromPositions(clamped.player, clamped.ai)).toBeCloseTo(150, 0);
  });
});
