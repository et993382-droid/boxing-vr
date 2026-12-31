#!/usr/bin/env python3
"""assets/sounds/*.wav 5종 형식·길이·음량 + 영어 보이스 팩(assets/voices_en/*.mp3) 검증 (표준 라이브러리만 사용)."""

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


VOICES_DIR = os.path.join(ROOT, "assets", "voices")
VOICES_EN_DIR = os.path.join(ROOT, "assets", "voices_en")
EN_VOICE_EXPECTED_COUNT = 208  # 4코치 × (콤보 36 + 드릴 13 + 암기 3), 10초 클래퍼는 한국어 공용 파일 재사용


def _collect_voice_mp3(base: str) -> list[str]:
    """clapper_10s.mp3 를 뺀 보이스 MP3 상대 경로 목록 (한국어 팩·영어 팩 미러 확인용)."""
    out: list[str] = []
    for dirpath, _dirs, files in os.walk(base):
        for name in files:
            if name.endswith(".mp3") and name != "clapper_10s.mp3":
                out.append(os.path.relpath(os.path.join(dirpath, name), base))
    return sorted(out)


def check_voices_en() -> bool:
    """영어 보이스 팩: assets/voices_en 레이아웃이 한국어 팩과 1:1 미러링, 208개 유효 MP3, 용량 한도."""
    if not os.path.isdir(VOICES_EN_DIR):
        print("FAIL voices_en: assets/voices_en 디렉터리 없음")
        return False
    expected = _collect_voice_mp3(VOICES_DIR)
    present = _collect_voice_mp3(VOICES_EN_DIR)
    missing = sorted(set(expected) - set(present))
    extra = sorted(set(present) - set(expected))
    ok = True
    if missing:
        ok = False
        print(f"FAIL voices_en 누락 {len(missing)}개: {missing[:5]}")
    if extra:
        ok = False
        print(f"FAIL voices_en 예상치 못한 파일 {len(extra)}개: {extra[:5]}")
    if len(expected) != EN_VOICE_EXPECTED_COUNT or len(present) != EN_VOICE_EXPECTED_COUNT:
        ok = False
        print(f"FAIL voices_en 개수: expected={EN_VOICE_EXPECTED_COUNT} present={len(present)}")
    total_bytes = 0
    small = []
    bad_header = []
    for rel in present:
        file = os.path.join(VOICES_EN_DIR, rel)
        size = os.path.getsize(file)
        if size < 1000:
            small.append(rel)
        with open(file, "rb") as fh:
            head = fh.read(3)
        is_id3 = head == b"ID3"
        # MPEG 오디오 프레임 동기(0xFF Ex/Fx) — ID3 없이 바로 프레임으로 시작하는 MP3 도 허용
        is_frame_sync = len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0
        if not (is_id3 or is_frame_sync):
            bad_header.append(rel)
        total_bytes += size
    if small:
        ok = False
        print(f"FAIL voices_en 너무 작은 파일: {small[:5]}")
    if bad_header:
        ok = False
        print(f"FAIL voices_en MP3 헤더 아님: {bad_header[:5]}")
    max_bytes = int(3.5 * 1024 * 1024)
    if total_bytes > max_bytes:
        ok = False
        print(f"FAIL voices_en 총 용량 초과: {total_bytes:,}B > {max_bytes:,}B")
    if ok:
        print(f"OK   voices_en: {len(present)} files, {total_bytes:,}B ({total_bytes / (1024 * 1024):.2f} MB), layouts mirror assets/voices")
    return ok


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

    # 영어 보이스 팩(assets/voices_en) 검증 — 한국어 팩 검증은 그대로 유지
    if not check_voices_en():
        ok = False

    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
