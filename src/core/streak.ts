/**
 * 운동 날짜·스트릭·주간 차트 계산 (순수 모듈).
 *
 * 날짜 키는 로컬 달력 기준 'YYYY-MM-DD'.
 * 날짜 사이 간격 계산은 UTC 달력 일수로 처리해 서머타임 영향도 받지 않는다.
 */

import type { Session } from './types';
import { tKey } from '../i18n';

export const WEEKDAY_LABELS_MON = ['월', '화', '수', '목', '금', '토', '일'] as const;
export const WEEKDAY_LABELS_SUN = ['일', '월', '화', '수', '목', '금', '토'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 로컬 시간대 기준 YYYY-MM-DD */
export function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export function parseDateKey(key: string): DateParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = parseDateKey(value);
  if (!parts) return false;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return (
    d.getUTCFullYear() === parts.year &&
    d.getUTCMonth() === parts.month - 1 &&
    d.getUTCDate() === parts.day
  );
}

/** 달력 날짜를 1970-01-01 부터의 일수로 변환 (UTC 기준, DST 안전) */
export function dateKeyToDayNumber(key: string): number {
  const parts = parseDateKey(key);
  if (!parts) throw new Error(`잘못된 날짜 키: ${key}`);
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000);
}

export function dayNumberToDateKey(dayNumber: number): string {
  const d = new Date(dayNumber * 86_400_000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function addDaysKey(key: string, deltaDays: number): string {
  return dayNumberToDateKey(dateKeyToDayNumber(key) + Math.trunc(deltaDays));
}

/** 요일 인덱스 (일요일=0, 월요일=1 ... 토요일=6) */
export function weekdaySunIndex(key: string): number {
  const parts = parseDateKey(key);
  if (!parts) throw new Error(`잘못된 날짜 키: ${key}`);
  return new Date(parts.year, parts.month - 1, parts.day).getDay();
}

/** 운동한 날로 인정: 완료 라운드가 1개 이상인 세션 */
export function isActiveSession(session: Session): boolean {
  return session.rounds > 0;
}

export interface DayActivity {
  dateKey: string;
  rounds: number;
  durationSec: number;
  calories: number;
}

/** 세션들을 날짜별로 합산한다 */
export function aggregateByDay(sessions: Session[]): Record<string, DayActivity> {
  const map: Record<string, DayActivity> = {};
  for (const s of sessions) {
    if (!isDateKey(s.dateKey)) continue;
    const cur =
      map[s.dateKey] ??
      (map[s.dateKey] = { dateKey: s.dateKey, rounds: 0, durationSec: 0, calories: 0 });
    cur.rounds += Math.max(0, s.rounds);
    cur.durationSec += Math.max(0, s.durationSec);
    cur.calories += Math.max(0, s.calories);
  }
  return map;
}

function activeDateNumbers(sessions: Session[]): number[] {
  const set = new Set<number>();
  for (const s of sessions) {
    if (!isActiveSession(s) || !isDateKey(s.dateKey)) continue;
    set.add(dateKeyToDayNumber(s.dateKey));
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * 현재 연속 운동 일수.
 * - 오늘 운동했으면 오늘을 포함해 거꾸로 연속된 날 수.
 * - 오늘 아직 안 했어도 어제까지 연속이면 그 연속을 유지한 것으로 본다(오늘 안에 하면 이어짐).
 * - 어제도 안 했으면 0.
 */
export function computeCurrentStreak(sessions: Session[], todayKey: string): number {
  const active = new Set(activeDateNumbers(sessions));
  if (active.size === 0) return 0;

  let cursor = dateKeyToDayNumber(todayKey);
  if (!active.has(cursor)) {
    cursor -= 1;
    if (!active.has(cursor)) return 0;
  }
  let streak = 0;
  while (active.has(cursor)) {
    streak += 1;
    cursor -= 1;
  }
  return streak;
}

/** 지금까지 가장 길게 이어진 연속 운동 일수 */
export function computeLongestStreak(sessions: Session[]): number {
  const days = activeDateNumbers(sessions);
  if (days.length === 0) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < days.length; i++) {
    if (days[i] === days[i - 1] + 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > best) best = run;
  }
  return best;
}

export interface WeekDay {
  dateKey: string;
  /** 월~일 한 글자 라벨 */
  label: string;
  rounds: number;
  durationSec: number;
  calories: number;
  isToday: boolean;
}

/** 오늘이 속한 주의 월요일~일요일 7일 */
export function getWeekDays(sessions: Session[], todayKey: string): WeekDay[] {
  const sunIdx = weekdaySunIndex(todayKey);
  const monBased = (sunIdx + 6) % 7; // 월요일=0
  const mondayKey = addDaysKey(todayKey, -monBased);
  const byDay = aggregateByDay(sessions);

  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const dateKey = addDaysKey(mondayKey, i);
    const act = byDay[dateKey];
    days.push({
      dateKey,
      label: tKey(`weekday.${(i + 1) % 7}`),
      rounds: act?.rounds ?? 0,
      durationSec: act?.durationSec ?? 0,
      calories: act?.calories ?? 0,
      isToday: dateKey === todayKey,
    });
  }
  return days;
}

export interface RecentDay extends WeekDay {
  dayOfMonth: number;
}

/** 최근 7일 (6일 전 ~ 오늘) */
export function getLast7Days(sessions: Session[], todayKey: string): RecentDay[] {
  const byDay = aggregateByDay(sessions);
  const days: RecentDay[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const dateKey = addDaysKey(todayKey, offset);
    const act = byDay[dateKey];
    const parts = parseDateKey(dateKey)!;
    days.push({
      dateKey,
      label: tKey(`weekday.${weekdaySunIndex(dateKey)}`),
      dayOfMonth: parts.day,
      rounds: act?.rounds ?? 0,
      durationSec: act?.durationSec ?? 0,
      calories: act?.calories ?? 0,
      isToday: dateKey === todayKey,
    });
  }
  return days;
}
