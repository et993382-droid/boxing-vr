/**
 * AI 복서 상태 머신 (인파이터 / 아웃복서 / 카운터).
 *
 * 상태: idle → approach/retreat → feint → attack → recover → (stunned)
 * - 인파이터: 거리를 좁혀 훅·어퍼컷 중심의 근거리 콤보
 * - 아웃복서: 원거리에서 잽·스트레이트 원투 후 뒤로 빠진다
 * - 카운터: 가드를 지키며 플레이어의 회수 지연·헛스윙·회피 순간을 노려 역습
 *
 * 모든 판단은 주입된 rng 로 결정되므로 시드를 고정하면 완전히 재현 가능하다.
 */

import {
  PUNCH_REACH_CM,
  PUNCH_STAMINA_COST,
  type BoxerStyle,
  type DodgeDirection,
  type GuardState,
  type PunchType,
} from '../types';
import type { Rng } from './mitt';

export type AIState = 'idle' | 'approach' | 'retreat' | 'feint' | 'attack' | 'recover' | 'stunned';

export interface AIProfile {
  style: BoxerStyle;
  name: string;
  preferredMinCm: number;
  preferredMaxCm: number;
  /** 이 거리 안이면 공격을 시작할 수 있다 */
  attackRangeCm: number;
  /** 0..1 */
  aggression: number;
  /** 0..1 높을수록 가드를 잘 유지하고 회수 자세가 좋다 */
  guardDiscipline: number;
  feintRate: number;
  counterRate: number;
  /** 데미지 배율 */
  power: number;
  /** 펀치 준비 시간 배율 (1보다 작으면 빠름) */
  speed: number;
  combos: PunchType[][];
  counterCombos: PunchType[][];
  recoverMs: number;
  retreatAfterCombo: boolean;
}

export const AI_PROFILES: Record<BoxerStyle, AIProfile> = {
  infighter: {
    style: 'infighter',
    name: '인파이터',
    preferredMinCm: 48,
    preferredMaxCm: 68,
    attackRangeCm: 80,
    aggression: 0.64,
    guardDiscipline: 0.55,
    feintRate: 0.12,
    counterRate: 0.25,
    power: 1.1,
    speed: 0.92,
    combos: [
      ['hook', 'hook'],
      ['uppercut', 'hook'],
      ['straight', 'hook'],
      ['hook', 'uppercut'],
      ['jab', 'hook', 'uppercut'],
    ],
    counterCombos: [
      ['hook', 'uppercut'],
      ['uppercut', 'hook'],
    ],
    recoverMs: 430,
    retreatAfterCombo: false,
  },
  outboxer: {
    style: 'outboxer',
    name: '아웃복서',
    preferredMinCm: 86,
    preferredMaxCm: 112,
    attackRangeCm: 108,
    aggression: 0.52,
    guardDiscipline: 0.75,
    feintRate: 0.2,
    counterRate: 0.2,
    power: 0.9,
    speed: 1.0,
    combos: [
      ['jab', 'straight'],
      ['jab', 'jab'],
      ['jab', 'straight', 'jab'],
      ['straight', 'jab'],
    ],
    counterCombos: [
      ['jab', 'straight'],
      ['straight'],
    ],
    recoverMs: 340,
    retreatAfterCombo: true,
  },
  counter: {
    style: 'counter',
    name: '카운터',
    preferredMinCm: 68,
    preferredMaxCm: 92,
    attackRangeCm: 100,
    aggression: 0.34,
    guardDiscipline: 0.92,
    feintRate: 0.14,
    counterRate: 0.88,
    power: 1.15,
    speed: 0.86,
    combos: [
      ['straight', 'hook'],
      ['hook', 'uppercut'],
      ['straight'],
      ['jab', 'straight', 'hook'],
    ],
    counterCombos: [
      ['straight', 'hook'],
      ['straight'],
      ['uppercut', 'hook'],
    ],
    recoverMs: 330,
    retreatAfterCombo: false,
  },
};

export interface AIBrainContext {
  nowMs: number;
  playerGuard: GuardState;
  /** 플레이어가 마지막 펀치를 던진 뒤 경과(ms), 없으면 null */
  msSincePlayerPunch: number | null;
  /** 플레이어가 마지막으로 헛스윙한 뒤 경과(ms), 없으면 null */
  msSincePlayerMiss: number | null;
  /** 플레이어가 회피 동작 중이면 그 방향 */
  playerDodge: DodgeDirection | null;
  playerStamina: number;
}

export type AIEventType = 'punch' | 'feint' | 'stepIn' | 'stepOut' | 'idle';

export interface AIEvent {
  type: AIEventType;
  tMs: number;
  punch?: PunchType;
  /** 이벤트 시점의 AI 가드 상태 */
  guard?: GuardState;
  /** 콤보 내 순번 (0부터) */
  comboStep?: number;
  /** 카운터성 펀치인지 */
  counter?: boolean;
  note?: string;
}

export interface AISnapshot {
  style: BoxerStyle;
  state: AIState;
  guard: GuardState;
  distanceCm: number;
  stamina: number;
  comboIndex: number;
  comboLength: number;
  stateEnteredAtMs: number;
  stateUntilMs: number;
  nextEventAtMs: number;
  counterPending: boolean;
}

export interface AITickResult {
  events: AIEvent[];
  snapshot: AISnapshot;
}

export const AI_DISTANCE_MIN_CM = 45;
export const AI_DISTANCE_MAX_CM = 150;

export class BoxingAI {
  readonly profile: AIProfile;
  private rng: Rng;
  private state: AIState = 'idle';
  private guardOverride: GuardState | null = null;
  private recoverGuard: GuardState = 'high';
  private distanceCm: number;
  private stamina = 100;
  private combo: PunchType[] = [];
  private comboIndex = 0;
  private counterPending = false;
  private stateEnteredAtMs: number;
  private stateUntilMs: number;
  private nextEventAtMs: number;
  private lastTickMs: number | null = null;
  private retreatTargetCm: number;

  constructor(style: BoxerStyle, rng: Rng, startMs: number) {
    this.profile = AI_PROFILES[style];
    this.rng = rng;
    this.distanceCm = style === 'infighter' ? 92 : style === 'outboxer' ? 118 : 104;
    this.retreatTargetCm = this.profile.preferredMaxCm;
    this.stateEnteredAtMs = startMs;
    this.stateUntilMs = startMs;
    this.nextEventAtMs = startMs;
    this.recoverGuard = 'high';
  }

  getSnapshot(): AISnapshot {
    return {
      style: this.profile.style,
      state: this.state,
      guard: this.computeGuard(),
      distanceCm: this.distanceCm,
      stamina: this.stamina,
      comboIndex: this.comboIndex,
      comboLength: this.combo.length,
      stateEnteredAtMs: this.stateEnteredAtMs,
      stateUntilMs: this.stateUntilMs,
      nextEventAtMs: this.nextEventAtMs,
      counterPending: this.counterPending,
    };
  }

  /** 라운드 사이 회복 */
  recoverBetweenRounds(): void {
    this.stamina = Math.min(100, this.stamina + 30);
    this.state = 'idle';
    this.combo = [];
    this.comboIndex = 0;
    this.counterPending = false;
    this.recoverGuard = 'high';
    this.nextEventAtMs = 0;
    this.stateUntilMs = 0;
  }

  private computeGuard(): GuardState {
    if (this.state === 'attack' || this.state === 'stunned') return 'open';
    if (this.state === 'recover') return this.recoverGuard;
    if (this.stamina < 20) return 'low';
    return 'high';
  }

  private setState(next: AIState, nowMs: number, untilMs: number): void {
    this.state = next;
    this.stateEnteredAtMs = nowMs;
    this.stateUntilMs = untilMs;
  }

  /** 플레이어의 펀치가 클린 히트했을 때 AI가 흔들리거나 공격을 끊는지 판정 */
  onPlayerPunchLanded(damage: number, nowMs: number): { interrupted: boolean; stunned: boolean } {
    let interrupted = false;
    let stunned = false;
    if (this.state === 'attack' || this.state === 'feint') {
      const chance = 0.25 + Math.min(0.4, damage * 0.025);
      if (this.rng() < chance) {
        interrupted = true;
        this.combo = [];
        this.comboIndex = 0;
        this.counterPending = false;
        if (this.rng() < 0.3) {
          stunned = true;
          this.setState('stunned', nowMs, nowMs + 420);
          this.nextEventAtMs = this.stateUntilMs;
        } else {
          this.recoverGuard = 'high';
          this.setState('recover', nowMs, nowMs + 340);
          this.nextEventAtMs = this.stateUntilMs;
        }
      }
    }
    return { interrupted, stunned };
  }

  /** 플레이어의 펀치가 가드에 막혔을 때 — 아웃복서는 살짝 거리를 벌 수 있다 */
  onPlayerPunchBlocked(_nowMs: number): void {
    // 현재 설계에서는 별도 상태 변화 없음 (가드 유지)
  }

  tick(ctx: AIBrainContext): AITickResult {
    const now = ctx.nowMs;
    const dtMs = this.lastTickMs === null ? 0 : Math.max(0, Math.min(200, now - this.lastTickMs));
    this.lastTickMs = now;
    const events: AIEvent[] = [];
    const profile = this.profile;

    // 스태미나 회복 (공격 중이 아닐 때)
    if (this.state !== 'attack') {
      this.stamina = Math.min(100, this.stamina + 2.4 * (dtMs / 1000));
      if (this.stamina >= 20 && this.guardOverride === 'low') this.guardOverride = null;
    }

    this.move(dtMs);

    // 1) 공격 중: 예정된 펀치 발사
    if (this.state === 'attack') {
      let guardLoop = 0;
      while (
        this.state === 'attack' &&
        this.comboIndex < this.combo.length &&
        now >= this.nextEventAtMs &&
        guardLoop < 6
      ) {
        guardLoop += 1;
        const punch = this.combo[this.comboIndex];
        const step = this.comboIndex;
        this.stamina = Math.max(0, this.stamina - PUNCH_STAMINA_COST[punch]);
        events.push({
          type: 'punch',
          tMs: now,
          punch,
          guard: 'open',
          comboStep: step,
          counter: this.counterPending && step === 0,
          note: this.counterPending && step === 0 ? '카운터' : undefined,
        });
        this.comboIndex += 1;
        if (this.comboIndex < this.combo.length) {
          const gap = Math.round((230 + this.rng() * 90) * profile.speed);
          this.nextEventAtMs = now + gap;
        } else {
          // 콤보 종료 → 회수 자세
          this.recoverGuard = this.rng() < 1 - profile.guardDiscipline ? 'low' : 'high';
          this.counterPending = false;
          this.setState('recover', now, now + profile.recoverMs);
          this.nextEventAtMs = this.stateUntilMs;
        }
      }
    }

    // 2) 페인트 종료 판정
    if (this.state === 'feint' && now >= this.stateUntilMs) {
      if (this.distanceCm <= profile.attackRangeCm + 4 && this.rng() < 0.45 + profile.aggression * 0.3) {
        if (!this.startAttack(now, events, false)) this.startApproach(now);
      } else if (this.distanceCm > profile.preferredMaxCm + 6) {
        this.startApproach(now);
      } else if (this.distanceCm < profile.preferredMinCm - 6 && profile.style !== 'infighter') {
        this.retreatTargetCm = profile.preferredMaxCm;
        this.setState('retreat', now, now + 1400);
      } else {
        this.setState('idle', now, now);
        this.nextEventAtMs = now + 220 + Math.round(this.rng() * 220);
      }
    }

    // 3) 회수 종료 → 다음 행동
    if (this.state === 'recover' && now >= this.stateUntilMs) {
      if (profile.retreatAfterCombo) {
        this.retreatTargetCm = profile.preferredMaxCm;
        this.setState('retreat', now, now + 1600);
        events.push({ type: 'stepOut', tMs: now, guard: this.computeGuard() });
      } else {
        this.setState('idle', now, now);
        this.nextEventAtMs = now + 160 + Math.round(this.rng() * 200);
      }
    }

    // 4) 스턴 종료
    if (this.state === 'stunned' && now >= this.stateUntilMs) {
      this.recoverGuard = 'high';
      this.setState('recover', now, now + 260);
      this.nextEventAtMs = this.stateUntilMs;
    }

    // 5) 접근/후퇴 도착 판정
    if (this.state === 'approach' && this.distanceCm <= profile.preferredMaxCm - 6) {
      this.setState('idle', now, now);
      this.nextEventAtMs = now + 120 + Math.round(this.rng() * 160);
    }
    if (this.state === 'retreat' && this.distanceCm >= this.retreatTargetCm) {
      this.setState('idle', now, now);
      this.nextEventAtMs = now + 160 + Math.round(this.rng() * 200);
    }

    // 6) 유휴 상태: 다음 행동 결정
    if (this.state === 'idle' && now >= this.nextEventAtMs) {
      this.decide(ctx, now, events);
    }

    return { events, snapshot: this.getSnapshot() };
  }

  private move(dtMs: number): void {
    const profile = this.profile;
    const seconds = dtMs / 1000;
    if (this.state === 'approach') {
      const speed = 62 + 42 * profile.aggression;
      this.distanceCm -= speed * seconds;
    } else if (this.state === 'retreat') {
      this.distanceCm += 78 * seconds;
    } else if (this.state === 'attack' && profile.style === 'infighter') {
      // 인파이터는 펀치를 뻗으며 반 발짝 들어간다
      this.distanceCm -= 22 * seconds;
    } else if (this.state === 'idle') {
      // 상대 거리 유지: 너무 멀면 접근, 너무 가까우면(아웃복서·카운터) 물러남
      if (this.distanceCm > profile.preferredMaxCm + 14) {
        this.startApproach(this.lastTickMs ?? 0);
      } else if (
        profile.style !== 'infighter' &&
        this.distanceCm < profile.preferredMinCm - 10 &&
        this.state === 'idle'
      ) {
        this.retreatTargetCm = profile.preferredMaxCm;
        this.setState('retreat', this.lastTickMs ?? 0, (this.lastTickMs ?? 0) + 1500);
      }
    }
    this.distanceCm = Math.max(AI_DISTANCE_MIN_CM, Math.min(AI_DISTANCE_MAX_CM, this.distanceCm));
  }

  private startApproach(now: number): void {
    this.setState('approach', now, now + 1800);
  }

  private startFeint(now: number, events: AIEvent[]): void {
    this.setState('feint', now, now + 250);
    this.nextEventAtMs = this.stateUntilMs;
    events.push({ type: 'feint', tMs: now, guard: this.computeGuard(), note: '페인트' });
  }

  private startAttack(now: number, events: AIEvent[], counter: boolean): boolean {
    const profile = this.profile;
    const pool = counter ? profile.counterCombos : profile.combos;
    // 현재 거리에서 모든 펀치가 닿는 콤보만 고른다 (사거리 밖 헛스윙 방지)
    const usable = pool.filter((combo) => combo.every((p) => PUNCH_REACH_CM[p] >= this.distanceCm - 1));
    if (usable.length === 0) return false;
    const idx = Math.floor(this.rng() * usable.length) % usable.length;
    this.combo = usable[idx];
    this.comboIndex = 0;
    this.counterPending = counter;
    const baseWindup = counter ? 210 : 300 + this.rng() * 140;
    const windup = Math.round(baseWindup * profile.speed);
    this.setState('attack', now, now + 4000);
    this.nextEventAtMs = now + windup;
    // 카운터 착수 이벤트는 별도로 남기지 않고 첫 펀치의 counter 플래그로 전달한다
    return true;
  }

  private hasCounterOpening(ctx: AIBrainContext): boolean {
    if (ctx.playerGuard === 'recovering' && ctx.msSincePlayerPunch !== null && ctx.msSincePlayerPunch <= 420) return true;
    if (ctx.msSincePlayerMiss !== null && ctx.msSincePlayerMiss <= 520) return true;
    if (ctx.playerGuard === 'low' || ctx.playerGuard === 'open') return true;
    if (ctx.playerDodge !== null) return true;
    return false;
  }

  private decide(ctx: AIBrainContext, now: number, events: AIEvent[]): void {
    const profile = this.profile;
    const r = this.rng();

    // 카운터 기회 우선
    if (this.hasCounterOpening(ctx) && r < profile.counterRate) {
      if (this.distanceCm > profile.attackRangeCm) {
        this.startApproach(now);
        return;
      }
      if (!this.startAttack(now, events, true)) this.startApproach(now);
      return;
    }

    // 사거리 안
    if (this.distanceCm <= profile.attackRangeCm + 4) {
      if (r < profile.feintRate) {
        this.startFeint(now, events);
        return;
      }
      if (r < profile.feintRate + profile.aggression + 0.2) {
        if (this.startAttack(now, events, false)) return;
        this.startApproach(now);
        return;
      }
      // 잠깐 쉬며 간격 조절
      this.nextEventAtMs = now + 240 + Math.round(this.rng() * 260);
      return;
    }

    // 사거리 밖 → 접근 (가끔 페인트)
    if (r < profile.feintRate * 0.5) {
      this.startFeint(now, events);
      return;
    }
    this.startApproach(now);
  }
}

/** 해당 펀치가 이 거리에서 닿는지 */
export function aiPunchReaches(punch: PunchType, distanceCm: number): boolean {
  return distanceCm <= PUNCH_REACH_CM[punch];
}
