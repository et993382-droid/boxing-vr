import { describe, expect, it } from 'vitest';
import {
  addDaysKey,
  aggregateByDay,
  computeCurrentStreak,
  computeLongestStreak,
  dateKeyToDayNumber,
  dayNumberToDateKey,
  getLast7Days,
  getWeekDays,
  isActiveSession,
  isDateKey,
  parseDateKey,
  toDateKey,
  weekdaySunIndex,
} from '../src/core/streak';
import type { Session } from '../src/core/types';

function makeSession(partial: Partial<Session> & { dateKey: string }): Session {
  return {
    id: `s-${partial.dateKey}-${Math.random()}`,
    startedAt: '2026-12-01T00:00:00.000Z',
    endedAt: '2026-12-01T00:10:00.000Z',
    routineName: '스탠다드 복싱',
    level: 'intermediate',
    coachId: 'gwanjang',
    rounds: 3,
    totalPlannedRounds: 3,
    durationSec: 600,
    calories: 80,
    punches: 120,
    completed: true,
    ...partial,
  };
}

describe('streak — 날짜 키 유틸', () => {
  it('로컬 날짜를 YYYY-MM-DD 로 변환한다', () => {
    expect(toDateKey(new Date(2026, 11, 22, 10, 30))).toBe('2026-12-22');
    expect(toDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(toDateKey(new Date(2026, 8, 9, 23, 59))).toBe('2026-09-09');
  });

  it('isDateKey 는 형식과 실제 달력 날짜를 모두 검사한다', () => {
    expect(isDateKey('2026-12-22')).toBe(true);
    expect(isDateKey('2024-02-29')).toBe(true);
    expect(isDateKey('2025-02-29')).toBe(false);
    expect(isDateKey('2026-02-30')).toBe(false);
    expect(isDateKey('2026-13-01')).toBe(false);
    expect(isDateKey('2026-2-3')).toBe(false);
    expect(isDateKey('')).toBe(false);
    expect(isDateKey(20261222)).toBe(false);
    expect(isDateKey(null)).toBe(false);
  });

  it('parseDateKey 는 연/월/일을 반환하고 잘못된 형식은 null', () => {
    expect(parseDateKey('2026-12-22')).toEqual({ year: 2026, month: 12, day: 22 });
    expect(parseDateKey('nope')).toBeNull();
  });

  it('달력 일수 변환과 addDaysKey 가 월/연/윤년 경계를 처리한다', () => {
    expect(dateKeyToDayNumber('2026-12-23') - dateKeyToDayNumber('2026-12-22')).toBe(1);
    expect(dayNumberToDateKey(dateKeyToDayNumber('2026-12-22'))).toBe('2026-12-22');
    expect(addDaysKey('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysKey('2025-02-28', 1)).toBe('2025-03-01');
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysKey('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDaysKey('2026-12-22', 7)).toBe('2026-12-29');
  });

  it('요일 인덱스(일=0)가 맞다', () => {
    expect(weekdaySunIndex('2026-12-22')).toBe(2); // 화요일
    expect(weekdaySunIndex('2026-12-20')).toBe(0); // 일요일
    expect(weekdaySunIndex('2026-12-21')).toBe(1); // 월요일
    expect(weekdaySunIndex('2026-12-26')).toBe(6); // 토요일
  });
});

describe('streak — 날짜별 집계', () => {
  it('같은 날짜의 여러 세션을 합산한다', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-22', rounds: 3, durationSec: 600, calories: 80 }),
      makeSession({ dateKey: '2026-12-22', rounds: 2, durationSec: 300, calories: 40 }),
      makeSession({ dateKey: '2026-12-21', rounds: 1, durationSec: 120, calories: 15 }),
    ];
    const byDay = aggregateByDay(sessions);
    expect(byDay['2026-12-22']).toEqual({
      dateKey: '2026-12-22',
      rounds: 5,
      durationSec: 900,
      calories: 120,
    });
    expect(byDay['2026-12-21'].rounds).toBe(1);
  });

  it('잘못된 날짜 키를 가진 세션은 집계에서 제외한다', () => {
    const byDay = aggregateByDay([makeSession({ dateKey: '2026-02-30' })]);
    expect(Object.keys(byDay)).toHaveLength(0);
  });

  it('운동한 날은 완료 라운드가 1개 이상인 세션만 해당한다', () => {
    expect(isActiveSession(makeSession({ dateKey: '2026-12-22', rounds: 1 }))).toBe(true);
    expect(isActiveSession(makeSession({ dateKey: '2026-12-22', rounds: 0, durationSec: 300 }))).toBe(false);
  });
});

describe('streak — 현재 연속 일수', () => {
  const today = '2026-12-22';

  it('기록이 없으면 0', () => {
    expect(computeCurrentStreak([], today)).toBe(0);
  });

  it('오늘까지 3일 연속이면 3', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-20' }),
      makeSession({ dateKey: '2026-12-21' }),
      makeSession({ dateKey: '2026-12-22' }),
    ];
    expect(computeCurrentStreak(sessions, today)).toBe(3);
  });

  it('오늘 아직 안 했어도 어제까지 연속이면 유지한다', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-19' }),
      makeSession({ dateKey: '2026-12-20' }),
      makeSession({ dateKey: '2026-12-21' }),
    ];
    expect(computeCurrentStreak(sessions, today)).toBe(3);
  });

  it('어제도 안 했으면 0', () => {
    const sessions = [makeSession({ dateKey: '2026-12-20' }), makeSession({ dateKey: '2026-12-19' })];
    expect(computeCurrentStreak(sessions, today)).toBe(0);
  });

  it('중간에 빠진 날이 있으면 끊어서 센다', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-19' }),
      makeSession({ dateKey: '2026-12-20' }),
      makeSession({ dateKey: '2026-12-22' }),
    ];
    expect(computeCurrentStreak(sessions, today)).toBe(1);
  });

  it('같은 날 여러 세션이나 라운드 0 세션은 연속 일수에 중복·오염을 주지 않는다', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-21' }),
      makeSession({ dateKey: '2026-12-21' }),
      makeSession({ dateKey: '2026-12-22', rounds: 0, durationSec: 40 }),
    ];
    expect(computeCurrentStreak(sessions, today)).toBe(1);
  });

  it('연말·연초를 넘어가는 연속도 이어서 센다', () => {
    const sessions = [makeSession({ dateKey: '2026-12-30' }), makeSession({ dateKey: '2026-12-31' }), makeSession({ dateKey: '2027-01-01' })];
    expect(computeCurrentStreak(sessions, '2027-01-01')).toBe(3);
  });
});

describe('streak — 최장 연속 일수', () => {
  it('기록이 없으면 0, 하루면 1', () => {
    expect(computeLongestStreak([])).toBe(0);
    expect(computeLongestStreak([makeSession({ dateKey: '2026-12-22' })])).toBe(1);
  });

  it('가장 긴 연속 구간을 반환한다', () => {
    const sessions = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'].map(
      (dateKey) => makeSession({ dateKey }),
    );
    expect(computeLongestStreak(sessions)).toBe(4);
  });

  it('중복 세션과 라운드 0 세션은 무시한다', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-01' }),
      makeSession({ dateKey: '2026-12-01' }),
      makeSession({ dateKey: '2026-12-02' }),
      makeSession({ dateKey: '2026-12-03', rounds: 0 }),
      makeSession({ dateKey: '2026-12-04' }),
    ];
    expect(computeLongestStreak(sessions)).toBe(2);
  });
});

describe('streak — 이번 주(월~일) / 최근 7일', () => {
  it('화요일 기준: 월요일 시작 ~ 일요일 끝, 오늘 위치가 맞다', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-21', rounds: 3, durationSec: 400, calories: 50 }),
      makeSession({ dateKey: '2026-12-22', rounds: 4, durationSec: 500, calories: 60 }),
      makeSession({ dateKey: '2026-12-27', rounds: 2, durationSec: 200, calories: 20 }),
      makeSession({ dateKey: '2026-12-20', rounds: 9, durationSec: 900, calories: 90 }), // 지난주 일요일
    ];
    const week = getWeekDays(sessions, '2026-12-22');
    expect(week.map((d) => d.dateKey)).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ]);
    expect(week.map((d) => d.label)).toEqual(['월', '화', '수', '목', '금', '토', '일']);
    expect(week.map((d) => d.rounds)).toEqual([3, 4, 0, 0, 0, 0, 2]);
    expect(week.map((d) => d.isToday)).toEqual([false, true, false, false, false, false, false]);
    expect(week.reduce((a, b) => a + b.rounds, 0)).toBe(9);
  });

  it('일요일은 그 주의 월요일부터 센다 (다음 주로 넘기지 않음)', () => {
    const week = getWeekDays([], '2026-12-27');
    expect(week[0].dateKey).toBe('2026-12-21');
    expect(week[6].dateKey).toBe('2026-12-27');
    expect(week[6].isToday).toBe(true);
  });

  it('월요일은 그 날이 주의 시작이다', () => {
    const week = getWeekDays([], '2026-12-21');
    expect(week[0].dateKey).toBe('2026-12-21');
    expect(week[0].isToday).toBe(true);
    expect(week[6].dateKey).toBe('2026-12-27');
  });

  it('최근 7일은 6일 전부터 오늘까지, 요일 라벨과 일자를 포함한다', () => {
    const sessions = [
      makeSession({ dateKey: '2026-12-16', rounds: 1, durationSec: 60, calories: 10 }),
      makeSession({ dateKey: '2026-12-22', rounds: 3, durationSec: 200, calories: 30 }),
      makeSession({ dateKey: '2026-12-15', rounds: 5 }), // 7일 범위 밖
    ];
    const days = getLast7Days(sessions, '2026-12-22');
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.dateKey)).toEqual([
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
    ]);
    expect(days[0].label).toBe('수');
    expect(days[6].label).toBe('화');
    expect(days[6].dayOfMonth).toBe(22);
    expect(days[6].isToday).toBe(true);
    expect(days[0].rounds).toBe(1);
    expect(days[6].rounds).toBe(3);
    expect(days[1].rounds).toBe(0);
  });
});
