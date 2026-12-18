/**
 * 스파링 엔진: 라운드 진행 · 플레이어/AI 공방 판정 · 기보(ExchangeRecord) 기록.
 *
 * 모든 공방(플레이어 펀치, AI 펀치, AI 페인트)은 타임스탬프·좌표·자세·가드 상태·결과와
 * 함께 기록되어 바둑 기보처럼 복기(Replay)할 수 있다.
 *
 * 시계는 엔진이 소유하지 않고 호출자가 nowMs 를 넘긴다(순수 결정론 테스트 가능).
 */

import {
  PUNCH_BASE_DAMAGE,
  PUNCH_REACH_CM,
  PUNCH_RECOVERY_MS,
  PUNCH_STAMINA_COST,
  STYLE_LABELS,
  type BoxerStyle,
  type DodgeDirection,
  type GuardState,
  type HandSide,
  type PunchType,
} from '../types';
import { AI_PROFILES, BoxingAI, aiPunchReaches, type AIEvent, type AIState } from './BoxingAI';
import { mulberry32, type Rng } from './mitt';
import { ringPositions, type RingPos } from './ring';

export type MatchResult = 'win' | 'loss' | 'draw';
export type ExchangeActor = 'player' | 'ai';
export type ExchangeAction = PunchType | 'feint';
export type ExchangeResult = 'cleanHit' | 'counter' | 'guardBlock' | 'dodged' | 'miss' | 'feint';

export interface ExchangeRecord {
  /** 수 번호 (1부터) */
  index: number;
  /** 매치 시작 기준 ms */
  tMs: number;
  round: number;
  actor: ExchangeActor;
  action: ExchangeAction;
  side?: HandSide;
  result: ExchangeResult;
  damage: number;
  distanceCm: number;
  playerPos: RingPos;
  aiPos: RingPos;
  /** 타격 순간의 플레이어 가드 상태 */
  playerGuard: GuardState;
  /** 타격 순간의 AI 가드 상태 */
  aiGuard: GuardState;
  /** 타격 순간의 AI 상태 */
  aiState: AIState;
  playerHpAfter: number;
  aiHpAfter: number;
  /** AI 펀치 시점에 플레이어가 마지막 펀치를 던진 뒤 지난 시간(ms) */
  msSincePlayerPunch: number | null;
  /** 직전에 플레이어가 던진 펀치 종류 */
  lastPlayerPunch: PunchType | null;
  lastPlayerPunchSide: HandSide | null;
  /** AI 펀치를 회피한 방향 (result === 'dodged') */
  dodgeDirection?: DodgeDirection;
  playerStamina: number;
  aiStamina: number;
  note?: string;
}

export interface RoundPoints {
  round: number;
  player: number;
  ai: number;
  playerDamage: number;
  aiDamage: number;
}

export interface SparringRecord {
  version: 1;
  id: string;
  createdAt: number;
  finishedAt: number;
  style: BoxerStyle;
  styleName: string;
  rounds: number;
  roundSeconds: number;
  result: MatchResult;
  finishReason: 'decision' | 'ko';
  playerHp: number;
  aiHp: number;
  judgeScore: { player: number; ai: number };
  roundPoints: RoundPoints[];
  exchanges: ExchangeRecord[];
  durationMs: number;
}

export interface SparringConfig {
  style: BoxerStyle;
  rounds: number;
  roundSeconds: number;
  /** 라운드 사이 휴식(초) */
  breakSeconds?: number;
  /** 시드 RNG (없으면 seed 사용, 둘 다 없으면 Math.random) */
  rng?: Rng;
  seed?: number;
  maxHp?: number;
}

export type PlayerActionInput =
  | { kind: 'punch'; punch: PunchType; side?: HandSide; power?: number; timestamp: number }
  | { kind: 'dodge'; direction: DodgeDirection; timestamp: number }
  | { kind: 'guard'; up: boolean; timestamp: number };

export type SparringEvent =
  | { type: 'roundStart'; round: number; tMs: number }
  | { type: 'roundEnd'; round: number; tMs: number }
  | { type: 'matchEnd'; result: MatchResult; reason: 'decision' | 'ko'; tMs: number }
  | { type: 'exchange'; exchange: ExchangeRecord }
  | { type: 'rejected'; reason: 'too-tired' | 'not-fighting' };

export interface SparringSnapshot {
  phase: 'fighting' | 'break' | 'finished';
  round: number;
  rounds: number;
  roundSeconds: number;
  /** 현재 라운드 남은 시간(ms) */
  timeLeftMs: number;
  /** 휴식 남은 시간(ms) */
  breakLeftMs: number;
  elapsedMs: number;
  playerHp: number;
  aiHp: number;
  maxHp: number;
  playerStamina: number;
  aiStamina: number;
  playerGuard: GuardState;
  aiGuard: GuardState;
  aiState: AIState;
  distanceCm: number;
  playerPos: RingPos;
  aiPos: RingPos;
  exchangeCount: number;
  lastExchange: ExchangeRecord | null;
  result: MatchResult | null;
  finishReason: 'decision' | 'ko' | null;
  judgeScore: { player: number; ai: number } | null;
  roundPoints: RoundPoints[];
  dodging: DodgeDirection | null;
}

export interface SparringUpdate {
  snapshot: SparringSnapshot;
  events: SparringEvent[];
  /** 이번 호출로 새로 기록된 기보(수) */
  exchanges: ExchangeRecord[];
}

export const DEFAULT_BREAK_SECONDS = 5;
export const DODGE_ACTIVE_MS = 460;
const TICK_STEP_MS = 50;

/** 회피 방향이 해당 펀치를 피할 수 있는지 */
export const DODGE_EVADE_MAP: Record<PunchType, DodgeDirection[]> = {
  jab: ['left', 'right', 'leanBack'],
  straight: ['left', 'right', 'leanBack', 'duck'],
  hook: ['duck', 'leanBack'],
  uppercut: ['left', 'right', 'leanBack'],
};

export function dodgeEvadesPunch(direction: DodgeDirection, punch: PunchType): boolean {
  return DODGE_EVADE_MAP[punch].includes(direction);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class SparringEngine {
  readonly config: Required<Omit<SparringConfig, 'rng' | 'seed'>> & { style: BoxerStyle };
  private rng: Rng;
  private ai: BoxingAI;
  private startedAtMs = 0;
  private nowMs = 0;
  private lastProcessedMs = 0;
  private round = 1;
  private roundStartMs = 0;
  private roundEndMs = 0;
  private breakEndsAtMs = 0;
  private phase: 'fighting' | 'break' | 'finished' = 'fighting';

  private maxHp: number;
  private playerHp: number;
  private aiHp: number;
  private playerStamina = 100;

  private guardUp = true;
  private recoveringUntilMs = 0;
  private lastPlayerPunchAtMs: number | null = null;
  private lastPlayerPunch: PunchType | null = null;
  private lastPlayerPunchSide: HandSide | null = null;
  private lastPlayerMissAtMs: number | null = null;
  private lastDodge: { direction: DodgeDirection; startedAtMs: number; expiresAtMs: number } | null = null;

  private playerX = 0;
  private aiX = 0;

  private damageDealtByPlayer = 0;
  private damageDealtByAI = 0;
  private roundPoints: RoundPoints[] = [];
  private exchanges: ExchangeRecord[] = [];
  private judgeScore: { player: number; ai: number } | null = null;
  private result: MatchResult | null = null;
  private finishReason: 'decision' | 'ko' | null = null;
  private finishedAtMs = 0;

  private pendingEvents: SparringEvent[] = [];
  private pendingExchanges: ExchangeRecord[] = [];

  constructor(config: SparringConfig) {
    this.config = {
      style: config.style,
      rounds: config.rounds,
      roundSeconds: config.roundSeconds,
      breakSeconds: config.breakSeconds ?? DEFAULT_BREAK_SECONDS,
      maxHp: config.maxHp ?? 100,
    };
    this.maxHp = this.config.maxHp;
    this.playerHp = this.maxHp;
    this.aiHp = this.maxHp;
    this.rng = config.rng ?? (config.seed !== undefined ? mulberry32(config.seed) : Math.random);
    this.ai = new BoxingAI(config.style, this.rng, 0);
  }

  get isFinished(): boolean {
    return this.phase === 'finished';
  }

  private isFinishedPhase(): boolean {
    return this.phase === 'finished';
  }

  /** 매치 시작. nowMs는 epoch(ms) 기준 시각이어도 되고 0 기준이어도 된다. */
  start(nowMs: number): SparringUpdate {
    this.startedAtMs = nowMs;
    this.nowMs = nowMs;
    this.lastProcessedMs = nowMs;
    this.round = 1;
    this.roundStartMs = nowMs;
    this.roundEndMs = nowMs + this.config.roundSeconds * 1000;
    this.phase = 'fighting';
    this.pendingEvents = [{ type: 'roundStart', round: 1, tMs: nowMs }];
    this.pendingExchanges = [];
    return this.collect();
  }

  /** 현재 시각까지 엔진을 진행시킨다. */
  advance(nowMs: number): SparringUpdate {
    if (this.phase === 'finished') {
      this.nowMs = Math.max(this.nowMs, nowMs);
      return this.collect();
    }
    const target = Math.max(this.nowMs, nowMs);
    let t = this.lastProcessedMs;
    // 50ms 스텝으로 내부 진행 (큰 점프에도 펀치 타이밍이 어긋나지 않게)
    while (t < target) {
      t = Math.min(target, t + TICK_STEP_MS);
      this.processTick(t);
      if (this.isFinishedPhase()) break;
    }
    this.lastProcessedMs = Math.max(this.lastProcessedMs, t);
    this.nowMs = target;
    return this.collect();
  }

  /** 플레이어 입력(펀치/회피/가드)을 적용한다. */
  submitPlayerAction(input: PlayerActionInput): SparringUpdate {
    if (input.timestamp > this.nowMs) this.advance(input.timestamp);
    const t = Math.max(input.timestamp, this.nowMs);
    if (this.phase !== 'fighting') {
      this.pendingEvents.push({ type: 'rejected', reason: 'not-fighting' });
      return this.collect();
    }
    if (input.kind === 'punch') {
      this.handlePlayerPunch(input.punch, input.side, input.power ?? 1, t);
    } else if (input.kind === 'dodge') {
      this.handlePlayerDodge(input.direction, t);
    } else {
      this.guardUp = input.up;
      this.nowMs = Math.max(this.nowMs, t);
    }
    return this.collect();
  }

  private collect(): SparringUpdate {
    const events = this.pendingEvents;
    const exchanges = this.pendingExchanges;
    this.pendingEvents = [];
    this.pendingExchanges = [];
    return { snapshot: this.getSnapshot(), events, exchanges };
  }

  private processTick(t: number): void {
    this.nowMs = t;
    if (this.phase === 'break') {
      if (t >= this.breakEndsAtMs) this.startNextRound(t);
      return;
    }
    if (this.phase !== 'fighting') return;

    // 라운드 시간 종료
    if (t >= this.roundEndMs) {
      this.endRound(t);
      return;
    }

    // 회피·회수 만료
    if (this.lastDodge && t >= this.lastDodge.expiresAtMs) this.lastDodge = null;
    // 플레이어 좌우 위치 복귀
    this.playerX = this.playerX * 0.985;

    const aiCtx = {
      nowMs: t,
      playerGuard: this.computePlayerGuard(t),
      msSincePlayerPunch: this.lastPlayerPunchAtMs === null ? null : t - this.lastPlayerPunchAtMs,
      msSincePlayerMiss: this.lastPlayerMissAtMs === null ? null : t - this.lastPlayerMissAtMs,
      playerDodge: this.activeDodge(t)?.direction ?? null,
      playerStamina: this.playerStamina,
    };
    const aiResult = this.ai.tick(aiCtx);
    for (const ev of aiResult.events) {
      this.handleAIEvent(ev, t);
      if (this.isFinishedPhase()) return;
    }
  }

  private startNextRound(t: number): void {
    this.round += 1;
    this.phase = 'fighting';
    this.roundStartMs = t;
    this.roundEndMs = t + this.config.roundSeconds * 1000;
    this.playerStamina = Math.min(100, this.playerStamina + 30);
    this.guardUp = true;
    this.recoveringUntilMs = 0;
    this.lastDodge = null;
    this.damageDealtByPlayer = 0;
    this.damageDealtByAI = 0;
    this.ai.recoverBetweenRounds();
    this.pendingEvents.push({ type: 'roundStart', round: this.round, tMs: t });
  }

  private endRound(t: number): void {
    // 라운드 채점 (10점 만점제 간이)
    const pd = this.damageDealtByPlayer;
    const ad = this.damageDealtByAI;
    let playerPts = 10;
    let aiPts = 10;
    if (pd > ad) {
      aiPts = pd >= ad * 1.6 ? 8 : 9;
    } else if (ad > pd) {
      playerPts = ad >= pd * 1.6 ? 8 : 9;
    }
    this.roundPoints.push({ round: this.round, player: playerPts, ai: aiPts, playerDamage: Math.round(pd), aiDamage: Math.round(ad) });
    this.pendingEvents.push({ type: 'roundEnd', round: this.round, tMs: t });

    if (this.round >= this.config.rounds) {
      this.finishMatch(t, 'decision');
      return;
    }
    this.phase = 'break';
    this.breakEndsAtMs = t + this.config.breakSeconds * 1000;
    this.lastDodge = null;
  }

  private finishMatch(t: number, reason: 'decision' | 'ko'): void {
    if (this.phase === 'finished') return;
    this.phase = 'finished';
    this.finishedAtMs = t;
    this.nowMs = t;
    const p = this.roundPoints.reduce((s, r) => s + r.player, 0);
    const a = this.roundPoints.reduce((s, r) => s + r.ai, 0);
    this.judgeScore = { player: p, ai: a };
    if (reason === 'ko') {
      this.result = this.aiHp <= 0 && this.playerHp > 0 ? 'win' : this.playerHp <= 0 && this.aiHp > 0 ? 'loss' : this.playerHp >= this.aiHp ? 'win' : 'loss';
    } else if (p > a) {
      this.result = 'win';
    } else if (a > p) {
      this.result = 'loss';
    } else if (this.playerHp > this.aiHp) {
      this.result = 'win';
    } else if (this.aiHp > this.playerHp) {
      this.result = 'loss';
    } else {
      this.result = 'draw';
    }
    this.finishReason = reason;
    this.pendingEvents.push({ type: 'matchEnd', result: this.result, reason, tMs: t });
  }

  private activeDodge(t: number): { direction: DodgeDirection; startedAtMs: number; expiresAtMs: number } | null {
    if (!this.lastDodge) return null;
    if (t >= this.lastDodge.startedAtMs && t <= this.lastDodge.expiresAtMs) return this.lastDodge;
    return null;
  }

  private computePlayerGuard(t: number): GuardState {
    if (t < this.recoveringUntilMs) return 'recovering';
    if (this.activeDodge(t)) return 'open';
    if (!this.guardUp) return 'low';
    if (this.playerStamina < 12) return 'low';
    return 'high';
  }

  private positions() {
    return ringPositions(this.ai.getSnapshot().distanceCm, this.playerX, this.aiX);
  }

  private pushExchange(partial: Omit<ExchangeRecord, 'index' | 'playerPos' | 'aiPos' | 'aiStamina'>): ExchangeRecord {
    const aiSnap = this.ai.getSnapshot();
    const pos = this.positions();
    const record: ExchangeRecord = {
      ...partial,
      index: this.exchanges.length + 1,
      playerPos: pos.player,
      aiPos: pos.ai,
      aiGuard: partial.aiGuard,
      aiState: partial.aiState,
      aiStamina: Math.round(aiSnap.stamina),
    };
    this.exchanges.push(record);
    this.pendingExchanges.push(record);
    this.pendingEvents.push({ type: 'exchange', exchange: record });
    return record;
  }

  private sideForPunch(punch: PunchType, explicit?: HandSide): HandSide {
    if (explicit) return explicit;
    if (punch === 'jab') return 'L';
    if (punch === 'straight') return 'R';
    const last = this.lastPlayerPunchSide ?? 'L';
    return last === 'L' ? 'R' : 'L';
  }

  private handlePlayerPunch(punch: PunchType, explicitSide: HandSide | undefined, power: number, t: number): void {
    this.nowMs = Math.max(this.nowMs, t);
    const cost = PUNCH_STAMINA_COST[punch];
    if (this.playerStamina < cost) {
      this.pendingEvents.push({ type: 'rejected', reason: 'too-tired' });
      return;
    }
    this.playerStamina = Math.max(0, this.playerStamina - cost);

    const side = this.sideForPunch(punch, explicitSide);
    const aiSnapBefore = this.ai.getSnapshot();
    this.lastPlayerPunchAtMs = t;
    this.lastPlayerPunch = punch;
    this.lastPlayerPunchSide = side;
    this.recoveringUntilMs = t + PUNCH_RECOVERY_MS[punch];
    if (this.lastDodge) this.lastDodge = null; // 펀치를 던지면 회피 자세 해제

    const distance = aiSnapBefore.distanceCm;
    const clampedPower = clamp(power, 0.5, 1.25);
    const base: Omit<ExchangeRecord, 'index' | 'playerPos' | 'aiPos' | 'aiStamina'> = {
      tMs: t - this.startedAtMs,
      round: this.round,
      actor: 'player',
      action: punch,
      side,
      result: 'miss',
      damage: 0,
      distanceCm: Math.round(distance),
      playerGuard: 'recovering',
      aiGuard: aiSnapBefore.guard,
      aiState: aiSnapBefore.state,
      playerHpAfter: this.playerHp,
      aiHpAfter: this.aiHp,
      msSincePlayerPunch: 0,
      lastPlayerPunch: punch,
      lastPlayerPunchSide: side,
      playerStamina: Math.round(this.playerStamina),
    };

    // 1) 사거리 밖 → 헛스윙
    if (distance > PUNCH_REACH_CM[punch]) {
      this.lastPlayerMissAtMs = t;
      base.result = 'miss';
      base.note = 'out_of_range';
      this.pushExchange(base);
      return;
    }

    // 2) AI 방어 판정
    const profile = AI_PROFILES[this.config.style];
    let result: ExchangeResult;
    let damage = 0;
    const aiOpen = aiSnapBefore.state === 'stunned' || aiSnapBefore.guard === 'open' || aiSnapBefore.guard === 'low';

    if (aiOpen) {
      const aiAttacking = aiSnapBefore.state === 'attack' || aiSnapBefore.state === 'feint';
      result = aiAttacking ? 'counter' : 'cleanHit';
      const guardMult = aiSnapBefore.guard === 'open' ? 1.15 : 1.0;
      damage = PUNCH_BASE_DAMAGE[punch] * clampedPower * guardMult * (result === 'counter' ? 1.25 : 1);
      base.note = aiSnapBefore.state === 'stunned' ? 'stunned' : aiAttacking ? 'counter_window' : 'guard_open';
    } else {
      // 가드 하이
      const isPowerHook = punch === 'hook' || punch === 'uppercut';
      const breakChance =
        (isPowerHook ? 0.12 + 0.25 * (1 - profile.guardDiscipline) : 0.03 + 0.08 * (1 - profile.guardDiscipline)) *
        (distance <= 70 ? 1.2 : 1);
      if (this.rng() < breakChance) {
        result = 'cleanHit';
        damage = PUNCH_BASE_DAMAGE[punch] * clampedPower * 0.8;
        base.note = 'guard_break';
      } else {
        result = 'guardBlock';
        damage = 0;
        base.note = 'blocked';
      }
    }

    damage = Math.round(damage * 10) / 10;
    base.result = result;
    base.damage = damage;
    if (damage > 0) {
      this.aiHp = Math.max(0, Math.round((this.aiHp - damage) * 10) / 10);
      this.damageDealtByPlayer += damage;
      base.aiHpAfter = this.aiHp;
      const reaction = this.ai.onPlayerPunchLanded(damage, t);
      if (reaction.stunned) base.note = (base.note ? base.note + '+' : '') + 'stunned';
      else if (reaction.interrupted) base.note = (base.note ? base.note + '+' : '') + 'interrupted';
    } else {
      this.ai.onPlayerPunchBlocked(t);
    }

    this.pushExchange(base);

    // KO 판정
    if (this.aiHp <= 0) {
      this.giveCurrentRoundTo('player');
      this.finishMatch(t, 'ko');
    }
  }

  private handlePlayerDodge(direction: DodgeDirection, t: number): void {
    this.nowMs = Math.max(this.nowMs, t);
    this.lastDodge = { direction, startedAtMs: t, expiresAtMs: t + DODGE_ACTIVE_MS };
    this.playerStamina = Math.max(0, this.playerStamina - 2);
    if (direction === 'left') this.playerX = clamp(this.playerX - 0.22, -1, 1);
    else if (direction === 'right') this.playerX = clamp(this.playerX + 0.22, -1, 1);
  }

  private giveCurrentRoundTo(winner: 'player' | 'ai'): void {
    // KO로 조기 종료할 때 현재 라운드 점수를 확정한다
    if (this.roundPoints.some((r) => r.round === this.round)) return;
    this.roundPoints.push({
      round: this.round,
      player: winner === 'player' ? 10 : 8,
      ai: winner === 'ai' ? 10 : 8,
      playerDamage: Math.round(this.damageDealtByPlayer),
      aiDamage: Math.round(this.damageDealtByAI),
    });
  }

  private handleAIEvent(ev: AIEvent, t: number): void {
    const aiSnap = this.ai.getSnapshot();
    const distance = aiSnap.distanceCm;
    const pos = this.positions();

    if (ev.type === 'feint') {
      this.pushExchange({
        tMs: t - this.startedAtMs,
        round: this.round,
        actor: 'ai',
        action: 'feint',
        result: 'feint',
        damage: 0,
        distanceCm: Math.round(distance),
        playerGuard: this.computePlayerGuard(t),
        aiGuard: aiSnap.guard,
        aiState: aiSnap.state,
        playerHpAfter: this.playerHp,
        aiHpAfter: this.aiHp,
        msSincePlayerPunch: this.lastPlayerPunchAtMs === null ? null : t - this.lastPlayerPunchAtMs,
        lastPlayerPunch: this.lastPlayerPunch,
        lastPlayerPunchSide: this.lastPlayerPunchSide,
        playerStamina: Math.round(this.playerStamina),
        note: 'feint',
      });
      return;
    }
    if (ev.type !== 'punch' || !ev.punch) return;

    const punch = ev.punch;
    const isCounter = Boolean(ev.counter);
    const guardAtImpact = this.computePlayerGuard(t);
    const dodge = this.activeDodge(t);
    const msSincePlayerPunch = this.lastPlayerPunchAtMs === null ? null : t - this.lastPlayerPunchAtMs;
    const profile = AI_PROFILES[this.config.style];

    const base: Omit<ExchangeRecord, 'index' | 'playerPos' | 'aiPos' | 'aiStamina'> = {
      tMs: t - this.startedAtMs,
      round: this.round,
      actor: 'ai',
      action: punch,
      result: 'miss',
      damage: 0,
      distanceCm: Math.round(distance),
      playerGuard: guardAtImpact,
      aiGuard: aiSnap.guard,
      aiState: aiSnap.state,
      playerHpAfter: this.playerHp,
      aiHpAfter: this.aiHp,
      msSincePlayerPunch,
      lastPlayerPunch: this.lastPlayerPunch,
      lastPlayerPunchSide: this.lastPlayerPunchSide,
      playerStamina: Math.round(this.playerStamina),
    };

    // 1) 회피 성공
    if (dodge && dodgeEvadesPunch(dodge.direction, punch)) {
      base.result = 'dodged';
      base.dodgeDirection = dodge.direction;
      base.note = 'evaded';
      this.pushExchange(base);
      return;
    }

    // 2) 사거리 밖 헛스윙
    if (!aiPunchReaches(punch, distance)) {
      base.result = 'miss';
      base.note = 'ai_whiff';
      this.pushExchange(base);
      return;
    }

    // 3) 가드 블록
    if (guardAtImpact === 'high') {
      const chip = 1;
      this.playerHp = Math.max(0, Math.round((this.playerHp - chip) * 10) / 10);
      this.damageDealtByAI += chip;
      base.result = 'guardBlock';
      base.damage = chip;
      base.playerHpAfter = this.playerHp;
      base.note = 'blocked';
      this.playerStamina = Math.max(0, this.playerStamina - 1.5);
      base.playerStamina = Math.round(this.playerStamina);
      this.pushExchange(base);
      if (this.playerHp <= 0) {
        this.giveCurrentRoundTo('ai');
        this.finishMatch(t, 'ko');
      }
      return;
    }

    // 4) 클린 히트 (가드 로우/오픈/회수 중)
    let damage = PUNCH_BASE_DAMAGE[punch] * profile.power * (0.9 + this.rng() * 0.2);
    if (guardAtImpact === 'open') damage *= 1.1;
    if (isCounter) damage *= 1.25;
    damage = Math.round(damage * 10) / 10;
    this.playerHp = Math.max(0, Math.round((this.playerHp - damage) * 10) / 10);
    this.damageDealtByAI += damage;
    this.playerStamina = Math.max(0, this.playerStamina - 4);

    base.result = isCounter ? 'counter' : 'cleanHit';
    base.damage = damage;
    base.playerHpAfter = this.playerHp;
    base.playerStamina = Math.round(this.playerStamina);
    base.note = isCounter
      ? 'counter_hit'
      : guardAtImpact === 'recovering'
        ? 'recovery_lag'
        : guardAtImpact === 'low'
          ? 'guard_low'
          : 'guard_open';
    this.pushExchange(base);

    if (this.playerHp <= 0) {
      this.giveCurrentRoundTo('ai');
      this.finishMatch(t, 'ko');
    }
  }

  getSnapshot(): SparringSnapshot {
    const aiSnap = this.ai.getSnapshot();
    const pos = this.positions();
    const t = this.nowMs;
    let timeLeftMs = 0;
    let breakLeftMs = 0;
    if (this.phase === 'fighting') timeLeftMs = Math.max(0, this.roundEndMs - t);
    else if (this.phase === 'break') breakLeftMs = Math.max(0, this.breakEndsAtMs - t);

    return {
      phase: this.phase,
      round: this.round,
      rounds: this.config.rounds,
      roundSeconds: this.config.roundSeconds,
      timeLeftMs,
      breakLeftMs,
      elapsedMs: Math.max(0, t - this.startedAtMs),
      playerHp: this.playerHp,
      aiHp: this.aiHp,
      maxHp: this.maxHp,
      playerStamina: Math.round(this.playerStamina),
      aiStamina: Math.round(aiSnap.stamina),
      playerGuard: this.computePlayerGuard(t),
      aiGuard: aiSnap.guard,
      aiState: aiSnap.state,
      distanceCm: Math.round(aiSnap.distanceCm),
      playerPos: pos.player,
      aiPos: pos.ai,
      exchangeCount: this.exchanges.length,
      lastExchange: this.exchanges.length ? this.exchanges[this.exchanges.length - 1] : null,
      result: this.result,
      finishReason: this.finishReason,
      judgeScore: this.judgeScore,
      roundPoints: this.roundPoints.map((r) => ({ ...r })),
      dodging: this.activeDodge(t)?.direction ?? null,
    };
  }

  /** 지금까지의 기보를 SparringRecord로 만든다. */
  getRecord(): SparringRecord {
    const finishedAt = this.phase === 'finished' ? this.finishedAtMs : this.nowMs;
    return {
      version: 1,
      id: `spar-${this.startedAtMs}-${this.config.style}`,
      createdAt: this.startedAtMs,
      finishedAt,
      style: this.config.style,
      styleName: STYLE_LABELS[this.config.style],
      rounds: this.config.rounds,
      roundSeconds: this.config.roundSeconds,
      result: this.result ?? 'draw',
      finishReason: this.finishReason ?? 'decision',
      playerHp: this.playerHp,
      aiHp: this.aiHp,
      judgeScore: this.judgeScore ?? { player: 0, ai: 0 },
      roundPoints: this.roundPoints.map((r) => ({ ...r })),
      exchanges: this.exchanges.map((e) => ({ ...e })),
      durationMs: Math.max(0, finishedAt - this.startedAtMs),
    };
  }
}
