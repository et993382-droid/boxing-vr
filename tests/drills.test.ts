import { describe, expect, it } from 'vitest';
import {
  BURST_CYCLE_MS,
  BURST_MS,
  COUNTER_DELAY_MS,
  DRILL_CUE_KEYS,
  DRILL_CUE_TEXT,
  DRILL_ROUND_CUTOFF_MS,
  DRILLS,
  DrillEngine,
  LADDER_STAGE_MS,
  RECOVER_MS,
  buildDrillRoundTimeline,
  getDrill,
  getDrillDefaultConfig,
  getDrillSnapshot,
  isDrillConfig,
  isDrillId,
  isDrillMode,
  type DrillEvent,
} from '../src/core/drills';
import { LEVEL_TEMPO_PROFILE, estimateComboWindowMs } from '../src/core/comboCallout';
import { getComboVoiceDurationMs, getDrillCueDurationMs } from '../src/audio/voiceDurations';
import {
  FREE_SHADOW_ROUTINE_NAME,
  coachInterventionEnabled,
  isFreeShadowConfig,
  nextRoutineNameAfterConfigChange,
  resolveTimerMode,
  shouldAnnounceCoachVoice,
} from '../src/core/freeShadow';
import {
  createTimerState,
  normalizeConfig,
  startTimer,
  tickTimer,
  type TimerEvent,
  type TimerState,
} from '../src/core/timerMachine';
import { buildSession } from '../src/core/metrics';
import {
  addSession,
  createDefaultAppData,
  parseAppData,
  sanitizeSession,
  serializeAppData,
} from '../src/core/storage';
import type { DrillId, Level } from '../src/core/types';

const GW_JAB = getDrillCueDurationMs('gwanjang', 'jab')!;
const GW_GUARD = getDrillCueDurationMs('gwanjang', 'guard_up')!;
const GW_SLIP = getDrillCueDurationMs('gwanjang', 'slip')!;
const GW_DUCK = getDrillCueDurationMs('gwanjang', 'duck')!;
const GW_ROLL = getDrillCueDurationMs('gwanjang', 'roll')!;
const GW_B12 = getComboVoiceDurationMs('b-1-2', 'gwanjang')!;
const GW_BODY = getDrillCueDurationMs('gwanjang', 'body_hook')!;
const GW_HOOKCROSS = getDrillCueDurationMs('gwanjang', 'hook_cross')!;
const GW_NEXT = getDrillCueDurationMs('gwanjang', 'next_stage')!;

function byKind(events: DrillEvent[], kind: DrillEvent['kind']): DrillEvent[] {
  return events.filter((e) => e.kind === kind);
}

describe('drills — 모드·정규화·회귀', () => {
  it('drill 모드와 drillId 를 해석하고, coach/free 설정 객체 모양은 그대로 둔다', () => {
    expect(isDrillId('jab_step')).toBe(true);
    expect(isDrillId('nope')).toBe(false);
    expect(isDrillMode('drill')).toBe(true);
    expect(resolveTimerMode('drill')).toBe('drill');
    expect(resolveTimerMode('free')).toBe('free');
    expect(resolveTimerMode('coach')).toBe('coach');

    const drillCfg = normalizeConfig({ mode: 'drill', drillId: 'finish_burst', rounds: 1, roundSec: 180 });
    expect(drillCfg).toMatchObject({ mode: 'drill', drillId: 'finish_burst', rounds: 1, roundSec: 180 });
    expect(isDrillConfig(drillCfg)).toBe(true);
    expect(isFreeShadowConfig(drillCfg)).toBe(false);
    expect(drillCfg.drillId).toBe('finish_burst');

    // drillId 없이 drill 모드면 기본 드릴(jab_step)로 안전하게 채운다
    expect(normalizeConfig({ mode: 'drill' }).drillId).toBe('jab_step');
    // coach/free 에 남아 있던 drillId 는 버린다
    const coachCfg = normalizeConfig({ mode: 'coach', drillId: 'finish_burst' });
    expect('drillId' in coachCfg).toBe(false);
    expect('drillId' in normalizeConfig({ mode: 'free' })).toBe(false);
    expect(JSON.stringify(normalizeConfig({ rounds: 3, roundSec: 60, restSec: 30 }))).not.toContain('drillId');
  });

  it('기존 coach/free 회귀 — 자율 모드는 코치 개입 차단, 드릴은 코치 음성 허용', () => {
    expect(coachInterventionEnabled('free')).toBe(false);
    expect(coachInterventionEnabled('coach')).toBe(true);
    expect(coachInterventionEnabled('drill')).toBe(true);
    expect(shouldAnnounceCoachVoice('free', true)).toBe(false);
    expect(shouldAnnounceCoachVoice('drill', true)).toBe(true);
    expect(shouldAnnounceCoachVoice('drill', false)).toBe(false);
    expect(shouldAnnounceCoachVoice('coach', true)).toBe(true);
    expect(isFreeShadowConfig({ mode: 'drill' })).toBe(false);
    expect(isFreeShadowConfig({ mode: 'free' })).toBe(true);

    expect(
      nextRoutineNameAfterConfigChange({
        currentName: '잽·스텝 기본기',
        prevMode: 'drill',
        nextMode: 'coach',
        configChanged: true,
      }),
    ).toBe('코치 트레이닝');
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: '자율 쉐도우',
        prevMode: 'free',
        nextMode: 'drill',
        configChanged: true,
      }),
    ).toBe(FREE_SHADOW_ROUTINE_NAME);
    expect(
      nextRoutineNameAfterConfigChange({
        currentName: '잽·스텝 기본기',
        prevMode: 'drill',
        nextMode: 'drill',
        configChanged: true,
      }),
    ).toBe('잽·스텝 기본기');
  });

  it('드릴 설정으로도 타이머 상태 머신은 기존 라운드 흐름(ready→round→rest→finished)을 그대로 돈다', () => {
    const cfg = normalizeConfig({
      mode: 'drill',
      drillId: 'jab_step',
      rounds: 2,
      roundSec: 15,
      restSec: 10,
      readySec: 5,
      sets: 1,
    });
    let state: TimerState = startTimer(createTimerState(cfg)).state;
    const events: TimerEvent[] = [];
    let elapsed = 0;
    while (state.status !== 'finished' && elapsed < 120_000) {
      const tr = tickTimer(state, 100);
      state = tr.state;
      events.push(...tr.events);
      elapsed += 100;
    }
    expect(state.status).toBe('finished');
    expect(state.completedRounds).toBe(2);
    expect(events.filter((e) => e.type === 'roundStart').map((e) => e.round)).toEqual([1, 2]);
    expect(events.some((e) => e.type === 'restStart')).toBe(true);
    expect(events[events.length - 1].type).toBe('finished');
  });

  it('getDrillDefaultConfig 는 복사본을 돌려주고 4종 정의와 일치한다', () => {
    for (const drill of DRILLS) {
      const cfg = getDrillDefaultConfig(drill.id);
      expect(cfg).toEqual(drill.defaultConfig);
      expect(cfg).not.toBe(drill.defaultConfig);
      expect(getDrill(drill.id)?.name).toBe(drill.name);
    }
    expect(getDrill('nope')).toBeUndefined();
  });
});

describe('drills — 1) 잽·스텝 기본기 (jab_step)', () => {
  const beginner = LEVEL_TEMPO_PROFILE.beginner;

  it('1R: 잽! · 잽! · 가드 올려! 를 난이도 템포 간격으로 반복한다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'jab_step', roundNumber: 1, roundSec: 120, level: 'beginner', coachId: 'gwanjang' });
    expect(tl.roundTitle).toBe('잽 집중');
    expect(tl.events.length).toBeGreaterThan(10);
    expect(tl.events[0]).toMatchObject({ atMs: 0, kind: 'cue', text: '잽!', stepLabel: '1R · 잽 집중' });
    expect(tl.events[0].cue).toMatchObject({ kind: 'drill', id: 'jab' });
    expect(tl.events.slice(0, 6).map((e) => e.text)).toEqual(['잽!', '잽!', '가드 올려!', '잽!', '잽!', '가드 올려!']);

    // 첫 잽 → 다음 잽: 음성 길이 + 펀치 동작(550ms) + 입문 기본 휴식(2.0초)
    const stepJab = GW_JAB + beginner.punchMs + beginner.defaultGapSec * 1000;
    expect(tl.events[1].atMs).toBe(stepJab);
    expect(tl.events[2].atMs).toBe(2 * stepJab);
    // 두 번째 잽 → 가드: 음성 길이 + 방어 동작(720ms) + 2.0초
    const stepGuard = 2 * stepJab + GW_GUARD + beginner.defenseMs + beginner.defaultGapSec * 1000;
    expect(tl.events[3].atMs).toBe(stepGuard);
    for (const ev of tl.events) {
      expect(ev.stepLabel).toBe('1R · 잽 집중');
      expect(ev.atMs).toBeLessThanOrEqual(120_000 - DRILL_ROUND_CUTOFF_MS);
    }
  });

  it('2R: 전진 스텝 → 잽 → 후진 스텝 → 잽 순서로 반복한다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'jab_step', roundNumber: 2, roundSec: 120, level: 'beginner', coachId: 'gwanjang' });
    expect(tl.roundTitle).toBe('잽 + 전진·후진 스텝');
    expect(tl.events.slice(0, 4).map((e) => e.text)).toEqual([
      '앞으로 스텝!',
      '잽!',
      '뒤로 스텝!',
      '잽!',
    ]);
    expect(tl.events[0].cue).toMatchObject({ kind: 'drill', id: 'step_forward' });
    expect(tl.events[2].cue).toMatchObject({ kind: 'drill', id: 'step_back' });
    expect(tl.events[0].stepLabel).toBe('2R · 잽 + 전진·후진 스텝');
  });

  it('3R: 기존 원투 MP3(b-1-2)를 재사용하고 가드 복귀를 반복한다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'jab_step', roundNumber: 3, roundSec: 120, level: 'beginner', coachId: 'gwanjang' });
    expect(tl.roundTitle).toBe('원투 + 가드 복귀');
    expect(tl.events.slice(0, 4).map((e) => e.text)).toEqual(['원투!', '가드 올려!', '원투!', '가드 올려!']);
    expect(tl.events[0].cue).toMatchObject({ kind: 'combo', id: 'b-1-2', tokens: ['jab', 'straight'] });
    expect(tl.events[0].stepLabel).toBe('3R · 원투 + 가드 복귀');
    // 원투 간격: b-1-2 음성 + (잽+투 동작) + 기본 휴식
    const oneTwo = GW_B12 + beginner.punchMs * 2 + beginner.defaultGapSec * 1000;
    expect(tl.events[1].atMs).toBe(oneTwo);
    expect(tl.events[2].atMs).toBe(oneTwo + GW_GUARD + beginner.defenseMs + beginner.defaultGapSec * 1000);
  });

  it('4라운드부터는 1R 제목/시퀀스로 순환한다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'jab_step', roundNumber: 4, roundSec: 30, level: 'beginner', coachId: 'gwanjang' });
    expect(tl.roundTitle).toBe('잽 집중');
    expect(tl.events[0].stepLabel).toBe('4R · 잽 집중');
  });

  it('난이도별 템포가 달라진다 (입문 > 중급 > 고급 간격)', () => {
    const at = (level: Level) =>
      buildDrillRoundTimeline({ drillId: 'jab_step', roundNumber: 1, roundSec: 30, level, coachId: 'gwanjang' }).events[1].atMs;
    const beg = at('beginner');
    const mid = at('intermediate');
    const adv = at('advanced');
    expect(beg).toBe(GW_JAB + 550 + 2000);
    expect(mid).toBe(GW_JAB + 390 + 1200);
    expect(adv).toBe(GW_JAB + 300 + 700);
    expect(beg).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(adv);
  });

  it('코치 목소리 길이가 다르면 같은 드릴도 코치별 템포가 그 목소리에 맞춰진다', () => {
    const gw = buildDrillRoundTimeline({ drillId: 'jab_step', roundNumber: 1, roundSec: 30, level: 'advanced', coachId: 'gwanjang' });
    const sm = buildDrillRoundTimeline({ drillId: 'jab_step', roundNumber: 1, roundSec: 30, level: 'advanced', coachId: 'sangmyung' });
    const smJab = getDrillCueDurationMs('sangmyung', 'jab')!;
    expect(smJab).not.toBe(GW_JAB);
    expect(sm.events[1].atMs).toBe(smJab + 300 + 700);
    expect(sm.events[1].atMs).not.toBe(gw.events[1].atMs);
  });
});

describe('drills — 2) 디펜스·카운터 (defense_counter)', () => {
  const mid = LEVEL_TEMPO_PROFILE.intermediate;

  it('방어 큐 → 짧은 회피 대기 → 즉시 카운터 콤보 순서로 호출된다 (슬립→원투, 덕킹→바디 훅, 롤링→훅 크로스)', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'defense_counter', roundNumber: 1, roundSec: 120, level: 'intermediate', coachId: 'gwanjang' });
    expect(tl.roundTitle).toBe('기본 카운터');
    expect(tl.events.length).toBeGreaterThan(6);

    const [def1, counter1, def2, counter2, def3, counter3] = tl.events;
    expect(def1).toMatchObject({ atMs: 0, kind: 'cue', text: '슬립!', stepLabel: '슬립 → 원투', stageIndex: 1, stageTotal: 3 });
    expect(def1.cue).toMatchObject({ kind: 'drill', id: 'slip' });
    // 회피 대기: 슬립 음성 종료 + 중급 방어 동작(520ms) + 카운터 여유(200ms)
    const counterAt1 = GW_SLIP + mid.defenseMs + COUNTER_DELAY_MS.intermediate;
    expect(counter1).toMatchObject({ atMs: counterAt1, kind: 'cue', text: '원투!', stepLabel: '슬립 → 원투' });
    expect(counter1.cue).toMatchObject({ kind: 'combo', id: 'b-1-2' });
    expect(counter1.atMs - def1.atMs).toBe(GW_SLIP + mid.defenseMs + COUNTER_DELAY_MS.intermediate);

    // 다음 패턴: 원투 음성 + 동작 + 휴식 뒤 덕킹
    const nextAt2 = counterAt1 + GW_B12 + mid.punchMs * 2 + mid.defaultGapSec * 1000;
    expect(def2).toMatchObject({ atMs: nextAt2, text: '덕킹!', stepLabel: '덕킹 → 바디 훅', stageIndex: 2 });
    expect(def2.cue).toMatchObject({ kind: 'drill', id: 'duck' });
    const counterAt2 = nextAt2 + GW_DUCK + mid.defenseMs + COUNTER_DELAY_MS.intermediate;
    expect(counter2).toMatchObject({ atMs: counterAt2, text: '바디 훅!', stepLabel: '덕킹 → 바디 훅' });
    expect(counter2.cue).toMatchObject({ kind: 'drill', id: 'body_hook' });

    const nextAt3 = counterAt2 + GW_BODY + mid.punchMs + mid.defaultGapSec * 1000;
    expect(def3).toMatchObject({ atMs: nextAt3, text: '롤링!', stepLabel: '롤링 → 훅 크로스', stageIndex: 3 });
    const counterAt3 = nextAt3 + GW_ROLL + mid.defenseMs + COUNTER_DELAY_MS.intermediate;
    expect(counter3).toMatchObject({ atMs: counterAt3, text: '훅 크로스!', stepLabel: '롤링 → 훅 크로스' });
    expect(counter3.cue).toMatchObject({ kind: 'drill', id: 'hook_cross' });

    // 4번째는 다시 1번 패턴(슬립)으로 순환
    const nextAt4 = counterAt3 + GW_HOOKCROSS + mid.punchMs * 2 + mid.defaultGapSec * 1000;
    expect(tl.events[6]).toMatchObject({ atMs: nextAt4, text: '슬립!', stageIndex: 1 });
  });

  it('라운드별로 카운터 콤보가 바뀐다 (2R: 원투훅 / 3R: 투훅투·원투훅·원투훅어퍼)', () => {
    const r2 = buildDrillRoundTimeline({ drillId: 'defense_counter', roundNumber: 2, roundSec: 60, level: 'intermediate', coachId: 'gwanjang' });
    expect(r2.roundTitle).toBe('디펜스 → 카운터 콤보');
    expect(r2.events[1].text).toBe('원투훅!');
    expect(r2.events[1].cue).toMatchObject({ kind: 'combo', id: 'b-1-2-3' });
    expect(r2.events[3].text).toBe('훅 크로스!');
    expect(r2.events[5].text).toBe('투훅투!');

    const r3 = buildDrillRoundTimeline({ drillId: 'defense_counter', roundNumber: 3, roundSec: 60, level: 'intermediate', coachId: 'gwanjang' });
    expect(r3.roundTitle).toBe('풀 카운터 래더');
    expect(r3.events[1].text).toBe('투훅투!');
    expect(r3.events[1].cue).toMatchObject({ kind: 'combo', id: 'i-2-3-2' });
    expect(r3.events[3].text).toBe('원투훅!');
    expect(r3.events[5].text).toBe('원투훅어퍼!');
    expect(r3.events[5].cue).toMatchObject({ kind: 'combo', id: 'i-1-2-3-4' });
  });

  it('난이도가 빠를수록 회피 대기·동작 시간이 짧아 카운터가 빨리 나온다', () => {
    const counterAt = (level: Level) =>
      buildDrillRoundTimeline({ drillId: 'defense_counter', roundNumber: 1, roundSec: 60, level, coachId: 'gwanjang' }).events[1].atMs;
    expect(counterAt('beginner')).toBe(GW_SLIP + 720 + COUNTER_DELAY_MS.beginner);
    expect(counterAt('intermediate')).toBe(GW_SLIP + 520 + COUNTER_DELAY_MS.intermediate);
    expect(counterAt('advanced')).toBe(GW_SLIP + 420 + COUNTER_DELAY_MS.advanced);
    expect(counterAt('beginner')).toBeGreaterThan(counterAt('intermediate'));
    expect(counterAt('intermediate')).toBeGreaterThan(counterAt('advanced'));
  });

  it('스냅샷은 방어 큐 → 카운터 콤보로 자막이 바뀌고, 이벤트는 중복 없이 한 번씩 소비된다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'defense_counter', roundNumber: 1, roundSec: 60, level: 'intermediate', coachId: 'gwanjang' });
    const counterAt = tl.events[1].atMs;
    expect(getDrillSnapshot(tl, 0)).toMatchObject({ stepLabel: '슬립 → 원투', actionText: '슬립!', badge: null });
    expect(getDrillSnapshot(tl, counterAt - 1).actionText).toBe('슬립!');
    expect(getDrillSnapshot(tl, counterAt).actionText).toBe('원투!');

    const engine = new DrillEngine({ drillId: 'defense_counter', roundNumber: 1, roundSec: 60, level: 'intermediate', coachId: 'gwanjang' });
    expect(engine.poll(0)).toHaveLength(1);
    expect(engine.poll(0)).toHaveLength(0); // 같은 시각 재호출은 중복 0건
    expect(engine.poll(counterAt - 1)).toHaveLength(0);
    expect(engine.poll(counterAt).map((e) => e.text)).toEqual(['원투!']);
  });
});

describe('drills — 3) 콤보 사다리 (combo_ladder)', () => {
  const mid = LEVEL_TEMPO_PROFILE.intermediate;

  it('30초 단위 7단계 피라미드: 1→2→3→4→3→2→1타, 기존 콤보 MP3 최대 재사용', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'combo_ladder', roundNumber: 1, roundSec: 210, level: 'intermediate', coachId: 'gwanjang' });
    expect(tl.stageTotal).toBe(7);
    expect(tl.roundTitle).toBe('1 → 4 → 1타 사다리');

    const stageEvents = byKind(tl.events, 'stage');
    expect(stageEvents.map((e) => e.atMs)).toEqual([30000, 60000, 90000, 120000, 150000, 180000]);
    for (const e of stageEvents) {
      expect(e.text).toBe('다음 단계!');
      expect(e.cue).toMatchObject({ kind: 'drill', id: 'next_stage' });
      expect(e.playBell).toBe(true);
    }

    // 단계별 첫 콤보 큐: 사다리 순서와 표기
    const firstCueByStage = new Map<number, DrillEvent>();
    for (const ev of tl.events) {
      if (ev.kind === 'cue' && ev.stageIndex !== undefined && !firstCueByStage.has(ev.stageIndex)) {
        firstCueByStage.set(ev.stageIndex, ev);
      }
    }
    expect([...firstCueByStage.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect([...firstCueByStage.values()].map((e) => e.stepLabel)).toEqual([
      '사다리 1타 구간',
      '사다리 2타 구간',
      '사다리 3타 구간',
      '사다리 4타 구간',
      '사다리 3타 구간',
      '사다리 2타 구간',
      '사다리 1타 구간',
    ]);
    expect([...firstCueByStage.values()].map((e) => e.text)).toEqual([
      '잽!',
      '원투!',
      '원투훅!',
      '원투훅 바디!',
      '원투훅!',
      '원투!',
      '잽!',
    ]);
    expect(firstCueByStage.get(1)?.cue).toMatchObject({ kind: 'drill', id: 'jab' });
    expect(firstCueByStage.get(2)?.cue).toMatchObject({ kind: 'combo', id: 'b-1-2' });
    expect(firstCueByStage.get(3)?.cue).toMatchObject({ kind: 'combo', id: 'b-1-2-3' });
    expect(firstCueByStage.get(4)?.cue).toMatchObject({ kind: 'drill', id: 'ladder_four' });
    expect(firstCueByStage.get(5)?.cue).toMatchObject({ kind: 'combo', id: 'b-1-2-3' });
    expect(firstCueByStage.get(6)?.cue).toMatchObject({ kind: 'combo', id: 'b-1-2' });
    expect(firstCueByStage.get(7)?.cue).toMatchObject({ kind: 'drill', id: 'jab' });
  });

  it('1단계는 0.6초 뒤 첫 잽, 2단계는 "다음 단계!" 음성 뒤 첫 콤보가 시작되고 모든 큐가 30초 구간 안에 머문다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'combo_ladder', roundNumber: 1, roundSec: 210, level: 'intermediate', coachId: 'gwanjang' });
    expect(tl.events[0]).toMatchObject({ atMs: 600, kind: 'cue', text: '잽!', stepLabel: '사다리 1타 구간', stageIndex: 1, stageTotal: 7 });

    const stage2Start = 30000;
    const stage2FirstCueAt = stage2Start + GW_NEXT + 180;
    expect(tl.events.find((e) => e.stageIndex === 2 && e.kind === 'cue')?.atMs).toBe(stage2FirstCueAt);
    // 2단계 반복 간격: 원투 음성 + 동작 2개 + 중급 휴식 1.2초
    const step2 = GW_B12 + mid.punchMs * 2 + mid.defaultGapSec * 1000;
    const stage2Cues = tl.events.filter((e) => e.stageIndex === 2 && e.kind === 'cue');
    expect(stage2Cues[1].atMs).toBe(stage2FirstCueAt + step2);
    for (const ev of tl.events) {
      const stageIdx = ev.stageIndex!;
      const stageStart = (stageIdx - 1) * LADDER_STAGE_MS;
      expect(ev.atMs).toBeGreaterThanOrEqual(stageStart);
      expect(ev.atMs).toBeLessThan(stageStart + LADDER_STAGE_MS - 700);
    }
  });

  it('스냅샷: 구간마다 "사다리 N타 구간"·동작 자막이 바뀌고, 단계 전환 순간 "다음 단계!"가 보인다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'combo_ladder', roundNumber: 1, roundSec: 210, level: 'intermediate', coachId: 'gwanjang' });
    expect(getDrillSnapshot(tl, 0)).toMatchObject({ stepLabel: '사다리 1타 구간', actionText: '준비!' });
    expect(getDrillSnapshot(tl, 600)).toMatchObject({ stepLabel: '사다리 1타 구간', actionText: '잽!', stageIndex: 1, stageTotal: 7 });
    expect(getDrillSnapshot(tl, 30000)).toMatchObject({ stepLabel: '사다리 2타 구간', actionText: '다음 단계!', stageIndex: 2 });
    expect(getDrillSnapshot(tl, 30000 + GW_NEXT + 180)).toMatchObject({ stepLabel: '사다리 2타 구간', actionText: '원투!', kind: 'cue' });
    expect(getDrillSnapshot(tl, 95000)).toMatchObject({ stepLabel: '사다리 4타 구간', actionText: '원투훅 바디!', stageIndex: 4 });
    expect(getDrillSnapshot(tl, 185000)).toMatchObject({ stepLabel: '사다리 1타 구간', actionText: '잽!', stageIndex: 7 });
  });

  it('라운드 길이(설정)에 따라 단계 수가 바뀌고 코치 목소리 길이에 따라 반복 간격이 달라진다', () => {
    const short = buildDrillRoundTimeline({ drillId: 'combo_ladder', roundNumber: 1, roundSec: 90, level: 'intermediate', coachId: 'gwanjang' });
    expect(short.stageTotal).toBe(3);
    expect(short.events.some((e) => e.atMs >= 90000)).toBe(false);

    const gw = buildDrillRoundTimeline({ drillId: 'combo_ladder', roundNumber: 1, roundSec: 60, level: 'intermediate', coachId: 'gwanjang' });
    const sm = buildDrillRoundTimeline({ drillId: 'combo_ladder', roundNumber: 1, roundSec: 60, level: 'intermediate', coachId: 'sangmyung' });
    const gwCues = gw.events.filter((e) => e.stageIndex === 2 && e.kind === 'cue');
    const smCues = sm.events.filter((e) => e.stageIndex === 2 && e.kind === 'cue');
    const smB12 = getComboVoiceDurationMs('b-1-2', 'sangmyung')!;
    expect(gwCues[1].atMs - gwCues[0].atMs).toBe(GW_B12 + mid.punchMs * 2 + 1200);
    expect(smCues[1].atMs - smCues[0].atMs).toBe(smB12 + mid.punchMs * 2 + 1200);
    expect(smCues[1].atMs - smCues[0].atMs).not.toBe(gwCues[1].atMs - gwCues[0].atMs);
  });
});

describe('drills — 4) 피니시 버스트 (finish_burst)', () => {

  it('20초 전력 연타 / 10초 가드 회복 × 6세트 = 정확히 3분(180초) 1라운드', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'finish_burst', roundNumber: 1, roundSec: 180, level: 'advanced', coachId: 'jinwoo' });
    expect(BURST_MS).toBe(20000);
    expect(RECOVER_MS).toBe(10000);
    expect(BURST_CYCLE_MS).toBe(30000);
    expect(tl.setTotal).toBe(6);
    expect(tl.segments).toHaveLength(12);

    // 구간 경계: 0-20k 버스트, 20k-30k 회복, 30k-50k 버스트, ...
    for (let i = 0; i < 6; i += 1) {
      const b = tl.segments[i * 2];
      const r = tl.segments[i * 2 + 1];
      expect(b).toMatchObject({ kind: 'burst', badge: 'BURST', startMs: i * 30000, endMs: i * 30000 + 20000, setIndex: i + 1, setTotal: 6, label: `버스트 ${i + 1}/6` });
      expect(r).toMatchObject({ kind: 'recover', badge: 'RECOVER', startMs: i * 30000 + 20000, endMs: i * 30000 + 30000, setIndex: i + 1, setTotal: 6, label: `회복 ${i + 1}/6` });
      expect(r.startMs - b.startMs).toBe(20000);
      if (i < 5) expect(tl.segments[(i + 1) * 2].startMs - r.startMs).toBe(10000);
    }

    const bursts = byKind(tl.events, 'burst');
    const recovers = byKind(tl.events, 'recover');
    expect(bursts).toHaveLength(6);
    expect(recovers).toHaveLength(6);
    expect(bursts.map((e) => e.atMs)).toEqual([0, 30000, 60000, 90000, 120000, 150000]);
    expect(recovers.map((e) => e.atMs)).toEqual([20000, 50000, 80000, 110000, 140000, 170000]);
    expect(bursts.every((e) => e.text === '버스트! 전력 연타!' && e.badge === 'BURST' && e.playBell && e.haptic === 'heavy')).toBe(true);
    expect(recovers.every((e) => e.text === '가드 회복!' && e.badge === 'RECOVER' && e.playBell && e.haptic === 'medium')).toBe(true);
    expect(bursts[2]).toMatchObject({ stepLabel: '버스트 3/6', setIndex: 3, setTotal: 6, segmentStartMs: 60000, segmentEndMs: 80000 });
    expect(recovers[2]).toMatchObject({ stepLabel: '회복 3/6', setIndex: 3, setTotal: 6, segmentStartMs: 80000, segmentEndMs: 90000 });
    expect(bursts.map((e) => e.cue)).toEqual(Array(6).fill({ kind: 'drill', id: 'burst', tokens: undefined }));
    expect(recovers[0].cue).toMatchObject({ kind: 'drill', id: 'recover' });
  });

  it('각 구간 마지막 3초에 3·2·1 카운트다운 비프 이벤트가 정확히 나온다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'finish_burst', roundNumber: 1, roundSec: 180, level: 'advanced', coachId: 'jinwoo' });
    const countdowns = byKind(tl.events, 'countdown');
    expect(countdowns).toHaveLength(36); // 구간 12개 × 3·2·1
    expect(countdowns.slice(0, 6).map((e) => [e.atMs, e.countdown, e.badge])).toEqual([
      [17000, 3, 'BURST'],
      [18000, 2, 'BURST'],
      [19000, 1, 'BURST'],
      [27000, 3, 'RECOVER'],
      [28000, 2, 'RECOVER'],
      [29000, 1, 'RECOVER'],
    ]);
    expect(countdowns[countdowns.length - 1]).toMatchObject({ atMs: 179000, countdown: 1, badge: 'RECOVER' });
    for (const c of countdowns) {
      expect(c.cue).toBeNull();
      expect(c.haptic).toBe('light');
      expect(c.text).toBe(String(c.countdown));
    }
    // 이벤트 총합: 버스트 6 + 회복 6 + 카운트다운 36
    expect(tl.events).toHaveLength(48);
    for (let i = 1; i < tl.events.length; i += 1) {
      expect(tl.events[i].atMs).toBeGreaterThanOrEqual(tl.events[i - 1].atMs);
    }
  });

  it('스냅샷: BURST/RECOVER 배지·진행바(0~1)·남은 시간·카운트다운이 경과 시간에 맞게 갱신된다', () => {
    const tl = buildDrillRoundTimeline({ drillId: 'finish_burst', roundNumber: 1, roundSec: 180, level: 'advanced', coachId: 'jinwoo' });
    expect(getDrillSnapshot(tl, 0)).toMatchObject({
      stepLabel: '버스트 1/6',
      actionText: '버스트! 전력 연타!',
      badge: 'BURST',
      segmentProgress: 0,
      segmentRemainingMs: 20000,
      countdown: null,
      setIndex: 1,
      setTotal: 6,
      kind: 'burst',
    });
    expect(getDrillSnapshot(tl, 10000)).toMatchObject({
      stepLabel: '버스트 1/6',
      actionText: '버스트! 전력 연타!',
      badge: 'BURST',
      segmentProgress: 0.5,
      segmentRemainingMs: 10000,
      countdown: null,
    });
    // 카운트다운 중에도 동작 자막은 유지되고 숫자만 3·2·1 로 바뀐다
    expect(getDrillSnapshot(tl, 17000)).toMatchObject({ actionText: '버스트! 전력 연타!', countdown: 3, segmentProgress: 0.85 });
    expect(getDrillSnapshot(tl, 18500)).toMatchObject({ actionText: '버스트! 전력 연타!', countdown: 2 });
    expect(getDrillSnapshot(tl, 19999)).toMatchObject({ actionText: '버스트! 전력 연타!', countdown: 1 });
    // 20초에 회복으로 전환
    expect(getDrillSnapshot(tl, 20000)).toMatchObject({
      stepLabel: '회복 1/6',
      actionText: '가드 회복!',
      badge: 'RECOVER',
      segmentProgress: 0,
      segmentRemainingMs: 10000,
      countdown: null,
      kind: 'recover',
    });
    expect(getDrillSnapshot(tl, 25000)).toMatchObject({ segmentProgress: 0.5, segmentRemainingMs: 5000 });
    expect(getDrillSnapshot(tl, 27000)).toMatchObject({ actionText: '가드 회복!', countdown: 3 });
    expect(getDrillSnapshot(tl, 35000)).toMatchObject({
      stepLabel: '버스트 2/6',
      actionText: '버스트! 전력 연타!',
      badge: 'BURST',
      segmentProgress: 0.25,
      segmentRemainingMs: 15000,
    });
    expect(getDrillSnapshot(tl, 165000)).toMatchObject({
      stepLabel: '버스트 6/6',
      actionText: '버스트! 전력 연타!',
      badge: 'BURST',
      setIndex: 6,
      countdown: null,
    });
    expect(getDrillSnapshot(tl, 168000)).toMatchObject({
      stepLabel: '버스트 6/6',
      actionText: '버스트! 전력 연타!',
      badge: 'BURST',
      setIndex: 6,
      countdown: 2,
    });
    expect(getDrillSnapshot(tl, 175000)).toMatchObject({
      stepLabel: '회복 6/6',
      actionText: '가드 회복!',
      badge: 'RECOVER',
      setIndex: 6,
      countdown: null,
    });
    expect(getDrillSnapshot(tl, 178000)).toMatchObject({
      stepLabel: '회복 6/6',
      actionText: '가드 회복!',
      badge: 'RECOVER',
      setIndex: 6,
      countdown: 2,
    });
  });

  it('DrillEngine.poll 은 모든 이벤트를 시간순으로 한 번씩 돌려주고 중복이 없다', () => {
    const engine = new DrillEngine({ drillId: 'finish_burst', roundNumber: 1, roundSec: 180, level: 'advanced', coachId: 'jinwoo' });
    expect(engine.poll(0).map((e) => e.kind)).toEqual(['burst']);
    expect(engine.poll(0)).toHaveLength(0);
    expect(engine.poll(16999)).toHaveLength(0);
    expect(engine.poll(17000).map((e) => [e.kind, e.countdown])).toEqual([['countdown', 3]]);
    const collected: DrillEvent[] = [];
    for (let t = 0; t <= 180000; t += 100) collected.push(...engine.poll(t));
    expect(collected).toHaveLength(46); // 0ms 버스트 1건 + 17000ms 카운트다운 1건은 위에서 이미 소비
    expect(engine.isDone).toBe(true);
    expect(engine.poll(180000)).toHaveLength(0);
    expect(engine.cursorIndex).toBe(48);
  });

  it('설정 가능: 라운드 길이를 바꾸면 세트 수가 바뀐다 (90초→3세트, 60초→2세트, 210초→7세트)', () => {
    const s90 = buildDrillRoundTimeline({ drillId: 'finish_burst', roundNumber: 1, roundSec: 90, level: 'advanced', coachId: 'jinwoo' });
    expect(s90.setTotal).toBe(3);
    expect(s90.segments).toHaveLength(6);
    expect(s90.segments[s90.segments.length - 1].endMs).toBe(90000);

    const s60 = buildDrillRoundTimeline({ drillId: 'finish_burst', roundNumber: 1, roundSec: 60, level: 'advanced', coachId: 'jinwoo' });
    expect(s60.setTotal).toBe(2);
    expect(s60.events[s60.events.length - 1].atMs).toBe(59000);

    const s210 = buildDrillRoundTimeline({ drillId: 'finish_burst', roundNumber: 1, roundSec: 210, level: 'advanced', coachId: 'jinwoo' });
    expect(s210.setTotal).toBe(7);
    expect(s210.segments[s210.segments.length - 2]).toMatchObject({ kind: 'burst', startMs: 180000, endMs: 200000, label: '버스트 7/7' });
    expect(s210.segments[s210.segments.length - 1]).toMatchObject({ kind: 'recover', startMs: 200000, endMs: 210000, label: '회복 7/7' });
  });
});

describe('drills — 코치별 보이스·템포 연동', () => {
  it('estimateComboWindowMs 는 코치별 실측 음성 길이를 반영한다 (권도건 관장님 Charon vs 남유찬/차태오/류재하)', () => {
    const combo = { id: 'b-1-2', tokens: ['jab' as const, 'straight' as const], level: 'intermediate' as const };
    const profile = LEVEL_TEMPO_PROFILE.intermediate;
    for (const coach of ['gwanjang', 'sangmyung', 'wonhyung', 'jinwoo'] as const) {
      const voiceMs = getComboVoiceDurationMs('b-1-2', coach)!;
      const expected = Math.max(
        profile.minWindowMs,
        Math.round(voiceMs + profile.punchMs * 2 + profile.defaultGapSec * 1000),
      );
      expect(estimateComboWindowMs(combo, undefined, { level: 'intermediate', coachId: coach })).toBe(expected);
    }
    const gw = estimateComboWindowMs(combo, undefined, { level: 'intermediate', coachId: 'gwanjang' });
    const sm = estimateComboWindowMs(combo, undefined, { level: 'intermediate', coachId: 'sangmyung' });
    expect(gw).toBe(GW_B12 + profile.punchMs * 2 + 1200);
    // coachId 생략 시 기본(권도건 관장님) 값과 동일
    expect(estimateComboWindowMs(combo, undefined, { level: 'intermediate' })).toBe(gw);
    expect(sm).not.toBe(gw);
    expect(sm).toBe(getComboVoiceDurationMs('b-1-2', 'sangmyung')! + profile.punchMs * 2 + 1200);
  });

  it('드릴 큐 문구 13종이 모두 정의되어 있고 4개 드릴이 요구하는 핵심 큐를 포함한다', () => {
    expect(DRILL_CUE_KEYS).toHaveLength(13);
    expect(DRILL_CUE_TEXT).toMatchObject({
      jab: '잽!',
      slip: '슬립!',
      duck: '덕킹!',
      roll: '롤링!',
      guard_up: '가드 올려!',
      burst: '버스트! 전력 연타!',
      recover: '가드 회복!',
      next_stage: '다음 단계!',
      ladder_four: '원투훅 바디!',
    });
    for (const coach of ['gwanjang', 'sangmyung', 'wonhyung', 'jinwoo'] as const) {
      for (const cue of DRILL_CUE_KEYS) {
        expect(getDrillCueDurationMs(coach, cue), `${coach}/${cue}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('drills — 세션 기록 옵셔널 드릴 필드 (기존 스키마 호환)', () => {
  const startedAt = new Date('2026-12-28T10:00:00+09:00');
  const endedAt = new Date('2026-12-28T10:03:10+09:00');

  it('buildSession 은 drillId/drillName 을 옵셔널로 넣고, 일반 세션에는 필드를 만들지 않는다', () => {
    const drillSession = buildSession({
      startedAt,
      endedAt,
      routineName: '피니시 버스트',
      level: 'advanced',
      coachId: 'jinwoo',
      completedRounds: 1,
      totalPlannedRounds: 1,
      elapsedMs: 180000,
      punches: 120,
      drillId: 'finish_burst',
      drillName: '피니시 버스트',
    });
    expect(drillSession.drillId).toBe('finish_burst');
    expect(drillSession.drillName).toBe('피니시 버스트');
    expect(drillSession.completed).toBe(true);

    const normal = buildSession({
      startedAt,
      endedAt,
      routineName: '스탠다드 복싱',
      level: 'intermediate',
      coachId: 'sangmyung',
      completedRounds: 3,
      totalPlannedRounds: 3,
      elapsedMs: 180000,
      punches: 0,
    });
    expect('drillId' in normal).toBe(false);
    expect('drillName' in normal).toBe(false);
  });

  it('sanitizeSession / 저장소 왕복에서 유효한 drillId 만 보존되고 잘못된 값은 버린다', () => {
    const drillSession = buildSession({
      startedAt,
      endedAt,
      routineName: '콤보 사다리',
      level: 'intermediate',
      coachId: 'gwanjang',
      completedRounds: 1,
      totalPlannedRounds: 1,
      elapsedMs: 210000,
      punches: 0,
      drillId: 'combo_ladder',
      drillName: '콤보 사다리',
    });
    const clean = sanitizeSession({ ...drillSession, drillId: 'combo_ladder', drillName: '콤보 사다리' });
    expect(clean?.drillId).toBe('combo_ladder');
    expect(clean?.drillName).toBe('콤보 사다리');

    const invalid = sanitizeSession({ ...drillSession, drillId: 'not_a_drill', drillName: '이름' });
    expect(invalid).not.toBeNull();
    expect(invalid?.drillId).toBeUndefined();
    expect(invalid?.drillName).toBeUndefined();

    let data = createDefaultAppData();
    data = addSession(data, drillSession);
    const roundTrip = parseAppData(serializeAppData(data));
    expect(roundTrip.sessions[0].drillId).toBe('combo_ladder');
    expect(roundTrip.sessions[0].drillName).toBe('콤보 사다리');
    // 기존 세션(드릴 필드 없음)도 그대로 읽힌다
    const legacy = sanitizeSession({
      id: 'sess-legacy',
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      dateKey: '2026-12-28',
      routineName: '스탠다드 복싱',
      level: 'intermediate',
      coachId: 'gwanjang',
      rounds: 3,
      totalPlannedRounds: 3,
      durationSec: 180,
      calories: 100,
      punches: 0,
      completed: true,
    });
    expect(legacy?.drillId).toBeUndefined();
    expect(legacy?.routineName).toBe('스탠다드 복싱');
  });

  it('4개 드릴 모두 기본 설정으로 타임라인을 만들 수 있다', () => {
    for (const drill of DRILLS) {
      const tl = buildDrillRoundTimeline({
        drillId: drill.id,
        roundNumber: 1,
        roundSec: drill.defaultConfig.roundSec,
        level: drill.difficulty,
        coachId: drill.recommendedCoachId,
        recoveryGapSec: drill.defaultConfig.comboIntervalSec,
      });
      expect(tl.events.length, drill.id).toBeGreaterThan(0);
      expect(tl.events[0].atMs, drill.id).toBeGreaterThanOrEqual(0);
      expect(tl.drillName).toBe(drill.name);
    }
  });

  it('드릴 id 타입과 정규화: 잘못된 drillId 는 기본값으로 보정된다', () => {
    const bad: DrillId = 'jab_step';
    expect(bad).toBe('jab_step');
    const cfg = normalizeConfig({ mode: 'drill', drillId: 'nope' as unknown as DrillId, roundSec: 15 });
    expect(cfg.drillId).toBe('jab_step');
    expect(cfg.roundSec).toBe(15);
  });
});
