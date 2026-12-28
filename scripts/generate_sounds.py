#!/usr/bin/env python3
"""OK복싱 트레이너 오프라인 사운드 5종 생성 스크립트 (표준 라이브러리만 사용).

생성 파일 (48kHz · 16bit · mono WAV):
  - assets/sounds/bell_start.wav      : 라운드 시작 — 클래식 복싱 벨 1타 + 긴 울림
  - assets/sounds/bell_end.wav        : 운동 종료 — 복싱 벨 3연타 (딩! 딩! 딩!)
  - assets/sounds/clapper_10s.wav     : 라운드 종료 10초 전 — 딱딱이 3타
  - assets/sounds/combo_tick.wav      : 콤보 전환 — 가볍고 찰진 팝/우드 틱
  - assets/sounds/bell_transition.wav : 드릴 피니시 버스트 전환 벨 — 짧은 복싱 벨 1타 (약 0.85초)

사용법:
    python3 scripts/generate_sounds.py

모든 사운드는 외부 에셋 없이 수식(비조화 배음 + 감쇠 포락선 + 노이즈 트랜지언트)으로 합성한다.
"""

from __future__ import annotations

import argparse
import math
import os
import random
import struct
import wave

SAMPLE_RATE = 48000
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT = os.path.join(ROOT, "assets", "sounds")

TWO_PI = 2.0 * math.pi


def _normalize(samples: list[float], peak: float = 0.9) -> list[float]:
    m = max((abs(s) for s in samples), default=0.0)
    if m <= 0.0:
        return samples
    gain = peak / m
    return [s * gain for s in samples]


def _fade_edges(samples: list[float], fade_in_sec: float = 0.001, fade_out_sec: float = 0.04) -> None:
    n = len(samples)
    fi = min(n, int(fade_in_sec * SAMPLE_RATE))
    fo = min(n, int(fade_out_sec * SAMPLE_RATE))
    for i in range(fi):
        samples[i] *= i / max(1, fi)
    for i in range(fo):
        samples[n - 1 - i] *= i / max(1, fo)


def _write_wav(path: str, samples: list[float]) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    frames = bytearray()
    for s in samples:
        v = int(round(max(-1.0, min(1.0, s)) * 32767.0))
        frames += struct.pack("<h", v)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(bytes(frames))


# ---------------------------------------------------------------------------
# 1) 복싱 벨 (1타) — 비조화 배음 + 스트라이크 트랜지언트
# ---------------------------------------------------------------------------
BELL_PARTIALS = [
    # (배음비, 진폭, 감쇠 배수, 초기 위상)
    (1.000, 1.000, 1.00, 0.00),
    (2.010, 0.520, 1.55, 0.40),
    (2.720, 0.420, 2.10, 1.10),
    (3.760, 0.260, 3.00, 0.70),
    (4.100, 0.220, 3.80, 1.90),
    (5.420, 0.140, 5.20, 0.20),
    (6.850, 0.080, 6.50, 2.40),
]


def _bell_strike(
    duration: float,
    *,
    base_freq: float = 880.0,
    detune: float = 1.0,
    decay: float = 2.4,
    seed: int = 1,
) -> list[float]:
    n = int(duration * SAMPLE_RATE)
    out = [0.0] * n
    for ratio, amp, dmult, phase in BELL_PARTIALS:
        f = base_freq * detune * ratio
        w = TWO_PI * f / SAMPLE_RATE
        for i in range(n):
            t = i / SAMPLE_RATE
            env = math.exp(-t * decay * dmult)
            if t < 0.0025:
                env *= t / 0.0025
            out[i] += amp * env * math.sin(w * i + phase)

    # 스트라이크 트랜지언트 (금속 타격감)
    rng = random.Random(seed)
    click_len = min(n, int(0.045 * SAMPLE_RATE))
    for i in range(click_len):
        t = i / SAMPLE_RATE
        noise = (rng.random() * 2.0 - 1.0) * 0.42 * math.exp(-t * 130.0)
        ping = 0.30 * math.sin(TWO_PI * 5300.0 * t) * math.exp(-t * 95.0)
        out[i] += noise + ping
    return out


def _mix_into(dst: list[float], src: list[float], offset: int, gain: float = 1.0) -> None:
    end = min(len(dst), offset + len(src))
    for i in range(offset, end):
        dst[i] += src[i - offset] * gain


def make_bell_start() -> list[float]:
    duration = 2.6
    sig = _bell_strike(duration, base_freq=880.0, detune=1.0, decay=2.35, seed=11)
    sig = _normalize(sig, 0.88)
    _fade_edges(sig, fade_in_sec=0.0008, fade_out_sec=0.18)
    return sig


def make_bell_end() -> list[float]:
    """딩! 딩! 딩! — 3연타 (약 0.55초 간격)."""
    duration = 3.55
    out = [0.0] * int(duration * SAMPLE_RATE)
    strikes = [
        (0.00, 880.0, 0.997, 2.55, 21),
        (0.55, 884.0, 1.004, 2.55, 22),
        (1.10, 878.0, 0.994, 2.35, 23),
    ]
    for start_sec, freq, detune, decay, seed in strikes:
        s = _bell_strike(2.4, base_freq=freq, detune=detune, decay=decay, seed=seed)
        _mix_into(out, s, int(start_sec * SAMPLE_RATE), gain=1.0)
    out = _normalize(out, 0.9)
    _fade_edges(out, fade_in_sec=0.0008, fade_out_sec=0.25)
    return out


# ---------------------------------------------------------------------------
# 2) 딱딱이 (딱! 딱! 딱!)
# ---------------------------------------------------------------------------
def _clack(duration: float = 0.16, seed: int = 3) -> list[float]:
    n = int(duration * SAMPLE_RATE)
    out = [0.0] * n
    rng = random.Random(seed)
    # 나무 타격 노이즈 (매우 짧음)
    click_len = int(0.006 * SAMPLE_RATE)
    for i in range(click_len):
        t = i / SAMPLE_RATE
        out[i] += (rng.random() * 2.0 - 1.0) * 0.95 * math.exp(-t * 520.0)
    # 나무판 공명 배음
    partials = [(1480.0, 0.80, 78.0), (2320.0, 0.52, 105.0), (3350.0, 0.30, 140.0)]
    for f, amp, d in partials:
        w = TWO_PI * f / SAMPLE_RATE
        for i in range(n):
            t = i / SAMPLE_RATE
            env = math.exp(-t * d)
            if t < 0.0012:
                env *= t / 0.0012
            out[i] += amp * env * math.sin(w * i)
    return out


def make_clapper_10s() -> list[float]:
    duration = 0.66
    out = [0.0] * int(duration * SAMPLE_RATE)
    for idx, start_sec in enumerate((0.0, 0.175, 0.35)):
        _mix_into(out, _clack(0.16, seed=31 + idx), int(start_sec * SAMPLE_RATE), gain=1.0)
    out = _normalize(out, 0.88)
    _fade_edges(out, fade_in_sec=0.0008, fade_out_sec=0.03)
    return out


# ---------------------------------------------------------------------------
# 3) 콤보 틱 (가볍고 찰진 팝/우드 틱)
# ---------------------------------------------------------------------------
def make_combo_tick() -> list[float]:
    duration = 0.19
    n = int(duration * SAMPLE_RATE)
    out = [0.0] * n
    rng = random.Random(57)

    # 짧은 노이즈 클릭
    click_len = int(0.004 * SAMPLE_RATE)
    for i in range(click_len):
        t = i / SAMPLE_RATE
        out[i] += (rng.random() * 2.0 - 1.0) * 0.55 * math.exp(-t * 700.0)

    # 살짝 올라가는 팝 (주파수 스윕 980 → 640Hz)
    phase = 0.0
    for i in range(n):
        t = i / SAMPLE_RATE
        sweep = t / 0.055
        f = 980.0 - 340.0 * min(1.0, sweep)
        phase += TWO_PI * f / SAMPLE_RATE
        env = math.exp(-t * 58.0)
        if t < 0.001:
            env *= t / 0.001
        out[i] += 0.85 * env * math.sin(phase)

    # 우드 공명
    w = TWO_PI * 1620.0 / SAMPLE_RATE
    for i in range(n):
        t = i / SAMPLE_RATE
        out[i] += 0.32 * math.exp(-t * 85.0) * math.sin(w * i)

    out = _normalize(out, 0.86)
    _fade_edges(out, fade_in_sec=0.0006, fade_out_sec=0.025)
    return out


# ---------------------------------------------------------------------------
# 4) 전환 벨 (드릴 피니시 버스트 BURST/RECOVER 전환) — 짧은 복싱 벨 1타
# ---------------------------------------------------------------------------
def make_bell_transition() -> list[float]:
    duration = 0.85
    sig = _bell_strike(duration, base_freq=988.0, detune=1.0, decay=5.2, seed=41)
    sig = _normalize(sig, 0.88)
    _fade_edges(sig, fade_in_sec=0.0008, fade_out_sec=0.12)
    return sig


SOUND_BUILDERS = {
    "bell_start.wav": make_bell_start,
    "bell_end.wav": make_bell_end,
    "clapper_10s.wav": make_clapper_10s,
    "combo_tick.wav": make_combo_tick,
    "bell_transition.wav": make_bell_transition,
}


def main() -> None:
    ap = argparse.ArgumentParser(description="OK복싱 트레이너 사운드 생성")
    ap.add_argument("--out", default=DEFAULT_OUT, help="출력 디렉터리 (기본: assets/sounds)")
    args = ap.parse_args()

    for name, builder in SOUND_BUILDERS.items():
        samples = builder()
        path = os.path.join(args.out, name)
        _write_wav(path, samples)
        dur = len(samples) / SAMPLE_RATE
        peak = max(abs(s) for s in samples)
        rms = math.sqrt(sum(s * s for s in samples) / len(samples))
        print(f"wrote {name}: {dur:.2f}s, {len(samples)} samples, peak {peak:.3f}, rms {rms:.3f}, {os.path.getsize(path):,} bytes")


if __name__ == "__main__":
    main()
