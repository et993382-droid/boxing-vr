/**
 * 홈 화면의 원클릭 '빠른 시작' 루틴 4종.
 */

import { LEVEL_TEMPO_PROFILE } from './comboCallout';
import type { Level, TimerConfig } from './types';

export interface Routine {
  id: string;
  name: string;
  subtitle: string;
  /** 화면에 보여 주는 난이도/강도 태그 (입문 / 중급 / 고강도 / 고급) */
  tag: string;
  /** 콤보 선택·칼로리 계산에 쓰는 레벨 */
  level: Level;
  /** Ionicons 아이콘 이름 */
  icon: string;
  config: TimerConfig;
}

export const QUICK_ROUTINES: Routine[] = [
  {
    id: 'shadow-beginner',
    name: '입문 쉐도우',
    subtitle: '가볍게 몸 풀고 폼부터',
    tag: '입문',
    level: 'beginner',
    icon: 'body-outline',
    config: {
      rounds: 3,
      roundSec: 60,
      restSec: 30,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.beginner.defaultGapSec,
      mode: 'coach',
    },
  },
  {
    id: 'standard-boxing',
    name: '스탠다드 복싱',
    subtitle: '가장 기본이자 정석 3분 라운드',
    tag: '중급',
    level: 'intermediate',
    icon: 'flame-outline',
    config: {
      rounds: 3,
      roundSec: 180,
      restSec: 60,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.intermediate.defaultGapSec,
      mode: 'coach',
    },
  },
  {
    id: 'hiit-storm',
    name: 'HIIT 폭풍 연타',
    subtitle: '30초 전력 질주, 6라운드',
    tag: '고강도',
    level: 'advanced',
    icon: 'flash-outline',
    config: {
      rounds: 6,
      roundSec: 30,
      restSec: 20,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.advanced.defaultGapSec,
      mode: 'coach',
    },
  },
  {
    id: 'sparring-prep',
    name: '스파링 대비',
    subtitle: '실전 페이스 2분 × 5라운드',
    tag: '고급',
    level: 'advanced',
    icon: 'shield-checkmark-outline',
    config: {
      rounds: 5,
      roundSec: 120,
      restSec: 45,
      readySec: 5,
      sets: 1,
      comboIntervalSec: LEVEL_TEMPO_PROFILE.advanced.defaultGapSec,
      mode: 'coach',
    },
  },
];

export function getRoutine(id: string): Routine | undefined {
  return QUICK_ROUTINES.find((r) => r.id === id);
}

/** '1분 × 3R' 처럼 라운드 길이와 수를 짧게 표기 */
export function routineDurationLabel(config: TimerConfig): string {
  const min = Math.floor(config.roundSec / 60);
  const sec = config.roundSec % 60;
  const len = min > 0 ? (sec > 0 ? `${min}분 ${sec}초` : `${min}분`) : `${sec}초`;
  return `${len} × ${config.rounds}R`;
}
