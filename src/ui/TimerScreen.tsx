/**
 * 타이머 화면 — 실전 복싱 트레이닝.
 *
 * - react-native-svg 원형 진행 링 + tabular 숫자 + 페이즈 배지(준비/라운드/휴식/완료)
 * - 라운드 중 콤보 콜아웃 배너(코치 아바타 + 큰 콤보 + 힌트), combo_tick.wav · 햅틱 · 선택형 코치 음성
 *   (사전 녹음 MP3 우선 재생, 내 콤보만 TTS 폴백)
 * - 사운드 / 음성 콜아웃 / 펀치 카운터(가속도계) 토글
 * - 라운드/휴식/준비/세트 커스텀 설정 모달
 * - expo-keep-awake 로 훈련 중 화면 꺼짐 방지
 * - 라운드 완주/종료 시 기록 자동 저장 + 완료 요약 카드
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle } from 'react-native-svg';
import { useKeepAwake } from 'expo-keep-awake';
import { Accelerometer } from 'expo-sensors';
import { colors, radius, spacing } from '../theme';
import { getCoach, pickCoachLine } from '../core/coaches';
import { comboCalloutText, getLevelLabel } from '../core/combos';
import { getCoachVoiceName } from '../audio/voiceDurations';
import {
  DRILLS,
  DrillEngine,
  getDrillOrDefault,
  getDrillSnapshot,
  isDrillConfig,
  type DrillDefinition,
  type DrillEvent,
  type DrillSnapshot,
} from '../core/drills';
import {
  MEMORY_DEFAULT_SIGNAL_SEC,
  MEMORY_DEFAULT_SPEED_SIGNAL_SEC,
  MemoryDrillEngine,
  clampMemorySignalSec,
  getMemoryDrillOrDefault,
  isMemoryDrillConfig,
  isMemoryDrillId,
  memorySequenceText,
  normalizeMemoryRoundKinds,
  resolveMemoryRoundKind,
  type DailyMemoryDrill,
  type MemoryDrillDefinition,
  type MemoryDrillEvent,
  type MemoryDrillSnapshot,
} from '../core/memoryDrills';
import { createComboPicker } from '../core/comboPicker';
import { ComboCalloutController, LEVEL_TEMPO_PROFILE, getTempoLabel } from '../core/comboCallout';
import { buildSession, shouldRecordSession } from '../core/metrics';
import { PunchDetector } from '../core/punchDetector';
import { getQuickRoutines } from '../core/routines';
import {
  createTimerState,
  finishTimer,
  formatClock,
  getRoundInfo,
  isActiveTimer,
  isRunningTimer,
  normalizeConfig,
  pauseTimer,
  phaseLabel,
  progressRatio,
  resetTimer,
  resumeTimer,
  skipPhase,
  startTimer,
  tickTimer,
  updateConfig,
  type TimerEvent,
  type TimerState,
} from '../core/timerMachine';
import {
  createRoundCalloutController,
  getFreeShadowBadgeText,
  getFreeShadowPhaseCues,
  isFreeShadowConfig,
  nextRoutineNameAfterConfigChange,
  shouldAnnounceCoachVoice,
} from '../core/freeShadow';
import type { CoachId, Combo, DrillId, Level, Session, TimerConfig, TimerMode } from '../core/types';
import { soundEngine } from '../audio/soundEngine';
import {
  announceClapperCallout,
  announceComboCallout,
  announceDrillCue,
  announceMemoryStep,
  stopVoiceCallout,
} from '../audio/voicePlayer';
import { trackWorkoutComplete, trackWorkoutStart } from '../analytics/ga4';
import { SESSION_SAVE_BANNER_COPY, type AccessLevel } from '../core/entitlement';
import { t } from '../i18n';
import { AppButton, Card, Chip, CoachAvatar, MetricCard, ToggleButton } from './components';
import { TimerConfigModal } from './TimerConfigModal';
import { DrillCards } from './DrillCards';
import {
  DrillKindTabs,
  MemoryDrillCards,
  type DrillKindTab,
} from './MemoryDrillCards';
import {
  MemoryBriefingModal,
  MemoryDrillSettingsPanel,
  MemoryRoundBanner,
} from './MemoryDrillUI';

export interface TimerRequest {
  nonce: number;
  routineName: string;
  level: Level;
  config: TimerConfig;
  autoStart: boolean;
  /** 드릴 모드 요청이면 드릴 id */
  drillId?: DrillId;
  /** '📅 오늘의 암기 드릴' 요청이면 날짜 시드로 생성된 시퀀스(브리핑·타이머 엔진이 drillId 대신 이 시퀀스를 쓴다) */
  dailyDrill?: DailyMemoryDrill;
}

export interface TimerScreenProps {
  request: TimerRequest | null;
  selectedCoachId: CoachId;
  customCombos: Combo[];
  soundEnabled: boolean;
  voiceEnabled: boolean;
  punchCounterEnabled: boolean;
  onToggleSound: (value: boolean) => void;
  onToggleVoice: (value: boolean) => void;
  onTogglePunchCounter: (value: boolean) => void;
  onSessionComplete: (session: Session) => void;
  onRunningChange?: (running: boolean) => void;
  onOpenCoach?: () => void;
  onGoHome: () => void;
  /** 클라우드 설정 + 비로그인 상태일 때 완료 요약에 로그인 유도 배너 표시 */
  loginPromptEnabled?: boolean;
  /** 완료 요약 배너의 '로그인하고 저장' → 로그인 유도 모달 열기 */
  onPressLoginPrompt?: () => void;
  /** 드릴별 접근 등급 — 타이머 안쪽 드릴 선택 카드에도 잠금 배지 · 가드를 적용 */
  getDrillAccess?: (drillId: DrillId) => AccessLevel;
  /** 잠긴 드릴을 골랐을 때 로그인/Pro 안내 모달 열기 */
  onLockedDrill?: (drillId: DrillId, name: string) => void;
  /** 자율 쉐도우 접근 등급 — 타이머 모드 칩에서 자율로 바꿀 때 가드 */
  getFreeShadowAccess?: () => AccessLevel;
  /** 잠긴 자율 쉐도우를 골랐을 때 안내 모달 열기 */
  onLockedFreeShadow?: (access: AccessLevel) => void;
  /** 코치 모드 라운드 수 상한 — 비로그인 맛보기는 1라운드(FREE_TRIAL_ROUNDS)로 제한 */
  maxRounds?: number;
}


/** 훈련 중에만 화면 꺼짐을 막는 헬퍼 컴포넌트 */
function KeepAwakeActive() {
  useKeepAwake('okboxing-timer');
  return null;
}

export function TimerScreen(props: TimerScreenProps) {
  const {
    request,
    selectedCoachId,
    customCombos,
    soundEnabled,
    voiceEnabled,
    punchCounterEnabled,
    onSessionComplete,
    onRunningChange,
  } = props;
  const { width } = useWindowDimensions();

  // ---- 타이머 & 세션 메타 -------------------------------------------------
  const defaultRoutine = getQuickRoutines()[0];
  const [meta, setMeta] = useState<{ routineName: string; level: Level; drillId?: DrillId }>({
    routineName: defaultRoutine.name,
    level: defaultRoutine.level,
  });
  const metaRef = useRef(meta);
  metaRef.current = meta;
  // 드릴 모드 대기 화면에서 고른 드릴 (다음에 드릴 모드로 전환할 때 유지)
  const [selectedDrillId, setSelectedDrillId] = useState<DrillId>(DRILLS[0].id);
  const selectedDrillIdRef = useRef<DrillId>(selectedDrillId);
  selectedDrillIdRef.current = selectedDrillId;
  // 드릴 선택 탭 — 암기 드릴(신호만) ↔ 가이드 드릴(실시간 콜아웃)
  const [drillTab, setDrillTab] = useState<DrillKindTab>('guide');
  // '📅 오늘의 암기 드릴' 활성 상태 — config.drillId(memory_basic) 대신 이 날짜 시퀀스를 쓴다
  const [dailyDrill, setDailyDrill] = useState<DailyMemoryDrill | null>(null);
  const dailyDrillRef = useRef<DailyMemoryDrill | null>(null);
  // 암기 브리핑(프리뷰) 모달 · [힌트 보기] 토글
  const [briefingVisible, setBriefingVisible] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [timer, setTimer] = useState<TimerState>(() => createTimerState(getQuickRoutines()[0].config));
  const timerRef = useRef(timer);
  const setTimerBoth = useCallback((next: TimerState) => {
    timerRef.current = next;
    setTimer(next);
  }, []);

  // 최신 props/설정을 콜백에서 안전하게 읽기 위한 ref
  const latest = useRef({ selectedCoachId, customCombos, soundEnabled, voiceEnabled, props });
  latest.current = { selectedCoachId, customCombos, soundEnabled, voiceEnabled, props };

  const [summary, setSummary] = useState<Session | null>(null);

  const [punchCount, setPunchCount] = useState(0);
  const punchCountRef = useRef(0);

  const [cueText, setCueText] = useState<string>(() => getCoach(selectedCoachId).tagline);
  const [activeCombo, setActiveCombo] = useState<{ combo: Combo; key: number } | null>(null);
  const comboKeyRef = useRef(0);
  // 가시성(opacity)은 항상 1로 고정하고, 팝 느낌만 scale로 준다.
  // (이전에는 공유 Animated.Value의 opacity를 0↔1로 흔들어 연타 시 네이티브 드라이버에서 배너가 투명하게 멈추는 버그가 있었다)
  const comboPop = useRef(new Animated.Value(1)).current;
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const calloutRef = useRef<ComboCalloutController | null>(null);
  const drillEngineRef = useRef<DrillEngine | null>(null);
  const memoryEngineRef = useRef<MemoryDrillEngine | null>(null);
  const sessionStartedAtRef = useRef<Date | null>(null);
  const finishedHandledRef = useRef(false);
  const lastTickAtRef = useRef<number>(Date.now());
  const lastRequestNonceRef = useRef<number | null>(null);
  const [configModalVisible, setConfigModalVisible] = useState(false);

  const running = isRunningTimer(timer);
  const coach = getCoach(selectedCoachId);

  // ---- [힌트 보기] 토글 (신호만 라운드) --------------------------------------
  const clearHintTimer = useCallback(() => {
    if (hintTimerRef.current !== null) {
      clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  }, []);

  // 탭하면 잠깐(3초) 보여 주고 다시 숨긴다
  const showHintTemporarily = useCallback(() => {
    clearHintTimer();
    setHintVisible(true);
    hintTimerRef.current = setTimeout(() => {
      hintTimerRef.current = null;
      setHintVisible(false);
    }, 3000);
  }, [clearHintTimer]);

  const toggleHint = useCallback(() => {
    if (hintVisible) {
      clearHintTimer();
      setHintVisible(false);
    } else {
      showHintTemporarily();
    }
  }, [hintVisible, clearHintTimer, showHintTemporarily]);

  // ---- 콤보 배너 ----------------------------------------------------------
  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const hideComboBanner = useCallback(() => {
    clearHideTimer();
    comboPop.stopAnimation();
    comboPop.setValue(1);
    setActiveCombo(null);
  }, [clearHideTimer, comboPop]);

  const showCombo = useCallback(
    (combo: Combo) => {
      // 자율 모드에서는 콤보 자막 배너·틱·코치 음성을 절대 내지 않는다.
      if (isFreeShadowConfig(timerRef.current.config)) return;
      comboKeyRef.current += 1;
      const key = comboKeyRef.current;
      setActiveCombo({ combo, key });
      const s = latest.current;
      soundEngine.play('combo_tick');
      soundEngine.haptic('light');
      if (shouldAnnounceCoachVoice(timerRef.current.config.mode, s.voiceEnabled)) {
        announceComboCallout(combo, s.selectedCoachId);
      }

      // 숨김은 애니메이션 콜백이 아니라 타이머로 관리해 연타 시 이전 타이머를 항상 취소한다.
      clearHideTimer();
      comboPop.stopAnimation();
      comboPop.setValue(0.94);
      Animated.spring(comboPop, {
        toValue: 1,
        friction: 5,
        tension: 140,
        useNativeDriver: true,
      }).start();
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        setActiveCombo((prev) => (prev && prev.key === key ? null : prev));
      }, 2800);
    },
    [clearHideTimer, comboPop],
  );

  useEffect(() => {
    return () => {
      clearHideTimer();
      comboPop.stopAnimation();
    };
  }, [clearHideTimer, comboPop]);

  // ---- 타이머 이벤트 처리 --------------------------------------------------
  const handleEvents = (events: TimerEvent[]) => {
    if (events.length === 0) return;
    const cfg = timerRef.current.config;
    const isFree = isFreeShadowConfig(cfg);
    for (const ev of events) {
      const s = latest.current;
      const coachNow = getCoach(s.selectedCoachId);
      switch (ev.type) {
        case 'roundStart': {
          soundEngine.play('bell_start');
          soundEngine.haptic('medium');
          hideComboBanner();
          if (isFree) {
            // 자율 모드: 콜아웃 스케줄러를 만들지 않는다 (코치 음성·콤보 자막·틱 없음)
            calloutRef.current = null;
            drillEngineRef.current = null;
            memoryEngineRef.current = null;
          } else if (isDrillConfig(cfg)) {
            // 드릴 모드: 라운드별 타임라인 엔진을 새로 만든다 (코치·난이도별 실측 음성 길이 반영)
            calloutRef.current = null;
            const drillId = metaRef.current.drillId ?? cfg.drillId ?? selectedDrillIdRef.current;
            const roundNumber = (Math.max(0, timerRef.current.roundIndex) % Math.max(1, cfg.rounds)) + 1;
            clearHintTimer();
            setHintVisible(false);
            if (isMemoryDrillId(drillId)) {
              // 암기 드릴: 1R 가이드 → 2R·3R 신호만 타임라인
              drillEngineRef.current = null;
              const memEngine = new MemoryDrillEngine({
                drillId,
                roundNumber,
                roundSec: cfg.roundSec,
                level: metaRef.current.level,
                coachId: s.selectedCoachId,
                guideGapSec: cfg.comboIntervalSec,
                roundKinds: cfg.memoryRoundKinds,
                signalSec: cfg.memorySignalSec,
                speedSignalSec: cfg.memorySpeedSignalSec,
                // 오늘의 암기 드릴이면 고정 시퀀스 대신 날짜 시드 시퀀스로 타임라인을 만든다
                sequence: dailyDrillRef.current?.sequence ?? undefined,
              });
              memoryEngineRef.current = memEngine;
              setCueText(memEngine.timeline.roundTitle);
            } else {
              // 가이드 드릴(PR #13): 실시간 콜아웃 타임라인 — 기존 그대로
              memoryEngineRef.current = null;
              const drill = getDrillOrDefault(drillId);
              const engine = new DrillEngine({
                drillId: drill.id,
                roundNumber,
                roundSec: cfg.roundSec,
                level: metaRef.current.level,
                coachId: s.selectedCoachId,
                recoveryGapSec: cfg.comboIntervalSec,
              });
              drillEngineRef.current = engine;
              setCueText(`${engine.timeline.roundNumber}R · ${engine.timeline.roundTitle}`);
            }
          } else {
            const picker = createComboPicker({
              level: metaRef.current.level,
              coachId: s.selectedCoachId,
              customCombos: s.customCombos,
            });
            calloutRef.current = createRoundCalloutController({
              mode: cfg.mode,
              picker,
              roundSec: cfg.roundSec,
              level: metaRef.current.level,
              recoveryGapSec: cfg.comboIntervalSec,
              coachId: s.selectedCoachId,
            });
            drillEngineRef.current = null;
            memoryEngineRef.current = null;
            setCueText(pickCoachLine(coachNow.roundCallouts, ev.round - 1));
          }
          // 첫 라운드가 실제로 시작된 순간에만 훈련 시작 이벤트를 보낸다
          if (ev.round === 1) {
            void trackWorkoutStart({
              level: metaRef.current.level,
              coachId: s.selectedCoachId,
              roundSec: cfg.roundSec,
              totalRounds: timerRef.current.totalRounds,
            });
          }
          break;
        }
        case 'roundEnd': {
          if (ev.completed) soundEngine.haptic('light');
          break;
        }
        case 'restStart': {
          if (isMemoryDrillConfig(cfg)) {
            // 암기 드릴: 다음 라운드가 신호만인지 미리 알려 준다 (휴식 중 외운 시퀀스를 떠올리게)
            const nextRound = ev.round + 1;
            const nextKind = resolveMemoryRoundKind(cfg.memoryRoundKinds, nextRound);
            setCueText(
              nextKind === 'signal'
                ? t('timer.restNextRoundSignal', { round: nextRound })
                : t('timer.restNextRoundGuide', { round: nextRound }),
            );
          } else if (!isFree) {
            setCueText(pickCoachLine(coachNow.restTips, ev.round - 1));
          }
          break;
        }
        case 'clapper': {
          // 드릴 모드에서는 드릴 타임라인(전환 벨·카운트다운·단계 안내)이 10초 전 신호를 대신한다
          if (isDrillConfig(cfg)) break;
          soundEngine.play('clapper_10s');
          soundEngine.haptic('medium');
          if (!isFree) setCueText(t('timer.clapperCue'));
          if (shouldAnnounceCoachVoice(cfg.mode, s.voiceEnabled)) announceClapperCallout(s.selectedCoachId);
          break;
        }
        case 'finished': {
          soundEngine.play('bell_end');
          soundEngine.haptic('success');
          if (!isFree) setCueText(t('timer.finishedCue'));
          break;
        }
        default:
          break;
      }
    }
  };
  const handleEventsRef = useRef(handleEvents);
  handleEventsRef.current = handleEvents;

  // ---- 드릴 이벤트 처리 (음성·벨·햅틱·팝) ----------------------------------
  // PR #9 방식 그대로: 가시성(opacity)은 항상 1로 두고 팝 느낌만 scale(comboPop)로 준다.
  const handleDrillEvents = useCallback(
    (events: DrillEvent[]) => {
      const s = latest.current;
      const cfg = timerRef.current.config;
      for (const ev of events) {
        if (ev.kind === 'countdown') {
          soundEngine.play('combo_tick');
          soundEngine.haptic('light');
          continue;
        }
        if (ev.playBell) soundEngine.play('bell_transition');
        if (ev.haptic) soundEngine.haptic(ev.haptic);
        if (ev.cue && ev.haptic === 'light') soundEngine.play('combo_tick');
        if (ev.cue && shouldAnnounceCoachVoice(cfg.mode, s.voiceEnabled)) {
          if (ev.cue.kind === 'combo') {
            announceComboCallout({ id: ev.cue.id, tokens: ev.cue.tokens ?? [] }, s.selectedCoachId);
          } else {
            announceDrillCue(ev.cue.id, s.selectedCoachId);
          }
        }
      }
      if (events.some((ev) => ev.kind !== 'countdown')) {
        comboPop.stopAnimation();
        comboPop.setValue(0.94);
        Animated.spring(comboPop, {
          toValue: 1,
          friction: 5,
          tension: 140,
          useNativeDriver: true,
        }).start();
      }
    },
    [comboPop],
  );
  const handleDrillEventsRef = useRef(handleDrillEvents);
  handleDrillEventsRef.current = handleDrillEvents;

  // ---- 암기 드릴 이벤트 처리 (가이드 음성 · 신호 비프/벨 · 팝) ----------------
  // - guide  : 코치 음성으로 동작 하나를 부른다 (+ 틱·라이트 햅틱)
  // - signal : 동작 음성 없이 신호만 — 첫 신호는 전환 벨, 이후는 짧은 비프(combo_tick) + 중간 햅틱
  // - final  : 라운드 종료 10초 전 전환 벨
  const handleMemoryEvents = useCallback(
    (events: MemoryDrillEvent[]) => {
      const s = latest.current;
      const cfg = timerRef.current.config;
      let shouldPop = false;
      for (const ev of events) {
        if (ev.kind === 'guide') {
          soundEngine.play('combo_tick');
          if (ev.haptic) soundEngine.haptic(ev.haptic);
          if (ev.stepIndex !== null && shouldAnnounceCoachVoice(cfg.mode, s.voiceEnabled)) {
            const step = memoryEngineRef.current?.timeline.steps[ev.stepIndex];
            if (step) announceMemoryStep(step, s.selectedCoachId);
          }
          shouldPop = true;
        } else if (ev.kind === 'signal') {
          if (ev.playBell) soundEngine.play('bell_transition');
          else soundEngine.play('combo_tick');
          soundEngine.haptic(ev.haptic ?? 'medium');
          shouldPop = true;
        } else if (ev.kind === 'final') {
          soundEngine.play('bell_transition');
          if (ev.haptic) soundEngine.haptic(ev.haptic);
        }
      }
      if (shouldPop) {
        comboPop.stopAnimation();
        comboPop.setValue(0.94);
        Animated.spring(comboPop, {
          toValue: 1,
          friction: 5,
          tension: 140,
          useNativeDriver: true,
        }).start();
      }
    },
    [comboPop],
  );
  const handleMemoryEventsRef = useRef(handleMemoryEvents);
  handleMemoryEventsRef.current = handleMemoryEvents;

  // ---- 세션 저장 & 완료 요약 -----------------------------------------------
  const completeWorkout = (finalState: TimerState, manual = false) => {
    if (finishedHandledRef.current) return;
    finishedHandledRef.current = true;
    calloutRef.current = null;
    drillEngineRef.current = null;
    memoryEngineRef.current = null;
    clearHintTimer();
    setHintVisible(false);
    hideComboBanner();
    stopVoiceCallout();

    const s = latest.current;
    const recordable = shouldRecordSession(finalState.completedRounds, finalState.elapsedMs);
    if (!recordable) {
      if (manual) {
        // 너무 짧은 시도는 기록하지 않고 조용히 초기화
        setTimerBoth(resetTimer(finalState));
        setCueText(getCoach(latest.current.selectedCoachId).tagline);
        setPunchCount(0);
        punchCountRef.current = 0;
        sessionStartedAtRef.current = null;
        finishedHandledRef.current = false;
      }
      return;
    }

    const endedAt = new Date();
    const startedAt = sessionStartedAtRef.current ?? new Date(endedAt.getTime() - finalState.elapsedMs);
    const isDrillSession = finalState.config.mode === 'drill';
    const sessionDrillId = isDrillSession ? metaRef.current.drillId ?? finalState.config.drillId : undefined;
    const session = buildSession({
      startedAt,
      endedAt,
      routineName: metaRef.current.routineName,
      level: metaRef.current.level,
      coachId: s.selectedCoachId,
      completedRounds: finalState.completedRounds,
      totalPlannedRounds: finalState.totalRounds,
      elapsedMs: finalState.elapsedMs,
      punches: punchCountRef.current,
      drillId: sessionDrillId,
      drillName: sessionDrillId ? metaRef.current.routineName : undefined,
    });
    s.props.onSessionComplete(session);
    void trackWorkoutComplete({
      level: session.level,
      coachId: session.coachId,
      totalRounds: session.totalPlannedRounds,
      durationSec: session.durationSec,
      punchCount: session.punches,
    });
    setSummary(session);
  };
  const completeWorkoutRef = useRef(completeWorkout);
  completeWorkoutRef.current = completeWorkout;

  // ---- 세션 시작 -----------------------------------------------------------
  const beginSession = (
    nextMeta: { routineName: string; level: Level; drillId?: DrillId },
    configInput: TimerConfig,
    autoStart: boolean,
    daily: DailyMemoryDrill | null = null,
  ) => {
    hideComboBanner();
    stopVoiceCallout();
    calloutRef.current = null;
    drillEngineRef.current = null;
    memoryEngineRef.current = null;
    // '오늘의 암기 드릴' 활성 상태 — 명시적으로 넘길 때만 유지되고, 다른 세션을 시작하면 해제된다
    dailyDrillRef.current = daily;
    setDailyDrill(daily);
    clearHintTimer();
    setHintVisible(false);
    setBriefingVisible(false);
    finishedHandledRef.current = false;
    setSummary(null);
    setPunchCount(0);
    punchCountRef.current = 0;
    sessionStartedAtRef.current = null;

    const config = normalizeConfig(configInput);
    // 드릴 모드에서만 drillId 를 메타에 남긴다 (코치·자율 모드로 전환 시 옛 드릴 id 제거)
    const drillId = config.mode === 'drill' ? nextMeta.drillId ?? config.drillId : undefined;
    const normalizedMeta = drillId
      ? { routineName: nextMeta.routineName, level: nextMeta.level, drillId }
      : { routineName: nextMeta.routineName, level: nextMeta.level };
    if (drillId) {
      setSelectedDrillId(drillId);
      setDrillTab(isMemoryDrillId(drillId) ? 'memory' : 'guide');
    }
    metaRef.current = normalizedMeta;
    setMeta(normalizedMeta);

    const base = createTimerState(config);
    if (autoStart) {
      sessionStartedAtRef.current = new Date();
      const tr = startTimer(base);
      setTimerBoth(tr.state);
      setCueText(t('timer.readyCue'));
      handleEventsRef.current(tr.events);
    } else {
      setTimerBoth(base);
      if (config.mode === 'drill' && drillId) {
        const dailyDef = daily && isMemoryDrillId(drillId) && daily.drill.id === drillId ? daily.drill : null;
        setCueText(
          dailyDef
            ? dailyDef.subtitle
            : isMemoryDrillId(drillId)
              ? getMemoryDrillOrDefault(drillId).subtitle
              : getDrillOrDefault(drillId).subtitle,
        );
      } else {
        setCueText(getCoach(latest.current.selectedCoachId).tagline);
      }
    }
  };

  // 홈의 루틴 카드에서 들어온 요청 적용
  useEffect(() => {
    if (!request) return;
    if (request.nonce === lastRequestNonceRef.current) return;
    lastRequestNonceRef.current = request.nonce;

    const applyRequest = () => {
      beginSession(
        { routineName: request.routineName, level: request.level, drillId: request.drillId },
        request.config,
        request.autoStart,
        request.dailyDrill ?? null,
      );
      // 암기 드릴은 시작 전에 프리뷰 브리핑 모달을 먼저 띄운다
      if (!request.autoStart && request.drillId && isMemoryDrillId(request.drillId)) {
        setBriefingVisible(true);
      }
    };

    if (isActiveTimer(timerRef.current)) {
      Alert.alert(t('timer.newRoutineTitle'), t('timer.newRoutineMessage'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('timer.newRoutineConfirm'), style: 'destructive', onPress: applyRequest },
      ]);
    } else {
      applyRequest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  // ---- 타이머 루프 ---------------------------------------------------------
  useEffect(() => {
    if (!running) return;
    lastTickAtRef.current = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      const delta = Math.min(Math.max(0, now - lastTickAtRef.current), 1000);
      lastTickAtRef.current = now;

      const current = timerRef.current;
      if (!isRunningTimer(current)) return;
      const tr = tickTimer(current, delta);
      if (tr.state === current) return;

      timerRef.current = tr.state;
      setTimer(tr.state);
      handleEventsRef.current(tr.events);

      const st = tr.state;
      if (st.status === 'round') {
        if (isDrillConfig(st.config)) {
          if (isMemoryDrillConfig(st.config)) {
            const memEngine = memoryEngineRef.current;
            if (memEngine) {
              const due = memEngine.poll(st.phaseElapsedMs);
              if (due.length > 0) handleMemoryEventsRef.current(due);
            }
          } else {
            const engine = drillEngineRef.current;
            if (engine) {
              const due = engine.poll(st.phaseElapsedMs);
              if (due.length > 0) handleDrillEventsRef.current(due);
            }
          }
        } else if (calloutRef.current && !isFreeShadowConfig(st.config)) {
          const due = calloutRef.current.poll(st.phaseElapsedMs);
          if (due) showCombo(due);
        }
      }
      if (st.status === 'finished' && current.status !== 'finished') {
        completeWorkoutRef.current(st);
      }
    }, 100);
    return () => clearInterval(id);
  }, [running, showCombo]);

  // ---- 펀치 카운터 (가속도계) ----------------------------------------------
  useEffect(() => {
    if (!punchCounterEnabled || !running || Platform.OS === 'web') return;
    const detector = new PunchDetector();
    let subscription: { remove: () => void } | null = null;
    try {
      Accelerometer.setUpdateInterval(50);
      subscription = Accelerometer.addListener((sample) => {
        const hit = detector.push(sample, Date.now());
        if (hit && timerRef.current.status === 'round') {
          punchCountRef.current += 1;
          setPunchCount(punchCountRef.current);
          soundEngine.haptic('light');
        }
      });
    } catch (err) {
      console.warn('[TimerScreen] accelerometer unavailable', err);
    }
    return () => {
      try {
        subscription?.remove();
      } catch {
        // ignore
      }
    };
  }, [punchCounterEnabled, running]);

  // ---- 사이드 이펙트 동기화 -------------------------------------------------
  useEffect(() => {
    soundEngine.setEnabled(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    if (!voiceEnabled) stopVoiceCallout();
  }, [voiceEnabled]);

  useEffect(() => {
    if (timer.status === 'idle' && !summary) {
      if (isDrillConfig(timer.config)) {
        const id = meta.drillId ?? timer.config.drillId;
        const dailyDef =
          dailyDrillRef.current && dailyDrillRef.current.drill.id === id ? dailyDrillRef.current.drill : null;
        setCueText(
          dailyDef
            ? dailyDef.subtitle
            : isMemoryDrillId(id)
              ? getMemoryDrillOrDefault(id).subtitle
              : getDrillOrDefault(id).subtitle,
        );
      } else {
        setCueText(getCoach(selectedCoachId).tagline);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCoachId, timer.status, summary]);

  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  useEffect(() => {
    return () => {
      stopVoiceCallout();
      if (hintTimerRef.current !== null) clearTimeout(hintTimerRef.current);
      onRunningChange?.(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- 버튼 핸들러 ---------------------------------------------------------
  const startTimerNow = () => {
    hideComboBanner();
    stopVoiceCallout();
    finishedHandledRef.current = false;
    setSummary(null);
    setPunchCount(0);
    punchCountRef.current = 0;
    sessionStartedAtRef.current = new Date();
    const tr = startTimer(timerRef.current);
    setTimerBoth(tr.state);
    setCueText(t('timer.readyCue'));
    handleEventsRef.current(tr.events);
  };

  const handleStart = () => {
    if (isActiveTimer(timerRef.current)) return;
    // 암기 드릴은 시작 전에 프리뷰 브리핑(미리 듣기 + 외웠어요, 시작!)을 먼저 보여 준다
    if (isMemoryDrillConfig(timerRef.current.config)) {
      setBriefingVisible(true);
      return;
    }
    startTimerNow();
  };

  const handleBriefingClose = () => {
    setBriefingVisible(false);
  };

  const handleBriefingStart = () => {
    setBriefingVisible(false);
    if (isActiveTimer(timerRef.current)) return;
    startTimerNow();
  };

  const handlePauseResume = () => {
    const cur = timerRef.current;
    if (!isActiveTimer(cur)) return;
    if (cur.paused) {
      setTimerBoth(resumeTimer(cur));
    } else {
      setTimerBoth(pauseTimer(cur));
      stopVoiceCallout();
    }
  };

  const handleSkip = () => {
    const cur = timerRef.current;
    if (!isActiveTimer(cur) || cur.paused) return;
    stopVoiceCallout();
    hideComboBanner();
    const tr = skipPhase(cur);
    setTimerBoth(tr.state);
    handleEventsRef.current(tr.events);
    if (tr.state.status === 'finished') completeWorkoutRef.current(tr.state, true);
  };

  const handleStop = () => {
    const cur = timerRef.current;
    if (!isActiveTimer(cur)) return;
    Alert.alert(t('timer.stopTitle'), t('timer.stopMessage'), [
      { text: t('common.keepGoing'), style: 'cancel' },
      {
        text: t('timer.stopConfirm'),
        style: 'destructive',
        onPress: () => {
          stopVoiceCallout();
          const finished = finishTimer(timerRef.current);
          setTimerBoth(finished);
          completeWorkoutRef.current(finished, true);
        },
      },
    ]);
  };

  const handleApplyConfig = (nextConfig: TimerConfig) => {
    setConfigModalVisible(false);
    let normalized = normalizeConfig(nextConfig);
    // 비로그인 맛보기: 코치 모드 라운드를 상한(1라운드)으로 막는다
    if (normalized.mode === 'coach' && props.maxRounds && normalized.rounds > props.maxRounds) {
      normalized = normalizeConfig({ ...normalized, rounds: props.maxRounds });
    }
    const prevConfig = timerRef.current.config;
    if (normalized.mode === 'drill') {
      // 모달에서 드릴 모드로 바꾼 경우: 고른 드릴(없으면 현재 드릴/첫 드릴)의 기본 설정으로 맞춘다
      const targetId =
        prevConfig.mode === 'drill'
          ? normalized.drillId ?? metaRef.current.drillId ?? selectedDrillIdRef.current
          : selectedDrillIdRef.current;
      const targetAccess = props.getDrillAccess?.(targetId) ?? 'open';
      const activeDaily = dailyDrillRef.current;
      if (activeDaily && targetId === activeDaily.drill.id) {
        // '오늘의 암기 드릴' 세팅 변경 — 날짜 시퀀스를 그대로 유지한 채 라운드·신호 설정만 반영한다
        const nextCfg =
          prevConfig.mode === 'drill' && isMemoryDrillConfig(prevConfig)
            ? { ...activeDaily.drill.defaultConfig, ...normalized, drillId: activeDaily.drill.id }
            : activeDaily.drill.defaultConfig;
        beginSession(
          {
            routineName: `${activeDaily.drill.name} · ${activeDaily.chipLabel}`,
            level: activeDaily.drill.difficulty,
            drillId: activeDaily.drill.id,
          },
          nextCfg,
          false,
          activeDaily,
        );
        setSelectedDrillId(activeDaily.drill.id);
        setDrillTab('memory');
        return;
      }
      if (targetAccess !== 'open') {
        const targetName = isMemoryDrillId(targetId)
          ? getMemoryDrillOrDefault(targetId).name
          : getDrillOrDefault(targetId).name;
        props.onLockedDrill?.(targetId, targetName);
        return;
      }
      if (isMemoryDrillId(targetId)) {
        const mem = getMemoryDrillOrDefault(targetId);
        const nextCfg =
          prevConfig.mode === 'drill' && isMemoryDrillConfig(prevConfig)
            ? { ...mem.defaultConfig, ...normalized, drillId: mem.id }
            : mem.defaultConfig;
        beginSession(
          { routineName: mem.name, level: mem.difficulty, drillId: mem.id },
          nextCfg,
          false,
        );
        setSelectedDrillId(mem.id);
        setDrillTab('memory');
        return;
      }
      const drill = getDrillOrDefault(targetId);
      if (prevConfig.mode !== 'drill') {
        beginSession(
          { routineName: drill.name, level: drill.difficulty, drillId: drill.id },
          drill.defaultConfig,
          false,
        );
      } else {
        beginSession(
          { routineName: drill.name, level: drill.difficulty, drillId: drill.id },
          { ...normalized, drillId: drill.id },
          false,
        );
      }
      setSelectedDrillId(drill.id);
      setDrillTab('guide');
      return;
    }
    if (normalized.mode === 'free') {
      const freeAccess = props.getFreeShadowAccess?.() ?? 'open';
      if (freeAccess !== 'open') {
        props.onLockedFreeShadow?.(freeAccess);
        return;
      }
    }
    const changed = JSON.stringify(normalized) !== JSON.stringify(prevConfig);
    const nextName = nextRoutineNameAfterConfigChange({
      currentName: metaRef.current.routineName,
      prevMode: prevConfig.mode,
      nextMode: normalized.mode,
      configChanged: changed,
    });
    beginSession({ routineName: nextName, level: metaRef.current.level }, normalized, false);
  };

  // 대기 중 드릴 모드: 드릴 카드를 골라 기본 설정(라운드·난이도·드릴 id)으로 대기 상태를 만든다.
  const applyDrill = (drill: DrillDefinition) => {
    const cur = timerRef.current;
    if (cur.status !== 'idle' || summary) return;
    if ((props.getDrillAccess?.(drill.id) ?? 'open') !== 'open') {
      props.onLockedDrill?.(drill.id, drill.name);
      return;
    }
    beginSession(
      { routineName: drill.name, level: drill.difficulty, drillId: drill.id },
      drill.defaultConfig,
      false,
    );
    setDrillTab('guide');
  };

  const applyMemoryDrill = (drill: MemoryDrillDefinition) => {
    const cur = timerRef.current;
    if (cur.status !== 'idle' || summary) return;
    if ((props.getDrillAccess?.(drill.id) ?? 'open') !== 'open') {
      props.onLockedDrill?.(drill.id, drill.name);
      return;
    }
    beginSession(
      { routineName: drill.name, level: drill.difficulty, drillId: drill.id },
      drill.defaultConfig,
      false,
    );
    setDrillTab('memory');
  };

  // 암기 드릴 대기 중 세팅 변경 (라운드별 가이드↔신호만 토글 · 신호 간격 3~10초)
  const handleToggleMemoryKind = (slot: number) => {
    const cur = timerRef.current;
    if (cur.status !== 'idle' || summary || !isMemoryDrillConfig(cur.config)) return;
    const kinds = normalizeMemoryRoundKinds(cur.config.memoryRoundKinds).slice();
    kinds[slot] = kinds[slot] === 'guide' ? 'signal' : 'guide';
    beginSession({ ...metaRef.current }, { ...cur.config, memoryRoundKinds: kinds }, false, dailyDrillRef.current);
  };

  const handleAdjustMemorySignal = (
    key: 'memorySignalSec' | 'memorySpeedSignalSec',
    delta: 1 | -1,
  ) => {
    const cur = timerRef.current;
    if (cur.status !== 'idle' || summary || !isMemoryDrillConfig(cur.config)) return;
    const fallback = key === 'memorySignalSec' ? MEMORY_DEFAULT_SIGNAL_SEC : MEMORY_DEFAULT_SPEED_SIGNAL_SEC;
    const value = clampMemorySignalSec((cur.config[key] ?? fallback) + delta, fallback);
    beginSession({ ...metaRef.current }, { ...cur.config, [key]: value }, false, dailyDrillRef.current);
  };

  // 대기 중 모드 칩(코치 콤보 ↔ 드릴 ↔ 자율 · 코치 없음) 전환
  const handleSelectMode = (mode: TimerMode) => {
    const cur = timerRef.current;
    if (cur.status !== 'idle' || summary || cur.config.mode === mode) return;
    if (mode === 'free') {
      const freeAccess = props.getFreeShadowAccess?.() ?? 'open';
      if (freeAccess !== 'open') {
        props.onLockedFreeShadow?.(freeAccess);
        return;
      }
    }
    if (mode === 'drill') {
      const curId = selectedDrillIdRef.current;
      if (isMemoryDrillId(curId)) applyMemoryDrill(getMemoryDrillOrDefault(curId));
      else applyDrill(getDrillOrDefault(curId));
      return;
    }
    hideComboBanner();
    stopVoiceCallout();
    calloutRef.current = null;
    drillEngineRef.current = null;
    memoryEngineRef.current = null;
    const prevMode = cur.config.mode;
    const nextName = nextRoutineNameAfterConfigChange({
      currentName: metaRef.current.routineName,
      prevMode,
      nextMode: mode,
      configChanged: true,
    });
    if (prevMode === 'drill') {
      // 드릴 → 코치/자율: drillId 를 빼고 라운드/휴식 설정은 유지한 채 모드만 바꾼다
      beginSession({ routineName: nextName, level: metaRef.current.level }, { ...cur.config, mode }, false);
      return;
    }
    const nextMeta = { ...metaRef.current, routineName: nextName };
    metaRef.current = nextMeta;
    setMeta(nextMeta);
    setTimerBoth(updateConfig(cur, { mode }));
    if (mode === 'coach') setCueText(getCoach(latest.current.selectedCoachId).tagline);
  };

  const handleRepeat = () => {
    beginSession({ ...metaRef.current }, timerRef.current.config, true, dailyDrillRef.current);
  };

  const handleGoHome = () => {
    hideComboBanner();
    stopVoiceCallout();
    drillEngineRef.current = null;
    memoryEngineRef.current = null;
    clearHintTimer();
    setHintVisible(false);
    setBriefingVisible(false);
    setSummary(null);
    finishedHandledRef.current = false;
    sessionStartedAtRef.current = null;
    setPunchCount(0);
    punchCountRef.current = 0;
    setTimerBoth(createTimerState(timerRef.current.config));
    setCueText(getCoach(latest.current.selectedCoachId).tagline);
    props.onGoHome();
  };

  // ---- 표시 값 계산 --------------------------------------------------------
  const info = getRoundInfo(timer);
  const isIdle = timer.status === 'idle';
  const isSummary = summary !== null;
  const isFree = isFreeShadowConfig(timer.config);
  const isDrill = isDrillConfig(timer.config);
  const activeDrillId: DrillId | undefined = isDrill
    ? meta.drillId ?? timer.config.drillId ?? selectedDrillId
    : undefined;
  const isMemoryDrill = isDrill && isMemoryDrillId(activeDrillId);
  const dailyDrillActive = isMemoryDrill && dailyDrill !== null && dailyDrill.drill.id === activeDrillId;
  const activeMemoryDrill = isMemoryDrill
    ? dailyDrillActive
      ? dailyDrill.drill
      : getMemoryDrillOrDefault(activeDrillId)
    : undefined;
  const activeDrill = isDrill && !isMemoryDrill ? getDrillOrDefault(activeDrillId) : undefined;
  // 드릴 진행 중 현재 단계/세트·동작 자막·진행바·카운트다운 — phaseElapsedMs 가 매 틱 갱신되어 항상 최신
  const drillSnap: DrillSnapshot | null =
    isDrill && !isMemoryDrill && timer.status === 'round' && drillEngineRef.current
      ? getDrillSnapshot(drillEngineRef.current.timeline, timer.phaseElapsedMs)
      : null;
  // 암기 드릴 진행 중 스냅샷 — 가이드: 현재 동작 칩/팁 · 신호만: '외운 시퀀스 실행!' + 신호 배지/진행바
  const memorySnap: MemoryDrillSnapshot | null =
    isMemoryDrill && timer.status === 'round' && memoryEngineRef.current
      ? memoryEngineRef.current.snapshot(timer.phaseElapsedMs)
      : null;

  // 자율 모드 안내 문구 — 코치 대사 대신 상태에 맞는 중립 문구만 보여 준다.
  const freePhaseCues = getFreeShadowPhaseCues();
  let freeCue: string = freePhaseCues.idle;
  if (timer.paused && isActiveTimer(timer)) {
    freeCue = freePhaseCues.paused;
  } else if (timer.status === 'ready') {
    freeCue = freePhaseCues.ready;
  } else if (timer.status === 'round') {
    freeCue = timer.clapperFired ? freePhaseCues.clapper : freePhaseCues.round;
  } else if (timer.status === 'rest') {
    freeCue = freePhaseCues.rest;
  } else if (timer.status === 'finished') {
    freeCue = freePhaseCues.finished;
  }

  const ringSize = Math.min(width - 72, 292);
  const stroke = 18;
  const ringRadius = (ringSize - stroke) / 2;
  const circumference = 2 * Math.PI * ringRadius;

  const displayedMs = isSummary
    ? summary!.durationSec * 1000
    : isIdle
      ? timer.config.roundSec * 1000
      : timer.remainingMs;
  const ringProgress = isIdle || isSummary ? 1 : progressRatio(timer);
  const ringColor = timer.paused
    ? colors.textFaint
    : timer.status === 'rest'
      ? colors.danger
      : colors.accent;

  const badgeText = isSummary ? t('phase.finished') : phaseLabel(timer.status, timer.paused);
  const badgeIsDanger = !isSummary && !timer.paused && timer.status === 'rest';
  const badgeIsAccent = isSummary || (!timer.paused && (timer.status === 'ready' || timer.status === 'round' || timer.status === 'finished'));

  let subInfo = '';
  if (isSummary) {
    subInfo = t('timer.sub.saved', { name: summary!.routineName });
  } else if (isIdle) {
    subInfo = t('timer.sub.idle', {
      rounds: timer.config.rounds,
      sets: timer.config.sets > 1 ? t('timer.sub.idleSets', { sets: timer.config.sets }) : '',
      rest: timer.config.restSec,
    });
  } else if (timer.status === 'ready') {
    subInfo = t('timer.sub.startingSoon');
  } else if (timer.status === 'round') {
    if (isMemoryDrill && memorySnap) {
      subInfo = memorySnap.roundTitle;
    } else if (isDrill && drillSnap) {
      subInfo = drillSnap.stepLabel;
    } else {
      subInfo =
        info.sets > 1
          ? t('timer.sub.setRound', { set: info.set, sets: info.sets, round: info.roundInSet, rounds: info.roundsPerSet })
          : t('timer.sub.round', { round: info.round, total: info.totalRounds });
    }
  } else if (timer.status === 'rest') {
    subInfo = t('timer.sub.nextRound', { next: info.round + 1, total: info.totalRounds });
  }

  const canConfigure = timer.status === 'idle' && !summary;

  return (
    <View style={styles.root}>
      {running ? <KeepAwakeActive /> : null}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.inner}>
          {/* 헤더 */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerKicker}>
                {isFree ? t('timer.header.free') : isMemoryDrill ? t('timer.header.memory') : isDrill ? t('timer.header.drill') : t('timer.header.coach')}
              </Text>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {meta.routineName}
              </Text>
              <View style={styles.headerCoachRow}>
                {isFree ? (
                  <View style={styles.modeBadge}>
                    <Ionicons name="mic-off" size={12} color={colors.accent} />
                    <Text style={styles.modeBadgeText} numberOfLines={1}>
                      {getFreeShadowBadgeText()}
                    </Text>
                  </View>
                ) : (
                  <>
                    <CoachAvatar coachId={selectedCoachId} size={20} />
                    <Text style={styles.headerCoachText} numberOfLines={1}>
                      {isDrill
                        ? `${coach.name} · ${getCoachVoiceName(selectedCoachId)}`
                        : `${coach.name} · ${coach.style}`}
                    </Text>
                  </>
                )}
              </View>
            </View>
            <Pressable
              onPress={() => canConfigure && setConfigModalVisible(true)}
              disabled={!canConfigure}
              accessibilityRole="button"
              accessibilityLabel={t('timer.settingsA11y')}
              style={({ pressed }) => [
                styles.gear,
                !canConfigure && { opacity: 0.3 },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Ionicons name="settings-outline" size={20} color={colors.text} />
            </Pressable>
          </View>

          {/* 원형 진행 링 */}
          <View style={[styles.ringWrap, { width: ringSize, height: ringSize }]}>
            <Svg width={ringSize} height={ringSize}>
              <Circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={ringRadius}
                stroke={colors.track}
                strokeWidth={stroke}
                fill="none"
              />
              <Circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={ringRadius}
                stroke={ringColor}
                strokeWidth={stroke}
                fill="none"
                strokeLinecap="round"
                strokeDasharray={`${circumference} ${circumference}`}
                strokeDashoffset={circumference * (1 - ringProgress)}
                transform={`rotate(-90 ${ringSize / 2} ${ringSize / 2})`}
              />
            </Svg>
            <View style={styles.ringCenter} pointerEvents="none">
              <View
                style={[
                  styles.phaseBadge,
                  badgeIsAccent && styles.phaseBadgeAccent,
                  badgeIsDanger && styles.phaseBadgeDanger,
                  timer.paused && !isSummary && styles.phaseBadgePaused,
                ]}
              >
                {timer.paused && !isSummary ? (
                  <Ionicons name="pause" size={11} color={colors.textDim} style={{ marginRight: 3 }} />
                ) : null}
                <Text
                  style={[
                    styles.phaseBadgeText,
                    badgeIsAccent && { color: colors.accent },
                    badgeIsDanger && { color: colors.danger },
                  ]}
                >
                  {badgeText}
                </Text>
              </View>
              <Text style={[styles.clock, !running && !isSummary && !isIdle && { opacity: 0.55 }]}>
                {formatClock(displayedMs)}
              </Text>
              <Text style={styles.ringSub} numberOfLines={1}>
                {subInfo}
              </Text>
            </View>
          </View>

          {/* 콤보 콜아웃 배너 / 드릴 배너 / 암기 드릴 배너 / 코치 한마디 (자율 모드에서는 중립 안내만) */}
          <View style={styles.cueArea}>
            {!isFree && isDrill && isMemoryDrill && activeMemoryDrill && memorySnap ? (
              <Animated.View
                style={[
                  styles.comboBanner,
                  styles.memoryBanner,
                  memorySnap.roundKind === 'guide' ? styles.memoryBannerGuide : styles.memoryBannerSignal,
                  { opacity: 1, transform: [{ scale: comboPop }] },
                ]}
              >
                <MemoryRoundBanner
                  drill={activeMemoryDrill}
                  snap={memorySnap}
                  coachId={selectedCoachId}
                  hintVisible={hintVisible}
                  onToggleHint={toggleHint}
                />
              </Animated.View>
            ) : !isFree && isDrill && drillSnap ? (
              <Animated.View
                style={[
                  styles.comboBanner,
                  drillSnap.badge === 'BURST' && styles.drillBannerBurst,
                  drillSnap.badge === 'RECOVER' && styles.drillBannerRecover,
                  { opacity: 1, transform: [{ scale: comboPop }] },
                ]}
              >
                <CoachAvatar coachId={selectedCoachId} size={46} />
                <View style={styles.comboInfo}>
                  <View style={styles.drillKickerRow}>
                    <Text style={styles.comboKicker} numberOfLines={1}>
                      {activeDrill?.name ?? t('timer.drillFallback')} · {drillSnap.stepLabel}
                    </Text>
                    {drillSnap.badge ? (
                      <View
                        style={[
                          styles.drillBadge,
                          drillSnap.badge === 'BURST' ? styles.drillBadgeBurst : styles.drillBadgeRecover,
                        ]}
                      >
                        <Text
                          style={[
                            styles.drillBadgeText,
                            drillSnap.badge === 'BURST' ? styles.drillBadgeTextBurst : styles.drillBadgeTextRecover,
                          ]}
                        >
                          {drillSnap.badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.drillActionRow}>
                    <Text style={styles.comboText} numberOfLines={1} adjustsFontSizeToFit>
                      {drillSnap.actionText}
                    </Text>
                    {drillSnap.countdown !== null ? (
                      <Text style={styles.drillCountdown}>{drillSnap.countdown}</Text>
                    ) : null}
                  </View>
                  <Text style={styles.comboHint} numberOfLines={1}>
                    {drillSnap.detail}
                  </Text>
                  {drillSnap.segmentProgress !== null ? (
                    <View style={styles.drillProgressTrack}>
                      <View
                        style={[
                          styles.drillProgressFill,
                          {
                            width: `${Math.round(drillSnap.segmentProgress * 100)}%` as `${number}%`,
                            backgroundColor:
                              drillSnap.badge === 'BURST' ? colors.danger : colors.accent,
                          },
                        ]}
                      />
                    </View>
                  ) : null}
                </View>
              </Animated.View>
            ) : !isFree && activeCombo ? (
              <Animated.View
                style={[
                  styles.comboBanner,
                  { opacity: 1, transform: [{ scale: comboPop }] },
                ]}
              >
                <CoachAvatar coachId={selectedCoachId} size={46} />
                <View style={styles.comboInfo}>
                  <Text style={styles.comboKicker}>{t('timer.comboKicker', { coach: coach.name })}</Text>
                  <Text style={styles.comboText} numberOfLines={1} adjustsFontSizeToFit>
                    {comboCalloutText(activeCombo.combo)}
                  </Text>
                  <Text style={styles.comboHint} numberOfLines={1}>
                    {activeCombo.combo.hint}
                  </Text>
                </View>
              </Animated.View>
            ) : (
              <View style={styles.cueRow}>
                {isFree ? (
                  <Ionicons name="timer-outline" size={22} color={colors.accent} />
                ) : (
                  <CoachAvatar coachId={selectedCoachId} size={26} />
                )}
                <Text style={styles.cueText} numberOfLines={2}>
                  {isFree ? freeCue : cueText}
                </Text>
              </View>
            )}
          </View>

          {/* 모드 선택 (대기 중에만) — 코치 콤보 ↔ 드릴 ↔ 자율 · 코치 없음 */}
          {canConfigure ? (
            <View style={styles.modeBlock}>
              <Text style={styles.modeBlockLabel}>{t('timer.modeLabel')}</Text>
              <View style={styles.modeSegment}>
                <Pressable
                  onPress={() => handleSelectMode('coach')}
                  accessibilityRole="button"
                  accessibilityLabel={t('timer.modeCoachA11y')}
                  accessibilityState={{ selected: timer.config.mode === 'coach' }}
                  style={[styles.modeOption, timer.config.mode === 'coach' && styles.modeOptionActive]}
                >
                  <Ionicons
                    name="people-outline"
                    size={13}
                    color={timer.config.mode === 'coach' ? colors.accentText : colors.textDim}
                  />
                  <Text
                    style={[
                      styles.modeOptionText,
                      timer.config.mode === 'coach' && styles.modeOptionTextActive,
                    ]}
                  >
                    {t('timer.modeCoach')}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleSelectMode('drill')}
                  accessibilityRole="button"
                  accessibilityLabel={t('timer.modeDrillA11y')}
                  accessibilityState={{ selected: isDrill }}
                  style={[styles.modeOption, isDrill && styles.modeOptionActive]}
                >
                  <Ionicons
                    name="barbell-outline"
                    size={13}
                    color={isDrill ? colors.accentText : colors.textDim}
                  />
                  <Text style={[styles.modeOptionText, isDrill && styles.modeOptionTextActive]}>
                    {t('timer.modeDrill')}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleSelectMode('free')}
                  accessibilityRole="button"
                  accessibilityLabel={t('timer.modeFreeA11y')}
                  accessibilityState={{ selected: isFree }}
                  style={[styles.modeOption, isFree && styles.modeOptionActive]}
                >
                  <Ionicons
                    name="mic-off-outline"
                    size={13}
                    color={isFree ? colors.accentText : colors.textDim}
                  />
                  <Text style={[styles.modeOptionText, isFree && styles.modeOptionTextActive]}>
                    {t('timer.modeFree')}
                  </Text>
                </Pressable>
              </View>
              {isDrill ? (
                <View style={styles.drillPicker}>
                  <Text style={styles.modeBlockLabel}>{t('timer.drillSelect')}</Text>
                  <DrillKindTabs value={drillTab} onChange={setDrillTab} />
                  {drillTab === 'memory' ? (
                    <>
                      {dailyDrillActive && dailyDrill ? (
                        <View style={styles.dailyActiveRow}>
                          <Text style={styles.dailyActiveEmoji}>📅</Text>
                          <View style={{ flex: 1, marginLeft: spacing.sm }}>
                            <Text style={styles.dailyActiveTitle} numberOfLines={1}>
                              {t('timer.dailyActiveTitle', { chip: dailyDrill.chipLabel })}
                            </Text>
                            <Text style={styles.dailyActiveSeq} numberOfLines={1}>
                              {memorySequenceText(dailyDrill.sequence)}
                            </Text>
                          </View>
                          <Ionicons name="checkmark-circle" size={20} color={colors.accent} />
                        </View>
                      ) : null}
                      <MemoryDrillCards
                        variant="compact"
                        selectedDrillId={dailyDrillActive ? null : activeDrillId ?? null}
                        onSelect={applyMemoryDrill}
                        getAccess={props.getDrillAccess}
                      />
                    </>
                  ) : (
                    <DrillCards
                      variant="compact"
                      selectedDrillId={activeDrillId ?? null}
                      onSelect={applyDrill}
                      getAccess={props.getDrillAccess}
                    />
                  )}
                  {isMemoryDrill && activeMemoryDrill ? (
                    <MemoryDrillSettingsPanel
                      drill={activeMemoryDrill}
                      config={timer.config}
                      onToggleKind={handleToggleMemoryKind}
                      onAdjustSignal={handleAdjustMemorySignal}
                      onOpenBriefing={() => setBriefingVisible(true)}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}

          {/* 토글 (자율 모드에서는 코치 음성을 끈다) */}
          <View style={styles.toggleRow}>
            <ToggleButton
              label={t('timer.toggleSound')}
              icon={soundEnabled ? 'volume-high' : 'volume-mute'}
              active={soundEnabled}
              onPress={() => props.onToggleSound(!soundEnabled)}
              style={styles.toggleItem}
            />
            {!isFree ? (
              <ToggleButton
                label={t('timer.toggleVoice')}
                icon={voiceEnabled ? 'mic' : 'mic-off'}
                active={voiceEnabled}
                onPress={() => props.onToggleVoice(!voiceEnabled)}
                style={styles.toggleItem}
              />
            ) : null}
            <ToggleButton
              label={t('timer.togglePunch')}
              icon="hand-left-outline"
              active={punchCounterEnabled}
              onPress={() => props.onTogglePunchCounter(!punchCounterEnabled)}
              style={styles.toggleItem}
            />
          </View>
          {punchCounterEnabled && running ? (
            <Text style={styles.punchHint}>{t('timer.punchHintCounting', { count: punchCount })}</Text>
          ) : null}
          {punchCounterEnabled && !running && !isIdle && !isSummary ? (
            <Text style={styles.punchHint}>{t('timer.punchHintPaused')}</Text>
          ) : null}

          {/* 하단 컨트롤 / 완료 요약 */}
          <View style={styles.controls}>
            {isSummary ? (
              <>
                <Card style={styles.summaryCard}>
                  <View style={styles.summaryHead}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.summaryTitle}>
                        {summary!.completed
                          ? summary!.drillId
                            ? isMemoryDrillId(summary!.drillId)
                              ? t('timer.summary.memoryDone')
                              : t('timer.summary.drillDone')
                            : t('timer.summary.roundDone')
                          : t('timer.summary.stopped')}
                      </Text>
                      <Text style={styles.summarySub}>
                        {summary!.routineName} ·{' '}
                        {isFree
                          ? t('timer.summary.noCoach')
                          : summary!.drillId
                            ? isMemoryDrillId(summary!.drillId)
                              ? t('timer.summary.memoryLine', { coach: getCoach(summary!.coachId).name })
                              : t('timer.summary.drillLine', { coach: getCoach(summary!.coachId).name })
                            : getCoach(summary!.coachId).name}
                      </Text>
                    </View>
                    <View style={styles.savedBadge}>
                      <Ionicons name="checkmark-circle" size={14} color={colors.accent} />
                      <Text style={styles.savedText}>{t('timer.savedBadge')}</Text>
                    </View>
                  </View>
                  <View style={styles.summaryGrid}>
                    <View style={styles.summaryRow}>
                      <MetricCard
                        label={t('timer.metric.completedRounds')}
                        value={`${summary!.rounds}/${summary!.totalPlannedRounds}`}
                        unit="R"
                        icon="podium-outline"
                        accent={colors.accent}
                      />
                      <MetricCard
                        label={t('timer.metric.totalTime')}
                        value={formatClock(summary!.durationSec * 1000)}
                        icon="time-outline"
                      />
                    </View>
                    <View style={styles.summaryRow}>
                      <MetricCard
                        label={t('timer.metric.estCalories')}
                        value={`${summary!.calories}`}
                        unit="kcal"
                        icon="flame-outline"
                      />
                      <MetricCard
                        label={t('timer.metric.punches')}
                        value={summary!.punches > 0 || punchCounterEnabled ? `${summary!.punches}` : '-'}
                        unit={summary!.punches > 0 || punchCounterEnabled ? t('common.timesUnit', { n: '' }).trim() : ''}
                        icon="hand-left-outline"
                      />
                    </View>
                  </View>
                  {props.loginPromptEnabled && props.onPressLoginPrompt ? (
                    <View style={styles.loginBanner}>
                      <View style={styles.loginBannerHead}>
                        <Ionicons name="cloud-upload-outline" size={16} color={colors.accent} />
                        <Text style={styles.loginBannerTitle}>{SESSION_SAVE_BANNER_COPY.title}</Text>
                      </View>
                      <Text style={styles.loginBannerBody}>{SESSION_SAVE_BANNER_COPY.body}</Text>
                      <AppButton
                        label={SESSION_SAVE_BANNER_COPY.actionLabel}
                        icon="log-in-outline"
                        small
                        onPress={props.onPressLoginPrompt}
                        style={styles.loginBannerBtn}
                      />
                    </View>
                  ) : null}
                </Card>
                <View style={styles.secondaryRow}>
                  <AppButton
                    label={t('timer.repeat')}
                    variant="primary"
                    icon="refresh-outline"
                    onPress={handleRepeat}
                    style={{ flex: 1 }}
                  />
                  <AppButton
                    label={t('timer.goHome')}
                    variant="secondary"
                    icon="home-outline"
                    onPress={handleGoHome}
                    style={{ flex: 1 }}
                  />
                </View>
              </>
            ) : isIdle ? (
              <>
                <AppButton
                  label={isMemoryDrill ? t('timer.startWithBriefing') : t('timer.startWorkout')}
                  variant="primary"
                  icon="play"
                  onPress={handleStart}
                  style={styles.cta}
                />
                <View style={styles.secondaryRow}>
                  <AppButton
                    label={t('timer.timerSettings')}
                    variant="secondary"
                    icon="settings-outline"
                    onPress={() => setConfigModalVisible(true)}
                    style={{ flex: 1 }}
                  />
                  {props.onOpenCoach ? (
                    <AppButton
                      label={t('timer.coachCombos')}
                      variant="ghost"
                      icon="people-outline"
                      onPress={props.onOpenCoach}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>
              </>
            ) : (
              <>
                <AppButton
                  label={timer.paused ? t('timer.continue') : t('timer.pause')}
                  variant="primary"
                  icon={timer.paused ? 'play' : 'pause'}
                  onPress={handlePauseResume}
                  style={styles.cta}
                />
                <View style={styles.secondaryRow}>
                  <AppButton
                    label={t('timer.skip')}
                    variant="secondary"
                    icon="play-skip-forward"
                    onPress={handleSkip}
                    disabled={timer.paused}
                    style={{ flex: 1 }}
                  />
                  <AppButton
                    label={t('timer.end')}
                    variant="danger"
                    icon="stop"
                    onPress={handleStop}
                    style={{ flex: 1 }}
                  />
                </View>
              </>
            )}
          </View>

          {isIdle ? (
            <Text style={styles.idleHint}>
              {t('timer.idleHintLine1', {
                rounds: timer.config.rounds,
                len: formatClock(timer.config.roundSec * 1000),
                rest: timer.config.restSec,
                sets: timer.config.sets > 1 ? t('timer.idleHintSets', { sets: timer.config.sets }) : '',
              })}
              {'\n'}
              {isFree
                ? t('timer.idleHintFree')
                : isMemoryDrill && activeMemoryDrill
                  ? t('timer.idleHintMemory', {
                      count: activeMemoryDrill.sequence.length,
                      voice: getCoachVoiceName(selectedCoachId),
                      coach: coach.name,
                    })
                  : isDrill
                    ? t('timer.idleHintDrill', {
                        level: getLevelLabel(meta.level),
                        tempo: getTempoLabel(meta.level),
                        voice: getCoachVoiceName(selectedCoachId),
                        coach: coach.name,
                      })
                    : t('timer.idleHintCombo', {
                        level: getLevelLabel(meta.level),
                        tempo: getTempoLabel(meta.level),
                        gap: LEVEL_TEMPO_PROFILE[meta.level].defaultGapSec,
                      })}
            </Text>
          ) : null}
        </View>
      </ScrollView>

      <TimerConfigModal
        visible={configModalVisible}
        config={timer.config}
        level={meta.level}
        onClose={() => setConfigModalVisible(false)}
        onApply={handleApplyConfig}
      />

      <MemoryBriefingModal
        visible={briefingVisible}
        drill={isMemoryDrill ? activeMemoryDrill ?? null : null}
        config={timer.config}
        coachId={selectedCoachId}
        onClose={handleBriefingClose}
        onStart={handleBriefingStart}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.xxxl },
  inner: { width: '100%', maxWidth: 480, alignSelf: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerKicker: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  headerTitle: { color: colors.text, fontSize: 22, fontWeight: '900', letterSpacing: -0.5, marginTop: 2 },
  headerCoachRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  headerCoachText: { color: colors.textDim, fontSize: 12, fontWeight: '600', marginLeft: 6, flexShrink: 1 },
  modeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentMuted,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  modeBadgeText: { color: colors.accent, fontSize: 11.5, fontWeight: '800', marginLeft: 5, letterSpacing: -0.1 },
  modeBlock: { marginTop: spacing.md },
  modeBlockLabel: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  modeSegment: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    gap: 3,
  },
  modeOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
  },
  modeOptionActive: { backgroundColor: colors.accent },
  modeOptionText: { color: colors.textDim, fontSize: 12.5, fontWeight: '700', marginLeft: 5 },
  modeOptionTextActive: { color: colors.accentText, fontWeight: '900' },
  drillPicker: { marginTop: spacing.md },
  dailyActiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.accent,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  dailyActiveEmoji: { fontSize: 16 },
  dailyActiveTitle: { color: colors.text, fontSize: 14.5, fontWeight: '800', letterSpacing: -0.3 },
  dailyActiveSeq: { color: colors.textDim, fontSize: 11, marginTop: 3, fontWeight: '600' },
  memoryBanner: { flexDirection: 'column', alignItems: 'stretch' },
  memoryBannerGuide: { borderColor: '#5CC8FF' },
  memoryBannerSignal: { borderColor: colors.accent },
  drillBannerBurst: { borderColor: colors.danger },
  drillBannerRecover: { borderColor: colors.accent },
  drillKickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  drillBadge: { borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2, marginLeft: spacing.sm },
  drillBadgeBurst: { backgroundColor: colors.dangerMuted },
  drillBadgeRecover: { backgroundColor: colors.accentMuted },
  drillBadgeText: { fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
  drillBadgeTextBurst: { color: colors.danger },
  drillBadgeTextRecover: { color: colors.accent },
  drillActionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  drillCountdown: {
    color: colors.accent,
    fontSize: 26,
    fontWeight: '900',
    marginLeft: spacing.sm,
    fontVariant: ['tabular-nums'],
  },
  drillProgressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.track,
    overflow: 'hidden',
    marginTop: 7,
  },
  drillProgressFill: { height: 6, borderRadius: 3 },
  gear: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.md,
  },
  ringWrap: {
    alignSelf: 'center',
    marginTop: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCenter: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phaseBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 8,
  },
  phaseBadgeAccent: { backgroundColor: colors.accentMuted },
  phaseBadgeDanger: { backgroundColor: colors.dangerMuted },
  phaseBadgePaused: { backgroundColor: colors.surfaceAlt },
  phaseBadgeText: { color: colors.textDim, fontSize: 12, fontWeight: '800', letterSpacing: 0.3 },
  clock: {
    color: colors.text,
    fontSize: 56,
    fontWeight: '900',
    letterSpacing: -2.5,
    fontVariant: ['tabular-nums'],
  },
  ringSub: { color: colors.textDim, fontSize: 12, fontWeight: '600', marginTop: 6, maxWidth: '80%', textAlign: 'center' },
  cueArea: { minHeight: 96, justifyContent: 'center', marginTop: spacing.sm },
  comboBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.accent,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  comboInfo: { flex: 1, marginLeft: spacing.md },
  comboKicker: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  comboText: { color: colors.text, fontSize: 24, fontWeight: '900', letterSpacing: -0.8, marginTop: 1 },
  comboHint: { color: colors.textDim, fontSize: 11.5, fontWeight: '500', marginTop: 3 },
  cueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  cueText: {
    color: colors.textDim,
    fontSize: 13,
    fontWeight: '600',
    marginLeft: spacing.sm,
    flex: 1,
    lineHeight: 19,
  },
  toggleRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  toggleItem: { flex: 1 },
  punchHint: {
    color: colors.textFaint,
    fontSize: 11,
    textAlign: 'center',
    marginTop: spacing.sm,
    fontWeight: '500',
  },
  controls: { marginTop: spacing.lg },
  cta: { minHeight: 54 },
  secondaryRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  summaryCard: { marginBottom: spacing.sm },
  summaryHead: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
  summaryTitle: { color: colors.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.5 },
  summarySub: { color: colors.textDim, fontSize: 12, fontWeight: '600', marginTop: 3 },
  loginBanner: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  loginBannerHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  loginBannerTitle: { color: colors.text, fontSize: 13, fontWeight: '800', letterSpacing: -0.2, flex: 1 },
  loginBannerBody: { color: colors.textDim, fontSize: 11.5, lineHeight: 17, marginTop: 5, fontWeight: '500' },
  loginBannerBtn: { marginTop: spacing.sm, alignSelf: 'flex-start' },
  savedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentMuted,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginLeft: spacing.sm,
  },
  savedText: { color: colors.accent, fontSize: 11, fontWeight: '800', marginLeft: 4 },
  summaryGrid: { gap: spacing.sm },
  summaryRow: { flexDirection: 'row', gap: spacing.sm },
  idleHint: {
    color: colors.textFaint,
    fontSize: 11.5,
    textAlign: 'center',
    marginTop: spacing.lg,
    fontWeight: '500',
  },
});
