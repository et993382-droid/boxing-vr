#!/usr/bin/env python3
"""assets/sounds/*.wav 5종 형식·길이·음량 검증 (표준 라이브러리만 사용)."""

from __future__ import annotations

import math
import os
import struct
import sys
import wave

SAMPLE_RATE = 48000
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOUND_DIR = os.path.join(ROOT, "assets", "sounds")

EXPECTED = {
    # 파일명: (최소 길이, 최대 길이, 최소 peak, 최대 peak)
    "bell_start.wav": (1.8, 3.2, 0.5, 0.99),
    "bell_end.wav": (2.8, 4.5, 0.5, 0.99),
    "clapper_10s.wav": (0.45, 1.0, 0.5, 0.99),
    "combo_tick.wav": (0.10, 0.35, 0.5, 0.99),
    "bell_transition.wav": (0.60, 1.10, 0.5, 0.99),
}


def inspect(path: str) -> tuple[int, int, int, int, list[int]]:
    with wave.open(path, "rb") as w:
        ch = w.getnchannels()
        sw = w.getsampwidth()
        sr = w.getframerate()
        n = w.getnframes()
        raw = w.readframes(n)
    if sw != 2:
        raise ValueError(f"16bit WAV가 아님: sampwidth={sw}")
    samples = struct.unpack("<" + "h" * (len(raw) // 2), raw)
    return ch, sw, sr, n, list(samples)


def main() -> int:
    ok = True
    for name, (min_d, max_d, min_p, max_p) in EXPECTED.items():
        path = os.path.join(SOUND_DIR, name)
        if not os.path.exists(path):
            print(f"FAIL {name}: 파일 없음")
            ok = False
            continue
        ch, sw, sr, n, samples = inspect(path)
        dur = n / sr
        peak = max(abs(s) for s in samples) / 32767.0
        rms = math.sqrt(sum((s / 32767.0) ** 2 for s in samples) / max(1, n))
        # 앞뒤 무음(클릭 방지 페이드) 확인: 첫·마지막 샘플이 0에 가까워야 한다
        head_ok = abs(samples[0]) <= 32 and abs(samples[-1]) <= 32
        checks = [
            (ch == 1, f"channels={ch}"),
            (sr == SAMPLE_RATE, f"rate={sr}"),
            (min_d <= dur <= max_d, f"dur={dur:.2f}s"),
            (min_p <= peak <= max_p, f"peak={peak:.3f}"),
            (0.02 <= rms <= 0.6, f"rms={rms:.3f}"),
            (head_ok, "head-click"),
        ]
        bad = [msg for passed, msg in checks if not passed]
        if bad:
            ok = False
            print(f"FAIL {name}: {', '.join(bad)}")
        else:
            print(f"OK   {name}: {ch}ch {sw * 8}bit {sr}Hz {dur:.2f}s peak={peak:.3f} rms={rms:.3f} ({os.path.getsize(path):,}B)")

    # 불필요한 구 사운드가 남아 있지 않은지 확인
    present = sorted(f for f in os.listdir(SOUND_DIR) if f.endswith(".wav"))
    extra = sorted(set(present) - set(EXPECTED))
    if extra:
        ok = False
        print(f"FAIL 예상치 못한 WAV: {extra}")

    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
