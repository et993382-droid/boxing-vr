import { describe, expect, it } from 'vitest';
import {
  AI_PROFILES,
  BoxingAI,
  aiPunchReaches,
  type AIBrainContext,
  type AIEvent,
  type AISnapshot,
} from '../src/game/BoxingAI';
import {
  DODGE_EVADE_MAP,
  SparringEngine,
  dodgeEvadesPunch,
  type ExchangeRecord,
  type SparringEvent,
} from '../src/game/SparringEngine';
import { mulberry32 } from '../src/game/mitt';
import { PUNCH_REACH_CM, type DodgeDirection, type PunchType } from '../src/types';

function ctx(nowMs: number, over: Partial<AIBrainContext> = {}): AIBrainContext {
  return {
    nowMs,
    playerGuard: 'high',
    msSincePlayerPunch: null,
    msSincePlayerMiss: null,
    playerDodge: null,
    playerStamina: 100,
    ...over,
  };
}

function runAI(ai: BoxingAI, durationMs: number, over: Partial<AIBrainContext> = {}) {
  const events: AIEvent[] = [];
  let snapshot: AISnapshot = ai.getSnapshot();
  for (let t = 0; t <= durationMs; t += 50) {
    const r = ai.tick(ctx(t, over));
    events.push(...r.events);
    snapshot = r.snapshot;
  }
  return { events, snapshot };
}

describe('AI 프로파일', () => {
  it('세 스타일의 프로파일이 정의되어 있고 특성이 뚜렷하다', () => {
    const inf = AI_PROFILES.infighter;
    const out = AI_PROFILES.outboxer;
    const cnt = AI_PROFILES.counter;
    expect(inf.preferredMaxCm).toBeLessThan(out.preferredMinCm);
    expect(inf.aggression).toBeGreaterThan(cnt.aggression);
    expect(cnt.guardDiscipline).toBeGreaterThan(inf.guardDiscipline);
    expect(cnt.counterRate).toBeGreaterThan(out.counterRate);
    expect(out.retreatAfterCombo).toBe(true);
    expect(inf.retreatAfterCombo).toBe(false);
    expect(out.attackRangeCm).toBeGreaterThan(inf.attackRangeCm);
  });

  it('aiPunchReaches 는 펀치별 사거리를 따른다', () => {
    expect(aiPunchReaches('jab', PUNCH_REACH_CM.jab)).toBe(true);
    expect(aiPunchReaches('jab', PUNCH_REACH_CM.jab + 1)).toBe(false);
    expect(aiPunchReaches('uppercut', 70)).toBe(true);
    expect(aiPunchReaches('uppercut', 80)).toBe(false);
  });
});

describe('BoxingAI 상태 머신', () => {
  it('인파이터: 거리를 좁혀 훅·어퍼컷 펀치를 던지고, 펀치 시 가드가 열린다', () => {
    const ai = new BoxingAI('infighter', mulberry32(11), 0);
    const { events, snapshot } = runAI(ai, 8000);
    const punches = events.filter((e) => e.type === 'punch');
    expect(punches.length).toBeGreaterThan(0);
    for (const p of punches) {
      expect(['jab', 'straight', 'hook', 'uppercut']).toContain(p.punch);
      expect(p.guard).toBe('open');
    }
    // 일부는 근거리 파워 펀치(훅·어퍼컷)
    expect(punches.some((p) => p.punch === 'hook' || p.punch === 'uppercut')).toBe(true);
    expect(snapshot.distanceCm).toBeLessThan(92);
  });

  it('아웃복서: 원투 후 뒤로 빠진다(stepOut 이벤트 + 거리 회복)', () => {
    const ai = new BoxingAI('outboxer', mulberry32(3), 0);
    const { events } = runAI(ai, 15000);
    const punches = events.filter((e) => e.type === 'punch');
    expect(punches.length).toBeGreaterThan(0);
    expect(punches.every((p) => p.punch === 'jab' || p.punch === 'straight')).toBe(true);
    expect(events.some((e) => e.type === 'stepOut')).toBe(true);
  });

  it('카운터: 플레이어가 회수 중(recovering)이면 빠른 카운터 펀치를 던진다', () => {
    const ai = new BoxingAI('counter', () => 0, 0);
    const events: AIEvent[] = [];
    for (let t = 0; t <= 600; t += 50) {
      const r = ai.tick(ctx(t, { playerGuard: 'recovering', msSincePlayerPunch: 100 }));
      events.push(...r.events);
    }
    const punches = events.filter((e) => e.type === 'punch');
    expect(punches.length).toBeGreaterThan(0);
    expect(punches[0].counter).toBe(true);
    expect(punches[0].note).toBe('카운터');
  });

  it('플레이어가 가드를 유지하고 기회가 없으면 카운터 스타일은 쉽게 공격하지 않는다', () => {
    const ai = new BoxingAI('counter', () => 0.99, 0);
    const { events } = runAI(ai, 3000);
    expect(events.filter((e) => e.type === 'punch')).toHaveLength(0);
  });

  it('플레이어의 클린 히트로 공격이 끊기거나 스턴에 걸릴 수 있다', () => {
    // rng=0 → 거리를 좁힌 뒤 페인트(feint)부터 쓰고, 클린 히트 시 chance=0.25+... > 0 → 공격 중단 + 스턴
    const ai = new BoxingAI('infighter', () => 0, 0);
    let t = 0;
    let snap = ai.tick(ctx(t)).snapshot;
    let guardLoop = 0;
    while (snap.state !== 'feint' && snap.state !== 'attack' && guardLoop < 100) {
      t += 50;
      snap = ai.tick(ctx(t)).snapshot;
      guardLoop += 1;
    }
    expect(['feint', 'attack']).toContain(snap.state);
    const res = ai.onPlayerPunchLanded(12, t);
    expect(res.interrupted).toBe(true);
    expect(res.stunned).toBe(true);
    expect(ai.getSnapshot().state).toBe('stunned');
    expect(ai.getSnapshot().guard).toBe('open');
    // 스턴(420ms)이 끝나면 회수 상태로 넘어간다
    let after = t;
    snap = ai.getSnapshot();
    while (snap.state === 'stunned' && after < t + 800) {
      after += 50;
      snap = ai.tick(ctx(after)).snapshot;
    }
    expect(snap.state).not.toBe('stunned');
  });

  it('같은 시드의 AI 는 같은 이벤트 시퀀스를 만든다', () => {
    const run = () => {
      const ai = new BoxingAI('infighter', mulberry32(42), 0);
      return runAI(ai, 4000).events;
    };
    expect(run()).toEqual(run());
  });
});

describe('SparringEngine — 스파링 진행과 기보 기록', () => {
  it('3라운드 경기를 끝까지 진행하고 기보(SparringRecord)를 올바르게 남긴다', () => {
    const engine = new SparringEngine({ style: 'outboxer', rounds: 2, roundSeconds: 2, breakSeconds: 1, seed: 123 });
    const events: SparringEvent[] = [];
    const startUpdate = engine.start(0);
    events.push(...startUpdate.events);
    for (let t = 50; t <= 8000; t += 50) {
      const u = engine.advance(t);
      events.push(...u.events);
      if (engine.isFinished) break;
    }
    expect(engine.isFinished).toBe(true);
    expect(events.filter((e) => e.type === 'roundStart')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'roundEnd')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'matchEnd')).toHaveLength(1);

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(['win', 'loss', 'draw']).toContain(snap.result);
    expect(snap.judgeScore).not.toBeNull();

    const record = engine.getRecord();
    expect(record.version).toBe(1);
    expect(record.style).toBe('outboxer');
    expect(record.styleName).toBe('아웃복서');
    expect(record.rounds).toBe(2);
    expect(record.roundSeconds).toBe(2);
    expect(record.roundPoints).toHaveLength(2);
    expect(record.judgeScore.player).toBe(record.roundPoints.reduce((s, r) => s + r.player, 0));
    expect(record.judgeScore.ai).toBe(record.roundPoints.reduce((s, r) => s + r.ai, 0));
    expect(record.durationMs).toBeGreaterThanOrEqual(4000);

    // 기보(수) 구조 검증
    record.exchanges.forEach((ex, i) => {
      expect(ex.index).toBe(i + 1);
      expect(['player', 'ai']).toContain(ex.actor);
      expect(['jab', 'straight', 'hook', 'uppercut', 'feint']).toContain(ex.action);
      expect(['cleanHit', 'counter', 'guardBlock', 'dodged', 'miss', 'feint']).toContain(ex.result);
      expect(ex.distanceCm).toBeGreaterThanOrEqual(45);
      expect(ex.distanceCm).toBeLessThanOrEqual(150);
      expect(ex.playerPos.x).toBeGreaterThanOrEqual(-1);
      expect(ex.playerPos.x).toBeLessThanOrEqual(1);
      expect(ex.aiPos.z).toBeGreaterThan(ex.playerPos.z);
      expect(ex.round).toBeGreaterThanOrEqual(1);
      expect(ex.round).toBeLessThanOrEqual(2);
      expect(ex.playerHpAfter).toBeGreaterThanOrEqual(0);
      expect(ex.playerHpAfter).toBeLessThanOrEqual(100);
      expect(ex.aiHpAfter).toBeGreaterThanOrEqual(0);
      expect(ex.aiHpAfter).toBeLessThanOrEqual(100);
      if (i > 0) expect(ex.tMs).toBeGreaterThanOrEqual(record.exchanges[i - 1].tMs);
    });
    if (record.exchanges.length > 1) {
      expect(events.filter((e) => e.type === 'exchange').length).toBe(record.exchanges.length);
    }
  });

  it('사거리 밖 펀치는 헛스윙(miss)으로 기록되고 스태미나가 소모된다', () => {
    const engine = new SparringEngine({ style: 'outboxer', rounds: 1, roundSeconds: 30, seed: 1 });
    engine.start(0);
    const before = engine.getSnapshot();
    expect(before.distanceCm).toBeGreaterThan(PUNCH_REACH_CM.jab);
    const update = engine.submitPlayerAction({ kind: 'punch', punch: 'jab', timestamp: 100 });
    expect(update.exchanges).toHaveLength(1);
    const ex = update.exchanges[0];
    expect(ex.actor).toBe('player');
    expect(ex.action).toBe('jab');
    expect(ex.side).toBe('L');
    expect(ex.result).toBe('miss');
    expect(ex.note).toBe('out_of_range');
    expect(ex.playerGuard).toBe('recovering');
    expect(update.snapshot.playerStamina).toBeLessThan(before.playerStamina);
  });

  it('적절한 타이밍의 회피는 AI 펀치를 dodged 로 만든다', () => {
    const engine = new SparringEngine({ style: 'outboxer', rounds: 1, roundSeconds: 25, seed: 5 });
    engine.start(0);
    const exchanges: ExchangeRecord[] = [];
    let lastDodgeAt = -1000;
    for (let t = 50; t <= 25000; t += 25) {
      const u = engine.advance(t);
      exchanges.push(...u.exchanges);
      const snap = u.snapshot;
      if (snap.phase === 'finished') break;
      if (snap.aiState === 'attack' && t - lastDodgeAt > 500) {
        lastDodgeAt = t;
        const dodgeU = engine.submitPlayerAction({ kind: 'dodge', direction: 'leanBack', timestamp: t });
        exchanges.push(...dodgeU.exchanges);
      }
    }
    const aiPunches = exchanges.filter((e) => e.actor === 'ai' && e.action !== 'feint');
    expect(aiPunches.length).toBeGreaterThan(0);
    expect(aiPunches.some((e) => e.result === 'dodged')).toBe(true);
    const dodged = aiPunches.find((e) => e.result === 'dodged');
    expect(dodged?.dodgeDirection).toBe('leanBack');
  });

  it('상대가 가드를 비운 순간(공격 중) 플레이어 펀치는 클린 히트/카운터가 된다', () => {
    const engine = new SparringEngine({ style: 'infighter', rounds: 1, roundSeconds: 25, seed: 9 });
    engine.start(0);
    const exchanges: ExchangeRecord[] = [];
    let lastPunchAt = -1000;
    let lastDodgeAt = -1000;
    for (let t = 50; t <= 25000; t += 25) {
      let u = engine.advance(t);
      exchanges.push(...u.exchanges);
      const snap = u.snapshot;
      if (snap.phase === 'finished') break;
      if (snap.aiState === 'attack' && snap.distanceCm <= PUNCH_REACH_CM.hook && t - lastPunchAt > 550) {
        lastPunchAt = t;
        const p = engine.submitPlayerAction({ kind: 'punch', punch: 'hook', timestamp: t });
        exchanges.push(...p.exchanges);
      } else if (snap.aiState === 'idle' && snap.aiGuard === 'high' && snap.distanceCm <= PUNCH_REACH_CM.straight && t - lastPunchAt > 800) {
        lastPunchAt = t;
        const p = engine.submitPlayerAction({ kind: 'punch', punch: 'straight', timestamp: t });
        exchanges.push(...p.exchanges);
      }
      // 가끔 가드를 내려 상대 클린 히트도 허용해 본다
      if (snap.aiState === 'attack' && t - lastDodgeAt > 2500) {
        lastDodgeAt = t;
        engine.submitPlayerAction({ kind: 'guard', up: false, timestamp: t });
      } else if (snap.aiState !== 'attack' && t - lastDodgeAt > 2500 + 800) {
        engine.submitPlayerAction({ kind: 'guard', up: true, timestamp: t });
      }
    }
    const playerPunches = exchanges.filter((e) => e.actor === 'player');
    expect(playerPunches.length).toBeGreaterThan(0);
    const cleanOrCounter = playerPunches.filter((e) => e.result === 'cleanHit' || e.result === 'counter');
    expect(cleanOrCounter.length).toBeGreaterThan(0);
    const counter = cleanOrCounter.find((e) => e.result === 'counter');
    if (counter) {
      expect(counter.note).toContain('counter_window');
    }
    // 플레이어 펀치는 recovering 상태로 기록된다
    expect(playerPunches.every((e) => e.playerGuard === 'recovering')).toBe(true);
  });

  it('가드를 내리면(guard low) 상대 펀치에 클린 히트로 피격된다', () => {
    const engine = new SparringEngine({ style: 'outboxer', rounds: 1, roundSeconds: 25, seed: 5 });
    engine.start(0);
    engine.submitPlayerAction({ kind: 'guard', up: false, timestamp: 10 });
    const exchanges: ExchangeRecord[] = [];
    for (let t = 50; t <= 25000; t += 25) {
      const u = engine.advance(t);
      exchanges.push(...u.exchanges);
      if (u.snapshot.phase === 'finished') break;
    }
    const hits = exchanges.filter((e) => e.actor === 'ai' && (e.result === 'cleanHit' || e.result === 'counter'));
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((e) => e.playerGuard === 'low' || e.playerGuard === 'open')).toBe(true);
    expect(hits.every((e) => e.damage > 0)).toBe(true);
    expect(hits.some((e) => e.note === 'guard_low' || e.note === 'guard_open' || e.note === 'counter_hit')).toBe(true);
  });

  it('경기가 끝난 뒤에는 입력이 거부된다', () => {
    const engine = new SparringEngine({ style: 'infighter', rounds: 1, roundSeconds: 1, breakSeconds: 1, seed: 2 });
    engine.start(0);
    for (let t = 50; t <= 2000; t += 50) engine.advance(t);
    expect(engine.isFinished).toBe(true);
    const u = engine.submitPlayerAction({ kind: 'punch', punch: 'jab', timestamp: 2100 });
    expect(u.events.some((e) => e.type === 'rejected')).toBe(true);
  });

  it('체력이 부족하면 펀치가 거부된다', () => {
    const engine = new SparringEngine({ style: 'outboxer', rounds: 1, roundSeconds: 30, seed: 1 });
    engine.start(0);
    let rejected = false;
    let t = 10;
    for (let i = 0; i < 40 && !rejected; i++) {
      t += 30;
      const u = engine.submitPlayerAction({ kind: 'punch', punch: 'uppercut', timestamp: t });
      if (u.events.some((e) => e.type === 'rejected')) rejected = true;
    }
    expect(rejected).toBe(true);
    expect(engine.getSnapshot().playerStamina).toBeLessThan(12);
  });

  it('회피 방향별 펀치 회피 가능 매트릭스가 맞다', () => {
    expect(DODGE_EVADE_MAP.uppercut).not.toContain('duck');
    expect(DODGE_EVADE_MAP.hook).not.toContain('left');
    expect(DODGE_EVADE_MAP.jab).toContain('left');
    const all: DodgeDirection[] = ['left', 'right', 'duck', 'leanBack'];
    for (const d of all) {
      for (const p of ['jab', 'straight', 'hook', 'uppercut'] as PunchType[]) {
        expect(dodgeEvadesPunch(d, p)).toBe(DODGE_EVADE_MAP[p].includes(d));
      }
    }
    // 리닝백은 모든 펀치를 피할 수 있지만, 더킹은 어퍼컷을 피하지 못한다
    for (const p of ['jab', 'straight', 'hook', 'uppercut'] as PunchType[]) {
      expect(dodgeEvadesPunch('leanBack', p)).toBe(true);
    }
    expect(dodgeEvadesPunch('duck', 'uppercut')).toBe(false);
  });
});
