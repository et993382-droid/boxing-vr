/**
 * 카메라 기반 손 추적 브리지.
 *
 * react-native-webview 안에서 getUserMedia 로 카메라를 열고
 *  1) 프레임 차분(3x3 모션 존) 방식 — 완전 오프라인, 외부 라이브러리 없음 (기본)
 *  2) MediaPipe Hands (CDN 로드 가능할 때만) — 손목 랜드마크 속도 기반 (선택)
 * 으로 펀치/회피 이벤트를 만들어 React Native 로 postMessage 한다.
 *
 * 전면 카메라(거치 모드)든 후면 카메라(카드보드)든 같은 프로토콜을 쓴다.
 */

import type { DodgeDirection, HandSide, PunchType } from '../types';

export type CameraTrackerEngine = 'diff' | 'mediapipe';
export type CameraFacing = 'environment' | 'user';

export interface CameraPunchMessage {
  type: 'punch';
  punch: PunchType;
  side: HandSide;
  power: number;
  confidence: number;
}

export interface CameraDodgeMessage {
  type: 'dodge';
  direction: DodgeDirection;
  amount: number;
  confidence: number;
}

export interface CameraStatusMessage {
  type: 'status';
  engine: CameraTrackerEngine;
  ok: boolean;
  error?: string;
}

export type CameraTrackerMessage = CameraPunchMessage | CameraDodgeMessage | CameraStatusMessage;

const PUNCHES: PunchType[] = ['jab', 'straight', 'hook', 'uppercut'];
const DODGES: DodgeDirection[] = ['left', 'right', 'duck', 'leanBack'];

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/** WebView 가 보낸 JSON 문자열을 검증·정규화한다. 잘못된 메시지는 null. */
export function parseCameraMessage(raw: string): CameraTrackerMessage | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2000) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const msg = data as Record<string, unknown>;

  if (msg.type === 'punch') {
    if (!PUNCHES.includes(msg.punch as PunchType)) return null;
    const side: HandSide = msg.side === 'L' ? 'L' : 'R';
    return {
      type: 'punch',
      punch: msg.punch as PunchType,
      side,
      power: clamp01(Number(msg.power ?? 0.5)),
      confidence: clamp01(Number(msg.confidence ?? 0.5)),
    };
  }
  if (msg.type === 'dodge') {
    if (!DODGES.includes(msg.direction as DodgeDirection)) return null;
    return {
      type: 'dodge',
      direction: msg.direction as DodgeDirection,
      amount: clamp01(Number(msg.amount ?? 0.5)),
      confidence: clamp01(Number(msg.confidence ?? 0.5)),
    };
  }
  if (msg.type === 'status') {
    const engine: CameraTrackerEngine = msg.engine === 'mediapipe' ? 'mediapipe' : 'diff';
    return {
      type: 'status',
      engine,
      ok: Boolean(msg.ok),
      error: typeof msg.error === 'string' ? msg.error.slice(0, 300) : undefined,
    };
  }
  return null;
}

/** WebView 에 넣을 HTML 문서를 만든다. */
export function buildCameraTrackerHtml(facing: CameraFacing, engine: CameraTrackerEngine = 'diff'): string {
  return CAMERA_TRACKER_HTML.replace(/__FACING__/g, facing).replace(/__ENGINE__/g, engine);
}

/**
 * WebView 내부에서 실행되는 HTML+JS.
 * 외부 템플릿 리터럴과 충돌하지 않도록 내부 스크립트에는 백틱을 쓰지 않는다.
 */
const CAMERA_TRACKER_HTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<style>
  html, body { margin: 0; padding: 0; background: #000; width: 100%; height: 100%; overflow: hidden; }
  #wrap { position: relative; width: 100vw; height: 100vh; }
  #v { width: 100%; height: 100%; object-fit: cover; }
  #c { position: absolute; left: 0; top: 0; width: 100%; height: 100%; opacity: 0.28; pointer-events: none; }
  #hint { position: absolute; left: 0; right: 0; bottom: 4px; text-align: center; color: #fff;
          font: 11px sans-serif; text-shadow: 0 1px 2px #000; }
</style>
</head>
<body>
<div id="wrap">
  <video id="v" playsinline muted autoplay></video>
  <canvas id="c" width="64" height="48"></canvas>
  <div id="hint">camera starting...</div>
</div>
<script>
(function () {
  var FACING = '__FACING__';
  var ENGINE = '__ENGINE__';
  var W = 64, H = 48, ZONES = 3;
  var video = document.getElementById('v');
  var canvas = document.getElementById('c');
  var ctx = canvas.getContext('2d', { willReadFrequently: true });
  var hint = document.getElementById('hint');
  var prev = null;
  var baseline = new Array(ZONES * ZONES).fill(0);
  var baselineInit = false;
  var lastPunchAt = 0, lastDodgeAt = 0;
  var frames = 0, lastFpsAt = Date.now();
  var cooldownMs = 330;

  function post(msg) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {}
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function startDiff() {
    hint.textContent = 'motion tracker: frame-diff';
    setInterval(tick, 55);
  }

  function tick() {
    if (video.readyState < 2) return;
    try { ctx.drawImage(video, 0, 0, W, H); } catch (e) { return; }
    var img;
    try { img = ctx.getImageData(0, 0, W, H).data; } catch (e) { return; }
    var gray = new Float32Array(W * H);
    for (var i = 0, p = 0; i < W * H; i++, p += 4) {
      gray[i] = 0.299 * img[p] + 0.587 * img[p + 1] + 0.114 * img[p + 2];
    }
    if (!prev) { prev = gray; return; }

    var zoneW = W / ZONES, zoneH = H / ZONES;
    var zoneSum = new Array(ZONES * ZONES).fill(0);
    var total = 0, cx = 0, cy = 0, count = 0;
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var idx = y * W + x;
        var d = Math.abs(gray[idx] - prev[idx]);
        if (d > 10) {
          var zx = Math.min(ZONES - 1, Math.floor(x / zoneW));
          var zy = Math.min(ZONES - 1, Math.floor(y / zoneH));
          zoneSum[zy * ZONES + zx] += d;
          total += d;
          cx += x * d;
          cy += y * d;
          count++;
        }
      }
    }
    prev = gray;
    var zonePixels = zoneW * zoneH;
    var energies = zoneSum.map(function (s) { return s / zonePixels; });
    if (!baselineInit) {
      baseline = energies.slice();
      baselineInit = true;
      return;
    }

    var now = Date.now();
    frames++;
    if (now - lastFpsAt >= 1000) {
      lastFpsAt = now;
      frames = 0;
    }

    // 가장 강한 스파이크 존 찾기
    var bestZone = -1, bestRatio = 0, bestEnergy = 0;
    for (var z = 0; z < ZONES * ZONES; z++) {
      var base = Math.max(baseline[z], 1.2);
      var ratio = energies[z] / base;
      if (energies[z] > 6 && ratio > bestRatio) {
        bestRatio = ratio;
        bestEnergy = energies[z];
        bestZone = z;
      }
    }

    if (bestZone >= 0 && bestRatio > 2.0 && bestEnergy > 9 && now - lastPunchAt > cooldownMs) {
      var col = bestZone % ZONES;        // 0=왼쪽, 1=가운데, 2=오른쪽
      var row = Math.floor(bestZone / ZONES); // 0=위, 1=중간, 2=아래
      var punch = 'jab', side = col === 0 ? 'L' : (col === 2 ? 'R' : 'R');
      if (row === 0) {
        punch = 'uppercut';
        side = col === 0 ? 'L' : 'R';
      } else if (col !== 1) {
        punch = col === 2 || bestEnergy > 18 ? 'hook' : 'jab';
      } else {
        punch = bestEnergy > 26 ? 'straight' : 'jab';
        side = (Math.floor(now / 500) % 2 === 0) ? 'L' : 'R';
      }
      var power = clamp(bestEnergy / 48, 0.15, 1);
      var conf = clamp(0.45 + (bestRatio - 2.0) * 0.14, 0.4, 0.95);
      lastPunchAt = now;
      post({ type: 'punch', punch: punch, side: side, power: power, confidence: conf });

      // 빠른 몸통 이동(무게중심 이동)은 회피로도 안내
      if (total > 60 && now - lastDodgeAt > 650) {
        var nx = cx / Math.max(total, 1) / W;
        if (nx < 0.34) { lastDodgeAt = now; post({ type: 'dodge', direction: 'left', amount: 0.6, confidence: 0.6 }); }
        else if (nx > 0.66) { lastDodgeAt = now; post({ type: 'dodge', direction: 'right', amount: 0.6, confidence: 0.6 }); }
      }
    }

    // 기준선 천천히 추종
    for (var k = 0; k < ZONES * ZONES; k++) {
      baseline[k] = baseline[k] * 0.94 + energies[k] * 0.06;
    }
  }

  function startMediaPipe() {
    hint.textContent = 'motion tracker: loading MediaPipe...';
    var script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands/hands.js';
    script.crossOrigin = 'anonymous';
    script.onload = function () {
      try {
        var hands = new window.Hands({ locateFile: function (f) { return 'https://cdn.jsdelivr.net/npm/@mediapipe/hands/' + f; } });
        hands.setOptions({ maxNumHands: 2, modelComplexity: 0, minDetectionConfidence: 0.55, minTrackingConfidence: 0.5 });
        var lastPos = {}, lastEmit = {};
        hands.onResults(function (results) {
          var now = Date.now();
          var lm = results.multiHandLandmarks || [];
          var handed = results.multiHandedness || [];
          for (var i = 0; i < lm.length; i++) {
            var hand = lm[i];
            var label = handed[i] && handed[i].label === 'Left' ? 'L' : 'R';
            // 카메라가 사용자를 향할 때는 좌우가 반전될 수 있어 근사치로 사용
            var w = hand[9]; // 가운데 손가락 MCP
            var prevPos = lastPos[label];
            lastPos[label] = { x: w.x, y: w.y, z: w.z, t: now };
            if (!prevPos) continue;
            var dt = Math.max(1, now - prevPos.t);
            var dx = (w.x - prevPos.x) / dt, dy = (w.y - prevPos.y) / dt, dz = (w.z - prevPos.z) / dt;
            var speed = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (speed > 0.0011 && now - (lastEmit[label] || 0) > 360) {
              var punch = 'jab';
              if (dy < -0.0004 && Math.abs(dy) > Math.abs(dx) * 1.15) punch = 'uppercut';
              else if (Math.abs(dx) > Math.abs(dy) * 1.1 && Math.abs(dx) > 0.0005) punch = 'hook';
              else if (speed > 0.0022) punch = 'straight';
              lastEmit[label] = now;
              post({ type: 'punch', punch: punch, side: label, power: clamp(speed / 0.003, 0.15, 1), confidence: clamp(speed / 0.004, 0.4, 0.9) });
            }
          }
        });
        var camCanvas = document.createElement('canvas');
        camCanvas.width = 320; camCanvas.height = 240;
        var camCtx = camCanvas.getContext('2d');
        setInterval(function () {
          if (video.readyState >= 2) {
            camCtx.drawImage(video, 0, 0, 320, 240);
            try { hands.send({ image: camCanvas }); } catch (e) {}
          }
        }, 70);
        hint.textContent = 'motion tracker: MediaPipe Hands';
        post({ type: 'status', engine: 'mediapipe', ok: true });
      } catch (e) {
        hint.textContent = 'MediaPipe failed -> frame-diff';
        startDiff();
        post({ type: 'status', engine: 'diff', ok: true, error: String(e) });
      }
    };
    script.onerror = function () {
      hint.textContent = 'offline -> frame-diff';
      startDiff();
      post({ type: 'status', engine: 'diff', ok: true, error: 'mediapipe load failed' });
    };
    document.head.appendChild(script);
  }

  function boot() {
    var constraints = { audio: false, video: { facingMode: FACING, width: { ideal: 320 }, height: { ideal: 240 } } };
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      hint.textContent = 'camera unsupported';
      post({ type: 'status', engine: 'diff', ok: false, error: 'getUserMedia unsupported' });
      return;
    }
    navigator.mediaDevices.getUserMedia(constraints).then(function (stream) {
      video.srcObject = stream;
      return video.play();
    }).then(function () {
      post({ type: 'status', engine: ENGINE, ok: true });
      if (ENGINE === 'mediapipe') startMediaPipe(); else startDiff();
    }).catch(function (err) {
      hint.textContent = 'camera denied';
      post({ type: 'status', engine: 'diff', ok: false, error: String(err && err.message ? err.message : err) });
    });
  }

  boot();
})();
</script>
</body>
</html>`;
