import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { COACHES, COACH_IDS, DEFAULT_COACH_ID, getCoach, isCoachId, pickCoachLine } from '../src/core/coaches';
import { BASE_COMBOS } from '../src/core/combos';
import {
  CLAPPER_VOICE_DURATION_MS,
  COACH_CLAPPER_VOICE_DURATION_MS,
  COACH_COMBO_VOICE_DURATION_MS,
  COACH_VOICE_NAMES,
  COMBO_VOICE_DURATION_MS,
  DRILL_CUE_DURATION_MS,
  MEMORY_CUE_DURATION_MS,
  getClapperVoiceDurationMs,
  getComboVoiceDurationMs,
  getDrillCueDurationMs,
  getMemoryCueDurationMs,
} from '../src/audio/voiceDurations';
import { VOICE_PACK_MANIFEST } from '../src/audio/voiceManifest';
import { resolveCoachCueFromPacks, parseVoiceCueKey, type VoicePackBase } from '../src/audio/voiceCueResolver';
import { DRILL_CUE_KEYS, DRILLS } from '../src/core/drills';
import { MEMORY_CUE_KEYS, MEMORY_DRILLS } from '../src/core/memoryDrills';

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
    gwanjang: 'coach_dogeon.png',
    sangmyung: 'coach_yuchan.png',
    wonhyung: 'coach_taeo.png',
    jinwoo: 'coach_jaeha.png',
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

  it('코치 데이터의 이름/스타일이 원투레이너 4인과 일치한다', () => {
    expect(COACHES.map((c) => c.name)).toEqual(['권도건 관장님', '남유찬 코치님', '차태오 코치님', '류재하 코치님']);
    expect(getCoach('gwanjang').style).toBe('에너지 · 텐션');
    expect(getCoach('sangmyung').style).toBe('기본기 · 리듬');
    expect(getCoach('wonhyung').style).toBe('스텝 · 카운터');
    expect(getCoach('jinwoo').style).toBe('체력 · 연타');
    expect(getCoach('gwanjang').name).toBe('권도건 관장님'); // coach_dogeon.png: 빨간 트레이닝복·호루라기
    expect(getCoach('sangmyung').name).toBe('남유찬 코치님'); // coach_yuchan.png: 노란 티·줄넘기
    expect(getCoach('wonhyung').name).toBe('차태오 코치님'); // coach_taeo.png: 연보라 후드·병아리
    expect(getCoach('jinwoo').name).toBe('류재하 코치님'); // coach_jaeha.png: 민트 티·안경·물통
    // 페르소나 한마디(태그라인)
    expect(getCoach('gwanjang').tagline).toBe('웃으면서 한 라운드 더!');
    expect(getCoach('sangmyung').tagline).toBe('오늘 나랑 신나게 달려볼까?');
    expect(getCoach('wonhyung').tagline).toBe('힘들어? 그래도 해.');
    expect(getCoach('jinwoo').tagline).toBe('잘하고 있어요. 조금만 더!');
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

describe('assets — 오프라인 사운드 WAV 5종', () => {
  const expected: Record<string, { minSec: number; maxSec: number }> = {
    'bell_start.wav': { minSec: 1.8, maxSec: 3.2 },
    'bell_end.wav': { minSec: 2.8, maxSec: 4.5 },
    'clapper_10s.wav': { minSec: 0.45, maxSec: 1.0 },
    'combo_tick.wav': { minSec: 0.1, maxSec: 0.35 },
    'bell_transition.wav': { minSec: 0.6, maxSec: 1.1 },
  };

  it('5종 WAV 가 48kHz·16bit·mono 로 존재하고 길이가 명세 범위 안이다', () => {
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

  it('assets/sounds 에는 정확히 5개 WAV 만 있다', () => {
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

describe('assets — 4인 코치별 보이스 팩 (콤보 36 + 10초 + 드릴 13 = 50종 × 4명)', () => {
  const manifestSrc = fs.readFileSync(path.join(ROOT, 'src', 'audio', 'voiceAssets.ts'), 'utf8');

  it('코치 4인의 보이스가 서로 다르고(Charon · Sadachbia · ko-kr 2종) 매니페스트 키가 36+1+13 으로 맞다', () => {
    expect(COACH_VOICE_NAMES).toEqual({
      gwanjang: 'Charon',
      sangmyung: 'Sadachbia',
      wonhyung: 'ko-kr-storyteller-1',
      jinwoo: 'ko-kr-podcaster-9',
    });
    expect(new Set(Object.values(COACH_VOICE_NAMES)).size).toBe(4);
    const comboIds = BASE_COMBOS.map((c) => c.id);
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST[coach];
      expect(pack.coachId).toBe(coach);
      expect(pack.voiceName).toBe(COACH_VOICE_NAMES[coach]);
      expect(Object.keys(pack.combos).sort()).toEqual([...comboIds].sort());
      expect(Object.keys(pack.drillCues).sort()).toEqual([...DRILL_CUE_KEYS].sort());
      expect(pack.clapper.endsWith('.mp3')).toBe(true);
    }
  });

  it('매니페스트의 200개 MP3 가 모두 존재하고 헤더가 유효하며 총 용량이 2MB 이하다', () => {
    const files = new Set<string>();
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST[coach];
      for (const rel of [...Object.values(pack.combos), pack.clapper, ...Object.values(pack.drillCues)]) {
        files.add(rel);
      }
    }
    expect(files.size).toBe(200); // 50 × 4
    let totalBytes = 0;
    for (const rel of files) {
      const file = path.join(ROOT, rel);
      expect(fs.existsSync(file), rel).toBe(true);
      const buf = fs.readFileSync(file);
      expect(buf.length, rel).toBeGreaterThan(1500);
      const isId3 = buf.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
      expect(isId3 || isFrameSync, rel).toBe(true);
      totalBytes += buf.length;
    }
    expect(totalBytes).toBeGreaterThan(1.0 * 1024 * 1024);
    expect(totalBytes).toBeLessThanOrEqual(2.0 * 1024 * 1024);
  });

  it('voiceAssets.ts 의 require 경로가 매니페스트의 모든 파일과 1:1 로 대응한다', () => {
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST[coach];
      for (const rel of [...Object.values(pack.combos), pack.clapper, ...Object.values(pack.drillCues)]) {
        expect(manifestSrc.includes(`'../../${rel}'`), rel).toBe(true);
      }
    }
  });

  it('코치별 실측 길이 메타데이터가 36+1+13 키와 일치하고 합리적 범위 안이다', () => {
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST[coach];
      const combos = COACH_COMBO_VOICE_DURATION_MS[coach];
      expect(Object.keys(combos).sort()).toEqual(Object.keys(pack.combos).sort());
      for (const id of Object.keys(pack.combos)) {
        const ms = getComboVoiceDurationMs(id, coach);
        expect(ms, `${coach}/${id}`).toBeDefined();
        expect(ms!).toBeGreaterThanOrEqual(250);
        expect(ms!).toBeLessThanOrEqual(3800);
      }
      const clapper = getClapperVoiceDurationMs(coach);
      expect(clapper).toBe(COACH_CLAPPER_VOICE_DURATION_MS[coach]);
      expect(clapper).toBeGreaterThanOrEqual(800);
      expect(clapper).toBeLessThanOrEqual(3800);
      expect(Object.keys(DRILL_CUE_DURATION_MS[coach]).sort()).toEqual([...DRILL_CUE_KEYS].sort());
      for (const cue of DRILL_CUE_KEYS) {
        const ms = getDrillCueDurationMs(coach, cue);
        expect(ms, `${coach}/${cue}`).toBeDefined();
        expect(ms!).toBeGreaterThanOrEqual(150);
        expect(ms!).toBeLessThanOrEqual(3000);
      }
    }
  });

  it('기본 코치를 생략한 기존 조회 함수는 권도건 관장님(Charon) 팩을 그대로 돌려준다', () => {
    expect(getComboVoiceDurationMs('b-1-2')).toBe(COMBO_VOICE_DURATION_MS['b-1-2']);
    expect(getClapperVoiceDurationMs()).toBe(CLAPPER_VOICE_DURATION_MS);
    expect(getComboVoiceDurationMs('b-1-2', 'gwanjang')).toBe(470);
    expect(getComboVoiceDurationMs('b-1-2', 'sangmyung')).toBe(
      COACH_COMBO_VOICE_DURATION_MS.sangmyung['b-1-2'],
    );
  });

  it('resolveCoachCueFromPacks — 코치별 다른 에셋을 고르고, 없으면 기본 Charon 팩으로 폴백한다', () => {
    const packs = Object.fromEntries(
      COACH_IDS.map((coach) => {
        const p = VOICE_PACK_MANIFEST[coach];
        return [coach, { ...p } as VoicePackBase<string>];
      }),
    ) as Record<(typeof COACH_IDS)[number], VoicePackBase<string>>;

    const chosen = COACH_IDS.map((coach) => resolveCoachCueFromPacks(packs, coach, 'combo:b-1-2'));
    expect(chosen.map((r) => r?.coachId)).toEqual(COACH_IDS);
    expect(chosen.map((r) => r?.fallback)).toEqual([false, false, false, false]);
    expect(new Set(chosen.map((r) => r?.asset)).size).toBe(4);
    for (const r of chosen) {
      expect(r?.kind).toBe('combo');
      expect(r?.id).toBe('b-1-2');
      expect(r?.asset).toBe(VOICE_PACK_MANIFEST[r!.coachId].combos['b-1-2']);
    }

    for (const cueKey of ['clapper_10s', 'drill:burst', 'drill:slip', 'b-1-2', 'slip']) {
      const assets = COACH_IDS.map((coach) => resolveCoachCueFromPacks(packs, coach, cueKey)?.asset);
      expect(assets.every((a) => typeof a === 'string'), cueKey).toBe(true);
      expect(new Set(assets).size, cueKey).toBe(4);
    }

    // 잘못된 코치 id → 기본(권도건 관장님 · Charon) 팩으로 폴백
    const badCoach = resolveCoachCueFromPacks(packs, 'nobody' as never, 'combo:b-1-2');
    expect(badCoach?.coachId).toBe('gwanjang');
    expect(badCoach?.fallback).toBe(true);
    expect(badCoach?.asset).toBe(VOICE_PACK_MANIFEST.gwanjang.combos['b-1-2']);

    // 해당 코치 팩에 큐가 빠졌으면 기본 팩으로 폴백
    const partial = {
      ...packs,
      sangmyung: {
        ...packs.sangmyung,
        drillCues: Object.fromEntries(
          Object.entries(packs.sangmyung.drillCues).filter(([k]) => k !== 'burst'),
        ),
      },
    } as typeof packs;
    const fallback = resolveCoachCueFromPacks(partial, 'sangmyung', 'drill:burst');
    expect(fallback?.coachId).toBe('gwanjang');
    expect(fallback?.fallback).toBe(true);
    expect(fallback?.asset).toBe(VOICE_PACK_MANIFEST.gwanjang.drillCues.burst);

    // 없는 큐는 null
    expect(resolveCoachCueFromPacks(packs, 'gwanjang', 'combo:nope')).toBeNull();
    expect(resolveCoachCueFromPacks(packs, 'gwanjang', 'drill:nope')).toBeNull();
    expect(resolveCoachCueFromPacks(packs, 'gwanjang', '')).toBeNull();
  });

  it('parseVoiceCueKey — 접두사·맨몸 키·10초 콜아웃을 해석한다', () => {
    const def = { combos: VOICE_PACK_MANIFEST.gwanjang.combos, drillCues: VOICE_PACK_MANIFEST.gwanjang.drillCues };
    expect(parseVoiceCueKey('combo:b-1-2', def)).toEqual({ kind: 'combo', id: 'b-1-2' });
    expect(parseVoiceCueKey('drill:slip', def)).toEqual({ kind: 'drill', id: 'slip' });
    expect(parseVoiceCueKey('clapper_10s', def)).toEqual({ kind: 'clapper', id: 'clapper_10s' });
    expect(parseVoiceCueKey('clapper', def)).toEqual({ kind: 'clapper', id: 'clapper_10s' });
    expect(parseVoiceCueKey('b-1-2', def)).toEqual({ kind: 'combo', id: 'b-1-2' });
    expect(parseVoiceCueKey('slip', def)).toEqual({ kind: 'drill', id: 'slip' });
    expect(parseVoiceCueKey('unknown', def)).toBeNull();
    expect(parseVoiceCueKey(null, def)).toBeNull();
  });

  it('드릴 4종 정의 — 난이도·추천 코치(4인 매핑)·기본 설정·구성 배지', () => {
    expect(DRILLS.map((d) => d.id)).toEqual(['jab_step', 'defense_counter', 'combo_ladder', 'finish_burst']);
    expect(DRILLS.map((d) => d.recommendedCoachId)).toEqual([
      'sangmyung',
      'wonhyung',
      'gwanjang',
      'jinwoo',
    ]);
    expect(DRILLS.map((d) => d.difficulty)).toEqual([
      'beginner',
      'intermediate',
      'intermediate',
      'advanced',
    ]);
    for (const d of DRILLS) {
      expect(d.defaultConfig.mode).toBe('drill');
      expect(d.defaultConfig.drillId).toBe(d.id);
      expect(d.compositionBadge.length).toBeGreaterThan(0);
      expect(d.subtitle.length).toBeGreaterThan(10);
      expect(d.roundTitles.length).toBeGreaterThanOrEqual(1);
    }
    expect(DRILLS[0].defaultConfig).toMatchObject({ rounds: 3, roundSec: 120, restSec: 45 });
    expect(DRILLS[2].defaultConfig).toMatchObject({ rounds: 1, roundSec: 210 });
    expect(DRILLS[3].defaultConfig).toMatchObject({ rounds: 1, roundSec: 180 });
    expect(DRILLS[3].compositionBadge).toContain('20초');
  });
});

describe('assets — 암기 드릴 전용 단어 큐 3종 × 4인 코치 (별도 네임스페이스, 12파일)', () => {
  it('4인 코치 매니페스트의 memoryCues 키가 3종과 맞고 12개 MP3 가 모두 존재·유효하다', () => {
    const files = new Set<string>();
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST[coach];
      expect(Object.keys(pack.memoryCues).sort()).toEqual([...MEMORY_CUE_KEYS].sort());
      for (const key of MEMORY_CUE_KEYS) {
        files.add(pack.memoryCues[key]);
      }
    }
    expect(files.size).toBe(12); // 3 × 4
    expect([...files].every((rel) => /(^|\/)memory\/(straight|hook|weave)\.mp3$/.test(rel))).toBe(true);
    let totalBytes = 0;
    for (const rel of files) {
      const file = path.join(ROOT, rel);
      expect(fs.existsSync(file), rel).toBe(true);
      const buf = fs.readFileSync(file);
      expect(buf.length, rel).toBeGreaterThan(1500);
      const isId3 = buf.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
      expect(isId3 || isFrameSync, rel).toBe(true);
      totalBytes += buf.length;
    }
    expect(totalBytes).toBeLessThanOrEqual(120 * 1024);
  });

  it('voiceAssets.ts 의 require 경로가 memoryCues 12파일과 1:1 로 대응하고, 실측 길이 메타데이터가 맞다', () => {
    const manifestSrc = fs.readFileSync(path.join(ROOT, 'src', 'audio', 'voiceAssets.ts'), 'utf8');
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST[coach];
      for (const key of MEMORY_CUE_KEYS) {
        const rel = pack.memoryCues[key];
        expect(manifestSrc.includes(`'../../${rel}'`), rel).toBe(true);
        expect(Object.keys(MEMORY_CUE_DURATION_MS[coach]).sort()).toEqual([...MEMORY_CUE_KEYS].sort());
        const ms = getMemoryCueDurationMs(coach, key);
        expect(ms, `${coach}/${key}`).toBe(MEMORY_CUE_DURATION_MS[coach][key]);
        expect(ms!).toBeGreaterThanOrEqual(150);
        expect(ms!).toBeLessThanOrEqual(3000);
      }
    }
  });

  it('resolveCoachCueFromPacks 는 memory:<key> 큐를 코치별로 고르고, 없으면 기본(권도건 관장님) 팩으로 폴백한다', () => {
    const packs = Object.fromEntries(
      COACH_IDS.map((coach) => {
        const p = VOICE_PACK_MANIFEST[coach];
        return [coach, { ...p } as VoicePackBase<string>];
      }),
    ) as Record<(typeof COACH_IDS)[number], VoicePackBase<string>>;
    for (const key of MEMORY_CUE_KEYS) {
      const chosen = COACH_IDS.map((coach) => resolveCoachCueFromPacks(packs, coach, `memory:${key}`));
      expect(chosen.every((r) => r?.kind === 'memory' && r.id === key && !r.fallback)).toBe(true);
      expect(new Set(chosen.map((r) => r?.asset)).size).toBe(4);
    }
    const partial = {
      ...packs,
      sangmyung: {
        ...packs.sangmyung,
        memoryCues: Object.fromEntries(
          Object.entries(packs.sangmyung.memoryCues ?? {}).filter(([k]) => k !== 'hook'),
        ),
      },
    } as typeof packs;
    const fallback = resolveCoachCueFromPacks(partial, 'sangmyung', 'memory:hook');
    expect(fallback?.coachId).toBe('gwanjang');
    expect(fallback?.fallback).toBe(true);
    expect(resolveCoachCueFromPacks(packs, 'gwanjang', 'memory:nope')).toBeNull();
  });

  it('암기 드릴 4종 정의 — 난이도·추천 코치·기본 설정·시퀀스 길이', () => {
    expect(MEMORY_DRILLS.map((d) => d.id)).toEqual([
      'memory_basic',
      'memory_counter',
      'memory_combo7',
      'memory_finish8',
    ]);
    expect(MEMORY_DRILLS.map((d) => d.difficulty)).toEqual([
      'beginner',
      'intermediate',
      'intermediate',
      'advanced',
    ]);
    expect(MEMORY_DRILLS.map((d) => d.recommendedCoachId)).toEqual([
      'sangmyung',
      'wonhyung',
      'gwanjang',
      'jinwoo',
    ]);
    for (const d of MEMORY_DRILLS) {
      expect(d.defaultConfig.mode).toBe('drill');
      expect(d.defaultConfig.drillId).toBe(d.id);
      expect(d.sequence.length).toBeGreaterThanOrEqual(6);
    }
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
    expect(app.name).toBe('원투레이너');
    expect(JSON.stringify(app)).not.toContain('OK복싱');
    expect(app.slug).toBe('boxing-vr'); // 설치 호환성 유지
    expect(app.android.package).toBe('com.eunseon.boxingvr');
    expect(app.android.adaptiveIcon.backgroundColor).toBe('#0E0F12');
    expect(app.splash.backgroundColor).toBe('#0E0F12');
    expect(JSON.stringify(app.plugins)).not.toContain('expo-camera');
    expect(JSON.stringify(app.plugins)).not.toContain('expo-gl');
    expect(JSON.stringify(app.android.permissions)).not.toContain('CAMERA');
  });
});
