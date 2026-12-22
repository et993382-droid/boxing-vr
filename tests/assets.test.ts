import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { COACHES, COACH_IDS, DEFAULT_COACH_ID, getCoach, isCoachId, pickCoachLine } from '../src/core/coaches';
import { BASE_COMBOS } from '../src/core/combos';
import {
  CLAPPER_VOICE_DURATION_MS,
  COMBO_VOICE_DURATION_MS,
  getComboVoiceDurationMs,
} from '../src/audio/voiceDurations';

const ROOT = path.resolve(__dirname, '..');

function readPngSize(file: string): { width: number; height: number } {
  const buf = fs.readFileSync(file);
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function readWavHeader(file: string) {
  const buf = fs.readFileSync(file);
  expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
  expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const bitsPerSample = buf.readUInt16LE(34);
  // data 청크 찾기 (보통 offset 36)
  let pos = 12;
  let dataSize = 0;
  while (pos + 8 <= buf.length) {
    const id = buf.subarray(pos, pos + 4).toString('ascii');
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'data') {
      dataSize = size;
      break;
    }
    pos += 8 + size + (size % 2);
  }
  return { channels, sampleRate, bitsPerSample, dataSize, bytes: buf.length };
}

describe('assets — 코치 아바타 4종', () => {
  const expected: Record<string, string> = {
    gwanjang: 'coach_gwanjang.png',
    sangmyung: 'coach_sangmyung.png',
    wonhyung: 'coach_wonhyung.png',
    jinwoo: 'coach_jinwoo.png',
  };

  it('코치 4인의 PNG 가 assets/coaches 에 있고 512×512 다', () => {
    for (const id of COACH_IDS) {
      const file = path.join(ROOT, 'assets', 'coaches', expected[id]);
      expect(fs.existsSync(file)).toBe(true);
      const { width, height } = readPngSize(file);
      expect(width).toBe(512);
      expect(height).toBe(512);
    }
  });

  it('assets/coaches 에는 정확히 4개 PNG 만 있다', () => {
    const files = fs.readdirSync(path.join(ROOT, 'assets', 'coaches')).filter((f) => f.endsWith('.png'));
    expect(files.sort()).toEqual(Object.values(expected).sort());
  });

  it('코치 데이터의 이름/스타일이 OK복싱 4인과 일치한다', () => {
    expect(COACHES.map((c) => c.name)).toEqual(['관장님', '상명코치', '원형코치', '진우코치']);
    expect(getCoach('gwanjang').style).toBe('에너지 · 텐션');
    expect(getCoach('sangmyung').style).toBe('기본기 · 리듬');
    expect(getCoach('wonhyung').style).toBe('스텝 · 카운터');
    expect(getCoach('jinwoo').style).toBe('체력 · 연타');
    expect(getCoach('gwanjang').name).toBe('관장님'); // av_D: 안경 + 빨간 글러브
    expect(getCoach('sangmyung').name).toBe('상명코치'); // av_A: 호피
    expect(getCoach('wonhyung').name).toBe('원형코치'); // av_B: 블랙 글러브
    expect(getCoach('jinwoo').name).toBe('진우코치'); // av_C: 올림머리
  });

  it('getCoach/isCoachId/pickCoachLine 안전 동작', () => {
    expect(getCoach('없는코치').id).toBe(DEFAULT_COACH_ID);
    expect(getCoach(null).id).toBe(DEFAULT_COACH_ID);
    expect(isCoachId('gwanjang')).toBe(true);
    expect(isCoachId('nobody')).toBe(false);
    expect(pickCoachLine(['a', 'b', 'c'], 0)).toBe('a');
    expect(pickCoachLine(['a', 'b', 'c'], 4)).toBe('b');
    expect(pickCoachLine(['a', 'b', 'c'], -1)).toBe('c');
    expect(pickCoachLine([], 3)).toBe('');
  });
});

describe('assets — 오프라인 사운드 WAV 4종', () => {
  const expected: Record<string, { minSec: number; maxSec: number }> = {
    'bell_start.wav': { minSec: 1.8, maxSec: 3.2 },
    'bell_end.wav': { minSec: 2.8, maxSec: 4.5 },
    'clapper_10s.wav': { minSec: 0.45, maxSec: 1.0 },
    'combo_tick.wav': { minSec: 0.1, maxSec: 0.35 },
  };

  it('4종 WAV 가 48kHz·16bit·mono 로 존재하고 길이가 명세 범위 안이다', () => {
    const dir = path.join(ROOT, 'assets', 'sounds');
    for (const [name, range] of Object.entries(expected)) {
      const file = path.join(dir, name);
      expect(fs.existsSync(file)).toBe(true);
      const h = readWavHeader(file);
      expect(h.sampleRate).toBe(48000);
      expect(h.bitsPerSample).toBe(16);
      expect(h.channels).toBe(1);
      expect(h.dataSize).toBeGreaterThan(0);
      const sec = h.dataSize / 2 / h.sampleRate;
      expect(sec).toBeGreaterThanOrEqual(range.minSec);
      expect(sec).toBeLessThanOrEqual(range.maxSec);
    }
  });

  it('assets/sounds 에는 정확히 4개 WAV 만 있다', () => {
    const files = fs.readdirSync(path.join(ROOT, 'assets', 'sounds')).filter((f) => f.endsWith('.wav'));
    expect(files.sort()).toEqual(Object.keys(expected).sort());
  });
});

describe('assets — 실제 코치 음성 MP3 37종 (기본 콤보 36 + 10초 콜아웃)', () => {
  const combosDir = path.join(ROOT, 'assets', 'voices', 'combos');
  const clapperFile = path.join(ROOT, 'assets', 'voices', 'clapper_10s.mp3');
  const baseIds = BASE_COMBOS.map((c) => c.id);

  it('기본 콤보 36종 id 와 같은 이름의 MP3 가 assets/voices/combos 에 있다', () => {
    expect(baseIds).toHaveLength(36);
    const files = fs.readdirSync(combosDir).filter((f) => f.endsWith('.mp3'));
    expect(files.sort()).toEqual(baseIds.map((id) => `${id}.mp3`).sort());
    expect(fs.existsSync(clapperFile)).toBe(true);
  });

  it('37개 MP3 가 모두 비어 있지 않고 MP3(ID3) 헤더로 시작하며 총 용량이 800KB 이하다', () => {
    let totalBytes = 0;
    const all = [...baseIds.map((id) => path.join(combosDir, `${id}.mp3`)), clapperFile];
    for (const file of all) {
      const buf = fs.readFileSync(file);
      expect(buf.length).toBeGreaterThan(2000);
      const isId3 = buf.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
      expect(isId3 || isFrameSync).toBe(true);
      totalBytes += buf.length;
    }
    expect(totalBytes).toBeLessThanOrEqual(800 * 1024);
    expect(totalBytes).toBeGreaterThan(150 * 1024);
  });

  it('실측 길이 메타데이터가 36종 콤보 id 와 일치하고 0.35~3.8초 범위 안이다', () => {
    expect(Object.keys(COMBO_VOICE_DURATION_MS).sort()).toEqual([...baseIds].sort());
    for (const id of baseIds) {
      const ms = getComboVoiceDurationMs(id);
      expect(ms).toBeDefined();
      expect(ms!).toBeGreaterThanOrEqual(350);
      expect(ms!).toBeLessThanOrEqual(3800);
    }
    expect(CLAPPER_VOICE_DURATION_MS).toBeGreaterThanOrEqual(350);
    expect(CLAPPER_VOICE_DURATION_MS).toBeLessThanOrEqual(3800);
  });

  it('내 콤보·없는 id·프로토타입 키는 녹음 길이를 돌려주지 않는다', () => {
    expect(getComboVoiceDurationMs('custom-abc')).toBeUndefined();
    expect(getComboVoiceDurationMs('constructor')).toBeUndefined();
    expect(getComboVoiceDurationMs('')).toBeUndefined();
  });
});

describe('의존성 — 3D(expo-gl/three) 제거 확인', () => {
  it('package.json 에 expo-gl/three/@types/three 가 없다', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(all['expo-gl']).toBeUndefined();
    expect(all['three']).toBeUndefined();
    expect(all['@types/three']).toBeUndefined();
    expect(all['expo-camera']).toBeUndefined();
    expect(all['react-native-webview']).toBeUndefined();
    // 새 스택이 들어 있다
    expect(all['react-native-svg']).toBeDefined();
    expect(all['@expo/vector-icons']).toBeDefined();
    expect(all['expo-speech']).toBeDefined();
    expect(all['expo-keep-awake']).toBeDefined();
    expect(all['expo-sensors']).toBeDefined();
  });

  it('app.json 에서 표시 이름/스플래시 배경이 v2 로 갱신되고 3D 플러그인 설정이 없다', () => {
    const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).expo;
    expect(app.name).toBe('OK복싱 트레이너');
    expect(app.slug).toBe('boxing-vr'); // 설치 호환성 유지
    expect(app.android.package).toBe('com.eunseon.boxingvr');
    expect(app.android.adaptiveIcon.backgroundColor).toBe('#0E0F12');
    expect(app.splash.backgroundColor).toBe('#0E0F12');
    expect(JSON.stringify(app.plugins)).not.toContain('expo-camera');
    expect(JSON.stringify(app.plugins)).not.toContain('expo-gl');
    expect(JSON.stringify(app.android.permissions)).not.toContain('CAMERA');
  });
});
