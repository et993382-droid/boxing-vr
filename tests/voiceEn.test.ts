import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { COACH_IDS, DEFAULT_COACH_ID } from '../src/core/coaches';
import { BASE_COMBOS } from '../src/core/combos';
import { DRILL_CUE_KEYS } from '../src/core/drills';
import { MEMORY_CUE_KEYS } from '../src/core/memoryDrills';
import { VOICE_PACK_MANIFEST } from '../src/audio/voiceManifest';
import { VOICE_PACK_MANIFEST_EN } from '../src/audio/voiceManifestEn';
import {
  COACH_CLAPPER_VOICE_DURATION_MS,
  COACH_COMBO_VOICE_DURATION_MS,
  COACH_VOICE_NAMES,
  DRILL_CUE_DURATION_MS,
  MEMORY_CUE_DURATION_MS,
  getClapperVoiceDurationMs,
  getComboVoiceDurationMs,
  getDrillCueDurationMs,
  getMemoryCueDurationMs,
} from '../src/audio/voiceDurations';
import {
  COACH_COMBO_VOICE_DURATION_MS_EN,
  COACH_VOICE_LABELS_EN,
  COACH_VOICE_NAMES_EN,
  DRILL_CUE_DURATION_MS_EN,
  MEMORY_CUE_DURATION_MS_EN,
} from '../src/audio/voiceDurationsEn';
import {
  resolveCoachCueFromPacks,
  resolveLocalizedCoachCueFromPacks,
  type VoicePackBase,
} from '../src/audio/voiceCueResolver';
import { setLanguageOverride } from '../src/i18n';

const ROOT = path.resolve(__dirname, '..');
const EN_DIR = path.join(ROOT, 'assets', 'voices_en');

function listMp3(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listMp3(full));
    else if (entry.name.endsWith('.mp3')) out.push(full);
  }
  return out;
}

afterEach(() => {
  setLanguageOverride('ko');
});

describe('assets — 4인 코치 영어 보이스 팩 (assets/voices_en)', () => {
  it('영어 매니페스트가 한국어 매니페스트와 같은 키 구조(코치 4 × 콤보 36 + 드릴 13 + 암기 3)다', () => {
    const comboIds = BASE_COMBOS.map((c) => c.id);
    for (const coach of COACH_IDS) {
      const koPack = VOICE_PACK_MANIFEST[coach];
      const enPack = VOICE_PACK_MANIFEST_EN[coach];
      expect(enPack.coachId).toBe(coach);
      expect(enPack.voiceName).toBe(COACH_VOICE_NAMES_EN[coach]);
      expect(enPack.voiceLabel).toBe(COACH_VOICE_LABELS_EN[coach]);
      expect(Object.keys(enPack.combos).sort()).toEqual([...comboIds].sort());
      expect(Object.keys(enPack.drillCues).sort()).toEqual([...DRILL_CUE_KEYS].sort());
      expect(Object.keys(enPack.memoryCues).sort()).toEqual([...MEMORY_CUE_KEYS].sort());
      // 경로는 assets/voices_en/ 아래에서 한국어 팩과 같은 상대 구조를 미러링한다
      for (const rel of [...Object.values(enPack.combos), ...Object.values(enPack.drillCues), ...Object.values(enPack.memoryCues)]) {
        const koRel = rel.replace('assets/voices_en/', 'assets/voices/');
        expect(koPack.combos[Object.keys(enPack.combos)[0]]).toBeTruthy();
        expect(fs.existsSync(path.join(ROOT, koRel)), koRel).toBe(true);
        expect(rel.startsWith('assets/voices_en/')).toBe(true);
      }
    }
  });

  it('네 코치의 영어 보이스가 서로 다른 4종(Puck · Aoede · Charon · Achird)이고 한국어 보이스 이름과 다르다', () => {
    expect(COACH_VOICE_NAMES_EN).toEqual({
      gwanjang: 'Puck',
      sangmyung: 'Aoede',
      wonhyung: 'Charon',
      jinwoo: 'Achird',
    });
    expect(new Set(Object.values(COACH_VOICE_NAMES_EN)).size).toBe(4);
    for (const coach of COACH_IDS) {
      expect(COACH_VOICE_NAMES_EN[coach]).not.toBe(COACH_VOICE_NAMES[coach]);
    }
  });

  it('208개 영어 MP3 가 모두 존재하고(코치당 52개), 비어 있지 않으며 유효한 MP3 헤더를 가진다', () => {
    const expected: string[] = [];
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST_EN[coach];
      expected.push(...Object.values(pack.combos), ...Object.values(pack.drillCues), ...Object.values(pack.memoryCues));
    }
    expect(expected).toHaveLength(208); // 4 × 52 (clapper 4개는 한국어 팩 파일을 재사용)

    let totalBytes = 0;
    for (const rel of expected) {
      const file = path.join(ROOT, rel);
      expect(fs.existsSync(file), rel).toBe(true);
      const buf = fs.readFileSync(file);
      expect(buf.length, rel).toBeGreaterThan(1000);
      const isId3 = buf.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
      expect(isId3 || isFrameSync, rel).toBe(true);
      totalBytes += buf.length;
    }
    // 전체 크기: 한 팩에 ~2.5MB (한국어 팩 200파일 ~2MB 와 비슷한 규모 — 번들 크기 확인용)
    expect(totalBytes).toBeGreaterThan(2.0 * 1024 * 1024);
    expect(totalBytes).toBeLessThan(3.5 * 1024 * 1024);

    // assets/voices_en 에는 정확히 208개 MP3 만 있고 다른 파일이 없다
    const files = listMp3(EN_DIR);
    expect(files).toHaveLength(208);
  });

  it('voiceAssetsEn.ts 의 require 경로가 영어 매니페스트의 208개 파일과 1:1 로 대응한다', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'audio', 'voiceAssetsEn.ts'), 'utf8');
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST_EN[coach];
      for (const rel of [...Object.values(pack.combos), ...Object.values(pack.drillCues), ...Object.values(pack.memoryCues)]) {
        expect(src.includes(`'../../${rel}'`), rel).toBe(true);
      }
    }
  });

  it('영어 실측 길이 메타데이터가 208개 파일 키와 일치하고 합리적 범위 안이며, 클래퍼는 한국어 팩 값을 재사용한다', () => {
    for (const coach of COACH_IDS) {
      const pack = VOICE_PACK_MANIFEST_EN[coach];
      expect(Object.keys(COACH_COMBO_VOICE_DURATION_MS_EN[coach]).sort()).toEqual(Object.keys(pack.combos).sort());
      for (const id of Object.keys(pack.combos)) {
        const ms = COACH_COMBO_VOICE_DURATION_MS_EN[coach][id];
        expect(ms, `${coach}/${id}`).toBeGreaterThanOrEqual(400);
        expect(ms, `${coach}/${id}`).toBeLessThanOrEqual(5000);
      }
      expect(Object.keys(DRILL_CUE_DURATION_MS_EN[coach]).sort()).toEqual([...DRILL_CUE_KEYS].sort());
      for (const cue of DRILL_CUE_KEYS) {
        const ms = DRILL_CUE_DURATION_MS_EN[coach][cue];
        expect(ms, `${coach}/${cue}`).toBeGreaterThanOrEqual(200);
        expect(ms, `${coach}/${cue}`).toBeLessThanOrEqual(3000);
      }
      expect(Object.keys(MEMORY_CUE_DURATION_MS_EN[coach]).sort()).toEqual([...MEMORY_CUE_KEYS].sort());
    }
    // 클래퍼는 언어 공용 — 영어 모드에서도 한국어 팩 클래퍼 길이를 그대로 쓴다
    setLanguageOverride('en');
    for (const coach of COACH_IDS) {
      expect(getClapperVoiceDurationMs(coach)).toBe(COACH_CLAPPER_VOICE_DURATION_MS[coach]);
    }
  });

  it('로케일 스위치: ko 는 기존 한국어 팩, en 은 영어 팩 길이를 돌려준다', () => {
    setLanguageOverride('ko');
    expect(getComboVoiceDurationMs('b-1-2', 'gwanjang')).toBe(COACH_COMBO_VOICE_DURATION_MS.gwanjang['b-1-2']);
    expect(getDrillCueDurationMs('sangmyung', 'slip')).toBe(DRILL_CUE_DURATION_MS.sangmyung.slip);
    expect(getMemoryCueDurationMs('jinwoo', 'weave')).toBe(MEMORY_CUE_DURATION_MS.jinwoo.weave);

    setLanguageOverride('en');
    expect(getComboVoiceDurationMs('b-1-2', 'gwanjang')).toBe(COACH_COMBO_VOICE_DURATION_MS_EN.gwanjang['b-1-2']);
    expect(getComboVoiceDurationMs('b-1-2', 'jinwoo')).toBe(COACH_COMBO_VOICE_DURATION_MS_EN.jinwoo['b-1-2']);
    expect(getDrillCueDurationMs('sangmyung', 'slip')).toBe(DRILL_CUE_DURATION_MS_EN.sangmyung.slip);
    expect(getMemoryCueDurationMs('jinwoo', 'weave')).toBe(MEMORY_CUE_DURATION_MS_EN.jinwoo.weave);
    // 잘못된 코치 id → 영어 기본(gwanjang) 팩으로 폴백
    expect(getComboVoiceDurationMs('b-1-2', 'nobody')).toBe(COACH_COMBO_VOICE_DURATION_MS_EN.gwanjang['b-1-2']);
  });
});

describe('voiceCueResolver — 로케일별 팩 해석과 한국어 폴백', () => {
  const koPacks = Object.fromEntries(
    COACH_IDS.map((coach) => [coach, { ...VOICE_PACK_MANIFEST[coach] } as VoicePackBase<string>]),
  ) as Record<(typeof COACH_IDS)[number], VoicePackBase<string>>;
  const enPacks = Object.fromEntries(
    COACH_IDS.map((coach) => [
      coach,
      { ...VOICE_PACK_MANIFEST_EN[coach], clapper: VOICE_PACK_MANIFEST[coach].clapper } as VoicePackBase<string>,
    ]),
  ) as Record<(typeof COACH_IDS)[number], VoicePackBase<string>>;

  it('en 로케일에서는 4인 코치의 콤보·드릴·암기 큐를 모두 영어 팩에서 고른다', () => {
    for (const coach of COACH_IDS) {
      for (const cueKey of ['combo:b-1-2', 'combo:a-1-2-3-4-3-2', 'drill:slip', 'drill:ladder_four', 'memory:hook', 'clapper_10s']) {
        const resolved = resolveLocalizedCoachCueFromPacks(koPacks, enPacks, 'en', coach, cueKey);
        expect(resolved, `${coach} ${cueKey}`).not.toBeNull();
        expect(resolved!.locale, `${coach} ${cueKey}`).toBe('en');
        expect(resolved!.fallbackToKo, `${coach} ${cueKey}`).toBe(false);
        expect(resolved!.coachId).toBe(coach);
        if (cueKey === 'clapper_10s') {
          // 클래퍼는 언어 공용 — 한국어 팩 파일 경로를 그대로 재사용
          expect(resolved!.asset).toBe(VOICE_PACK_MANIFEST[coach].clapper);
        } else {
          expect(resolved!.asset.startsWith('assets/voices_en/'), `${coach} ${cueKey} → ${resolved!.asset}`).toBe(true);
        }
      }
    }
  });

  it('en 로케일이라도 영어 팩에 클립이 없으면 기본 영어 코치로, 영어 팩 전체에 없으면 한국어 팩으로 안전하게 폴백한다', () => {
    const withoutSangmyung = {
      ...enPacks,
      sangmyung: {
        ...enPacks.sangmyung,
        drillCues: Object.fromEntries(
          Object.entries(enPacks.sangmyung.drillCues).filter(([k]) => k !== 'burst'),
        ),
      },
    };
    // ① 요청 코치의 영어 클립만 빠지면 → 영어 기본 코치(gwanjang) 팩으로 폴백 (여전히 영어)
    const toDefaultEn = resolveLocalizedCoachCueFromPacks(koPacks, withoutSangmyung, 'en', 'sangmyung', 'drill:burst');
    expect(toDefaultEn).not.toBeNull();
    expect(toDefaultEn!.locale).toBe('en');
    expect(toDefaultEn!.fallbackToKo).toBe(false);
    expect(toDefaultEn!.fallback).toBe(true);
    expect(toDefaultEn!.coachId).toBe(DEFAULT_COACH_ID);
    expect(toDefaultEn!.asset).toBe(VOICE_PACK_MANIFEST_EN.gwanjang.drillCues.burst);

    // ② 영어 팩 어디에도 없으면 → 한국어 팩으로 폴백 (fallbackToKo = true)
    const noBurstAnywhere = {
      ...withoutSangmyung,
      gwanjang: {
        ...enPacks.gwanjang,
        drillCues: Object.fromEntries(
          Object.entries(enPacks.gwanjang.drillCues).filter(([k]) => k !== 'burst'),
        ),
      },
    };
    const toKo = resolveLocalizedCoachCueFromPacks(koPacks, noBurstAnywhere, 'en', 'sangmyung', 'drill:burst');
    expect(toKo).not.toBeNull();
    expect(toKo!.locale).toBe('ko');
    expect(toKo!.fallbackToKo).toBe(true);
    expect(toKo!.asset).toBe(VOICE_PACK_MANIFEST.sangmyung.drillCues.burst);
  });

  it('ko 로케일은 기존 한국어 팩만 쓰고 영어 팩을 보지 않는다', () => {
    const resolved = resolveLocalizedCoachCueFromPacks(koPacks, enPacks, 'ko', 'gwanjang', 'combo:b-1-2');
    expect(resolved?.locale).toBe('ko');
    expect(resolved?.fallbackToKo).toBe(false);
    expect(resolved?.asset).toBe(VOICE_PACK_MANIFEST.gwanjang.combos['b-1-2']);
  });

  it('영어 기본 팩도 잘못된 코치 id 는 gwanjang 영어 팩으로 폴백한다', () => {
    const bad = resolveCoachCueFromPacks(enPacks, 'nobody', 'combo:b-1-2');
    expect(bad?.coachId).toBe(DEFAULT_COACH_ID);
    expect(bad?.fallback).toBe(true);
    expect(bad?.asset).toBe(VOICE_PACK_MANIFEST_EN.gwanjang.combos['b-1-2']);
  });
});
