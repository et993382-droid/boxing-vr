/**
 * 자율 쉐도우(Free Shadow) 모드 헬퍼 (순수 모듈, RN 의존 없음).
 *
 * 자율 모드에서는 코치 개입(콤보 콜아웃 스케줄러 · 코치 음성 · 콤보 자막 배너 · 코치 한마디)을
 * 완전히 끄고, 타이머 상태 머신의 시작 벨 · 10초 전 딱딱이 · 휴식/종료 벨만 유지한다.
 * 세션 기록 스키마는 바꾸지 않고 루틴명('자율 쉐도우')으로 자율 모드 세션을 구분한다.
 */

import { ComboCalloutController } from './comboCallout';
import { t, translate } from '../i18n';
import type { ComboPicker } from './comboPicker';
import type { CoachId, Level, TimerConfig, TimerMode } from './types';

export const FREE_SHADOW_ROUTINE_NAME = '자율 쉐도우';
export const COACH_TRAINING_ROUTINE_NAME = '코치 트레이닝';
export const FREE_SHADOW_BADGE_TEXT = '자율 쉐도우 · 코치 없음';
export const FREE_SHADOW_HINT = '코치 없이 내 페이스로 — 라운드·휴식 벨만 울려요.';
export const FREE_SHADOW_PHASE_CUES = {
  idle: FREE_SHADOW_HINT,
  ready: '곧 시작합니다 — 가드 올리고!',
  round: '자율 쉐도우 — 내 페이스로',
  clapper: '10초 남았어요!',
  rest: '휴식 — 호흡을 고르세요.',
  paused: '일시정지 — 계속하기를 누르면 이어집니다.',
  finished: '오늘 훈련 완료! 수고했어요.',
} as const;

/** 현재 로케일의 자율 쉐도우 루틴명 ('자율 쉐도우' / 'Free Shadow') */
export function getFreeShadowRoutineName(): string {
  return t('freeShadow.routineName');
}

/** 현재 로케일의 코치 트레이닝 루틴명 */
export function getCoachTrainingRoutineName(): string {
  return t('freeShadow.coachTrainingName');
}

/** 현재 로케일의 자율 쉐도우 배지 문구 */
export function getFreeShadowBadgeText(): string {
  return t('freeShadow.badgeText');
}

/** 현재 로케일의 자율 모드 페이즈 안내 문구 */
export function getFreeShadowPhaseCues(): {
  idle: string;
  ready: string;
  round: string;
  clapper: string;
  rest: string;
  paused: string;
  finished: string;
} {
  return {
    idle: t('freeShadow.hint'),
    ready: t('freeShadow.cue.ready'),
    round: t('freeShadow.cue.round'),
    clapper: t('freeShadow.cue.clapper'),
    rest: t('freeShadow.cue.rest'),
    paused: t('freeShadow.cue.paused'),
    finished: t('freeShadow.cue.finished'),
  };
}

/** 저장/입력값에서 모드를 방어적으로 해석한다. 'free' · 'drill' 이 아니면 기본 코치 모드. */
export function resolveTimerMode(value: unknown): TimerMode {
  if (value === 'free') return 'free';
  if (value === 'drill') return 'drill';
  return 'coach';
}

export function isFreeShadowConfig(config: Pick<TimerConfig, 'mode'> | null | undefined): boolean {
  return config?.mode === 'free';
}

/** 코치 모드(기본)에서만 코치 개입을 허용한다. 자율 모드에서는 항상 false. */
export function coachInterventionEnabled(mode: TimerMode | null | undefined): boolean {
  return mode !== 'free';
}

/** 코치 음성(콤보 콜아웃·10초 전 음성) 재생 허용 여부 — 자율 모드에서는 음성 토글과 무관하게 false. */
export function shouldAnnounceCoachVoice(
  mode: TimerMode | null | undefined,
  voiceEnabled: boolean,
): boolean {
  return coachInterventionEnabled(mode) && voiceEnabled === true;
}

/** 자율 모드 기본 설정 — 기존 라운드/휴식 값은 그대로 두고 mode 만 'free' 로 바꾼다. */
export function createFreeShadowConfig(base: TimerConfig): TimerConfig {
  return { ...base, mode: 'free' };
}

export interface RoundCalloutOptions {
  mode: TimerMode | null | undefined;
  picker: ComboPicker;
  roundSec: number;
  level: Level;
  recoveryGapSec?: number;
  /** 코치별 보이스 팩 길이(ms)를 쓸 코치 id */
  coachId?: CoachId | string | null;
}

/**
 * 라운드 시작 시 콜아웃 컨트롤러를 만든다.
 * 자율 모드에서는 null — 스케줄러 자체가 생기지 않으므로 콤보 콜아웃·자막·코치 음성이 전혀 나오지 않는다.
 * 코치 모드에서는 기존과 동일하게 첫 콜아웃 시각을 세팅한 컨트롤러를 돌려준다.
 */
export function createRoundCalloutController(
  options: RoundCalloutOptions,
): ComboCalloutController | null {
  if (!coachInterventionEnabled(options.mode)) return null;
  const controller = new ComboCalloutController(options.picker, options.roundSec, {
    level: options.level,
    recoveryGapSec: options.recoveryGapSec,
    coachId: options.coachId,
  });
  controller.startRound();
  return controller;
}

/** 설정 모달 적용 시 루틴 이름 결정 — 자율 모드는 항상 '자율 쉐도우'로 기록된다. */
export function nextRoutineNameAfterConfigChange(params: {
  currentName: string;
  prevMode: TimerMode;
  nextMode: TimerMode;
  configChanged: boolean;
}): string {
  const { currentName, prevMode, nextMode, configChanged } = params;
  if (nextMode === 'free') return getFreeShadowRoutineName();
  if (nextMode === 'drill') return currentName;
  if (prevMode === 'free' || prevMode === 'drill') return getCoachTrainingRoutineName();
  if (!configChanged) return currentName;
  const suffix = t('freeShadow.customSuffix');
  return currentName.endsWith(suffix) ? currentName : `${currentName} ${suffix}`;
}

/** 기록에 남은 세션 이름이 자율 모드인지 (스키마 변경 없이 루틴명으로 구분 — 한국어·영어 이름 모두 인식) */
export function isFreeShadowRoutineName(name: string | null | undefined): boolean {
  return (
    typeof name === 'string' &&
    (name.startsWith(FREE_SHADOW_ROUTINE_NAME) || name.startsWith(translate('en', 'freeShadow.routineName')))
  );
}
