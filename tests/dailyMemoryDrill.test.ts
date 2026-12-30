import { describe, expect, it } from 'vitest';
import {
  DAILY_MEMORY_BASE_DRILL_ID,
  DAILY_MEMORY_DIFFICULTIES,
  DAILY_MEMORY_DIFFICULTY_SPECS,
  DAILY_MEMORY_DRILL_NAME,
  MEMORY_DRILLS,
  MemoryDrillEngine,
  buildMemoryPreviewSchedule,
  buildMemoryRoundTimeline,
  checkDailyMemorySequence,
  generateDailyMemoryDrill,
  getMemoryDrill,
  getMemoryStepVoiceDurationMs,
  isValidDailyDateKey,
  memorySequenceText,
  toKstDateKey,
  type DailyMemoryDifficulty,
  type MemoryDrillStep,
} from '../src/core/memoryDrills';
import { isProDrillId, resolveDrillAccess, type EntitlementContext } from '../src/core/entitlement';
import { LEVEL_TEMPO_PROFILE } from '../src/core/comboCallout';
import { getComboVoiceDurationMs, getDrillCueDurationMs, getMemoryCueDurationMs } from '../src/audio/voiceDurations';

const LOCAL_MODE: EntitlementContext = { cloudConfigured: false, signedIn: false, tier: 'free' };
const TRIAL: EntitlementContext = { cloudConfigured: true, signedIn: false, tier: 'free' };
const FREE_SIGNED_IN: EntitlementContext = { cloudConfigured: true, signedIn: true, tier: 'free' };
const MEMBER: EntitlementContext = { cloudConfigured: true, signedIn: true, tier: 'member_receipt' };
const PRO: EntitlementContext = { cloudConfigured: true, signedIn: true, tier: 'pro_lifetime' };

const TODAY = '2026-12-30';

function labelsOf(sequence: MemoryDrillStep[]): string[] {
  return sequence.map((s) => s.label);
}

function dateKeyOfOffset(startKey: string, offsetDays: number): string {
  const [y, m, d] = startKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

describe('오늘의 암기 드릴 — 결정론적 날짜 시드 생성기', () => {
  it('같은 날짜·난이도·리롤이면 언제나 같은 시퀀스, 날짜가 다르면 다른 시퀀스', () => {
    const a = generateDailyMemoryDrill(TODAY, 'normal', 0);
    const b = generateDailyMemoryDrill(TODAY, 'normal', 0);
    expect(labelsOf(a.sequence)).toEqual(labelsOf(b.sequence));
    expect(a.seed).toBe(b.seed);
    expect(a.sequence.map((s) => s.cue)).toEqual(b.sequence.map((s) => s.cue));

    // 이웃한 날짜끼리도 시퀀스가 달라진다
    const texts = new Set<string>();
    for (let i = 0; i < 30; i += 1) {
      texts.add(memorySequenceText(generateDailyMemoryDrill(dateKeyOfOffset(TODAY, i), 'normal', 0).sequence));
    }
    expect(texts.size).toBe(30);

    // 같은 날짜라도 난이도가 다르면 길이(6·7·8수)가 다르다
    expect(generateDailyMemoryDrill(TODAY, 'easy', 0).sequence).toHaveLength(6);
    expect(generateDailyMemoryDrill(TODAY, 'normal', 0).sequence).toHaveLength(7);
    expect(generateDailyMemoryDrill(TODAY, 'hard', 0).sequence).toHaveLength(8);
  });

  it('난이도 칩 라벨은 입문 6수 · 중급 7수 · 고급 8수이고, 브리핑용 정의를 함께 돌려준다', () => {
    expect(DAILY_MEMORY_DIFFICULTIES).toEqual(['easy', 'normal', 'hard']);
    expect(DAILY_MEMORY_DIFFICULTIES.map((d) => DAILY_MEMORY_DIFFICULTY_SPECS[d].chipLabel)).toEqual([
      '입문 6수',
      '중급 7수',
      '고급 8수',
    ]);
    const expected: [DailyMemoryDifficulty, number, string, string][] = [
      ['easy', 6, '입문', 'beginner'],
      ['normal', 7, '중급', 'intermediate'],
      ['hard', 8, '고급', 'advanced'],
    ];
    for (const [difficulty, length, label, level] of expected) {
      const daily = generateDailyMemoryDrill(TODAY, difficulty, 0);
      expect(daily.difficulty).toBe(difficulty);
      expect(daily.difficultyLabel).toBe(label);
      expect(daily.chipLabel).toBe(`${label} ${length}수`);
      expect(daily.length).toBe(length);
      expect(daily.dateKey).toBe(TODAY);
      expect(daily.rerollIndex).toBe(0);
      expect(daily.sequence).toHaveLength(length);

      // 브리핑 모달 · 타이머 엔진에 그대로 넘기는 정의
      expect(daily.drill.name).toBe(DAILY_MEMORY_DRILL_NAME);
      expect(daily.drill.id).toBe(DAILY_MEMORY_BASE_DRILL_ID);
      expect(daily.drill.id).toBe('memory_basic');
      expect(daily.drill.difficulty).toBe(level);
      expect(daily.drill.difficultyLabel).toBe(label);
      expect(daily.drill.sequence).toBe(daily.sequence);
      expect(daily.drill.defaultConfig.mode).toBe('drill');
      expect(daily.drill.defaultConfig.drillId).toBe('memory_basic');
      expect(daily.drill.defaultConfig.rounds).toBe(3);
      expect(daily.drill.defaultConfig.roundSec).toBe(120);
      expect(daily.drill.defaultConfig.memoryRoundKinds).toEqual(['guide', 'signal', 'signal']);
      expect(daily.drill.defaultConfig.comboIntervalSec).toBe(LEVEL_TEMPO_PROFILE[level as 'beginner'].defaultGapSec);
      expect(daily.drill.subtitle).toContain(TODAY);
      expect(daily.drill.subtitle).toContain(`${label} ${length}수`);
    }
  });

  it('기존 고정 암기 드릴 4종 시퀀스는 생성기를 돌려도 그대로다', () => {
    for (const difficulty of DAILY_MEMORY_DIFFICULTIES) {
      generateDailyMemoryDrill(TODAY, difficulty, 1);
    }
    expect(MEMORY_DRILLS.map((d) => labelsOf(d.sequence))).toEqual([
      ['잽', '투', '슬립', '투', '훅', '가드'],
      ['슬립', '투', '훅', '롤링', '바디 훅', '투'],
      ['잽', '잽', '투', '훅', '덕킹', '투', '훅'],
      ['원투', '바디 훅', '훅', '위빙', '투', '훅', '스텝백', '가드'],
    ]);
    expect(getMemoryDrill('memory_basic')?.sequence.map((s) => s.label)).toEqual([
      '잽',
      '투',
      '슬립',
      '투',
      '훅',
      '가드',
    ]);
  });

  it("'새 시퀀스 뽑기' 리롤 — 같은 날에도 리롤 횟수마다 다른 시퀀스를 뽑는다", () => {
    const texts = new Set<string>();
    for (let reroll = 0; reroll < 6; reroll += 1) {
      const daily = generateDailyMemoryDrill(TODAY, 'normal', reroll);
      expect(daily.rerollIndex).toBe(reroll);
      expect(checkDailyMemorySequence(daily.sequence).ok).toBe(true);
      texts.add(memorySequenceText(daily.sequence));
    }
    expect(texts.size).toBe(6);

    // 난이도를 바꿔도 리롤이 먹는다 (hard 0 vs 1)
    const hard0 = memorySequenceText(generateDailyMemoryDrill(TODAY, 'hard', 0).sequence);
    const hard1 = memorySequenceText(generateDailyMemoryDrill(TODAY, 'hard', 1).sequence);
    expect(hard0).not.toBe(hard1);
  });

  it('날짜 키·리롤·난이도 방어 — KST 날짜 키 경계와 잘못된 입력', () => {
    // KST(UTC+9): 2026-12-29T15:00Z = 2026-12-30 00:00 KST
    expect(toKstDateKey(new Date('2026-12-29T15:00:00Z'))).toBe('2026-12-30');
    expect(toKstDateKey(new Date('2026-12-30T14:59:59Z'))).toBe('2026-12-30');
    expect(toKstDateKey(new Date('2026-12-30T15:00:00Z'))).toBe('2026-12-31');

    expect(isValidDailyDateKey('2026-12-30')).toBe(true);
    expect(isValidDailyDateKey('2026-02-30')).toBe(false);
    expect(isValidDailyDateKey('20261230')).toBe(false);

    expect(() => generateDailyMemoryDrill('2026-13-01')).toThrow();
    expect(() => generateDailyMemoryDrill('nope')).toThrow();

    // 모르는 난이도는 normal 로, 음수 리롤은 0 으로 보정한다
    expect(generateDailyMemoryDrill(TODAY, 'nope' as DailyMemoryDifficulty, 0).difficulty).toBe('normal');
    const normalized = generateDailyMemoryDrill(TODAY, 'normal', -3);
    expect(normalized.rerollIndex).toBe(0);
    expect(labelsOf(normalized.sequence)).toEqual(labelsOf(generateDailyMemoryDrill(TODAY, 'normal', 0).sequence));
  });
});

describe('오늘의 암기 드릴 — 복싱 현실성 규칙', () => {
  it('1년치(365일) × 난이도 3종 × 리롤 2회 모두 규칙을 지킨다 — 방어 2~3회 · 연속 제한 · 마무리 · 스트레이트 미노출', () => {
    const allowedFinishers = new Set(['투', '훅', '바디 훅', '원투', '가드', '스텝백']);
    for (let day = 0; day < 365; day += 1) {
      const dateKey = dateKeyOfOffset('2026-01-01', day);
      for (const difficulty of DAILY_MEMORY_DIFFICULTIES) {
        for (let reroll = 0; reroll < 2; reroll += 1) {
          const daily = generateDailyMemoryDrill(dateKey, difficulty, reroll);
          const tag = `${dateKey}/${difficulty}/${reroll} ${memorySequenceText(daily.sequence)}`;
          const check = checkDailyMemorySequence(daily.sequence);
          expect(check.ok, `${tag} → ${check.errors.join('; ')}`).toBe(true);
          expect(daily.sequence).toHaveLength(DAILY_MEMORY_DIFFICULTY_SPECS[difficulty].length);

          // 공격(잽·투·훅·바디 훅·원투)과 방어/스텝(슬립·덕킹·롤링·위빙·스텝백·가드) 균형: 방어 2~3회
          const labels = labelsOf(daily.sequence);
          const defenseCount = daily.sequence.filter((s) => s.kind !== 'punch').length;
          expect(defenseCount, tag).toBeGreaterThanOrEqual(2);
          expect(defenseCount, tag).toBeLessThanOrEqual(3);

          // 같은 동작 연속 금지 (잽만 2회 연속 허용 · 3연속 금지)
          for (let i = 1; i < labels.length; i += 1) {
            if (labels[i] === labels[i - 1]) expect(labels[i], tag).toBe('잽');
          }
          for (let i = 2; i < labels.length; i += 1) {
            expect(labels.slice(i - 2, i + 1).join('/'), tag).not.toBe('잽/잽/잽');
          }

          // 마지막은 마무리 공격 또는 가드·스텝백
          expect(allowedFinishers.has(labels[labels.length - 1]), tag).toBe(true);

          // '스트레이트' 표기 금지 — 라벨·문장 모두 '투'만
          for (const step of daily.sequence) {
            expect(step.label, tag).not.toContain('스트레이트');
            expect(step.label, tag).not.toContain('straight');
          }
          expect(memorySequenceText(daily.sequence), tag).not.toContain('스트레이트');
        }
      }
    }
  });

  it('오늘(2026-12-30) 생성 시퀀스는 공격·방어가 섞이고 방어 동작이 2~3개 들어 있다', () => {
    for (const difficulty of DAILY_MEMORY_DIFFICULTIES) {
      for (let reroll = 0; reroll < 3; reroll += 1) {
        const daily = generateDailyMemoryDrill(TODAY, difficulty, reroll);
        const attacks = daily.sequence.filter((s) => s.kind === 'punch').length;
        const defenses = daily.sequence.length - attacks;
        expect(attacks, `${difficulty}/${reroll}`).toBeGreaterThanOrEqual(3);
        expect(defenses, `${difficulty}/${reroll}`).toBeGreaterThanOrEqual(2);
        expect(defenses, `${difficulty}/${reroll}`).toBeLessThanOrEqual(3);
      }
    }
  });

  it('생성된 모든 동작은 기존 보이스 팩 cue 를 재사용한다 — 4인 코치 모두 음성 길이 > 0 (새 오디오 없음)', () => {
    const seen = new Map<string, MemoryDrillStep>();
    for (let day = 0; day < 60; day += 1) {
      const dateKey = dateKeyOfOffset(TODAY, day);
      for (const difficulty of DAILY_MEMORY_DIFFICULTIES) {
        for (let reroll = 0; reroll < 3; reroll += 1) {
          for (const step of generateDailyMemoryDrill(dateKey, difficulty, reroll).sequence) {
            seen.set(step.label, step);
          }
        }
      }
    }
    // 11종 동작이 모두 등장하고, 전부 기존 STEP_LIBRARY 의 cue(드릴 13 · 콤보 · memory 3)를 그대로 쓴다
    expect(seen.size).toBe(11);
    const coaches = ['gwanjang', 'sangmyung', 'wonhyung', 'jinwoo'] as const;
    for (const step of seen.values()) {
      if (step.cue.kind === 'drill') expect(getDrillCueDurationMs('gwanjang', step.cue.id)).toBeDefined();
      else if (step.cue.kind === 'combo') expect(getComboVoiceDurationMs(step.cue.id, 'gwanjang')).toBeDefined();
      else expect(getMemoryCueDurationMs('gwanjang', step.cue.id)).toBeDefined();
      for (const coach of coaches) {
        expect(getMemoryStepVoiceDurationMs(step, coach), `${coach}/${step.label}`).toBeGreaterThan(0);
      }
    }
  });

  it('checkDailyMemorySequence 는 규칙 위반을 잡아낸다', () => {
    const basic = getMemoryDrill('memory_basic')!.sequence; // 잽 투 슬립 투 훅 가드
    const finish = getMemoryDrill('memory_finish8')!.sequence; // 원투 바디 훅 훅 위빙 투 훅 스텝백 가드
    const [jab, straight, slip, , hook, guard] = basic;
    const oneTwo = finish[0];
    const bodyHook = finish[1];
    const duck = getMemoryDrill('memory_combo7')!.sequence[4];
    const stepBack = finish[6];

    // 정상: 잽 → 잽 → 투 → 슬립 → 훅 → 원투 (방어 1? → 슬립+? 하나 더) — 아래 정상 예시
    const good: MemoryDrillStep[] = [jab, jab, straight, slip, hook, guard];
    expect(checkDailyMemorySequence(good).ok).toBe(true);

    // 잽 3연속
    expect(checkDailyMemorySequence([jab, jab, jab, slip, hook, guard]).ok).toBe(false);

    // 같은 동작 연속 (훅 → 훅)
    const sameTwice = checkDailyMemorySequence([jab, hook, hook, slip, straight, guard]);
    expect(sameTwice.ok).toBe(false);
    expect(sameTwice.errors.some((e) => e.includes('같은 동작'))).toBe(true);

    // 방어가 1회뿐
    const tooFewDefense = checkDailyMemorySequence([jab, straight, slip, hook, oneTwo, bodyHook]);
    expect(tooFewDefense.ok).toBe(false);
    expect(tooFewDefense.errors.some((e) => e.includes('방어/스텝'))).toBe(true);

    // 마무리가 슬립(방어)으로 끝남
    const badEnding = checkDailyMemorySequence([jab, straight, slip, hook, guard, slip]);
    expect(badEnding.ok).toBe(false);
    expect(badEnding.errors.some((e) => e.includes('마지막 동작'))).toBe(true);

    // '스트레이트' 표기
    const straightWord: MemoryDrillStep = { ...straight, label: '스트레이트' };
    const badWord = checkDailyMemorySequence([jab, straightWord, slip, hook, oneTwo, guard]);
    expect(badWord.ok).toBe(false);
    expect(badWord.errors.some((e) => e.includes('스트레이트'))).toBe(true);

    // 가드가 중간에 옴
    const guardMid = checkDailyMemorySequence([guard, jab, slip, hook, straight, guard]);
    expect(guardMid.ok).toBe(false);
    expect(guardMid.errors.some((e) => e.includes('마지막 동작으로만'))).toBe(true);

    // 방어 연달아 (덕킹 → 슬립)
    const backToBackDefense = checkDailyMemorySequence([jab, duck, slip, hook, straight, guard]);
    expect(backToBackDefense.ok).toBe(false);
    expect(backToBackDefense.errors.some((e) => e.includes('연달아'))).toBe(true);

    // 원투 바로 뒤에 투
    const oneTwoThenStraight = checkDailyMemorySequence([jab, oneTwo, straight, slip, hook, guard]);
    expect(oneTwoThenStraight.ok).toBe(false);
    expect(oneTwoThenStraight.errors.some((e) => e.includes('원투 뒤에'))).toBe(true);

    // 스텝백은 마무리 전용 — 중간 스텝백 위반도 잡힌다
    const stepBackMid = checkDailyMemorySequence([jab, stepBack, slip, hook, straight, guard]);
    expect(stepBackMid.ok).toBe(false);
  });
});

describe('오늘의 암기 드릴 — 기존 브리핑·타임라인·엔진 재사용', () => {
  const daily = generateDailyMemoryDrill(TODAY, 'normal', 0);

  it('1R 가이드 타임라인은 오늘의 시퀀스를 순서대로 부르고, 고정 시퀀스는 덮어쓰지 않는다', () => {
    const tl = buildMemoryRoundTimeline({
      drillId: daily.drill.id,
      sequence: daily.sequence,
      roundNumber: 1,
      roundSec: 120,
      level: daily.drill.difficulty,
      coachId: 'gwanjang',
      guideGapSec: 1.2,
    });
    expect(tl.roundKind).toBe('guide');
    expect(tl.roundTitle).toBe('1R · 익히기 · 가이드');
    expect(tl.steps).toBe(daily.sequence);
    expect(labelsOf(tl.steps)).toEqual(labelsOf(daily.sequence));

    const guides = tl.events.filter((e) => e.kind === 'guide');
    expect(guides.length).toBeGreaterThanOrEqual(daily.sequence.length);
    expect(guides.slice(0, daily.sequence.length).map((e) => e.text)).toEqual(labelsOf(daily.sequence));
    expect(guides.slice(0, daily.sequence.length).map((e) => e.stepIndex)).toEqual(
      daily.sequence.map((_, i) => i),
    );
    expect(guides[0].stepTotal).toBe(daily.sequence.length);
    for (const ev of guides) expect(ev.voice).not.toBeNull();

    // sequence 오버라이드가 없으면 기존처럼 고정 memory_basic 시퀀스를 쓴다
    const fixed = buildMemoryRoundTimeline({
      drillId: 'memory_basic',
      roundNumber: 1,
      roundSec: 120,
      level: 'beginner',
      coachId: 'gwanjang',
      guideGapSec: 2.0,
    });
    expect(labelsOf(fixed.steps)).toEqual(['잽', '투', '슬립', '투', '훅', '가드']);
  });

  it('2R·3R 신호만 타임라인은 오늘의 시퀀스에서도 동작 자막·음성을 노출하지 않는다', () => {
    const labels = labelsOf(daily.sequence);
    for (const roundNumber of [2, 3]) {
      const tl = buildMemoryRoundTimeline({
        drillId: daily.drill.id,
        sequence: daily.sequence,
        roundNumber,
        roundSec: 120,
        level: daily.drill.difficulty,
        coachId: 'gwanjang',
      });
      expect(tl.roundKind).toBe('signal');
      expect(tl.steps).toBe(daily.sequence);
      expect(tl.signalTotal).toBeGreaterThan(0);
      const signals = tl.events.filter((e) => e.kind === 'signal');
      expect(signals).toHaveLength(tl.signalTotal);
      for (const ev of signals) {
        expect(ev.voice).toBeNull();
        expect(ev.stepIndex).toBeNull();
        expect(ev.text).toBe('신호!');
        for (const label of labels) {
          expect(ev.text).not.toContain(label);
          expect(ev.detail).not.toContain(label);
        }
      }
      expect(tl.events.find((e) => e.kind === 'final')?.stepTotal).toBe(daily.sequence.length);
    }
  });

  it('MemoryDrillEngine 도 오늘의 시퀀스로 동작하고 스냅샷 첫 동작이 시퀀스 1번과 같다', () => {
    const engine = new MemoryDrillEngine({
      drillId: daily.drill.id,
      sequence: daily.sequence,
      roundNumber: 1,
      roundSec: 120,
      level: daily.drill.difficulty,
      coachId: 'sangmyung',
      guideGapSec: 1.2,
    });
    const due = engine.poll(2000);
    expect(due.length).toBeGreaterThan(0);
    expect(due[0].kind).toBe('guide');
    expect(due[0].text).toBe(daily.sequence[0].label);
    const snap = engine.snapshot(due[0].atMs + 10);
    expect(snap.actionText).toBe(daily.sequence[0].label);
    expect(snap.detail).toBe(daily.sequence[0].tip);
    expect(snap.stepTotal).toBe(daily.sequence.length);
  });

  it('미리 듣기 순서표는 오늘의 시퀀스 순서·라벨을 그대로 쓴다', () => {
    const schedule = buildMemoryPreviewSchedule(daily.sequence, 'sangmyung');
    expect(schedule).toHaveLength(daily.sequence.length);
    expect(schedule.map((c) => c.label)).toEqual(labelsOf(daily.sequence));
    for (let i = 0; i < schedule.length; i += 1) {
      expect(schedule[i].durationMs).toBe(getMemoryStepVoiceDurationMs(daily.sequence[i], 'sangmyung'));
    }
  });
});

describe('오늘의 암기 드릴 — 기존 잠금 정책(PR #17)과 일관 유지', () => {
  it('오늘의 드릴은 고정 암기 드릴(memory_basic)과 정확히 같은 접근 등급을 쓴다', () => {
    const daily = generateDailyMemoryDrill(TODAY, 'normal', 0);
    expect(daily.drill.id).toBe('memory_basic');
    expect(isProDrillId(daily.drill.id)).toBe(true);
    const contexts: EntitlementContext[] = [LOCAL_MODE, TRIAL, FREE_SIGNED_IN, MEMBER, PRO];
    for (const ctx of contexts) {
      expect(resolveDrillAccess(daily.drill.id, ctx)).toBe(resolveDrillAccess('memory_basic', ctx));
    }
    // 클라우드 미설정(로컬)은 open · 비로그인은 로그인 유도 · 무료 로그인은 Pro · 회원/평생은 open
    expect(resolveDrillAccess(daily.drill.id, LOCAL_MODE)).toBe('open');
    expect(resolveDrillAccess(daily.drill.id, TRIAL)).toBe('login_required');
    expect(resolveDrillAccess(daily.drill.id, FREE_SIGNED_IN)).toBe('pro_required');
    expect(resolveDrillAccess(daily.drill.id, MEMBER)).toBe('open');
    expect(resolveDrillAccess(daily.drill.id, PRO)).toBe('open');
  });

  it('고정 memory_basic 을 포함한 기존 암기 드릴 4종 잠금 정책은 바뀌지 않았다', () => {
    for (const drill of MEMORY_DRILLS) {
      expect(resolveDrillAccess(drill.id, TRIAL)).toBe('login_required');
      expect(resolveDrillAccess(drill.id, FREE_SIGNED_IN)).toBe('pro_required');
      expect(resolveDrillAccess(drill.id, MEMBER)).toBe('open');
      expect(resolveDrillAccess(drill.id, PRO)).toBe('open');
      expect(resolveDrillAccess(drill.id, LOCAL_MODE)).toBe('open');
    }
  });
});
