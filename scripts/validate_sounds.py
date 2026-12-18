#!/usr/bin/env python3
"""번들된 타격음 WAV 파일의 헤더·길이·음량을 검증한다.

검증 항목:
  - RIFF/WAVE 헤더, PCM(1), 2채널, 48000Hz, 16bit
  - 예상 재생 길이(±0.02초)
  - 무음이 아님 (peak >= 0.5, rms >= 0.02)
  - 앞뒤 클릭 방지 페이드 확인 (시작·끝 샘플 < 0.05)
"""
from __future__ import annotations

import os
import struct
import sys
import wave

import numpy as np

EXPECTED: dict[str, float] = {
    "mitt_jab.wav": 0.28,
    "mitt_power.wav": 0.50,
    "hit_clean.wav": 0.42,
    "hit_guard.wav": 0.36,
    "hurt_light.wav": 0.70,
    "hurt_heavy.wav": 1.25,
    "whoosh.wav": 0.32,
    "bell_start.wav": 1.80,
    "bell_end.wav": 2.20,
}


def validate(path: str, expected_dur: float) -> list[str]:
    errors: list[str] = []
    with open(path, "rb") as f:
        header = f.read(44)
    if header[:4] != b"RIFF" or header[8:12] != b"WAVE":
        return [f"{path}: RIFF/WAVE 헤더 아님"]
    fmt = struct.unpack("<HHIIHH", header[20:36])
    audio_format, channels, sample_rate, byte_rate, block_align, bits = fmt
    if audio_format != 1:
        errors.append(f"PCM 아님 (format={audio_format})")
    if channels != 2:
        errors.append(f"채널 수 {channels} != 2")
    if sample_rate != 48000:
        errors.append(f"샘플레이트 {sample_rate} != 48000")
    if bits != 16:
        errors.append(f"비트뎁스 {bits} != 16")
    if block_align != channels * bits // 8:
        errors.append(f"block_align {block_align} 이상")
    if byte_rate != sample_rate * block_align:
        errors.append(f"byte_rate {byte_rate} 이상")

    with wave.open(path, "rb") as w:
        frames = w.getnframes()
        raw = w.readframes(frames)
    duration = frames / 48000.0
    if abs(duration - expected_dur) > 0.02:
        errors.append(f"길이 {duration:.3f}s != 기대 {expected_dur:.2f}s")

    samples = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    if samples.size == 0:
        return errors + ["샘플 없음"]
    stereo = samples.reshape(-1, 2)
    peak = float(np.max(np.abs(stereo)))
    rms = float(np.sqrt(np.mean(stereo ** 2)))
    if peak < 0.5:
        errors.append(f"peak {peak:.3f} < 0.5 (너무 작음)")
    if rms < 0.02:
        errors.append(f"rms {rms:.3f} < 0.02 (거의 무음)")
    if max(abs(stereo[0, 0]), abs(stereo[-1, 0])) > 0.05:
        errors.append("시작/끝 샘플이 0에 가깝지 않음 (클릭 위험)")
    # DC 오프셋
    if abs(float(np.mean(stereo))) > 0.01:
        errors.append(f"DC offset {float(np.mean(stereo)):.4f} 큼")
    print(f"[ok] {os.path.basename(path):16s} {duration:5.2f}s peak={peak:.2f} rms={rms:.3f}")
    return errors


def main() -> int:
    base = os.path.join(os.path.dirname(__file__), "..", "assets", "sounds")
    if len(sys.argv) > 1:
        base = sys.argv[1]
    all_errors: list[str] = []
    for name, dur in EXPECTED.items():
        path = os.path.join(base, name)
        if not os.path.exists(path):
            all_errors.append(f"{name}: 파일 없음")
            continue
        all_errors += validate(path, dur)
    if all_errors:
        print("\n".join("ERROR: " + e for e in all_errors))
        return 1
    print(f"전체 {len(EXPECTED)}개 사운드 검증 통과")
    return 0


if __name__ == "__main__":
    sys.exit(main())
