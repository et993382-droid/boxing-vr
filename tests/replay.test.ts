import { describe, expect, it } from 'vitest';
import {
  analyzeAll,
  analyzeExchange,
  exchangeSummary,
  formatTimeMs,
  resultLabel,
  severityColor,
  summarizeReplay,
} from '../src/replay/ReplayAnalyzer';
import type { ExchangeRecord, SparringRecord } from '../src/game/SparringEngine';
import { buildReplayFrame, aiPunchSide } from '../src/replay/ReplayPose';
import {
  advanceAuto,
  autoPlayIntervalMs,
  clampIndex,
  createCursor,
  cycleSpeed,
  indexToRatio,
  ratioToIndex,
  seekCursor,
  stepCursor,
  togglePlay,
  type ReplayCursorState,
} from '../src/replay/ReplayTimeline';

function ex(partial: Partial<ExchangeRecord> & { index: number }): ExchangeRecord {
  return {
    tMs: partial.index * 1000,
    round: 1,
    actor: 'player',
    action: 'jab',
    side: 'L',
    result: 'cleanHit',
    damage: 5,
    distanceCm: 80,
    playerPos: { x: 0, z: 0.22 },
    aiPos: { x: 0, z: 0.62 },
    playerGuard: 'recovering',
    aiGuard: 'open',
    aiState: 'attack',
    playerHpAfter: 100,
    aiHpAfter: 95,
    msSincePlayerPunch: 0,
    lastPlayerPunch: 'jab',
    lastPlayerPunchSide: 'L',
    playerStamina: 90,
    aiStamina: 90,
    ...partial,
  };
}

function makeRecord(exchanges: ExchangeRecord[], over: Partial<SparringRecord> = {}): SparringRecord {
  return {
    version: 1,
    id: 'spar-test',
    createdAt: 1766000000000,
    finishedAt: 1766000060000,
    style: 'outboxer',
    styleName: '아웃복서',
    rounds: 3,
    roundSeconds: 60,
    result: 'loss',
    finishReason: 'decision',
    playerHp: 62,
    aiHp: 88,
    judgeScore: { player: 27, ai: 30 },
    roundPoints: [
      { round: 1, player: 9, ai: 10, playerDamage: 14, aiDamage: 22 },
      { round: 2, player: 9, ai: 10, playerDamage: 12, aiDamage: 18 },
      { round: 3, player: 9, ai: 10, playerDamage: 15, aiDamage: 17 },
    ],
    exchanges,
    durationMs: 60000,
    ...over,
  };
}

const SAMPLE_EXCHANGES: ExchangeRecord[] = [
  ex({
    index: 1,
    tMs: 4200,
    actor: 'ai',
    action: 'hook',
    side: undefined,
    result: 'cleanHit',
    damage: 11,
    distanceCm: 66,
    playerGuard: 'recovering',
    aiGuard: 'open',
    aiState: 'attack',
    msSincePlayerPunch: 300,
    lastPlayerPunch: 'jab',
    lastPlayerPunchSide: 'L',
    note: 'recovery_lag',
    playerHpAfter: 89,
  }),
  ex({
    index: 2,
    tMs: 7300,
    actor: 'ai',
    action: 'straight',
    side: undefined,
    result: 'cleanHit',
    damage: 8,
    distanceCm: 88,
    playerGuard: 'recovering',
    aiGuard: 'open',
    aiState: 'attack',
    msSincePlayerPunch: 450,
    lastPlayerPunch: 'straight',
    lastPlayerPunchSide: 'R',
    note: 'recovery_lag',
    playerHpAfter: 81,
  }),
  ex({
    index: 3,
    tMs: 11000,
    actor: 'ai',
    action: 'hook',
    side: undefined,
    result: 'cleanHit',
    damage: 11,
    distanceCm: 62,
    playerGuard: 'low',
    aiGuard: 'open',
    aiState: 'attack',
    msSincePlayerPunch: 1800,
    lastPlayerPunch: 'hook',
    lastPlayerPunchSide: 'R',
    note: 'guard_low',
    playerHpAfter: 70,
  }),
  ex({
    index: 4,
    tMs: 15000,
    actor: 'player',
    action: 'jab',
    side: 'L',
    result: 'miss',
    damage: 0,
    distanceCm: 128,
    playerGuard: 'recovering',
    aiGuard: 'high',
    aiState: 'idle',
    note: 'out_of_range',
  }),
  ex({
    index: 5,
    tMs: 18000,
    actor: 'player',
    action: 'straight',
    side: 'R',
    result: 'guardBlock',
    damage: 0,
    distanceCm: 95,
    playerGuard: 'recovering',
    aiGuard: 'high',
    aiState: 'idle',
    note: 'blocked',
  }),
  ex({
    index: 6,
    tMs: 22000,
    actor: 'player',
    action: 'straight',
    side: 'R',
    result: 'counter',
    damage: 9,
    distanceCm: 78,
    playerGuard: 'recovering',
    aiGuard: 'open',
    aiState: 'attack',
    aiHpAfter: 79,
    note: 'counter_window',
  }),
  ex({
    index: 7,
    tMs: 26000,
    actor: 'ai',
    action: 'feint',
    side: undefined,
    result: 'feint',
    damage: 0,
    distanceCm: 100,
    playerGuard: 'high',
    aiGuard: 'high',
    aiState: 'feint',
    msSincePlayerPunch: null,
    lastPlayerPunch: null,
    lastPlayerPunchSide: null,
    note: 'feint',
  }),
];

const RECORD = makeRecord(SAMPLE_EXCHANGES);

describe('ReplayAnalyzer — 수별 코칭 코멘트', () => {
  it('회수 지연 피격: "펀치 후 왼손(잽) 회수가 0.30초 늦어 훅 허용"', () => {
    const ins = analyzeExchange(RECORD, 0);
    expect(ins.title).toBe('회수 지연 피격');
    expect(ins.detail).toContain('회수가 0.30초 늦어');
    expect(ins.detail).toContain('훅 허용');
    expect(ins.detail).toContain('왼손잽');
    expect(ins.severity).toBe('danger');
    expect(ins.tags).toContain('회수지연');
    expect(ins.advice).toContain('회수');
  });

  it('가드 내려감 피격', () => {
    const ins = analyzeExchange(RECORD, 2);
    expect(ins.title).toBe('가드 내려감 피격');
    expect(ins.detail).toContain('가드가 내려가 있어');
    expect(ins.detail).toContain('훅 정면 허용');
    expect(ins.tags).toContain('가드로우');
  });

  it('플레이어 카운터 성공', () => {
    const ins = analyzeExchange(RECORD, 5);
    expect(ins.title).toBe('카운터 성공!');
    expect(ins.severity).toBe('good');
    expect(ins.detail).toContain('공격 동작');
    expect(ins.detail).toContain('스트레이트');
    expect(ins.detail).toContain('피해 9');
    expect(ins.tags).toContain('카운터');
  });

  it('헛스윙 — 사거리 밖', () => {
    const ins = analyzeExchange(RECORD, 3);
    expect(ins.title).toBe('헛스윙 — 사거리 밖');
    expect(ins.detail).toContain('128cm');
    expect(ins.detail).toContain('108cm');
    expect(ins.severity).toBe('warn');
  });

  it('가드에 막힘', () => {
    const ins = analyzeExchange(RECORD, 4);
    expect(ins.title).toBe('가드에 막힘');
    expect(ins.severity).toBe('warn');
    expect(ins.advice).toContain('훅·어퍼컷');
  });

  it('페인트', () => {
    const ins = analyzeExchange(RECORD, 6);
    expect(ins.title).toBe('페인트');
    expect(ins.severity).toBe('info');
    expect(ins.tags).toContain('페인트');
  });

  it('AI 펀치 회피 성공 / 가드 블록 / 헛스윙 / 가드 오픈 피격 / 클린 히트', () => {
    const record = makeRecord([
      ex({ index: 1, actor: 'ai', action: 'hook', side: undefined, result: 'dodged', dodgeDirection: 'duck', damage: 0, playerGuard: 'open', note: 'evaded' }),
      ex({ index: 2, actor: 'ai', action: 'jab', side: undefined, result: 'guardBlock', damage: 1, playerGuard: 'high', note: 'blocked' }),
      ex({ index: 3, actor: 'ai', action: 'straight', side: undefined, result: 'miss', damage: 0, distanceCm: 130, playerGuard: 'high', note: 'ai_whiff' }),
      ex({ index: 4, actor: 'ai', action: 'jab', side: undefined, result: 'cleanHit', damage: 6, playerGuard: 'open', msSincePlayerPunch: null, lastPlayerPunch: null, lastPlayerPunchSide: null, note: 'guard_open' }),
      ex({ index: 5, actor: 'player', action: 'hook', side: 'L', result: 'cleanHit', damage: 11, aiGuard: 'low', aiState: 'recover', note: 'guard_open' }),
      ex({ index: 6, actor: 'player', action: 'uppercut', side: 'R', result: 'cleanHit', damage: 13, aiGuard: 'open', aiState: 'stunned', note: 'stunned' }),
      ex({ index: 7, actor: 'ai', action: 'uppercut', side: undefined, result: 'counter', damage: 14, playerGuard: 'recovering', msSincePlayerPunch: 200, lastPlayerPunch: 'jab', lastPlayerPunchSide: 'L', note: 'counter_hit' }),
    ]);
    expect(analyzeExchange(record, 0).title).toBe('회피 성공!');
    expect(analyzeExchange(record, 0).detail).toContain('더킹');
    expect(analyzeExchange(record, 0).detail).toContain('훅');
    expect(analyzeExchange(record, 0).severity).toBe('good');

    expect(analyzeExchange(record, 1).title).toBe('가드 블록');
    expect(analyzeExchange(record, 2).title).toBe('상대 헛스윙');
    expect(analyzeExchange(record, 2).severity).toBe('good');
    expect(analyzeExchange(record, 3).title).toBe('가드 빈틈 피격');
    expect(analyzeExchange(record, 3).detail).toContain('가드가 열린 순간');

    const clean = analyzeExchange(record, 4);
    expect(clean.title).toBe('클린 히트');
    expect(clean.detail).toContain('상대 가드가 내려가 있는 순간');
    expect(clean.severity).toBe('good');
    const stunned = analyzeExchange(record, 5);
    expect(stunned.detail).toContain('스턴');
    const counterHit = analyzeExchange(record, 6);
    expect(counterHit.title).toBe('회수 지연 카운터 피격');
    expect(counterHit.detail).toContain('0.20초');
    expect(counterHit.detail).toContain('카운터');
  });

  it('플레이어 miss 에서 체력이 낮으면 체력 소모를 언급한다', () => {
    const record = makeRecord([
      ex({ index: 1, actor: 'player', action: 'uppercut', side: 'R', result: 'miss', damage: 0, distanceCm: 90, playerStamina: 10, note: 'out_of_range' }),
    ]);
    const ins = analyzeExchange(record, 0);
    expect(ins.detail).toContain('사거리 74cm 밖');
    expect(ins.detail).toContain('체력도 함께 소모');
  });

  it('범위 밖 인덱스는 안내 문구를 돌려준다', () => {
    const ins = analyzeExchange(RECORD, 99);
    expect(ins.title).toBe('기보 없음');
    expect(analyzeAll(RECORD)).toHaveLength(SAMPLE_EXCHANGES.length);
  });

  it('결과 라벨·요약 문자열·색상·시간 포맷', () => {
    expect(resultLabel('cleanHit')).toBe('클린 히트');
    expect(resultLabel('dodged')).toBe('회피 성공');
    expect(exchangeSummary(SAMPLE_EXCHANGES[0])).toBe('#1 상대 훅 — 클린 히트 · 피해 11');
    expect(exchangeSummary(SAMPLE_EXCHANGES[3])).toBe('#4 플레이어 잽 — 헛스윙');
    expect(severityColor('good')).toBe('#22C55E');
    expect(severityColor('danger')).toBe('#EF4444');
    expect(formatTimeMs(65200)).toBe('1:05.2');
    expect(formatTimeMs(0)).toBe('0:00.0');
  });
});

describe('ReplayAnalyzer — 매치 요약', () => {
  it('공방 통계·회수 지연·최대 지연·가장 큰 약점을 집계한다', () => {
    const s = summarizeReplay(RECORD);
    expect(s.totalExchanges).toBe(7);
    expect(s.playerPunches).toBe(3);
    expect(s.playerCleanHits).toBe(1);
    expect(s.playerCounters).toBe(1);
    expect(s.playerBlocked).toBe(1);
    expect(s.playerMissed).toBe(1);
    expect(s.playerAccuracy).toBeCloseTo(1 / 3, 5);
    expect(s.aiPunches).toBe(3);
    expect(s.aiCleanHits).toBe(3);
    expect(s.dodges).toBe(0);
    expect(s.guardBlocks).toBe(0);
    expect(s.feints).toBe(1);
    expect(s.lateRecoveryCount).toBe(2);
    expect(s.maxRecoveryLagMs).toBe(450);
    expect(s.guardDownHits).toBe(1);
    expect(s.damageDealt).toBe(9);
    expect(s.damageTaken).toBe(30);
    expect(s.topWeakness).toEqual({ key: 'lateRecovery', label: '펀치 후 손 회수(가드 복귀) 지연', count: 2 });
    expect(s.coachingSummary.some((l) => l.includes('회수 지연으로 2회 피격'))).toBe(true);
    expect(s.coachingSummary.some((l) => l.includes('가장 큰 약점'))).toBe(true);
    expect(s.coachingSummary.some((l) => l.includes('페인트 1회'))).toBe(true);
  });

  it('약점이 없으면 topWeakness 는 null 이고 안정적이라고 말한다', () => {
    const record = makeRecord([
      ex({ index: 1, actor: 'ai', action: 'jab', side: undefined, result: 'dodged', dodgeDirection: 'left', damage: 0, playerGuard: 'open', note: 'evaded' }),
      ex({ index: 2, actor: 'player', action: 'straight', side: 'R', result: 'cleanHit', damage: 9, aiGuard: 'open', aiState: 'attack', note: 'counter_window' }),
    ]);
    const s = summarizeReplay(record);
    expect(s.topWeakness).toBeNull();
    expect(s.dodges).toBe(1);
    expect(s.playerAccuracy).toBe(1);
    expect(s.coachingSummary.some((l) => l.includes('안정적인 공방'))).toBe(true);
  });

  it('빈 기보 레코드도 안전하게 요약한다', () => {
    const s = summarizeReplay(makeRecord([]));
    expect(s.totalExchanges).toBe(0);
    expect(s.playerAccuracy).toBe(0);
    expect(s.maxRecoveryLagMs).toBeNull();
    expect(s.topWeakness).toBeNull();
  });
});

describe('ReplayTimeline — 바둑 복기 커서', () => {
  it('인덱스 클램프와 이전/다음 수 이동', () => {
    expect(clampIndex(-5, 3)).toBe(0);
    expect(clampIndex(9, 3)).toBe(2);
    expect(clampIndex(1, 0)).toBe(0);
    expect(clampIndex(Number.NaN, 3)).toBe(0);

    const start = createCursor(3);
    expect(start).toEqual({ index: 2, speed: 1, playing: false });
    const at0 = seekCursor(start, 0, 3);
    expect(stepCursor(at0, -1, 3).index).toBe(0);
    expect(stepCursor(at0, 1, 3).index).toBe(1);
    expect(stepCursor(start, 1, 3).index).toBe(2);
  });

  it('자동 재생은 마지막 수에서 멈추고, 배속에 따라 간격이 두 배가 된다', () => {
    expect(autoPlayIntervalMs(1)).toBe(1600);
    expect(autoPlayIntervalMs(0.5)).toBe(3200);
    let c: ReplayCursorState = { index: 0, speed: 1, playing: true };
    c = advanceAuto(c, 3);
    expect(c).toEqual({ index: 1, speed: 1, playing: true });
    c = advanceAuto(c, 3);
    expect(c.index).toBe(2);
    expect(c.playing).toBe(true);
    c = advanceAuto(c, 3);
    expect(c).toEqual({ index: 2, speed: 1, playing: false });
    expect(advanceAuto({ index: 0, speed: 1, playing: true }, 0).playing).toBe(false);
  });

  it('재생 토글과 0.5x/1x 토글', () => {
    const c = createCursor(5);
    expect(togglePlay(c).playing).toBe(true);
    expect(togglePlay(togglePlay(c)).playing).toBe(false);
    expect(cycleSpeed(c).speed).toBe(0.5);
    expect(cycleSpeed(cycleSpeed(c)).speed).toBe(1);
  });

  it('슬라이더 비율 ↔ 인덱스 변환', () => {
    expect(ratioToIndex(0, 5)).toBe(0);
    expect(ratioToIndex(1, 5)).toBe(4);
    expect(ratioToIndex(0.5, 5)).toBe(2);
    expect(ratioToIndex(2, 5)).toBe(4);
    expect(ratioToIndex(-1, 5)).toBe(0);
    expect(indexToRatio(0, 5)).toBe(0);
    expect(indexToRatio(4, 5)).toBe(1);
    expect(indexToRatio(2, 5)).toBe(0.5);
    expect(indexToRatio(0, 1)).toBe(0);
    expect(indexToRatio(0, 0)).toBe(0);
    expect(ratioToIndex(0.5, 0)).toBe(0);
  });
});

describe('ReplayPose — 기보에서 자세·좌표 복원', () => {
  it('플레이어 카운터 수: 오른손 뻗음 + 상대 피격 플래시', () => {
    const frame = buildReplayFrame(RECORD, 5);
    expect(frame.index).toBe(5);
    expect(frame.exchange?.index).toBe(6);
    expect(frame.playerPose.rightExtend).toBe(1);
    expect(frame.playerPose.leftExtend).toBe(0);
    expect(frame.playerPose.punch).toBe('straight');
    expect(frame.aiPose.flash).toBe(1);
    expect(frame.playerPos).toEqual(SAMPLE_EXCHANGES[5].playerPos);
    expect(frame.aiPos).toEqual(SAMPLE_EXCHANGES[5].aiPos);
    expect(frame.title).toBe('#6 플레이어 스트레이트 — 카운터');
  });

  it('AI 훅 피격 수: AI 글러브 뻗음 + 플레이어 피격 플래시 + 회수 자세', () => {
    const frame = buildReplayFrame(RECORD, 0);
    expect(frame.playerPose.flash).toBe(1);
    expect(frame.playerGuard).toBe('recovering');
    expect(frame.aiPose.punch).toBe('hook');
    expect(frame.aiPose.leftExtend + frame.aiPose.rightExtend).toBe(1);
    expect(frame.aiGuard).toBe('open');
  });

  it('회피 수: 회피 방향에 따라 자세가 기울어진다', () => {
    const record = makeRecord([
      ex({ index: 1, actor: 'ai', action: 'jab', side: undefined, result: 'dodged', dodgeDirection: 'left', damage: 0, playerGuard: 'open', note: 'evaded' }),
      ex({ index: 2, actor: 'ai', action: 'hook', side: undefined, result: 'dodged', dodgeDirection: 'duck', damage: 0, playerGuard: 'open', note: 'evaded' }),
      ex({ index: 3, actor: 'ai', action: 'straight', side: undefined, result: 'dodged', dodgeDirection: 'leanBack', damage: 0, playerGuard: 'open', note: 'evaded' }),
      ex({ index: 4, actor: 'ai', action: 'jab', side: undefined, result: 'dodged', dodgeDirection: 'right', damage: 0, playerGuard: 'open', note: 'evaded' }),
    ]);
    expect(buildReplayFrame(record, 0).playerPose.leanX).toBeLessThan(0);
    expect(buildReplayFrame(record, 1).playerPose.crouch).toBe(1);
    expect(buildReplayFrame(record, 2).playerPose.leanZ).toBeLessThan(0);
    expect(buildReplayFrame(record, 3).playerPose.leanX).toBeGreaterThan(0);
  });

  it('AI 펀치 손 배정: 잽=앞손, 스트레이트=뒷손, 훅·어퍼컷은 교대', () => {
    expect(aiPunchSide('jab', 1)).toBe('L');
    expect(aiPunchSide('straight', 2)).toBe('R');
    expect(aiPunchSide('hook', 2)).toBe('L');
    expect(aiPunchSide('hook', 3)).toBe('R');
  });

  it('빈 기보는 안전한 기본 프레임을 돌려준다', () => {
    const frame = buildReplayFrame(makeRecord([]), 0);
    expect(frame.total).toBe(0);
    expect(frame.exchange).toBeNull();
    expect(frame.title).toBe('기록된 공방이 없습니다');
  });
});
