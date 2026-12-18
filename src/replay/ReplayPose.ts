/**
 * 기보(수) 하나를 3D/2D 자세 프레임으로 복원한다.
 * 타임라인을 앞뒤로 넘기면 그 수의 좌표·가드·펀치 자세·피격 플래시가 그대로 재현된다.
 */

import { GUARD_LABELS, PUNCH_LABELS, type GuardState, type HandSide, type PunchType } from '../types';
import type { ExchangeRecord, SparringRecord } from '../game/SparringEngine';
import type { RingPos } from '../game/ring';
import { idlePose, type BoxerPose } from '../render/pose';
import { exchangeSummary, resultLabel } from './ReplayAnalyzer';

/** AI(상대)의 펀치 손 배정: 잽=앞손(왼손), 스트레이트=뒷손(오른손), 훅·어퍼컷은 교대 */
export function aiPunchSide(punch: PunchType, exchangeIndex: number): HandSide {
  if (punch === 'jab') return 'L';
  if (punch === 'straight') return 'R';
  return exchangeIndex % 2 === 0 ? 'L' : 'R';
}

export interface ReplayFrame {
  index: number;
  exchange: ExchangeRecord | null;
  total: number;
  playerPos: RingPos;
  aiPos: RingPos;
  playerGuard: GuardState;
  aiGuard: GuardState;
  playerPose: BoxerPose;
  aiPose: BoxerPose;
  title: string;
  summary: string;
}

export function buildReplayFrame(record: SparringRecord, index: number): ReplayFrame {
  const total = record.exchanges.length;
  const ex = total > 0 ? record.exchanges[Math.max(0, Math.min(total - 1, index))] : null;
  if (!ex) {
    return {
      index: 0,
      exchange: null,
      total: 0,
      playerPos: { x: 0, z: 0.22 },
      aiPos: { x: 0, z: 0.75 },
      playerGuard: 'high',
      aiGuard: 'high',
      playerPose: idlePose('high'),
      aiPose: idlePose('high'),
      title: '기록된 공방이 없습니다',
      summary: '',
    };
  }

  const playerPose = idlePose(ex.playerGuard);
  const aiPose = idlePose(ex.aiGuard);
  aiPose.leanX = ex.aiPos.x * 0.4;

  if (ex.actor === 'player' && ex.action !== 'feint') {
    const side: HandSide = ex.side ?? (ex.action === 'jab' ? 'L' : ex.action === 'straight' ? 'R' : 'R');
    if (side === 'L') playerPose.leftExtend = 1;
    else playerPose.rightExtend = 1;
    playerPose.punch = ex.action as PunchType;
    if (ex.result === 'cleanHit' || ex.result === 'counter') {
      aiPose.flash = 1;
      aiPose.leanX = -0.35;
    } else if (ex.result === 'guardBlock') {
      aiPose.guard = 'high';
    }
  } else if (ex.actor === 'ai' && ex.action !== 'feint') {
    const side = aiPunchSide(ex.action as PunchType, ex.index);
    if (side === 'L') aiPose.leftExtend = 1;
    else aiPose.rightExtend = 1;
    aiPose.punch = ex.action as PunchType;
    if (ex.result === 'cleanHit' || ex.result === 'counter') {
      playerPose.flash = 1;
    } else if (ex.result === 'dodged') {
      if (ex.dodgeDirection === 'left') playerPose.leanX = -0.7;
      else if (ex.dodgeDirection === 'right') playerPose.leanX = 0.7;
      else if (ex.dodgeDirection === 'duck') playerPose.crouch = 1;
      else if (ex.dodgeDirection === 'leanBack') playerPose.leanZ = -0.8;
    }
  }

  const who = ex.actor === 'player' ? '플레이어' : record.styleName;
  const actionLabel = ex.action === 'feint' ? '페인트' : PUNCH_LABELS[ex.action];
  const title = `#${ex.index} ${who} ${actionLabel} — ${resultLabel(ex.result)}`;

  return {
    index: ex.index - 1,
    exchange: ex,
    total,
    playerPos: ex.playerPos,
    aiPos: ex.aiPos,
    playerGuard: ex.playerGuard,
    aiGuard: ex.aiGuard,
    playerPose,
    aiPose,
    title,
    summary: `수 ${ex.index} · 라운드 ${ex.round} · ${exchangeSummary(ex)} · 거리 ${ex.distanceCm}cm · 내 가드 ${GUARD_LABELS[ex.playerGuard]} / 상대 가드 ${GUARD_LABELS[ex.aiGuard]}`,
  };
}
