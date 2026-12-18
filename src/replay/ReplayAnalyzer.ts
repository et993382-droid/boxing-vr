/**
 * 바둑 복기식 스파링 분석기.
 *
 * 각 기보(수 = ExchangeRecord)마다 그 순간의 자세·가드 빈틈·피격 원인을 코칭 코멘트로 만들고,
 * 매치 전체의 약점을 집계한다.
 */

import {
  DODGE_LABELS,
  GUARD_LABELS,
  HAND_LABELS,
  PUNCH_LABELS,
  PUNCH_REACH_CM,
  type DodgeDirection,
  type GuardState,
  type PunchType,
} from '../types';
import type { AIState } from '../game/BoxingAI';
import type { ExchangeRecord, SparringRecord } from '../game/SparringEngine';

export type InsightSeverity = 'good' | 'info' | 'warn' | 'danger';

export interface CoachingInsight {
  exchangeIndex: number;
  title: string;
  detail: string;
  advice: string | null;
  severity: InsightSeverity;
  tags: string[];
}

const AI_STATE_LABELS: Record<AIState, string> = {
  idle: '경계',
  approach: '접근',
  retreat: '후퇴',
  feint: '페인트',
  attack: '공격 동작',
  recover: '회수 동작',
  stunned: '스턴',
};

function punchLabel(action: ExchangeRecord['action']): string {
  if (action === 'feint') return '페인트';
  return PUNCH_LABELS[action];
}

function sideLabel(side: 'L' | 'R' | undefined): string {
  return side ? `(${HAND_LABELS[side]})` : '';
}

function guardText(g: GuardState): string {
  return GUARD_LABELS[g];
}

function dodgeText(d: DodgeDirection | undefined): string {
  return d ? DODGE_LABELS[d] : '회피';
}

/** 한 수(ExchangeRecord)에 대한 코칭 인사이트를 만든다. */
export function analyzeExchange(record: SparringRecord, index: number): CoachingInsight {
  const ex = record.exchanges[index];
  if (!ex) {
    return {
      exchangeIndex: index,
      title: '기보 없음',
      detail: '이 위치에는 기록된 공방이 없습니다.',
      advice: null,
      severity: 'info',
      tags: [],
    };
  }
  const base = { exchangeIndex: index };

  // ── AI 페인트 ──────────────────────────────────────────────
  if (ex.action === 'feint') {
    return {
      ...base,
      title: '페인트',
      detail: '상대가 펀치를 넣는 척 몸을 흔들었습니다. 반응하지 말고 가드를 유지하세요.',
      advice: '페인트에 펀치를 던지지 말고, 상대의 손이 실제로 나올 때 회피·카운터를 준비하세요.',
      severity: 'info',
      tags: ['페인트', '가드유지'],
    };
  }

  // ── 플레이어의 공격 ─────────────────────────────────────────
  if (ex.actor === 'player') {
    const punch = ex.action as PunchType;
    const pLabel = PUNCH_LABELS[punch];
    if (ex.result === 'counter') {
      return {
        ...base,
        title: '카운터 성공!',
        detail: `상대가 ${AI_STATE_LABELS[ex.aiState]} 상태일 때 ${pLabel}${sideLabel(ex.side)}가 정확히 들어갔습니다. (피해 ${ex.damage})`,
        advice: '상대의 회수·공격 순간을 계속 노리세요.',
        severity: 'good',
        tags: ['카운터', '명중'],
      };
    }
    if (ex.result === 'cleanHit') {
      const note = ex.note ?? '';
      let detail = `상대 가드(${guardText(ex.aiGuard)})가 열린 순간 ${pLabel}${sideLabel(ex.side)} 적중. (피해 ${ex.damage})`;
      if (note.includes('stunned')) detail = `스턴 걸린 상대에게 ${pLabel}${sideLabel(ex.side)} 추가타 적중. (피해 ${ex.damage})`;
      else if (note.includes('guard_break')) detail = `가드(${guardText(ex.aiGuard)})를 뚫고 ${pLabel}${sideLabel(ex.side)} 적중! (피해 ${ex.damage})`;
      else if (ex.aiGuard === 'low') detail = `상대 가드가 내려가 있는 순간 ${pLabel}${sideLabel(ex.side)} 적중. (피해 ${ex.damage})`;
      else if (note.includes('guard_open')) detail = `상대가 ${AI_STATE_LABELS[ex.aiState]} 중 가드를 비운 순간 ${pLabel}${sideLabel(ex.side)} 적중. (피해 ${ex.damage})`;
      return {
        ...base,
        title: '클린 히트',
        detail,
        advice: '빈틈이 보일 때 바로 들어가는 감각이 좋습니다. 콤보로 이어가 보세요.',
        severity: 'good',
        tags: ['명중', pLabel],
      };
    }
    if (ex.result === 'guardBlock') {
      return {
        ...base,
        title: '가드에 막힘',
        detail: `${pLabel}${sideLabel(ex.side)}이(가) 상대 가드(${guardText(ex.aiGuard)})에 막혔습니다.`,
        advice: '잽으로 가드를 흔든 뒤 훅·어퍼컷으로 각을 바꾸거나, 상대가 가드를 내리는 타이밍을 노리세요.',
        severity: 'warn',
        tags: ['가드막힘', pLabel],
      };
    }
    // miss
    const reach = PUNCH_REACH_CM[punch];
    const outOfRange = ex.distanceCm > reach;
    return {
      ...base,
      title: outOfRange ? '헛스윙 — 사거리 밖' : '헛스윙',
      detail: outOfRange
        ? `거리 ${ex.distanceCm}cm, ${pLabel} 사거리 ${reach}cm 밖이었습니다.${ex.playerStamina < 25 ? ' 체력도 함께 소모됐습니다.' : ''}`
        : `${pLabel}${sideLabel(ex.side)}이(가) 빗나갔습니다. 상대가 ${AI_STATE_LABELS[ex.aiState]} 중이었습니다.`,
      advice: '한 발 앞으로 들어가서 던지거나, 사거리에 맞는 잽·스트레이트로 거리를 조절하세요.',
      severity: 'warn',
      tags: ['헛스윙', '거리'],
    };
  }

  // ── AI의 공격 ──────────────────────────────────────────────
  const punch = ex.action as PunchType;
  const pLabel = PUNCH_LABELS[punch];

  if (ex.result === 'dodged') {
    return {
      ...base,
      title: '회피 성공!',
      detail: `${dodgeText(ex.dodgeDirection)}로 상대의 ${pLabel}을(를) 피했습니다. 바로 카운터 찬스입니다.`,
      advice: '회피 직후 상대가 비어 있을 때 바로 받아치세요 (카운터 보너스).',
      severity: 'good',
      tags: ['회피', '카운터찬스'],
    };
  }
  if (ex.result === 'guardBlock') {
    return {
      ...base,
      title: '가드 블록',
      detail: `상대의 ${pLabel}을(를) 가드로 막아냈습니다. (피해 ${ex.damage})`,
      advice: '막아낸 직후가 반격 찬스 — 상대의 회수 동작을 노려 보세요.',
      severity: 'info',
      tags: ['가드', '블록'],
    };
  }
  if (ex.result === 'miss') {
    return {
      ...base,
      title: '상대 헛스윙',
      detail: `상대의 ${pLabel}이(가) 사거리 밖(${ex.distanceCm}cm)에서 빗나갔습니다.`,
      advice: '상대가 큰 동작을 한 직후가 가장 좋은 반격 타이밍입니다.',
      severity: 'good',
      tags: ['헛스윙', '기회'],
    };
  }

  // cleanHit / counter 피격
  const isCounter = ex.result === 'counter';
  const ms = ex.msSincePlayerPunch;
  const lastPunch = ex.lastPlayerPunch;
  const lastHand = ex.lastPlayerPunchSide;

  if (ex.playerGuard === 'recovering' && ms !== null && ms < 900) {
    const handText = lastHand ? HAND_LABELS[lastHand] : '손';
    const punchText = lastPunch ? `${lastHand ? HAND_LABELS[lastHand] : ''}${PUNCH_LABELS[lastPunch]}` : '펀치';
    return {
      ...base,
      title: isCounter ? '회수 지연 카운터 피격' : '회수 지연 피격',
      detail: `펀치 후 ${punchText} 회수가 ${(ms / 1000).toFixed(2)}초 늦어 상대의 ${pLabel} 허용.${isCounter ? ' 카운터를 허용했습니다.' : ''}`,
      advice: `펀치를 던진 ${handText}을(를) 턱 옆으로 즉시 회수하세요 — 가드 복귀까지 0.4초 이내가 안전합니다.`,
      severity: 'danger',
      tags: ['회수지연', '피격', pLabel],
    };
  }
  if (ex.playerGuard === 'low') {
    return {
      ...base,
      title: isCounter ? '가드 로우 카운터 피격' : '가드 내려감 피격',
      detail: `가드가 내려가 있어 상대의 ${pLabel} 정면 허용. (피해 ${ex.damage})${ex.playerStamina < 25 ? ' 체력이 떨어져 팔이 내려앉은 상태였습니다.' : ''}`,
      advice: '가드를 턱 옆에 붙이고 상대의 윈드업(어깨 움직임)을 관찰하세요. 체력이 낮을 땐 무리해서 펀치를 던지지 마세요.',
      severity: 'danger',
      tags: ['가드로우', '피격', pLabel],
    };
  }
  if (ex.playerGuard === 'open') {
    return {
      ...base,
      title: isCounter ? '가드 오픈 카운터 피격' : '가드 빈틈 피격',
      detail: `가드가 열린 순간 상대의 ${pLabel}을(를) 허용했습니다. (피해 ${ex.damage})`,
      advice: '상대가 펀치를 준비할 때는 슬립(좌/우)이나 더킹으로 피하고, 가드는 턱에 붙여 두세요.',
      severity: 'danger',
      tags: ['가드오픈', '피격', pLabel],
    };
  }
  return {
    ...base,
    title: isCounter ? `카운터 피격 — ${pLabel}` : `피격 — ${pLabel}`,
    detail: `상대의 ${pLabel}에 맞았습니다. (피해 ${ex.damage})${isCounter ? ' 상대의 카운터 타이밍이 좋았습니다.' : ''}`,
    advice: '펀치가 나오는 순간을 보고 슬립·더킹으로 피하는 연습을 해 보세요.',
    severity: 'danger',
    tags: ['피격', pLabel],
  };
}

export function analyzeAll(record: SparringRecord): CoachingInsight[] {
  return record.exchanges.map((_, i) => analyzeExchange(record, i));
}

export interface ReplaySummary {
  totalExchanges: number;
  playerPunches: number;
  playerCleanHits: number;
  playerCounters: number;
  playerBlocked: number;
  playerMissed: number;
  /** 클린 히트 / 플레이어 펀치 시도 */
  playerAccuracy: number;
  aiPunches: number;
  aiCleanHits: number;
  dodges: number;
  guardBlocks: number;
  aiWhiffs: number;
  feints: number;
  damageDealt: number;
  damageTaken: number;
  lateRecoveryCount: number;
  maxRecoveryLagMs: number | null;
  guardDownHits: number;
  topWeakness: { key: 'lateRecovery' | 'guardDown' | 'whiff' | 'blocked'; label: string; count: number } | null;
  coachingSummary: string[];
}

/** 매치 전체 복기 요약과 핵심 약점을 계산한다. */
export function summarizeReplay(record: SparringRecord): ReplaySummary {
  const ex = record.exchanges;
  const playerPunchEx = ex.filter((e) => e.actor === 'player' && e.action !== 'feint');
  const playerCleanHits = playerPunchEx.filter((e) => e.result === 'cleanHit' || e.result === 'counter').length;
  const playerCounters = playerPunchEx.filter((e) => e.result === 'counter').length;
  const playerBlocked = playerPunchEx.filter((e) => e.result === 'guardBlock').length;
  const playerMissed = playerPunchEx.filter((e) => e.result === 'miss').length;

  const aiPunchEx = ex.filter((e) => e.actor === 'ai' && e.action !== 'feint');
  const aiClean = aiPunchEx.filter((e) => e.result === 'cleanHit' || e.result === 'counter');
  const aiCleanHits = aiClean.length;
  const dodges = aiPunchEx.filter((e) => e.result === 'dodged').length;
  const guardBlocks = aiPunchEx.filter((e) => e.result === 'guardBlock').length;
  const aiWhiffs = aiPunchEx.filter((e) => e.result === 'miss').length;
  const feints = ex.filter((e) => e.action === 'feint').length;

  const damageDealt = Math.round(playerPunchEx.reduce((s, e) => s + e.damage, 0) * 10) / 10;
  const damageTaken = Math.round(aiClean.reduce((s, e) => s + e.damage, 0) * 10) / 10;

  const late = aiClean.filter(
    (e) => e.playerGuard === 'recovering' && e.msSincePlayerPunch !== null && e.msSincePlayerPunch < 900,
  );
  const lateReactions = late
    .map((e) => e.msSincePlayerPunch)
    .filter((v): v is number => v !== null);
  const maxRecoveryLagMs = lateReactions.length ? Math.max(...lateReactions) : null;
  const guardDownHits = aiClean.filter((e) => e.playerGuard === 'low' || e.playerGuard === 'open').length;

  const playerPunches = playerPunchEx.length;
  const playerAccuracy = playerPunches === 0 ? 0 : playerCleanHits / playerPunches;

  const candidates: Array<{ key: 'lateRecovery' | 'guardDown' | 'whiff' | 'blocked'; label: string; count: number }> = [
    { key: 'lateRecovery', label: '펀치 후 손 회수(가드 복귀) 지연', count: late.length },
    { key: 'guardDown', label: '가드가 내려가는 습관', count: guardDownHits },
    { key: 'whiff', label: '사거리 밖 헛스윙', count: playerMissed },
    { key: 'blocked', label: '가드에 막히는 단조로운 공격', count: playerBlocked },
  ];
  const sorted = [...candidates].sort((a, b) => b.count - a.count);
  const topWeakness = sorted[0] && sorted[0].count > 0 ? sorted[0] : null;

  const coachingSummary: string[] = [];
  coachingSummary.push(
    `플레이어 펀치 ${playerPunches}회 — 클린 히트 ${playerCleanHits}회(명중률 ${Math.round(playerAccuracy * 100)}%), 가드 블록 ${playerBlocked}회, 헛스윙 ${playerMissed}회.`,
  );
  if (late.length > 0 && maxRecoveryLagMs !== null) {
    coachingSummary.push(
      `회수 지연으로 ${late.length}회 피격 — 최대 ${(maxRecoveryLagMs / 1000).toFixed(2)}초 늦게 손이 돌아왔습니다.`,
    );
  }
  if (guardDownHits > 0) {
    coachingSummary.push(`가드가 내려가거나 열린 순간 ${guardDownHits}회 피격당했습니다.`);
  }
  coachingSummary.push(
    `상대 펀치 ${aiPunchEx.length}회 — 회피 ${dodges}회, 가드 블록 ${guardBlocks}회, 피격 ${aiCleanHits}회, 상대 헛스윙 ${aiWhiffs}회.`,
  );
  if (feints > 0) coachingSummary.push(`상대의 페인트 ${feints}회 — 페인트에 반응하지 말고 가드를 유지하세요.`);
  coachingSummary.push(`주고받은 피해: 입힌 피해 ${damageDealt} / 받은 피해 ${damageTaken}.`);
  if (topWeakness) {
    coachingSummary.push(`가장 큰 약점: ${topWeakness.label} (${topWeakness.count}회).`);
  } else {
    coachingSummary.push('뚜렷한 약점 없이 안정적인 공방을 펼쳤습니다.');
  }
  return {
    totalExchanges: ex.length,
    playerPunches,
    playerCleanHits,
    playerCounters,
    playerBlocked,
    playerMissed,
    playerAccuracy,
    aiPunches: aiPunchEx.length,
    aiCleanHits,
    dodges,
    guardBlocks,
    aiWhiffs,
    feints,
    damageDealt,
    damageTaken,
    lateRecoveryCount: late.length,
    maxRecoveryLagMs,
    guardDownHits,
    topWeakness,
    coachingSummary,
  };
}

export function resultLabel(result: ExchangeRecord['result']): string {
  switch (result) {
    case 'cleanHit':
      return '클린 히트';
    case 'counter':
      return '카운터';
    case 'guardBlock':
      return '가드 블록';
    case 'dodged':
      return '회피 성공';
    case 'miss':
      return '헛스윙';
    case 'feint':
      return '페인트';
  }
}

export function exchangeSummary(ex: ExchangeRecord): string {
  const who = ex.actor === 'player' ? '플레이어' : '상대';
  const action = ex.action === 'feint' ? '페인트' : PUNCH_LABELS[ex.action];
  const dmg = ex.damage > 0 ? ` · 피해 ${ex.damage}` : '';
  return `#${ex.index} ${who} ${action} — ${resultLabel(ex.result)}${dmg}`;
}

export function formatTimeMs(tMs: number): string {
  const totalSec = Math.max(0, tMs) / 1000;
  const m = Math.floor(totalSec / 60);
  const s = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

/** 복기 화면 타임라인 색상용 */
export function severityColor(severity: InsightSeverity): string {
  switch (severity) {
    case 'good':
      return '#22C55E';
    case 'info':
      return '#38BDF8';
    case 'warn':
      return '#F59E0B';
    case 'danger':
      return '#EF4444';
  }
}
