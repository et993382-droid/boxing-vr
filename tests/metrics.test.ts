import { describe, expect, it } from 'vitest';
import {
  ASSUMED_WEIGHT_KG,
  buildSession,
  estimateCalories,
  formatClockShort,
  formatDuration,
  formatSessionDate,
  greetingForHour,
  shouldRecordSession,
  summarizeSessions,
} from '../src/core/metrics';
import { QUICK_ROUTINES, getRoutine, routineDurationLabel } from '../src/core/routines';
import { LEVEL_TEMPO_PROFILE } from '../src/core/comboCallout';
import { normalizeConfig } from '../src/core/timerMachine';
import type { Session } from '../src/core/types';

function session(dateKey: string, roundCount: number, extra: Partial<Session> = {}): Session {
  return {
    id: `s-${dateKey}-${roundCount}`,
    startedAt: '2026-12-01T00:00:00.000Z',
    endedAt: '2026-12-01T00:10:00.000Z',
    dateKey,
    routineName: '스탠다드 복싱',
    level: 'intermediate',
    coachId: 'gwanjang',
    rounds: roundCount,
    totalPlannedRounds: roundCount,
    durationSec: 600,
    calories: 80,
    punches: 100,
    completed: true,
    ...extra,
  };
}

describe('metrics — 칼로리 추정', () => {
  it('MET 공식으로 레벨별 추정 칼로리를 계산한다 (기본 체중 65kg)', () => {
    expect(ASSUMED_WEIGHT_KG).toBe(65);
    expect(estimateCalories(600, 'beginner')).toBe(68); // 6*3.5*65/200*10 = 68.25
    expect(estimateCalories(180, 'intermediate')).toBe(27); // 27.3
    expect(estimateCalories(60, 'advanced')).toBe(11); // 11.375
    expect(estimateCalories(600, 'beginner', 80)).toBe(84);
  });

  it('0 이하/비정상 시간은 0 kcal', () => {
    expect(estimateCalories(0, 'intermediate')).toBe(0);
    expect(estimateCalories(-30, 'intermediate')).toBe(0);
    expect(estimateCalories(Number.NaN, 'intermediate')).toBe(0);
  });
});

describe('metrics — 포맷', () => {
  it('formatDuration', () => {
    expect(formatDuration(0)).toBe('0초');
    expect(formatDuration(45)).toBe('45초');
    expect(formatDuration(59)).toBe('59초');
    expect(formatDuration(60)).toBe('1분');
    expect(formatDuration(179)).toBe('2분');
    expect(formatDuration(3600)).toBe('1시간');
    expect(formatDuration(5040)).toBe('1시간 24분');
    expect(formatDuration(-10)).toBe('0초');
  });

  it('formatClockShort', () => {
    expect(formatClockShort(0)).toBe('0:00');
    expect(formatClockShort(5)).toBe('0:05');
    expect(formatClockShort(65)).toBe('1:05');
    expect(formatClockShort(185)).toBe('3:05');
  });

  it('formatSessionDate 는 로컬 시간대 기준 한국어 표기', () => {
    expect(formatSessionDate(new Date(2026, 11, 22, 7, 5).toISOString())).toBe('12월 22일 (화) 07:05');
    expect(formatSessionDate(new Date(2027, 0, 1, 19, 30).toISOString())).toBe('1월 1일 (금) 19:30');
    expect(formatSessionDate('not-a-date')).toBe('');
  });

  it('greetingForHour 경계값', () => {
    expect(greetingForHour(4)).toBe('좋은 저녁이에요');
    expect(greetingForHour(5)).toBe('좋은 아침이에요');
    expect(greetingForHour(11)).toBe('좋은 아침이에요');
    expect(greetingForHour(12)).toBe('좋은 오후예요');
    expect(greetingForHour(17)).toBe('좋은 오후예요');
    expect(greetingForHour(18)).toBe('좋은 저녁이에요');
    expect(greetingForHour(23)).toBe('좋은 저녁이에요');
  });
});

describe('metrics — 세션 생성·요약', () => {
  it('buildSession 이 시간·칼로리·완료 여부·날짜 키를 계산한다', () => {
    const startedAt = new Date(2026, 11, 22, 7, 0, 0);
    const endedAt = new Date(2026, 11, 22, 7, 12, 30);
    const s = buildSession({
      startedAt,
      endedAt,
      routineName: '스탠다드 복싱',
      level: 'intermediate',
      coachId: 'sangmyung',
      completedRounds: 3,
      totalPlannedRounds: 3,
      elapsedMs: 750400,
      punches: 148,
      id: 'sess-fixed',
    });
    expect(s.id).toBe('sess-fixed');
    expect(s.durationSec).toBe(750);
    expect(s.calories).toBe(estimateCalories(750, 'intermediate'));
    expect(s.dateKey).toBe('2026-12-22');
    expect(s.completed).toBe(true);
    expect(s.punches).toBe(148);
    expect(s.coachId).toBe('sangmyung');
    expect(s.startedAt).toBe(startedAt.toISOString());
    expect(s.endedAt).toBe(endedAt.toISOString());
  });

  it('buildSession 은 라운드를 다 못 채우면 completed=false, id 는 자동 생성', () => {
    const s = buildSession({
      startedAt: new Date(2026, 11, 22, 7, 0, 0),
      endedAt: new Date(2026, 11, 22, 7, 1, 0),
      routineName: '내 루틴',
      level: 'advanced',
      coachId: 'jinwoo',
      completedRounds: 1,
      totalPlannedRounds: 5,
      elapsedMs: 60000,
      punches: 0,
    });
    expect(s.completed).toBe(false);
    expect(s.rounds).toBe(1);
    expect(s.id.startsWith('sess-')).toBe(true);
  });

  it('shouldRecordSession: 라운드 1개 이상 또는 60초 이상이면 기록한다', () => {
    expect(shouldRecordSession(0, 59000)).toBe(false);
    expect(shouldRecordSession(0, 60000)).toBe(true);
    expect(shouldRecordSession(1, 1000)).toBe(true);
    expect(shouldRecordSession(0, 0)).toBe(false);
  });

  it('summarizeSessions 가 총 라운드/시간/칼로리/펀치/최장 스트릭을 합산한다', () => {
    const sessions = [
      session('2026-12-20', 3, { durationSec: 600, calories: 80, punches: 100 }),
      session('2026-12-21', 2, { durationSec: 300, calories: 40, punches: 50 }),
      session('2026-12-22', 4, { durationSec: 700, calories: 90, punches: 70 }),
    ];
    expect(summarizeSessions(sessions)).toEqual({
      totalSessions: 3,
      totalRounds: 9,
      totalDurationSec: 1600,
      totalCalories: 210,
      totalPunches: 220,
      longestStreak: 3,
    });
    expect(summarizeSessions([])).toEqual({
      totalSessions: 0,
      totalRounds: 0,
      totalDurationSec: 0,
      totalCalories: 0,
      totalPunches: 0,
      longestStreak: 0,
    });
  });
});

describe('routines — 빠른 시작 루틴 4종', () => {
  it('명세의 4종 루틴이 정확한 설정으로 들어 있다', () => {
    expect(QUICK_ROUTINES.map((r) => r.name)).toEqual([
      '입문 쉐도우',
      '스탠다드 복싱',
      'HIIT 폭풍 연타',
      '스파링 대비',
    ]);
    const [shadow, standard, hiit, sparring] = QUICK_ROUTINES;
    expect(shadow).toMatchObject({
      tag: '입문',
      level: 'beginner',
      config: { rounds: 3, roundSec: 60, restSec: 30, sets: 1 },
    });
    expect(standard).toMatchObject({
      tag: '중급',
      level: 'intermediate',
      config: { rounds: 3, roundSec: 180, restSec: 60, sets: 1 },
    });
    expect(hiit).toMatchObject({
      tag: '고강도',
      level: 'advanced',
      config: { rounds: 6, roundSec: 30, restSec: 20, sets: 1 },
    });
    expect(sparring).toMatchObject({
      tag: '고급',
      level: 'advanced',
      config: { rounds: 5, roundSec: 120, restSec: 45, sets: 1 },
    });
    for (const r of QUICK_ROUTINES) {
      expect(r.config.readySec).toBe(5);
      expect(normalizeConfig(r.config)).toEqual(r.config); // 범위 안의 유효한 설정
      expect(r.subtitle.length).toBeGreaterThan(0);
      expect(r.icon.length).toBeGreaterThan(0);
      // 빠른 시작 루틴의 기본 콤보 휴식은 루틴 난이도의 템포 프로필과 정확히 맞는다
      expect(r.config.comboIntervalSec).toBe(LEVEL_TEMPO_PROFILE[r.level].defaultGapSec);
    }
    expect(shadow.config.comboIntervalSec).toBe(2.0);
    expect(standard.config.comboIntervalSec).toBe(1.2);
    expect(hiit.config.comboIntervalSec).toBe(0.7);
    expect(sparring.config.comboIntervalSec).toBe(0.7);
  });

  it('routineDurationLabel 이 "1분 × 3R" 형식으로 표기한다', () => {
    const [shadow, standard, hiit, sparring] = QUICK_ROUTINES;
    expect(routineDurationLabel(shadow.config)).toBe('1분 × 3R');
    expect(routineDurationLabel(standard.config)).toBe('3분 × 3R');
    expect(routineDurationLabel(hiit.config)).toBe('30초 × 6R');
    expect(routineDurationLabel(sparring.config)).toBe('2분 × 5R');
    expect(
      routineDurationLabel(normalizeConfig({ rounds: 2, roundSec: 90, restSec: 0, readySec: 0, sets: 1 })),
    ).toBe('1분 30초 × 2R');
  });

  it('getRoutine 은 id 로 루틴을 찾는다', () => {
    expect(getRoutine('hiit-storm')?.name).toBe('HIIT 폭풍 연타');
    expect(getRoutine('nope')).toBeUndefined();
  });
});
