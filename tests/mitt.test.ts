import { describe, expect, it } from 'vitest';
import {
  assignHands,
  CALL_WINDOWS_MS,
  difficultyForCombo,
  generateCombo,
  gradeFromScore,
  MittScorer,
  mulberry32,
  scoreCombo,
  summarizeMittSession,
} from '../src/game/mitt';

describe('미트 콤보 생성기', () => {
  it('같은 시드의 RNG 는 같은 콤보를 만든다 (재현 가능)', () => {
    const a = mulberry32(2026);
    const b = mulberry32(2026);
    const seqA = Array.from({ length: 12 }, (_, i) => generateCombo(i + 1, a));
    const seqB = Array.from({ length: 12 }, (_, i) => generateCombo(i + 1, b));
    expect(seqA).toEqual(seqB);
  });

  it('콤보 번호에 따라 난이도가 1→4로 올라간다', () => {
    expect(difficultyForCombo(1)).toBe(1);
    expect(difficultyForCombo(3)).toBe(1);
    expect(difficultyForCombo(4)).toBe(2);
    expect(difficultyForCombo(7)).toBe(2);
    expect(difficultyForCombo(8)).toBe(3);
    expect(difficultyForCombo(12)).toBe(3);
    expect(difficultyForCombo(13)).toBe(4);
  });

  it('모든 콤보는 유효한 콜 구조와 난이도별 반응 제한 시간을 가진다', () => {
    const rng = mulberry32(7);
    for (let n = 1; n <= 40; n++) {
      const combo = generateCombo(n, rng);
      expect(combo.id).toBe(n);
      expect(combo.calls.length).toBeGreaterThanOrEqual(2);
      expect(combo.calls.length).toBeLessThanOrEqual(6);
      combo.calls.forEach((call, idx) => {
        expect(call.index).toBe(idx);
        expect(['jab', 'straight', 'hook', 'uppercut']).toContain(call.punch);
        expect(['L', 'R']).toContain(call.hand);
        expect(call.timeoutMs).toBe(CALL_WINDOWS_MS[combo.difficulty]);
      });
      // 라벨은 콜 순서와 일치
      expect(combo.label.split(' → ')).toHaveLength(combo.calls.length);
      // 난이도가 높아질수록 제한 시간이 짧다
      if (combo.difficulty > 1) {
        expect(CALL_WINDOWS_MS[combo.difficulty]).toBeLessThan(CALL_WINDOWS_MS[combo.difficulty - 1]);
      }
    }
  });

  it('손 배정: 잽=왼손, 스트레이트=오른손, 훅·어퍼컷은 번갈아', () => {
    expect(assignHands(['jab', 'straight', 'hook', 'uppercut'])).toEqual(['L', 'R', 'L', 'R']);
    expect(assignHands(['jab', 'jab', 'hook', 'hook'])).toEqual(['L', 'L', 'R', 'L']);
    expect(assignHands(['straight', 'uppercut'])).toEqual(['R', 'L']);
  });
});

describe('미트 채점기 (MittScorer)', () => {
  it('콜 순서대로 정확히 치면 만점에 가까운 결과와 높은 등급', () => {
    const combo = generateCombo(1, mulberry32(1));
    const scorer = new MittScorer();
    scorer.startCombo(combo, 1000);
    expect(scorer.getCurrentCall()?.index).toBe(0);

    let now = 1000;
    let lastJudgement;
    for (const call of combo.calls) {
      now += 300; // 반응 0.30초
      lastJudgement = scorer.submitPunch(call.punch, now);
      expect(lastJudgement.outcome).toBe('hit');
      expect(lastJudgement.reactionMs).toBe(300);
    }
    expect(lastJudgement?.comboFinished).toBe(true);
    expect(scorer.isDone).toBe(true);
    expect(scorer.getCurrentCall()).toBeNull();

    const result = scorer.finishCombo(now);
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.hits).toBe(combo.calls.length);
    expect(result.misses).toBe(0);
    expect(result.wrongPunches).toBe(0);
    expect(result.accuracy).toBe(1);
    expect(result.allHit).toBe(true);
    expect(result.avgReactionMs).toBe(300);
    expect(result.bestReactionMs).toBe(300);
    expect(result.consistencyMs).toBe(0);
    expect(result.score).toBeGreaterThanOrEqual(90);
    expect(['S', 'A']).toContain(result.grade);
    expect(result.feedback.length).toBeGreaterThan(0);
  });

  it('느린 반응은 점수가 낮아지고, 제한 시간을 넘기면 miss 처리된다', () => {
    const combo = generateCombo(1, mulberry32(1));
    const scorer = new MittScorer();
    scorer.startCombo(combo, 1000);
    // 첫 콜을 제한 시간 + grace 이후까지 방치
    const timeout = combo.calls[0].timeoutMs;
    const judge = scorer.tick(1000 + timeout + scorer.graceMs + 1);
    expect(judge).not.toBeNull();
    expect(judge?.outcome).toBe('miss');
    expect(judge?.callIndex).toBe(0);
    expect(judge?.message).toContain('놓침');
    expect(scorer.getCallResults()[0].status).toBe('miss');
    expect(scorer.getCurrentCall()?.index).toBe(1);

    // 남은 콜은 아주 느리게(제한 시간 직전) 성공
    let now = 1000 + timeout + scorer.graceMs + 1;
    for (let i = 1; i < combo.calls.length; i++) {
      now += combo.calls[i].timeoutMs - 10;
      const res = scorer.submitPunch(combo.calls[i].punch, now);
      expect(res.outcome).toBe('hit');
    }
    const result = scorer.finishCombo(now);
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.misses).toBe(1);
    expect(result.hits).toBe(combo.calls.length - 1);
    expect(result.allHit).toBe(false);
    expect(result.accuracy).toBeCloseTo((combo.calls.length - 1) / combo.calls.length, 5);
    expect(result.score).toBeLessThan(90);
  });

  it('틀린 펀치는 wrong 으로 기록되고 콜은 그대로 남는다', () => {
    const combo = generateCombo(1, mulberry32(5));
    const scorer = new MittScorer();
    scorer.startCombo(combo, 0);
    const expected = combo.calls[0].punch;
    const wrong = expected === 'hook' ? 'jab' : 'hook';
    const j = scorer.submitPunch(wrong, 200);
    expect(j.outcome).toBe('wrong');
    expect(j.expected).toBe(expected);
    expect(j.comboFinished).toBe(false);
    expect(scorer.getWrongPunches()).toBe(1);
    expect(scorer.getCurrentCall()?.index).toBe(0);
    // 이어서 올바른 펀치
    const j2 = scorer.submitPunch(expected, 400);
    expect(j2.outcome).toBe('hit');
    expect(j2.reactionMs).toBe(400);
    expect(scorer.getCurrentCall()?.index).toBe(1);
  });

  it('제한 시간 + grace 경계에서는 늦게 친 것도 인정한다', () => {
    const combo = generateCombo(1, mulberry32(1));
    const timeout = combo.calls[0].timeoutMs;
    const scorer = new MittScorer();
    scorer.startCombo(combo, 0);
    const atDeadline = scorer.submitPunch(combo.calls[0].punch, timeout + scorer.graceMs);
    expect(atDeadline.outcome).toBe('hit');
    expect(atDeadline.reactionMs).toBe(timeout + scorer.graceMs);

    const scorer2 = new MittScorer();
    scorer2.startCombo(combo, 0);
    const pastDeadline = scorer2.submitPunch(combo.calls[0].punch, timeout + scorer2.graceMs + 1);
    // 첫 콜은 miss 로 마감되고, 같은 펀치가 다음 콜과 같으면 다음 콜 hit 로 판정될 수 있다
    expect(scorer2.getCallResults()[0].status).toBe('miss');
    expect(pastDeadline.message).toContain('놓침');
  });

  it('콤보가 끝나지 않은 상태에서 finishCombo 하면 남은 콜은 miss 로 마감된다', () => {
    const combo = generateCombo(2, mulberry32(2));
    const scorer = new MittScorer();
    scorer.startCombo(combo, 0);
    scorer.submitPunch(combo.calls[0].punch, 250);
    const result = scorer.finishCombo(250);
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.hits).toBe(1);
    expect(result.misses).toBe(combo.calls.length - 1);
    expect(result.calls.every((c) => c.status !== 'pending')).toBe(true);
  });

  it('진행 중인 콤보가 없으면 ignored 를 돌려준다', () => {
    const scorer = new MittScorer();
    const j = scorer.submitPunch('jab', 100);
    expect(j.outcome).toBe('ignored');
    expect(scorer.finishCombo()).toBeNull();
    expect(scorer.timeLeftMs(100)).toBeNull();
  });

  it('timeLeftMs 는 남은 시간을 줄여서 돌려준다', () => {
    const combo = generateCombo(1, mulberry32(1));
    const scorer = new MittScorer();
    scorer.startCombo(combo, 1000);
    const total = combo.calls[0].timeoutMs + scorer.graceMs;
    expect(scorer.timeLeftMs(1000)).toBe(total);
    expect(scorer.timeLeftMs(1000 + 500)).toBe(total - 500);
    expect(scorer.timeLeftMs(1000 + total + 99)).toBe(0);
  });

  it('오펀치가 많으면 점수에서 감점된다', () => {
    const combo = generateCombo(1, mulberry32(1));
    const goodCalls = combo.calls.map((call) => ({
      call,
      status: 'hit' as const,
      reactionMs: 300,
      shownAtMs: 0,
      judgedAtMs: 300,
    }));
    const noWrong = scoreCombo(combo, goodCalls, 0);
    const withWrong = scoreCombo(combo, goodCalls, 3);
    expect(withWrong.score).toBeLessThan(noWrong.score);
    expect(noWrong.wrongPunches).toBe(0);
    expect(withWrong.wrongPunches).toBe(3);
    expect(withWrong.feedback.some((f) => f.includes('다른 펀치 3회'))).toBe(true);
  });

  it('등급 경계값', () => {
    expect(gradeFromScore(95)).toBe('S');
    expect(gradeFromScore(90)).toBe('S');
    expect(gradeFromScore(89)).toBe('A');
    expect(gradeFromScore(80)).toBe('A');
    expect(gradeFromScore(68)).toBe('B');
    expect(gradeFromScore(52)).toBe('C');
    expect(gradeFromScore(51)).toBe('D');
  });
});

describe('세션 합산 (summarizeMittSession)', () => {
  function playCombo(comboNumber: number, reaction: number) {
    const combo = generateCombo(comboNumber, mulberry32(comboNumber));
    const scorer = new MittScorer();
    scorer.startCombo(combo, 0);
    let now = 0;
    for (const call of combo.calls) {
      now += reaction;
      scorer.submitPunch(call.punch, now);
    }
    return scorer.finishCombo(now)!;
  }

  it('콤보 결과를 합산해 정확도·평균 반응·평균 점수·등급을 계산한다', () => {
    const r1 = playCombo(1, 300);
    const r2 = playCombo(2, 500);
    const r3 = playCombo(3, 600);
    const summary = summarizeMittSession([r1, r2, r3]);
    expect(summary.combos).toBe(3);
    expect(summary.totalCalls).toBe(r1.totalCalls + r2.totalCalls + r3.totalCalls);
    expect(summary.hits).toBe(summary.totalCalls);
    expect(summary.misses).toBe(0);
    expect(summary.accuracy).toBe(1);
    expect(summary.avgReactionMs).toBeCloseTo((300 + 500 + 600) / 3, 5);
    expect(summary.bestReactionMs).toBe(300);
    expect(summary.avgScore).toBe(Math.round((r1.score + r2.score + r3.score) / 3));
    expect(summary.totalScore).toBe(r1.score + r2.score + r3.score);
    expect(['S', 'A', 'B', 'C', 'D']).toContain(summary.grade);
    expect(summary.avgScore).toBeGreaterThanOrEqual(summary.grade === 'S' ? 90 : 0);
  });

  it('빈 세션은 안전하게 0을 돌려준다', () => {
    const empty = summarizeMittSession([]);
    expect(empty.combos).toBe(0);
    expect(empty.accuracy).toBe(0);
    expect(empty.avgReactionMs).toBeNull();
    expect(empty.grade).toBe('D');
  });
});
