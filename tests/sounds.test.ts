import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOUND_DURATIONS, SOUND_FILES, SOUND_IDS } from '../src/audio/soundPlan';

const SOUND_DIR = join(__dirname, '..', 'assets', 'sounds');

interface WavInfo {
  riff: string;
  wave: string;
  audioFormat: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataSize: number;
  frames: number;
  durationSec: number;
  peak: number;
  rms: number;
  firstSample: number;
  lastSample: number;
  dcOffset: number;
}

function parseWav(path: string): WavInfo {
  const buf = readFileSync(path);
  const riff = buf.toString('ascii', 0, 4);
  const wave = buf.toString('ascii', 8, 12);
  const audioFormat = buf.readUInt16LE(20);
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const byteRate = buf.readUInt32LE(28);
  const blockAlign = buf.readUInt16LE(32);
  const bitsPerSample = buf.readUInt16LE(34);

  // 청크를 순회하며 data 청크를 찾는다 (표준 44바이트 헤더 가정 + 안전 탐색)
  let offset = 12;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(size, buf.length - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (dataOffset < 0) throw new Error('data chunk not found');

  const frames = Math.floor(dataSize / (bitsPerSample / 8) / channels);
  let peak = 0;
  let sumSq = 0;
  let sum = 0;
  let first = 0;
  let last = 0;
  let count = 0;
  for (let i = 0; i + 1 < dataSize; i += 2) {
    const v = buf.readInt16LE(dataOffset + i) / 32768;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sumSq += v * v;
    sum += v;
    count += 1;
    if (count === 1) first = v;
    last = v;
  }
  return {
    riff,
    wave,
    audioFormat,
    channels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    dataSize,
    frames,
    durationSec: frames / sampleRate,
    peak,
    rms: Math.sqrt(sumSq / Math.max(1, count)),
    firstSample: first,
    lastSample: last,
    dcOffset: sum / Math.max(1, count),
  };
}

describe('번들 타격음 WAV 파일 (assets/sounds)', () => {
  it('9개 사운드 파일이 모두 존재한다', () => {
    expect(SOUND_IDS).toHaveLength(9);
    for (const id of SOUND_IDS) {
      const path = join(SOUND_DIR, SOUND_FILES[id]);
      expect(existsSync(path), `${SOUND_FILES[id]} 파일 없음`).toBe(true);
    }
  });

  for (const id of SOUND_IDS) {
    it(`${SOUND_FILES[id]} — 헤더/길이/음량 검증`, () => {
      const wav = parseWav(join(SOUND_DIR, SOUND_FILES[id]));
      // RIFF/WAVE PCM 16bit 48kHz 스테레오
      expect(wav.riff).toBe('RIFF');
      expect(wav.wave).toBe('WAVE');
      expect(wav.audioFormat).toBe(1);
      expect(wav.channels).toBe(2);
      expect(wav.sampleRate).toBe(48000);
      expect(wav.bitsPerSample).toBe(16);
      expect(wav.blockAlign).toBe(4);
      expect(wav.byteRate).toBe(48000 * 4);
      // 재생 길이 (기대값 ±20ms)
      expect(Math.abs(wav.durationSec - SOUND_DURATIONS[id])).toBeLessThanOrEqual(0.02);
      // 무음이 아님 + 클리핑 없음 + 페이드 처리
      expect(wav.peak).toBeGreaterThan(0.5);
      expect(wav.peak).toBeLessThanOrEqual(0.999);
      expect(wav.rms).toBeGreaterThan(0.02);
      expect(Math.abs(wav.firstSample)).toBeLessThan(0.05);
      expect(Math.abs(wav.lastSample)).toBeLessThan(0.05);
      expect(Math.abs(wav.dcOffset)).toBeLessThan(0.01);
    });
  }

  it('사운드별 에너지 특성이 뚜렷하다 (미트 잽 < 파워, 가드 < 클린 히트)', () => {
    const jab = parseWav(join(SOUND_DIR, SOUND_FILES.mitt_jab));
    const power = parseWav(join(SOUND_DIR, SOUND_FILES.mitt_power));
    const guard = parseWav(join(SOUND_DIR, SOUND_FILES.hit_guard));
    const clean = parseWav(join(SOUND_DIR, SOUND_FILES.hit_clean));
    expect(power.rms).toBeGreaterThan(jab.rms);
    expect(clean.rms).toBeGreaterThan(guard.rms);
  });
});
