/**
 * 미트 트레이닝 콤보 생성기 · 채점기.
 *
 * 코치 콜(예: "잽 → 스트레이트 → 훅!")을 순서대로 소화하고,
 * 정확도·반응속도·리듬 일관성·콤보 완주를 합산해 점수와 등급을 낸다.
 */

import { HAND_LABELS, PUNCH_LABELS, type HandSide, type PunchType } from '../types';

export type Rng = () => number;

/** 재현 가능한 시드 RNG (테스트·연습 모드용) */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MittCall {
  index: number;
  punch: PunchType;
  hand: HandSide;
  /** 콜이 표시된 뒤 이 시간 안에 쳐야 한다 (ms) */
  timeoutMs: number;
}

export interface MittCombo {
  id: number;
  difficulty: number;
  calls: MittCall[];
  label: string;
}

/** 난이도별 콤보 템플릿 (복싱 기본 콤보: 1=잽, 2=스트레이트, 3=훅, 4=어퍼컷) */
const TEMPLATES: Record<number, PunchType[][]> = {
  1: [
    ['jab', 'straight'],
    ['jab', 'jab'],
    ['jab', 'jab', 'straight'],
    ['jab', 'straight', 'jab'],
    ['straight', 'jab'],
  ],
  2: [
    ['jab', 'straight', 'hook'],
    ['jab', 'hook', 'straight'],
    ['jab', 'jab', 'hook'],
    ['jab', 'straight', 'hook', 'straight'],
    ['jab', 'hook', 'hook'],
    ['jab', 'straight', 'straight'],
  ],
  3: [
    ['jab', 'straight', 'hook', 'uppercut'],
    ['jab', 'hook', 'straight', 'uppercut'],
    ['jab', 'jab', 'straight', 'hook'],
    ['jab', 'straight', 'hook', 'hook', 'uppercut'],
    ['jab', 'hook', 'uppercut', 'hook'],
    ['straight', 'hook', 'uppercut'],
  ],
  4: [
    ['jab', 'jab', 'straight', 'hook', 'uppercut'],
    ['jab', 'straight', 'hook', 'uppercut', 'hook'],
    ['jab', 'hook', 'uppercut', 'straight', 'hook'],
    ['jab', 'straight', 'straight', 'hook', 'uppercut'],
    ['jab', 'hook', 'straight', 'hook', 'uppercut'],
    ['jab', 'jab', 'straight', 'hook', 'hook', 'uppercut'],
  ],
};

/** 난이도별 콜 반응 제한 시간(ms) */
export const CALL_WINDOWS_MS: Record<number, number> = { 1: 1250, 2: 1080, 3: 940, 4: 820 };

/** 콤보 번호가 올라갈수록 난이도 1→4 */
export function difficultyForCombo(comboNumber: number): number {
  if (comboNumber <= 3) return 1;
  if (comboNumber <= 7) return 2;
  if (comboNumber <= 12) return 3;
  return 4;
}

/** 잽=왼손, 스트레이트=오른손, 훅·어퍼컷은 직전 손의 반대로 번갈아 배정 */
export function assignHands(punches: PunchType[]): HandSide[] {
  let last: HandSide = 'R';
  return punches.map((p) => {
    if (p === 'jab') {
      last = 'L';
    } else if (p === 'straight') {
      last = 'R';
    } else {
      last = last === 'L' ? 'R' : 'L';
    }
    return last;
  });
}

export function comboLabel(punches: PunchType[]): string {
  return punches.map((p) => PUNCH_LABELS[p]).join(' → ');
}

/** 미트 콤보 하나를 생성한다 (난이도는 comboNumber 로 결정, rng 로 템플릿 선택). */
export function generateCombo(comboNumber: number, rng: Rng = Math.random): MittCombo {
  const difficulty = difficultyForCombo(comboNumber);
  const pool = TEMPLATES[difficulty];
  const idx = Math.floor(rng() * pool.length) % pool.length;
  const punches = pool[idx];
  const hands = assignHands(punches);
  const timeoutMs = CALL_WINDOWS_MS[difficulty];
  const calls: MittCall[] = punches.map((punch, index) => ({
    index,
    punch,
    hand: hands[index],
    timeoutMs,
  }));
  return {
    id: comboNumber,
    difficulty,
    calls,
    label: comboLabel(punches),
  };
}

// ---------------------------------------------------------------------------
// 채점
// ---------------------------------------------------------------------------

export type CallStatus = 'pending' | 'hit' | 'miss';

export interface MittCallResult {
  call: MittCall;
  status: CallStatus;
  reactionMs: number | null;
  shownAtMs: number;
  judgedAtMs: number | null;
}

export type MittPunchOutcome = 'hit' | 'wrong' | 'miss' | 'ignored';

export interface MittPunchJudgement {
  outcome: MittPunchOutcome;
  callIndex: number | null;
  expected: PunchType | null;
  /** 실제로 친 펀치(또는 놓친 콜) */
  punch: PunchType;
  reactionMs: number | null;
  message: string;
  comboFinished: boolean;
}

export type MittGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface MittComboResult {
  comboId: number;
  label: string;
  difficulty: number;
  calls: MittCallResult[];
  totalCalls: number;
  hits: number;
  misses: number;
  wrongPunches: number;
  /** hits / totalCalls (0..1) */
  accuracy: number;
  allHit: boolean;
  avgReactionMs: number | null;
  bestReactionMs: number | null;
  /** 반응시간 표준편차(ms). 히트 2개 미만이면 null */
  consistencyMs: number | null;
  /** 0..1 */
  speedScore: number;
  /** 0..100 */
  score: number;
  grade: MittGrade;
  feedback: string[];
}

const MIN_REACTION_MS = 150;
const MAX_GRADE_SCORE = 100;

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

function stdev(nums: number[]): number | null {
  if (nums.length < 2) return null;
  const m = nums.reduce((s, n) => s + n, 0) / nums.length;
  const v = nums.reduce((s, n) => s + (n - m) * (n - m), 0) / nums.length;
  return Math.sqrt(v);
}

export function gradeFromScore(score: number): MittGrade {
  if (score >= 90) return 'S';
  if (score >= 80) return 'A';
  if (score >= 68) return 'B';
  if (score >= 52) return 'C';
  return 'D';
}

/** 완료(또는 시간초과)된 콤보의 결과를 계산한다. */
export function scoreCombo(
  combo: MittCombo,
  calls: MittCallResult[],
  wrongPunches: number,
  nowMs?: number,
): MittComboResult {
  const totalCalls = combo.calls.length;
  const hitsList = calls.filter((c) => c.status === 'hit');
  const missesList = calls.filter((c) => c.status === 'miss');
  const reactions = hitsList.map((c) => c.reactionMs ?? combo.calls[c.call.index].timeoutMs);
  const hits = hitsList.length;
  const accuracy = totalCalls === 0 ? 0 : hits / totalCalls;
  const allHit = hits === totalCalls && totalCalls > 0;
  const avgReactionMs = avg(reactions);
  const bestReactionMs = reactions.length ? Math.min(...reactions) : null;
  const consistencyMs = stdev(reactions);

  let speedScore = 0;
  if (hits > 0) {
    speedScore =
      hitsList.reduce((sum, c) => {
        const timeout = combo.calls[c.call.index].timeoutMs;
        const reaction = c.reactionMs ?? timeout;
        const span = Math.max(1, timeout - MIN_REACTION_MS);
        return sum + Math.max(0, Math.min(1, (timeout - reaction) / span));
      }, 0) / hits;
  }
  const consistencyScore =
    consistencyMs === null ? 0.6 : Math.max(0, Math.min(1, 1 - consistencyMs / 280));

  const raw =
    MAX_GRADE_SCORE *
    (0.5 * accuracy + 0.3 * speedScore + 0.12 * consistencyScore + 0.08 * (allHit ? 1 : 0));
  const score = Math.max(0, Math.min(MAX_GRADE_SCORE, Math.round(raw - wrongPunches * 6)));
  const grade = gradeFromScore(score);

  const feedback: string[] = [];
  if (allHit && avgReactionMs !== null && avgReactionMs <= 380) {
    feedback.push('완벽한 콤보! 손이 콜보다 빠릅니다');
  } else if (allHit) {
    feedback.push('콤보 완주! 리듬을 조금만 더 빠르게 가져가 보세요');
  }
  if (missesList.length > 0) {
    const missed = missesList.map((c) => PUNCH_LABELS[c.call.punch]).join(', ');
    feedback.push(`${missed} 타이밍을 놓쳤어요 — 콜이 끝나기 전에 던지세요`);
  }
  if (wrongPunches > 0) {
    feedback.push(`다른 펀치 ${wrongPunches}회 — 콜을 정확히 듣고 반응하세요`);
  }
  if (hits >= 2 && consistencyMs !== null && consistencyMs > 140) {
    feedback.push('펀치마다 반응 속도 차이가 커요 — 리듬을 일정하게');
  }
  if (hits > 0 && avgReactionMs !== null) {
    feedback.push(`평균 반응 ${(avgReactionMs / 1000).toFixed(2)}초 · 최고 ${((bestReactionMs ?? 0) / 1000).toFixed(2)}초`);
  }

  return {
    comboId: combo.id,
    label: combo.label,
    difficulty: combo.difficulty,
    calls: calls.map((c) => ({ ...c })),
    totalCalls,
    hits,
    misses: missesList.length,
    wrongPunches,
    accuracy,
    allHit,
    avgReactionMs,
    bestReactionMs,
    consistencyMs,
    speedScore,
    score,
    grade,
    feedback,
  };
}

export interface MittScorerOptions {
  /** 제한 시간을 넘겨도 이만큼(ms)은 늦게 친 것까지 인정 */
  graceMs?: number;
}

/**
 * 미트 콤보 하나를 진행하는 상태 머신.
 * - startCombo 로 시작
 * - submitPunch(펀치, 현재시각) → 판정
 * - tick(현재시각) → 시간초과 콜을 자동 miss 처리
 * - 콤보가 끝나면 finishCombo(현재시각) → MittComboResult
 */
export class MittScorer {
  readonly graceMs: number;
  private combo: MittCombo | null = null;
  private results: MittCallResult[] = [];
  private cursor = 0;
  private wrongPunches = 0;
  private comboDone = false;

  constructor(options: MittScorerOptions = {}) {
    this.graceMs = options.graceMs ?? 120;
  }

  get isActive(): boolean {
    return this.combo !== null && !this.comboDone;
  }

  get isDone(): boolean {
    return this.combo !== null && this.comboDone;
  }

  getCombo(): MittCombo | null {
    return this.combo;
  }

  getCurrentCall(): MittCall | null {
    if (!this.combo || this.comboDone) return null;
    return this.combo.calls[this.cursor] ?? null;
  }

  getCurrentCallResult(): MittCallResult | null {
    return this.results[this.cursor] ?? null;
  }

  getCallResults(): MittCallResult[] {
    return this.results.map((r) => ({ ...r }));
  }

  getWrongPunches(): number {
    return this.wrongPunches;
  }

  /** 콜이 표시된 뒤 남은 시간(ms). 진행 중이 아니면 null. */
  timeLeftMs(nowMs: number): number | null {
    const call = this.getCurrentCall();
    const res = this.getCurrentCallResult();
    if (!call || !res) return null;
    return Math.max(0, res.shownAtMs + call.timeoutMs + this.graceMs - nowMs);
  }

  startCombo(combo: MittCombo, nowMs: number): void {
    this.combo = combo;
    this.results = combo.calls.map((call, i) => ({
      call,
      status: 'pending' as CallStatus,
      reactionMs: null,
      shownAtMs: i === 0 ? nowMs : Number.POSITIVE_INFINITY,
      judgedAtMs: null,
    }));
    this.cursor = 0;
    this.wrongPunches = 0;
    this.comboDone = false;
  }

  /** 현재 콜이 제한 시간을 넘겼으면 miss 처리하고 다음 콜을 연다. */
  private expireIfNeeded(nowMs: number): MittPunchJudgement | null {
    if (!this.combo || this.comboDone) return null;
    const call = this.combo.calls[this.cursor];
    const res = this.results[this.cursor];
    if (!call || !res) return null;
    const deadline = res.shownAtMs + call.timeoutMs + this.graceMs;
    if (nowMs <= deadline) return null;

    res.status = 'miss';
    res.judgedAtMs = deadline;
    const missedIndex = call.index;
    const missedPunch = call.punch;
    this.cursor += 1;
    let finished = false;
    if (this.cursor >= this.combo.calls.length) {
      this.comboDone = true;
      finished = true;
    } else {
      // 다음 콜은 이전 콜이 만료된 시점(또는 지금)부터 시작한다
      this.results[this.cursor].shownAtMs = Math.max(nowMs, res.shownAtMs);
    }
    return {
      outcome: 'miss',
      callIndex: missedIndex,
      expected: missedPunch,
      punch: missedPunch,
      reactionMs: null,
      message: `${PUNCH_LABELS[missedPunch]} 놓침!`,
      comboFinished: finished,
    };
  }

  /** 시간 경과 처리. miss 가 발생하면 그 판정을 돌려준다. */
  tick(nowMs: number): MittPunchJudgement | null {
    return this.expireIfNeeded(nowMs);
  }

  submitPunch(punch: PunchType, nowMs: number): MittPunchJudgement {
    const expired = this.expireIfNeeded(nowMs);
    if (expired) {
      // 만료된 콜이 마지막 콜이었다면 이번 펀치는 무시된다
      if (expired.comboFinished) {
        return {
          ...expired,
          message: `${expired.message} 콤보 종료`,
        };
      }
      // 다음 콜에 대해 같은 펀치를 계속 판정하기 위해 아래로 진행
      // (연속 콜에서 늦게 들어온 펀치가 다음 콜과 맞을 수도 있으므로 판정은 다음 콜 기준)
      const next = this.evaluatePunch(punch, nowMs);
      return { ...next, message: `${expired.message} ${next.message}`.trim() };
    }
    if (!this.combo || this.comboDone) {
      return {
        outcome: 'ignored',
        callIndex: null,
        expected: null,
        punch,
        reactionMs: null,
        message: '콤보가 진행 중이 아닙니다',
        comboFinished: this.comboDone,
      };
    }
    return this.evaluatePunch(punch, nowMs);
  }

  private evaluatePunch(punch: PunchType, nowMs: number): MittPunchJudgement {
    if (!this.combo) {
      return {
        outcome: 'ignored',
        callIndex: null,
        expected: null,
        punch,
        reactionMs: null,
        message: '콤보가 없습니다',
        comboFinished: false,
      };
    }
    const call = this.combo.calls[this.cursor];
    const res = this.results[this.cursor];
    if (!call || !res) {
      return {
        outcome: 'ignored',
        callIndex: null,
        expected: null,
        punch,
        reactionMs: null,
        message: '콤보 종료',
        comboFinished: true,
      };
    }
    if (punch !== call.punch) {
      this.wrongPunches += 1;
      return {
        outcome: 'wrong',
        callIndex: call.index,
        expected: call.punch,
        punch,
        reactionMs: null,
        message: `콜은 ${PUNCH_LABELS[call.punch]}! (${PUNCH_LABELS[punch]} 아님)`,
        comboFinished: false,
      };
    }
    const reactionMs = Math.max(0, Math.round(nowMs - res.shownAtMs));
    res.status = 'hit';
    res.reactionMs = reactionMs;
    res.judgedAtMs = nowMs;
    const hitIndex = call.index;
    this.cursor += 1;
    let finished = false;
    if (this.cursor >= this.combo.calls.length) {
      this.comboDone = true;
      finished = true;
    } else {
      this.results[this.cursor].shownAtMs = nowMs;
    }
    const handLabel = HAND_LABELS[call.hand];
    const speedNote =
      reactionMs <= 300 ? '빠름!' : reactionMs <= 550 ? '좋아요' : reactionMs <= call.timeoutMs ? '조금 늦음' : '늦음';
    return {
      outcome: 'hit',
      callIndex: hitIndex,
      expected: call.punch,
      punch,
      reactionMs,
      message: `${PUNCH_LABELS[call.punch]} ${handLabel} 적중 · ${(reactionMs / 1000).toFixed(2)}초 (${speedNote})`,
      comboFinished: finished,
    };
  }

  /** 완료된 콤보 결과를 돌려준다. 진행 중이면 null. */
  finishCombo(nowMs?: number): MittComboResult | null {
    if (!this.combo) return null;
    // 남은 콜은 모두 miss 로 마감
    if (!this.comboDone) {
      for (let i = this.cursor; i < this.results.length; i++) {
        this.results[i].status = 'miss';
        this.results[i].judgedAtMs = nowMs ?? this.results[i].shownAtMs;
      }
      this.cursor = this.results.length;
      this.comboDone = true;
    }
    return scoreCombo(this.combo, this.results, this.wrongPunches, nowMs);
  }
}

export interface MittSessionSummary {
  combos: number;
  totalCalls: number;
  hits: number;
  misses: number;
  accuracy: number;
  avgReactionMs: number | null;
  bestReactionMs: number | null;
  avgScore: number;
  totalScore: number;
  grade: MittGrade;
}

/** 여러 콤보 결과를 세션 단위로 합산한다. */
export function summarizeMittSession(results: MittComboResult[]): MittSessionSummary {
  const combos = results.length;
  const totalCalls = results.reduce((s, r) => s + r.totalCalls, 0);
  const hits = results.reduce((s, r) => s + r.hits, 0);
  const misses = results.reduce((s, r) => s + r.misses, 0);
  const reactions = results.flatMap((r) =>
    r.calls.filter((c) => c.status === 'hit' && c.reactionMs !== null).map((c) => c.reactionMs as number),
  );
  const totalScore = results.reduce((s, r) => s + r.score, 0);
  const avgScore = combos === 0 ? 0 : Math.round(totalScore / combos);
  return {
    combos,
    totalCalls,
    hits,
    misses,
    accuracy: totalCalls === 0 ? 0 : hits / totalCalls,
    avgReactionMs: avg(reactions),
    bestReactionMs: reactions.length ? Math.min(...reactions) : null,
    avgScore,
    totalScore,
    grade: gradeFromScore(avgScore),
  };
}
