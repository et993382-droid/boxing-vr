/**
 * 세션 요약 지표·칼로리 추정·표시 포맷 (순수 모듈).
 */

import { isDrillId } from './drills';
import { createId } from './ids';
import { computeLongestStreak, toDateKey } from './streak';
import { t, tKey } from '../i18n';
import type { CoachId, DrillId, Level, Session } from './types';

/** 운동 강도별 MET (복싱 트레이닝 기준 추정치) */
export const LEVEL_MET: Record<Level, number> = {
  beginner: 6.0,
  intermediate: 8.0,
  advanced: 10.0,
};

/** 칼로리 추정에 쓰는 가정 체중(kg) — 화면에 '추정'으로 표기한다 */
export const ASSUMED_WEIGHT_KG = 65;

/** MET 공식: kcal = MET × 3.5 × 체중(kg) / 200 × 분 */
export function estimateCalories(
  durationSec: number,
  level: Level,
  weightKg: number = ASSUMED_WEIGHT_KG,
): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  const met = LEVEL_MET[level] ?? LEVEL_MET.intermediate;
  const minutes = durationSec / 60;
  const kcal = (met * 3.5 * weightKg * minutes) / 200;
  if (!Number.isFinite(kcal) || kcal <= 0) return 0;
  return Math.round(kcal);
}

/** 초 → '45초' / '12분' / '1시간 24분' / '2시간' (en: '45s' / '12m' / '1h 24m') */
export function formatDuration(totalSec: number): string {
  const sec = Number.isFinite(totalSec) ? Math.max(0, Math.round(totalSec)) : 0;
  if (sec < 60) return t('common.seconds', { sec });
  const totalMin = Math.floor(sec / 60);
  if (totalMin < 60) return t('common.minutes', { min: totalMin });
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? t('common.hoursMinutes', { h, m }) : t('common.hours', { h });
}

/** ISO 시각 → '12월 22일 (화) 07:10' (로컬 시간대) */
export function formatSessionDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mm = d.getMonth() + 1;
  const dd = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return t('date.sessionDate', {
    month: tKey(`month.${mm}`),
    day: dd,
    weekday: tKey(`weekday.${d.getDay()}`),
    hh,
    mi,
  });
}

/** '3:05' 형태의 짧은 시간 표기 (세션 리스트용) */
export function formatClockShort(totalSec: number): string {
  const sec = Number.isFinite(totalSec) ? Math.max(0, Math.round(totalSec)) : 0;
  const mm = Math.floor(sec / 60);
  const ss = sec % 60;
  return `${mm}:${String(ss).padStart(2, '0')}`;
}

export interface SessionSummary {
  totalSessions: number;
  totalRounds: number;
  totalDurationSec: number;
  totalCalories: number;
  totalPunches: number;
  longestStreak: number;
}

export function summarizeSessions(sessions: Session[]): SessionSummary {
  let totalRounds = 0;
  let totalDurationSec = 0;
  let totalCalories = 0;
  let totalPunches = 0;
  for (const s of sessions) {
    totalRounds += Math.max(0, s.rounds);
    totalDurationSec += Math.max(0, s.durationSec);
    totalCalories += Math.max(0, s.calories);
    totalPunches += Math.max(0, s.punches);
  }
  return {
    totalSessions: sessions.length,
    totalRounds,
    totalDurationSec,
    totalCalories,
    totalPunches,
    longestStreak: computeLongestStreak(sessions),
  };
}

export interface BuildSessionInput {
  startedAt: Date;
  endedAt: Date;
  routineName: string;
  level: Level;
  coachId: CoachId;
  completedRounds: number;
  totalPlannedRounds: number;
  elapsedMs: number;
  punches: number;
  /** 명시하지 않으면 종료 시각 기반으로 만든다 */
  id?: string;
  /** 드릴 모드 세션이면 드릴 id (옵셔널) */
  drillId?: DrillId;
  /** 드릴 표시 이름 (옵셔널) */
  drillName?: string;
}

/** 타이머 종료 시 저장할 Session 객체를 만든다. */
export function buildSession(input: BuildSessionInput): Session {
  const durationSec = Math.max(0, Math.round(input.elapsedMs / 1000));
  const rounds = Math.max(0, Math.trunc(input.completedRounds));
  const totalPlannedRounds = Math.max(0, Math.trunc(input.totalPlannedRounds));
  const calories = estimateCalories(durationSec, input.level);
  const session: Session = {
    id: input.id ?? createId('sess', input.endedAt.getTime()),
    startedAt: input.startedAt.toISOString(),
    endedAt: input.endedAt.toISOString(),
    dateKey: toDateKey(input.endedAt),
    routineName: input.routineName,
    level: input.level,
    coachId: input.coachId,
    rounds,
    totalPlannedRounds,
    durationSec,
    calories,
    punches: Math.max(0, Math.trunc(input.punches)),
    completed: totalPlannedRounds > 0 && rounds >= totalPlannedRounds,
  };
  if (isDrillId(input.drillId)) {
    session.drillId = input.drillId;
    const drillName = typeof input.drillName === 'string' ? input.drillName.trim().slice(0, 40) : '';
    if (drillName) session.drillName = drillName;
  }
  return session;
}

/** 기록할 가치가 있는 세션인지 (라운드 1개 완료 또는 60초 이상 운동) */
export function shouldRecordSession(completedRounds: number, elapsedMs: number): boolean {
  return completedRounds >= 1 || elapsedMs >= 60_000;
}

/** 오늘의 인사 문구 */
export function greetingForHour(hour: number): string {
  if (hour >= 5 && hour < 12) return t('greeting.morning');
  if (hour >= 12 && hour < 18) return t('greeting.afternoon');
  return t('greeting.evening');
}
