import { describe, expect, it } from 'vitest';
import {
  MEMORY_CUE_KEYS,
  MEMORY_CUE_TEXT,
  MEMORY_DEFAULT_SIGNAL_SEC,
  MEMORY_DEFAULT_SPEED_SIGNAL_SEC,
  MEMORY_DRILLS,
  MEMORY_FINAL_LEAD_MS,
  MEMORY_GUIDE_FIRST_STEP_MS,
  MEMORY_ROUND_CUTOFF_MS,
  MEMORY_SIGNAL_ACTION_TEXT,
  MEMORY_SIGNAL_LEAD_MS,
  MemoryDrillEngine,
  buildMemoryPreviewSchedule,
  buildMemoryRoundTimeline,
  clampMemorySignalSec,
  getMemoryDrill,
  getMemoryDrillOrDefault,
  getMemoryDrillSnapshot,
  getMemoryPreviewTotalMs,
  getMemoryStepExecuteMs,
  getMemoryStepVoiceDurationMs,
  isMemoryCueKey,
  isMemoryDrillConfig,
  isMemoryDrillId,
  memorySequenceText,
  normalizeMemoryRoundKinds,
  resolveMemoryRoundKind,
  type MemoryDrillEvent,
} from '../src/core/memoryDrills';
import { DRILL_IDS, GUIDE_DRILL_IDS, MEMORY_DRILL_IDS, isDrillId, isGuideDrillId } from '../src/core/drillIds';
import { LEVEL_TEMPO_PROFILE } from '../src/core/comboCallout';
import {
  MEMORY_CUE_DURATION_MS,
  getComboVoiceDurationMs,
  getDrillCueDurationMs,
  getMemoryCueDurationMs,
} from '../src/audio/voiceDurations';
import { createTimerState, normalizeConfig, startTimer, tickTimer } from '../src/core/timerMachine';
import { buildSession } from '../src/core/metrics';
import { sanitizeSession } from '../src/core/storage';
import type { DrillId, MemoryDrillId } from '../src/core/types';

const SEQUENCE_LABELS = MEMORY_DRILLS.map((d) => d.sequence.map((s) => s.label));

function guideEvents(events: MemoryDrillEvent[]): MemoryDrillEvent[] {
  return events.filter((e) => e.kind === 'guide');
}

function signalEvents(events: MemoryDrillEvent[]): MemoryDrillEvent[] {
  return events.filter((e) => e.kind === 'signal');
}

describe('memoryDrills — 시퀀스 4종 정의', () => {
  it('4종 id·난이도·추천 코치와 체육관 패턴 시퀀스가 정확하다', () => {
    expect(MEMORY_DRILLS.map((d) => d.id)).toEqual([
      'memory_basic',
      'memory_counter',
      'memory_combo7',
      'memory_finish8',
    ]);
    expect(MEMORY_DRILL_IDS).toEqual([
      'memory_basic',
      'memory_counter',
      'memory_combo7',
      'memory_finish8',
    ]);
    expect(SEQUENCE_LABELS).toEqual([
      ['잽', '스트레이트', '슬립', '스트레이트', '훅', '가드'],
      ['슬립', '스트레이트', '훅', '롤링', '바디 훅', '스트레이트'],
      ['잽', '잽', '스트레이트', '훅', '덕킹', '스트레이트', '훅'],
      ['원투', '바디 훅', '훅', '위빙', '스트레이트', '훅', '스텝백', '가드'],
    ]);
    expect(MEMORY_DRILLS.map((d) => d.name)).toEqual([
      '기본 원투·회피 암기',
      '카운터 체인 암기',
      '풀 콤보 7수 암기',
      '시합용 8수 피니시',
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
    for (const drill of MEMORY_DRILLS) {
      expect(drill.defaultConfig.mode).toBe('drill');
      expect(drill.defaultConfig.drillId).toBe(drill.id);
      expect(drill.defaultConfig.rounds).toBe(3);
      expect(drill.defaultConfig.roundSec).toBe(120);
      expect(drill.defaultConfig.memoryRoundKinds).toEqual(['guide', 'signal', 'signal']);
      expect(drill.defaultConfig.memorySignalSec).toBe(MEMORY_DEFAULT_SIGNAL_SEC);
      expect(drill.defaultConfig.memorySpeedSignalSec).toBe(MEMORY_DEFAULT_SPEED_SIGNAL_SEC);
      expect(drill.compositionBadge).toContain('3R');
      expect(drill.roundTitles).toEqual(['익히기', '암기 테스트', '실전 속도']);
      expect(memorySequenceText(drill.sequence)).toBe(drill.sequence.map((s) => s.label).join(' → '));
      expect(drill.sequence.length).toBeGreaterThanOrEqual(6);
    }
    expect(getMemoryDrill('memory_finish8')?.name).toBe('시합용 8수 피니시');
    expect(getMemoryDrill('jab_step')).toBeUndefined();
    expect(getMemoryDrillOrDefault('없는드릴').id).toBe('memory_basic');
  });

  it('드릴 id 판별 — 가이드 4종과 암기 4종을 모두 유효한 DrillId 로 받는다', () => {
    expect(DRILL_IDS).toHaveLength(8);
    expect(GUIDE_DRILL_IDS).toHaveLength(4);
    expect(MEMORY_DRILL_IDS).toHaveLength(4);
    for (const id of GUIDE_DRILL_IDS) {
      expect(isDrillId(id)).toBe(true);
      expect(isGuideDrillId(id)).toBe(true);
      expect(isMemoryDrillId(id)).toBe(false);
    }
    for (const id of MEMORY_DRILL_IDS) {
      expect(isDrillId(id)).toBe(true);
      expect(isGuideDrillId(id)).toBe(false);
      expect(isMemoryDrillId(id)).toBe(true);
    }
    expect(isDrillId('nope')).toBe(false);
    expect(isMemoryDrillId('jab_step')).toBe(false);
  });

  it('암기 단어 큐 3종 문구·문장 판별과 모든 동작의 실측 음성 길이', () => {
    expect(MEMORY_CUE_KEYS).toEqual(['straight', 'hook', 'weave']);
    expect(MEMORY_CUE_TEXT).toEqual({
      straight: '스트레이트!',
      hook: '훅!',
      weave: '위빙!',
    });
    expect(isMemoryCueKey('straight')).toBe(true);
    expect(isMemoryCueKey('jab')).toBe(false);
    expect(isMemoryCueKey(123)).toBe(false);

    // 4인 코치 모두 4종 드릴의 모든 동작에 0보다 큰 음성 길이가 있다
    for (const coach of ['gwanjang', 'sangmyung', 'wonhyung', 'jinwoo'] as const) {
      for (const drill of MEMORY_DRILLS) {
        for (const step of drill.sequence) {
          expect(getMemoryStepVoiceDurationMs(step, coach), `${coach}/${step.label}`).toBeGreaterThan(0);
        }
      }
      for (const key of MEMORY_CUE_KEYS) {
        expect(MEMORY_CUE_DURATION_MS[coach][key]).toBe(getMemoryCueDurationMs(coach, key));
        expect(getMemoryCueDurationMs(coach, key)!).toBeGreaterThanOrEqual(150);
        expect(getMemoryCueDurationMs(coach, key)!).toBeLessThanOrEqual(3000);
      }
    }
  });

  it('동작 음성 큐는 기존 보이스 팩(드릴 큐 13 · 콤보)과 새 단어 큐 3종을 그대로 재사용한다', () => {
    const finish = getMemoryDrill('memory_finish8')!;
    // 1번 원투 → 기존 콤보 MP3(b-1-2)
    expect(finish.sequence[0].cue).toEqual({ kind: 'combo', id: 'b-1-2' });
    expect(getMemoryStepVoiceDurationMs(finish.sequence[0], 'gwanjang')).toBe(
      getComboVoiceDurationMs('b-1-2', 'gwanjang')!,
    );
    // 4번 스트레이트 → 새 단어 큐(memory:straight)
    expect(finish.sequence[4].cue).toEqual({ kind: 'memory', id: 'straight' });
    expect(getMemoryStepVoiceDurationMs(finish.sequence[4], 'gwanjang')).toBe(
      getMemoryCueDurationMs('gwanjang', 'straight')!,
    );
    // 7번 스텝백 → 기존 드릴 큐(step_back)
    expect(finish.sequence[6].cue).toEqual({ kind: 'drill', id: 'step_back' });
    expect(getMemoryStepVoiceDurationMs(finish.sequence[6], 'gwanjang')).toBe(
      getDrillCueDurationMs('gwanjang', 'step_back')!,
    );
    // 8번 가드 → 기존 드릴 큐(guard_up)
    expect(finish.sequence[7].cue).toEqual({ kind: 'drill', id: 'guard_up' });

    // 코치를 바꾸면 같은 동작도 그 코치 실측 길이로 계산된다
    const basic = getMemoryDrill('memory_basic')!;
    const gw = getMemoryStepVoiceDurationMs(basic.sequence[1], 'gwanjang'); // 스트레이트
    const sm = getMemoryStepVoiceDurationMs(basic.sequence[1], 'sangmyung');
    expect(gw).toBe(635);
    expect(sm).toBe(700);
    expect(gw).not.toBe(sm);

    // 수행 시간: 펀치는 punchMs, 방어는 defenseMs, 원투는 펀치 2회, 스텝백·가드는 방어 1회
    const profile = LEVEL_TEMPO_PROFILE.intermediate;
    expect(getMemoryStepExecuteMs(finish.sequence[0], profile)).toBe(profile.punchMs * 2);
    expect(getMemoryStepExecuteMs(finish.sequence[3], profile)).toBe(profile.defenseMs); // 위빙
    expect(getMemoryStepExecuteMs(finish.sequence[6], profile)).toBe(profile.defenseMs); // 스텝백
    expect(getMemoryStepExecuteMs(finish.sequence[7], profile)).toBe(profile.defenseMs); // 가드
  });
});

describe('memoryDrills — 설정 정규화·라운드 진행 방식', () => {
  it('암기 드릴 설정에만 memoryRoundKinds·신호 간격을 붙이고, 가이드 드릴·코치 모드는 건드리지 않는다', () => {
    const memoryCfg = normalizeConfig({ mode: 'drill', drillId: 'memory_finish8' });
    expect(memoryCfg.drillId).toBe('memory_finish8');
    expect(memoryCfg.memoryRoundKinds).toEqual(['guide', 'signal', 'signal']);
    expect(memoryCfg.memorySignalSec).toBe(6);
    expect(memoryCfg.memorySpeedSignalSec).toBe(4);
    expect(isMemoryDrillConfig(memoryCfg)).toBe(true);

    const guideCfg = normalizeConfig({ mode: 'drill', drillId: 'finish_burst', rounds: 1, roundSec: 180 });
    expect(guideCfg.drillId).toBe('finish_burst');
    expect('memoryRoundKinds' in guideCfg).toBe(false);
    expect('memorySignalSec' in guideCfg).toBe(false);
    expect(isMemoryDrillConfig(guideCfg)).toBe(false);

    const coachCfg = normalizeConfig({ mode: 'coach', drillId: 'memory_basic' as unknown as DrillId });
    expect('drillId' in coachCfg).toBe(false);
    expect('memorySignalSec' in coachCfg).toBe(false);

    // 잘못된 drillId 는 기존처럼 기본 가이드 드릴로 보정
    expect(normalizeConfig({ mode: 'drill', drillId: 'nope' as unknown as DrillId }).drillId).toBe('jab_step');
  });

  it('신호 간격은 3~10초 정수로 보정하고, 라운드 종류 배열은 3칸으로 방어적으로 채운다', () => {
    expect(clampMemorySignalSec(99, 6)).toBe(10);
    expect(clampMemorySignalSec(1, 6)).toBe(3);
    expect(clampMemorySignalSec(undefined, 6)).toBe(6);
    expect(clampMemorySignalSec(4.6, 6)).toBe(5);

    expect(normalizeMemoryRoundKinds(['signal', 'nope', 'guide'])).toEqual(['signal', 'signal', 'guide']);
    expect(normalizeMemoryRoundKinds(undefined)).toEqual(['guide', 'signal', 'signal']);
    expect(normalizeMemoryRoundKinds(['guide'])).toEqual(['guide', 'signal', 'signal']);
    expect(normalizeMemoryRoundKinds('bad')).toEqual(['guide', 'signal', 'signal']);

    const cfg = normalizeConfig({
      mode: 'drill',
      drillId: 'memory_basic',
      memoryRoundKinds: ['signal', 'guide'] as never,
      memorySignalSec: 99,
      memorySpeedSignalSec: 1,
    });
    expect(cfg.memoryRoundKinds).toEqual(['signal', 'guide', 'signal']);
    expect(cfg.memorySignalSec).toBe(10);
    expect(cfg.memorySpeedSignalSec).toBe(3);
  });

  it('기본은 1R 가이드 → 2R·3R 신호만, 4R부터 같은 3라운드 주기를 반복한다', () => {
    expect(resolveMemoryRoundKind(undefined, 1)).toBe('guide');
    expect(resolveMemoryRoundKind(undefined, 2)).toBe('signal');
    expect(resolveMemoryRoundKind(undefined, 3)).toBe('signal');
    expect(resolveMemoryRoundKind(undefined, 4)).toBe('guide');
    expect(resolveMemoryRoundKind(undefined, 5)).toBe('signal');
    expect(resolveMemoryRoundKind(['signal', 'guide', 'guide'], 1)).toBe('signal');
    expect(resolveMemoryRoundKind(['signal', 'guide', 'guide'], 2)).toBe('guide');
    expect(resolveMemoryRoundKind(['signal', 'guide', 'guide'], 3)).toBe('guide');
    expect(resolveMemoryRoundKind(['signal', 'guide', 'guide'], 4)).toBe('signal');
  });
});

describe('memoryDrills — 1R 익히기(가이드 ON) 타임라인', () => {
  it('시퀀스 순서대로 동작을 하나씩 부르고, 음성 길이·동작 시간·가이드 간격을 반영해 반복한다', () => {
    const drill = getMemoryDrill('memory_basic')!;
    const tl = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 1,
      roundSec: 120,
      level: 'beginner',
      coachId: 'gwanjang',
      guideGapSec: 2.0,
    });
    expect(tl.roundKind).toBe('guide');
    expect(tl.roundTitle).toBe('1R · 익히기 · 가이드');
    expect(tl.signalIntervalMs).toBeNull();
    expect(tl.signalTotal).toBe(0);

    const guides = guideEvents(tl.events);
    expect(guides.length).toBeGreaterThanOrEqual(drill.sequence.length * 2);
    expect(tl.events.some((e) => e.kind === 'signal')).toBe(false);

    // 첫 회차: 시퀀스 순서 그대로
    const firstCycle = guides.slice(0, drill.sequence.length);
    expect(firstCycle.map((e) => e.stepIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(firstCycle.map((e) => e.text)).toEqual(drill.sequence.map((s) => s.label));
    expect(firstCycle.every((e) => e.cycleIndex === 1)).toBe(true);
    expect(firstCycle.every((e) => e.voice !== null)).toBe(true);
    expect(guides[0].atMs).toBe(MEMORY_GUIDE_FIRST_STEP_MS);

    // 두 번째 회차는 다시 1번 동작부터
    expect(guides[drill.sequence.length].stepIndex).toBe(0);
    expect(guides[drill.sequence.length].cycleIndex).toBe(2);

    // 간격 = 음성 길이 + 동작 시간 + 가이드 간격
    const profile = LEVEL_TEMPO_PROFILE.beginner;
    for (let i = 0; i < drill.sequence.length - 1; i += 1) {
      const step = drill.sequence[i];
      const expected =
        getMemoryStepVoiceDurationMs(step, 'gwanjang') +
        getMemoryStepExecuteMs(step, profile) +
        2000;
      expect(guides[i + 1].atMs - guides[i].atMs).toBe(Math.round(expected));
    }

    // 라운드 종료 10초 전 마무리 벨
    const final = tl.events.find((e) => e.kind === 'final')!;
    expect(final.atMs).toBe(120_000 - MEMORY_FINAL_LEAD_MS);
    expect(final.playBell).toBe(true);
    expect(final.voice).toBeNull();
    // 모든 이벤트가 라운드 안에 들어온다
    for (const ev of tl.events) {
      expect(ev.atMs).toBeLessThan(120_000);
    }
  });

  it('코치 목소리 길이·난이도·가이드 간격에 따라 가이드 템포가 달라진다', () => {
    const gw = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 1,
      roundSec: 120,
      level: 'beginner',
      coachId: 'gwanjang',
      guideGapSec: 2.0,
    });
    const sm = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 1,
      roundSec: 120,
      level: 'beginner',
      coachId: 'sangmyung',
      guideGapSec: 2.0,
    });
    const gwGuides = guideEvents(gw.events);
    const smGuides = guideEvents(sm.events);
    // 같은 드릴도 코치의 실측 음성 길이에 따라 동작 간격이 달라진다
    expect(gwGuides[1].atMs - gwGuides[0].atMs).toBe(Math.round(229 + 550 + 2000));
    expect(smGuides[1].atMs - smGuides[0].atMs).toBe(Math.round(203 + 550 + 2000));
    expect(gwGuides[1].atMs - gwGuides[0].atMs).not.toBe(smGuides[1].atMs - smGuides[0].atMs);

    const fast = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 1,
      roundSec: 120,
      level: 'advanced',
      coachId: 'gwanjang',
      guideGapSec: 0.7,
    });
    expect(guideEvents(fast.events).length).toBeGreaterThan(guideEvents(gw.events).length);
  });

  it('설정에서 1R을 신호만으로 바꾸면 동작 자막·음성 없이 신호만 나온다', () => {
    const tl = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 1,
      roundSec: 120,
      coachId: 'gwanjang',
      roundKinds: ['signal', 'guide', 'guide'],
    });
    expect(tl.roundKind).toBe('signal');
    expect(tl.roundTitle).toBe('1R · 익히기 · 신호만');
    expect(guideEvents(tl.events)).toHaveLength(0);
    expect(signalEvents(tl.events).length).toBeGreaterThan(0);
  });

  it('2R을 가이드로 바꾸면 가이드 라운드로 진행한다', () => {
    const tl = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 2,
      roundSec: 120,
      coachId: 'gwanjang',
      roundKinds: ['guide', 'guide', 'signal'],
    });
    expect(tl.roundKind).toBe('guide');
    expect(tl.roundTitle).toBe('2R · 암기 테스트 · 가이드');
    expect(guideEvents(tl.events).length).toBeGreaterThan(0);
    expect(tl.signalTotal).toBe(0);
  });
});

describe('memoryDrills — 2R 암기 테스트·3R 실전 속도 (신호만) 타임라인', () => {
  it('2R은 동작을 하나도 읽어 주지 않는다 — 가이드 이벤트 0, 모든 신호 이벤트의 voice=null·stepIndex=null', () => {
    const drill = getMemoryDrill('memory_counter')!;
    const tl = buildMemoryRoundTimeline({
      drillId: 'memory_counter',
      roundNumber: 2,
      roundSec: 120,
      level: 'intermediate',
      coachId: 'gwanjang',
    });
    expect(tl.roundKind).toBe('signal');
    expect(tl.roundTitle).toBe('2R · 암기 테스트 · 신호만');
    expect(tl.signalIntervalMs).toBe(6000);
    expect(guideEvents(tl.events)).toHaveLength(0);

    const signals = signalEvents(tl.events);
    expect(signals.length).toBe(tl.signalTotal);
    expect(signals.length).toBeGreaterThan(0);
    for (const ev of signals) {
      expect(ev.voice).toBeNull();
      expect(ev.stepIndex).toBeNull();
      expect(ev.cycleIndex).toBeNull();
      expect(ev.text).toBe('신호!');
      // 동작 이름(훅·슬립 등)을 자막·설명에 노출하지 않는다
      for (const label of drill.sequence.map((s) => s.label)) {
        expect(ev.text).not.toContain(label);
        expect(ev.detail).not.toContain(label);
      }
    }
    // 첫 신호는 잠깐 확인 뒤(3초), 이후 6초 간격, 라운드 종료 1.2초 전까지만
    expect(signals[0].atMs).toBe(MEMORY_SIGNAL_LEAD_MS);
    expect(signals[1].atMs).toBe(MEMORY_SIGNAL_LEAD_MS + 6000);
    expect(signals[signals.length - 1].atMs).toBeLessThanOrEqual(120_000 - MEMORY_ROUND_CUTOFF_MS);
    expect(signals[signals.length - 1].atMs + 6000).toBeGreaterThan(120_000 - MEMORY_ROUND_CUTOFF_MS);
    expect(signals[0].playBell).toBe(true);
    expect(signals.slice(1).every((s) => s.playBell === false)).toBe(true);
    expect(signals.map((s) => s.signalIndex)).toEqual(signals.map((_, i) => i + 1));
    expect(signals[0].signalTotal).toBe(signals.length);
  });

  it('3R 실전 속도는 2R보다 신호 간격이 짧아 같은 라운드에 신호가 더 많이 온다', () => {
    const r2 = buildMemoryRoundTimeline({
      drillId: 'memory_finish8',
      roundNumber: 2,
      roundSec: 120,
      level: 'advanced',
      coachId: 'jinwoo',
    });
    const r3 = buildMemoryRoundTimeline({
      drillId: 'memory_finish8',
      roundNumber: 3,
      roundSec: 120,
      level: 'advanced',
      coachId: 'jinwoo',
    });
    expect(r2.roundTitle).toBe('2R · 암기 테스트 · 신호만');
    expect(r3.roundTitle).toBe('3R · 실전 속도 · 신호만');
    expect(r2.signalIntervalMs).toBe(6000);
    expect(r3.signalIntervalMs).toBe(4000);
    expect(r3.signalTotal).toBeGreaterThan(r2.signalTotal);
    const s3 = signalEvents(r3.events);
    expect(s3[1].atMs - s3[0].atMs).toBe(4000);
  });

  it('신호 간격(3~10초)을 직접 바꾸면 타임라인에 반영되고 범위를 벗어나면 보정된다', () => {
    const slow = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 2,
      roundSec: 120,
      coachId: 'gwanjang',
      signalSec: 10,
    });
    expect(slow.signalIntervalMs).toBe(10_000);
    expect(slow.signalTotal).toBe(signalEvents(slow.events).length);

    const fast = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 3,
      roundSec: 120,
      coachId: 'gwanjang',
      speedSignalSec: 3,
    });
    expect(fast.signalIntervalMs).toBe(3000);

    const clampedHigh = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 2,
      roundSec: 120,
      signalSec: 99,
    });
    expect(clampedHigh.signalIntervalMs).toBe(10_000);
    const clampedLow = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 3,
      roundSec: 120,
      speedSignalSec: 1,
    });
    expect(clampedLow.signalIntervalMs).toBe(3000);
  });
});

describe('memoryDrills — 스냅샷(화면 표시)', () => {
  it('가이드 라운드: 시작 전 준비 → 동작별 라벨/팁/칩 인덱스 → 반복 회차', () => {
    const tl = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 1,
      roundSec: 120,
      level: 'beginner',
      coachId: 'gwanjang',
      guideGapSec: 2.0,
    });
    const guides = guideEvents(tl.events);

    const before = getMemoryDrillSnapshot(tl, 0);
    expect(before.roundKind).toBe('guide');
    expect(before.beforeFirst).toBe(true);
    expect(before.actionText).toBe('준비!');
    expect(before.stepIndex).toBeNull();

    const atFirst = getMemoryDrillSnapshot(tl, guides[0].atMs + 10);
    expect(atFirst.beforeFirst).toBe(false);
    expect(atFirst.actionText).toBe('잽');
    expect(atFirst.stepIndex).toBe(0);
    expect(atFirst.guideCycle).toBe(1);
    expect(atFirst.stepTotal).toBe(6);
    expect(atFirst.detail).toBe(tl.steps[0].tip);

    const atThird = getMemoryDrillSnapshot(tl, guides[2].atMs + 10);
    expect(atThird.actionText).toBe('슬립');
    expect(atThird.stepIndex).toBe(2);
    expect(atThird.detail).toBe(tl.steps[2].tip);

    const atSecondCycle = getMemoryDrillSnapshot(tl, guides[6].atMs + 10);
    expect(atSecondCycle.actionText).toBe('잽');
    expect(atSecondCycle.guideCycle).toBe(2);
  });

  it('신호만 라운드: 어느 시점에도 동작 자막을 노출하지 않고 "외운 시퀀스 실행!" + 신호 배지·진행바만 보여 준다', () => {
    const drill = getMemoryDrill('memory_combo7')!;
    const tl = buildMemoryRoundTimeline({
      drillId: 'memory_combo7',
      roundNumber: 2,
      roundSec: 120,
      level: 'intermediate',
      coachId: 'gwanjang',
    });
    const signals = signalEvents(tl.events);

    const atZero = getMemoryDrillSnapshot(tl, 0);
    expect(atZero.roundKind).toBe('signal');
    expect(atZero.actionText).toBe(MEMORY_SIGNAL_ACTION_TEXT);
    expect(atZero.signalCount).toBe(0);
    expect(atZero.msToNextSignal).toBe(MEMORY_SIGNAL_LEAD_MS);
    expect(atZero.signalProgress).toBe(0);
    expect(atZero.detail).toContain('첫 신호');

    const midLead = getMemoryDrillSnapshot(tl, 1500);
    expect(midLead.signalProgress).toBeCloseTo(0.5, 5);
    expect(midLead.msToNextSignal).toBe(1500);

    const afterFirst = getMemoryDrillSnapshot(tl, signals[0].atMs + 100);
    expect(afterFirst.signalCount).toBe(1);
    expect(afterFirst.msToNextSignal).toBe(6000 - 100);
    expect(afterFirst.signalProgress!).toBeGreaterThan(0);
    expect(afterFirst.signalProgress!).toBeLessThan(0.05);

    // 라운드 전체를 훑어도 동작 라벨이 기기 화면 문구(actionText)에 절대 나오지 않는다
    const labels = drill.sequence.map((s) => s.label);
    for (let t = 0; t < 120_000; t += 350) {
      const snap = getMemoryDrillSnapshot(tl, t);
      expect(snap.actionText).toBe(MEMORY_SIGNAL_ACTION_TEXT);
      expect(snap.stepIndex).toBeNull();
      for (const label of labels) {
        expect(snap.actionText).not.toContain(label);
        expect(snap.detail).not.toContain(label);
      }
      expect(snap.signalCount).toBeLessThanOrEqual(snap.signalTotal);
    }

    const afterLast = getMemoryDrillSnapshot(tl, signals[signals.length - 1].atMs + 10);
    expect(afterLast.signalCount).toBe(signals.length);
    expect(afterLast.msToNextSignal).toBeNull();
    expect(afterLast.signalProgress).toBe(1);
  });

  it('MemoryDrillEngine.poll 은 모든 이벤트를 시간순으로 한 번씩만 돌려준다', () => {
    const engine = new MemoryDrillEngine({
      drillId: 'memory_finish8',
      roundNumber: 1,
      roundSec: 120,
      coachId: 'jinwoo',
    });
    const total = engine.timeline.events.length;
    const collected: MemoryDrillEvent[] = [];
    for (let t = 0; t <= 120_000; t += 100) {
      collected.push(...engine.poll(t));
    }
    expect(collected).toHaveLength(total);
    expect(engine.isDone).toBe(true);
    expect(engine.poll(999_999)).toHaveLength(0);
    for (let i = 1; i < collected.length; i += 1) {
      expect(collected[i].atMs).toBeGreaterThanOrEqual(collected[i - 1].atMs);
    }
    expect(new Set(collected).size).toBe(total);
    // 엔진 스냅샷은 함수형 스냅샷과 같은 값을 돌려준다
    expect(engine.snapshot(5000)).toEqual(getMemoryDrillSnapshot(engine.timeline, 5000));
  });
});

describe('memoryDrills — 미리 듣기(브리핑) 순서표', () => {
  it('각 동작의 실측 코치 음성 길이 + 간격으로 순서대로 읽는다', () => {
    const drill = getMemoryDrill('memory_basic')!;
    const schedule = buildMemoryPreviewSchedule(drill.sequence, 'gwanjang', 400);
    expect(schedule).toHaveLength(drill.sequence.length);
    expect(schedule.map((c) => c.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(schedule.map((c) => c.label)).toEqual(drill.sequence.map((s) => s.label));
    expect(schedule[0].atMs).toBe(0);
    for (let i = 0; i < schedule.length; i += 1) {
      const step = drill.sequence[i];
      expect(schedule[i].durationMs).toBe(getMemoryStepVoiceDurationMs(step, 'gwanjang'));
      if (i > 0) {
        expect(schedule[i].atMs).toBe(schedule[i - 1].atMs + schedule[i - 1].durationMs + 400);
      }
    }
    const last = schedule[schedule.length - 1];
    expect(getMemoryPreviewTotalMs(schedule, 300)).toBe(last.atMs + last.durationMs + 300);
    expect(getMemoryPreviewTotalMs([])).toBe(0);

    // 코치를 바꾸면 순서표 길이도 그 목소리 실측값으로 달라진다
    const sm = buildMemoryPreviewSchedule(drill.sequence, 'sangmyung', 400);
    expect(sm[1].durationMs).toBe(700);
    expect(schedule[1].durationMs).toBe(635);
  });
});

describe('memoryDrills — 타이머 상태 머신과의 통합 흐름', () => {
  it('암기 드릴 기본 설정으로 3라운드를 돌리면 1R 가이드 → 2R 신호만 → 3R 신호만 엔진이 순서대로 만들어진다', () => {
    const drill = getMemoryDrill('memory_basic')!;
    const config = normalizeConfig(drill.defaultConfig);
    let state = createTimerState(config);
    state = startTimer(state).state;
    expect(state.status).toBe('ready');

    const roundKinds: string[] = [];
    let engine: MemoryDrillEngine | null = null;
    let guideVoiceEvents = 0;
    let signalVoiceEvents = 0;
    let guard = 0;
    while (state.status !== 'finished' && guard < 20_000) {
      guard += 1;
      const tr = tickTimer(state, 100);
      state = tr.state;
      for (const ev of tr.events) {
        if (ev.type === 'roundStart') {
          const roundNumber = (Math.max(0, state.roundIndex) % Math.max(1, config.rounds)) + 1;
          engine = new MemoryDrillEngine({
            drillId: 'memory_basic',
            roundNumber,
            roundSec: config.roundSec,
            level: drill.difficulty,
            coachId: drill.recommendedCoachId,
            guideGapSec: config.comboIntervalSec,
            roundKinds: config.memoryRoundKinds,
            signalSec: config.memorySignalSec,
            speedSignalSec: config.memorySpeedSignalSec,
          });
          roundKinds.push(engine.timeline.roundKind);
        }
      }
      if (state.status === 'round' && engine) {
        for (const mev of engine.poll(state.phaseElapsedMs)) {
          if (mev.kind === 'guide' && mev.voice) guideVoiceEvents += 1;
          if (mev.kind === 'signal' && mev.voice) signalVoiceEvents += 1;
        }
      }
    }
    expect(state.status).toBe('finished');
    expect(state.completedRounds).toBe(3);
    expect(roundKinds).toEqual(['guide', 'signal', 'signal']);
    expect(guideVoiceEvents).toBeGreaterThan(0);
    // 신호만 라운드에서는 음성(동작 호출) 이벤트가 단 하나도 없다
    expect(signalVoiceEvents).toBe(0);
  });
});

describe('memoryDrills — 세션 기록·저장소 호환', () => {
  const startedAt = new Date('2026-12-29T09:00:00+09:00');
  const endedAt = new Date('2026-12-29T09:08:00+09:00');

  it('암기 드릴 세션은 기존 drillId/drillName 옵셔널 필드로 기록·저장된다', () => {
    const session = buildSession({
      startedAt,
      endedAt,
      routineName: '시합용 8수 피니시',
      level: 'advanced',
      coachId: 'jinwoo',
      completedRounds: 3,
      totalPlannedRounds: 3,
      elapsedMs: 480_000,
      punches: 80,
      drillId: 'memory_finish8' as MemoryDrillId,
      drillName: '시합용 8수 피니시',
    });
    expect(session.drillId).toBe('memory_finish8');
    expect(session.drillName).toBe('시합용 8수 피니시');
    expect(session.completed).toBe(true);

    const clean = sanitizeSession({ ...session, drillId: 'memory_finish8', drillName: '시합용 8수 피니시' });
    expect(clean?.drillId).toBe('memory_finish8');
    expect(clean?.drillName).toBe('시합용 8수 피니시');

    const invalid = sanitizeSession({ ...session, drillId: 'memory_nope', drillName: '이름' });
    expect(invalid?.drillId).toBeUndefined();
    expect(invalid?.drillName).toBeUndefined();
  });
});
