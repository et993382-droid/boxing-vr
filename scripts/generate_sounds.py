#!/usr/bin/env python3
"""복싱 VR 타격음 WAV 합성 스크립트.

외부 라이브러리 없이 numpy + 표준 라이브러리(wave)만으로 48kHz/16bit 스테레오 WAV를
`assets/sounds/`에 생성한다. 모든 사운드는 고정 시드로 재현 가능하며,
스크립트를 다시 실행하면 같은 파일이 다시 만들어진다.

사용법:
    python3 scripts/generate_sounds.py [--out assets/sounds]
"""
from __future__ import annotations

import argparse
import os
import wave
from typing import Callable

import numpy as np

SR = 48000

# 생성할 사운드: (파일명, 길이(초), 시드)
SOUND_SPECS: list[tuple[str, float, int]] = [
    ("mitt_jab.wav", 0.28, 1101),
    ("mitt_power.wav", 0.50, 1102),
    ("hit_clean.wav", 0.42, 1103),
    ("hit_guard.wav", 0.36, 1104),
    ("hurt_light.wav", 0.70, 1105),
    ("hurt_heavy.wav", 1.25, 1106),
    ("whoosh.wav", 0.32, 1107),
    ("bell_start.wav", 1.80, 1108),
    ("bell_end.wav", 2.20, 1109),
]


# ---------------------------------------------------------------------------
# 기본 DSP 헬퍼
# ---------------------------------------------------------------------------
def _t(n: int) -> np.ndarray:
    return np.arange(n, dtype=np.float64) / SR


def _white(n: int, rng: np.random.Generator) -> np.ndarray:
    return rng.standard_normal(n)


def _fft_filter(x: np.ndarray, gain_fn: Callable[[np.ndarray], np.ndarray]) -> np.ndarray:
    """FFT 영역에서 임의의 주파수 응답(gain_fn)을 곱해 필터링한다."""
    freqs = np.fft.rfftfreq(x.shape[-1], d=1.0 / SR)
    spec = np.fft.rfft(x)
    return np.fft.irfft(spec * gain_fn(freqs), n=x.shape[-1])


def _bandpass(x: np.ndarray, low: float, high: float, order: int = 2) -> np.ndarray:
    def gain(f: np.ndarray) -> np.ndarray:
        f = np.maximum(f, 1e-6)
        hp = 1.0 / np.sqrt(1.0 + (low / f) ** (2 * order))
        lp = 1.0 / np.sqrt(1.0 + (f / high) ** (2 * order))
        return hp * lp

    return _fft_filter(x, gain)


def _lowpass(x: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    def gain(f: np.ndarray) -> np.ndarray:
        return 1.0 / np.sqrt(1.0 + (f / cutoff) ** (2 * order))

    return _fft_filter(x, gain)


def _highpass(x: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    def gain(f: np.ndarray) -> np.ndarray:
        f = np.maximum(f, 1e-6)
        return 1.0 / np.sqrt(1.0 + (cutoff / f) ** (2 * order))

    return _fft_filter(x, gain)


def _exp_env(n: int, tau: float, attack: float = 0.0008) -> np.ndarray:
    """빠른 어택 + 지수 감쇠 엔벨로프."""
    t = _t(n)
    env = np.exp(-t / tau)
    if attack > 0:
        env *= 1.0 - np.exp(-t / attack)
    return env


def _decay_tone(freq: float, n: int, tau: float, phase: float = 0.0) -> np.ndarray:
    t = _t(n)
    return np.sin(2.0 * np.pi * freq * t + phase) * np.exp(-t / tau)


def _pitch_drop(freq_start: float, freq_end: float, n: int, tau: float) -> np.ndarray:
    """피치가 위상연속으로 떨어지는 저음 썸프."""
    t = _t(n)
    freq = freq_end + (freq_start - freq_end) * np.exp(-t / (tau * 0.6))
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    return np.sin(phase) * np.exp(-t / tau)


def _fade(x: np.ndarray, fade_in_ms: float = 1.0, fade_out_ms: float = 8.0) -> np.ndarray:
    n = x.shape[-1]
    fi = min(n, int(SR * fade_in_ms / 1000.0))
    fo = min(n, int(SR * fade_out_ms / 1000.0))
    y = x.copy()
    if fi > 0:
        y[..., :fi] *= np.linspace(0.0, 1.0, fi)
    if fo > 0:
        y[..., -fo:] *= np.linspace(1.0, 0.0, fo)
    return y


def _place(buf: np.ndarray, sound: np.ndarray, start_s: float = 0.0, gain: float = 1.0) -> None:
    """버퍼(buf)의 start_s 위치에 sound를 더한다. 길이를 넘으면 잘라낸다."""
    start = int(round(start_s * SR))
    if start >= buf.shape[-1]:
        return
    end = min(buf.shape[-1], start + sound.shape[-1])
    buf[..., start:end] += gain * sound[..., : end - start]


def _normalize(x: np.ndarray, peak: float = 0.89) -> np.ndarray:
    m = float(np.max(np.abs(x)))
    if m < 1e-9:
        return x
    return x * (peak / m)


def _soft_clip(x: np.ndarray, drive: float = 1.4) -> np.ndarray:
    """미세한 포화로 타격감(배음)을 살린다."""
    return np.tanh(x * drive) / np.tanh(drive)


def _stereo(mono: np.ndarray, width: float = 0.0, rng: np.random.Generator | None = None) -> np.ndarray:
    """모노를 스테레오로. width>0이면 아주 짧은 딜레이로 살짝 좌우를 벌린다."""
    if width <= 0.0:
        return np.stack([mono, mono], axis=0)
    delay = max(1, int(SR * width))
    right = np.concatenate([np.zeros(delay), mono[:-delay]])
    right = 0.82 * mono + 0.18 * right
    return np.stack([mono, right], axis=0)


# ---------------------------------------------------------------------------
# 개별 사운드
# ---------------------------------------------------------------------------
def synth_mitt_jab(rng: np.random.Generator, dur: float) -> np.ndarray:
    """날카롭고 찰진 가죽 스냅: 가죽 미트를 짧게 때리는 '짝!' 소리."""
    n = int(SR * dur)
    out = np.zeros(n)

    # 1) 가죽 스냅 — 2.2~6.5kHz 대역 노이즈가 9ms 안에 꺼지는 날카로운 공기 터짐
    snap = _bandpass(_white(n, rng), 2200, 6500, order=2)
    snap *= _exp_env(n, tau=0.011, attack=0.0004)
    out += 0.95 * _normalize(snap, 0.85)

    # 2) 스킨 슬랩 — 800~2000Hz 중역 톤감 (약간의 '찰진' 바디)
    slap = _bandpass(_white(n, rng), 750, 2100, order=2)
    slap *= _exp_env(n, tau=0.022, attack=0.0006)
    out += 0.50 * _normalize(slap, 0.7)

    # 3) 미트 코어 — 150~220Hz 짧은 쿵 (가죽 안쪽 공기)
    core = _pitch_drop(230, 150, n, tau=0.035)
    out += 0.42 * core

    # 4) 손등 가죽 스침 — 아주 짧은 고역 틱
    tick = _highpass(_white(n, rng), 7000, order=3) * _exp_env(n, tau=0.0025, attack=0.0002)
    out += 0.35 * _normalize(tick, 0.6)

    out = _soft_clip(_fade(out, 0.3, 12), 1.25)
    return _stereo(_normalize(out, 0.9), width=0.0004, rng=rng)


def synth_mitt_power(rng: np.random.Generator, dur: float) -> np.ndarray:
    """두꺼운 미트 펀치감: '퍽!' — 묵직한 저음 + 미트 가죽의 두툼한 노이즈 바디."""
    n = int(SR * dur)
    out = np.zeros(n)

    # 1) 저역 썸프 95→52Hz
    thump = _pitch_drop(110, 52, n, tau=0.075)
    out += 1.00 * thump

    # 2) 미트 바디 — 500~2400Hz 노이즈, 40ms 감쇠
    body = _bandpass(_white(n, rng), 450, 2400, order=2)
    body *= _exp_env(n, tau=0.040, attack=0.0007)
    out += 0.72 * _normalize(body, 0.85)

    # 3) 스냅 레이어 — 3~6kHz 8ms
    snap = _bandpass(_white(n, rng), 2800, 6200, order=2)
    snap *= _exp_env(n, tau=0.010, attack=0.0004)
    out += 0.42 * _normalize(snap, 0.7)

    # 4) 중저역 '펀치' — 240Hz 사인 25ms
    punch = _decay_tone(240, n, tau=0.028)
    out += 0.38 * punch

    out = _soft_clip(_fade(out, 0.4, 20), 1.5)
    return _stereo(_normalize(out, 0.92), width=0.0005, rng=rng)


def synth_hit_clean(rng: np.random.Generator, dur: float) -> np.ndarray:
    """클린 히트: 묵직한 임팩트 '퍽!' — 맨손/미트 없이 정통으로 맞았을 때."""
    n = int(SR * dur)
    out = np.zeros(n)

    thump = _pitch_drop(130, 48, n, tau=0.085)
    out += 1.0 * thump

    crack = _bandpass(_white(n, rng), 1400, 5200, order=2) * _exp_env(n, tau=0.016, attack=0.0003)
    out += 0.58 * _normalize(crack, 0.8)

    body = _bandpass(_white(n, rng), 280, 1100, order=2) * _exp_env(n, tau=0.050, attack=0.0008)
    out += 0.55 * _normalize(body, 0.8)

    sub = _decay_tone(62, n, tau=0.11)
    out += 0.45 * sub

    out = _soft_clip(_fade(out, 0.4, 22), 1.5)
    return _stereo(_normalize(out, 0.93), width=0.0005, rng=rng)


def synth_hit_guard(rng: np.random.Generator, dur: float) -> np.ndarray:
    """가드에 막히는 둔탁한 소리 '둑!' — 고역이 죽고 두툼하게 먹먹한 소리."""
    n = int(SR * dur)
    out = np.zeros(n)

    thud = _pitch_drop(105, 60, n, tau=0.060)
    out += 0.95 * thud

    # 글러브/팔뚝에 흡수된 둔탁한 노이즈 (저통과)
    muffled = _lowpass(_white(n, rng), 520, order=2) * _exp_env(n, tau=0.045, attack=0.0012)
    out += 0.75 * _normalize(muffled, 0.8)

    # 아주 약한 가죽 스침
    leather = _bandpass(_white(n, rng), 900, 2200, order=2) * _exp_env(n, tau=0.010, attack=0.0005)
    out += 0.16 * _normalize(leather, 0.5)

    out = _soft_clip(_fade(out, 0.5, 22), 1.2)
    return _stereo(_normalize(out, 0.84), width=0.0004, rng=rng)


def _ringing(n: int, freqs: list[tuple[float, float, float]], rng: np.random.Generator) -> np.ndarray:
    """잠깐 귀가 먹먹해지는 이명(링잉). freqs: (주파수, 진폭, 감쇠 tau)."""
    out = np.zeros(n)
    t = _t(n)
    for f, amp, tau in freqs:
        vib = 1.0 + 0.003 * np.sin(2.0 * np.pi * 5.0 * t)
        out += amp * np.sin(2.0 * np.pi * f * t * vib + rng.uniform(0, 2 * np.pi)) * np.exp(-t / tau)
    # 살짝 울리는 느낌을 위해 초기 딜레이 어택
    out *= 1.0 - np.exp(-t / 0.03)
    return out


def synth_hurt_light(rng: np.random.Generator, dur: float) -> np.ndarray:
    """가볍게 맞았을 때: 묵직한 저음 충격 + 짧은 이명(먹먹함)."""
    n = int(SR * dur)
    out = np.zeros(n)

    impact = _pitch_drop(120, 46, n, tau=0.09)
    out += 0.85 * impact

    beater = _bandpass(_white(n, rng), 200, 1400, order=2) * _exp_env(n, tau=0.055, attack=0.001)
    out += 0.55 * _normalize(beater, 0.8)

    ring = _ringing(n, [(3750.0, 0.12, 0.20), (3950.0, 0.07, 0.16)], rng)
    out += 0.30 * ring

    # 약간 먹먹한 로우패스감
    out = _lowpass(out, 5200, order=1)
    out = _soft_clip(_fade(out, 0.6, 30), 1.35)
    return _stereo(_normalize(out, 0.9), width=0.0006, rng=rng)


def synth_hurt_heavy(rng: np.random.Generator, dur: float) -> np.ndarray:
    """세게 맞았을 때: 깊고 묵직한 저음 충격 + 길게 귀가 먹먹해지는 링잉."""
    n = int(SR * dur)
    out = np.zeros(n)

    # 깊은 충격: 두 겹의 저역 썸프
    out += 1.0 * _pitch_drop(135, 36, n, tau=0.16)
    out += 0.55 * _pitch_drop(70, 30, n, tau=0.22)

    # 타격 바디 노이즈 + 낮은 크런치
    body = _bandpass(_white(n, rng), 120, 1100, order=2) * _exp_env(n, tau=0.08, attack=0.001)
    out += 0.62 * _normalize(body, 0.85)

    crunch = _bandpass(_white(n, rng), 1200, 4200, order=2) * _exp_env(n, tau=0.014, attack=0.0004)
    out += 0.32 * _normalize(crunch, 0.7)

    # 긴 이명 — 3.2kHz, 4.1kHz가 천천히 사라짐
    ring = _ringing(
        n,
        [(3180.0, 0.20, 0.50), (4120.0, 0.11, 0.38), (2290.0, 0.06, 0.30)],
        rng,
    )
    out += 0.40 * ring

    # 귀가 먹먹한 느낌: 점점 더 저역만 남도록 시간에 따른 로우패스 혼합
    muffled = _lowpass(out, 1400, order=2)
    mix = np.clip(_t(n) / 0.25, 0.0, 1.0)
    out = out * (1.0 - 0.55 * mix) + muffled * (0.55 * mix)

    out = _soft_clip(_fade(out, 0.8, 60), 1.4)
    return _stereo(_normalize(out, 0.93), width=0.0008, rng=rng)


def synth_whoosh(rng: np.random.Generator, dur: float) -> np.ndarray:
    """헛스윙: 공기를 가르는 '휘익' 소리 (대역이 위로 스윕했다가 내려옴)."""
    n = int(SR * dur)
    noise = _white(n, rng)
    t = _t(n) / dur

    # 3개의 대역을 시간에 따라 교차로 섞어 스윕 효과
    low = _bandpass(noise, 250, 700, order=2)
    mid = _bandpass(noise, 700, 1600, order=2)
    high = _bandpass(noise, 1600, 3600, order=2)

    w_mid = np.exp(-((t - 0.45) ** 2) / 0.035)
    w_high = np.exp(-((t - 0.42) ** 2) / 0.012)
    w_low = np.exp(-((t - 0.55) ** 2) / 0.07)

    out = low * w_low + 1.1 * mid * w_mid + 0.75 * high * w_high
    out *= np.sin(np.pi * np.clip(t * 1.06, 0.0, 1.0)) ** 1.4

    out = _highpass(out, 180, order=1)
    out = _soft_clip(_fade(out, 6.0, 25.0), 1.1)
    return _stereo(_normalize(out, 0.62), width=0.0007, rng=rng)


def _bell_strike(rng: np.random.Generator, dur: float = 1.45, base: float = 660.0) -> np.ndarray:
    """복싱 링 벨 한 번: 비조화 배음들이 길게 울리는 금속성 '뎅'."""
    n = int(SR * dur)
    out = np.zeros(n)
    # 비조화 배음 비율 (금속 벨 특유의 쨍함)
    partials = [
        (1.0, 1.00, 0.75),
        (2.0, 0.72, 0.62),
        (2.76, 0.48, 0.50),
        (3.55, 0.30, 0.36),
        (4.42, 0.22, 0.26),
        (5.43, 0.14, 0.18),
    ]
    t = _t(n)
    for ratio, amp, tau in partials:
        f = base * ratio
        # 미세한 비트(맥놀이)로 금속의 쨍한 느낌을 살린다
        beat = 1.0 + 0.25 * np.sin(2.0 * np.pi * (0.7 + ratio * 0.35) * t)
        out += amp * np.sin(2.0 * np.pi * f * t) * np.exp(-t / tau) * beat

    # 해머 타격 노이즈 (초기 2ms 짧게)
    strike = _bandpass(_white(n, rng), 1800, 8000, order=2) * _exp_env(n, tau=0.0025, attack=0.0002)
    out += 0.40 * _normalize(strike, 0.7)

    out = _soft_clip(_fade(out, 0.3, 80.0), 1.3)
    return _normalize(out, 0.88)


def synth_bell_start(rng: np.random.Generator, dur: float) -> np.ndarray:
    """라운드 시작 벨: 두 번 울리는 '뎅-뎅'."""
    n = int(SR * dur)
    out = np.zeros(n)
    _place(out, _bell_strike(rng, 1.45, 660.0), 0.0, 1.0)
    _place(out, _bell_strike(rng, 1.55, 664.0), 0.24, 0.95)
    out = _fade(out, 0.2, 60.0)
    return _stereo(_normalize(out, 0.90), width=0.0006, rng=rng)


def synth_bell_end(rng: np.random.Generator, dur: float) -> np.ndarray:
    """라운드 종료 벨: 세 번 울리는 '뎅-뎅-뎅'."""
    n = int(SR * dur)
    out = np.zeros(n)
    _place(out, _bell_strike(rng, 1.45, 655.0), 0.0, 1.0)
    _place(out, _bell_strike(rng, 1.45, 660.0), 0.26, 0.95)
    _place(out, _bell_strike(rng, 1.6, 663.0), 0.52, 1.0)
    out = _fade(out, 0.2, 80.0)
    return _stereo(_normalize(out, 0.92), width=0.0006, rng=rng)


SYNTHS: dict[str, Callable[[np.random.Generator, float], np.ndarray]] = {
    "mitt_jab.wav": synth_mitt_jab,
    "mitt_power.wav": synth_mitt_power,
    "hit_clean.wav": synth_hit_clean,
    "hit_guard.wav": synth_hit_guard,
    "hurt_light.wav": synth_hurt_light,
    "hurt_heavy.wav": synth_hurt_heavy,
    "whoosh.wav": synth_whoosh,
    "bell_start.wav": synth_bell_start,
    "bell_end.wav": synth_bell_end,
}


# ---------------------------------------------------------------------------
# WAV 쓰기 / 검증
# ---------------------------------------------------------------------------
def write_wav(path: str, stereo_float: np.ndarray) -> None:
    """[-1, 1] float 스테레오(2, n) 배열을 16bit PCM WAV로 저장한다."""
    pcm = np.clip(stereo_float.T, -1.0, 1.0)
    pcm = (pcm * 32767.0).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "assets", "sounds"))
    args = ap.parse_args()
    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)

    for filename, dur, seed in SOUND_SPECS:
        rng = np.random.default_rng(seed)
        synth = SYNTHS[filename]
        data = synth(rng, dur)
        assert data.shape == (2, int(SR * dur)), (filename, data.shape)
        path = os.path.join(out_dir, filename)
        write_wav(path, data)
        peak = float(np.max(np.abs(data)))
        rms = float(np.sqrt(np.mean(data ** 2)))
        print(f"[sound] {filename:16s} {dur:5.2f}s peak={peak:.2f} rms={rms:.3f} -> {path}")


if __name__ == "__main__":
    main()
