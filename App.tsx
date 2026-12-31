/**
 * 원투레이너 — 앱 진입점 (v2 피벗).
 *
 * 하단 탭 4개(홈 / 타이머 / 코치·콤보 / 기록)를 자체 탭바로 구성하고,
 * 전역 데이터(선택 코치·토글·내 콤보·세션 기록)는 AsyncStorage 에 저장한다.
 * 3D(expo-gl/three) 의존성은 완전히 제거했다. 로컬 저장이 기본이며, 클라우드 동기화는
 * .env 설정이 있을 때만 기록 탭의 AccountSyncCard 에서 선택적으로 켜진다 (오프라인 우선).
 *
 * 엔타이틀먼트(맛보기 → 로그인 유도 → 제휴 체육관 회원 영수증 무료 해금 / ₩4,900 평생 소장):
 *   - 정책은 src/core/entitlement.ts 한 곳에 모여 있다.
 *   - .env 미설정(로컬 저장 모드)이면 정책상 모든 기능이 open — 기존 동작 그대로.
 *   - 클라우드 설정 시: 비로그인 체험(기본 루틴 1라운드 + 기본 드릴 1종)만 열어 두고
 *     나머지는 소셜 로그인 유도(EntitlementGateModal), 암기 드릴은 회원 인증/평생 소장 안내를 띄운다.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { colors } from './src/theme';
import { useAppData } from './src/hooks/useAppData';
import { soundEngine } from './src/audio/soundEngine';
import { coachVoicePlayer, stopVoiceCallout } from './src/audio/voicePlayer';
import { trackScreenView } from './src/analytics/ga4';
import { ErrorBoundary } from './src/ui/ErrorBoundary';
import { BottomTabBar } from './src/ui/BottomTabBar';
import { HomeScreen } from './src/ui/HomeScreen';
import { TimerScreen, type TimerRequest } from './src/ui/TimerScreen';
import { CoachScreen } from './src/ui/CoachScreen';
import { HistoryScreen } from './src/ui/HistoryScreen';
import { EntitlementGateModal, type GateMode } from './src/ui/EntitlementGateModal';
import type { TabKey } from './src/core/types';
import type { Routine } from './src/core/routines';
import type { DrillDefinition } from './src/core/drills';
import type { DailyMemoryDrill, MemoryDrillDefinition } from './src/core/memoryDrills';
import { DEFAULT_TIMER_CONFIG } from './src/core/timerMachine';
import { FREE_SHADOW_ROUTINE_NAME, createFreeShadowConfig } from './src/core/freeShadow';
import {
  FREE_TRIAL_ROUNDS,
  FREE_TRIAL_ROUTINE_ID,
  applyTrialConfig,
  hasProAccess,
  resolveDrillAccess,
  resolveFreeShadowAccess,
  resolveProMenuAccess,
  resolveRoutineAccess,
  type AccessLevel,
  type EntitlementContext,
} from './src/core/entitlement';
import { useCloudSync } from './src/sync/useCloudSync';
import { useEntitlement } from './src/entitlement/useEntitlement';
import { t, setLanguageOverride } from './src/i18n';
import { useLocale } from './src/i18n/useI18n';
import { loadLanguageOverride } from './src/storage/languageStorage';

type PendingAction =
  | { type: 'routine'; routine: Routine }
  | { type: 'drill'; drill: DrillDefinition }
  | { type: 'memoryDrill'; drill: MemoryDrillDefinition }
  | { type: 'dailyMemoryDrill'; daily: DailyMemoryDrill }
  | { type: 'freeShadow' }
  | { type: 'proMenu' };

interface GateState {
  mode: GateMode;
  featureLabel?: string | null;
}

export default function App() {
  // 활성 로케일 구독 — 오버라이드가 바뀌면 App 과 화면 전체가 다시 렌더된다.
  useLocale();
  const { data, loaded, actions } = useAppData();
  const [tab, setTab] = useState<TabKey>('home');
  const [timerRequest, setTimerRequest] = useState<TimerRequest | null>(null);
  const [timerRunning, setTimerRunning] = useState(false);
  const requestSeq = useRef(0);

  // 클라우드 로그인 · 동기화 — App 이 단일 소유 (기록 탭 카드 · 로그인 유도 모달 · 엔타이틀먼트가 같은 세션을 공유)
  const cloud = useCloudSync({
    data,
    onApplySyncedData: actions.applySyncedData,
    ready: loaded,
  });
  const entitlement = useEntitlement({
    configured: cloud.configured,
    session: cloud.session,
    ready: loaded && cloud.loaded,
  });

  const entitlementCtx: EntitlementContext = {
    cloudConfigured: cloud.configured,
    signedIn: !!cloud.session,
    tier: entitlement.status.tier,
  };
  const ctxRef = useRef(entitlementCtx);
  ctxRef.current = entitlementCtx;

  const [gate, setGate] = useState<GateState | null>(null);
  const pendingRef = useRef<PendingAction | null>(null);

  // 앱 시작: 오디오 모드 설정 + 4종 WAV preload (플레이어는 지연 생성) + 저장된 언어 오버라이드 복원
  useEffect(() => {
    void soundEngine.init().catch((err) => console.warn('[App] sound init failed', err));
    void loadLanguageOverride()
      .then((value) => setLanguageOverride(value))
      .catch(() => undefined);
    return () => {
      stopVoiceCallout();
      coachVoicePlayer.dispose();
      soundEngine.dispose();
    };
  }, []);

  useEffect(() => {
    soundEngine.setEnabled(data.soundEnabled);
  }, [data.soundEnabled]);

  // 탭 전환(첫 진입 포함)마다 GA4 화면 조회 이벤트 전송 (미설정 시 no-op)
  useEffect(() => {
    void trackScreenView(tab);
  }, [tab]);

  // ---- 타이머 요청 실행기 (잠금 검사 없이 실제로 시작) -------------------------
  const runRoutine = useCallback((routine: Routine, trial: boolean) => {
    requestSeq.current += 1;
    setTimerRequest({
      nonce: requestSeq.current,
      routineName: routine.name,
      level: routine.level,
      config: trial ? applyTrialConfig(routine.config) : routine.config,
      autoStart: true,
    });
    setTab('timer');
  }, []);

  // 복싱 가이드 드릴 4종: 홈의 드릴 카드를 누르면 해당 드릴 기본 설정으로 바로 시작한다
  const startDrill = useCallback((drill: DrillDefinition) => {
    requestSeq.current += 1;
    setTimerRequest({
      nonce: requestSeq.current,
      routineName: drill.name,
      level: drill.difficulty,
      config: drill.defaultConfig,
      autoStart: true,
      drillId: drill.id,
    });
    setTab('timer');
  }, []);

  // 암기 드릴 4종: 바로 시작하지 않고 '암기 브리핑(프리뷰)' 모달을 먼저 띄우는 대기 상태로 연다
  const startMemoryDrill = useCallback((drill: MemoryDrillDefinition) => {
    requestSeq.current += 1;
    setTimerRequest({
      nonce: requestSeq.current,
      routineName: drill.name,
      level: drill.difficulty,
      config: drill.defaultConfig,
      autoStart: false,
      drillId: drill.id,
    });
    setTab('timer');
  }, []);

  // '📅 오늘의 암기 드릴': 날짜 시드로 만든 시퀀스를 브리핑 모달과 함께 대기 상태로 연다
  const startDailyMemoryDrill = useCallback((daily: DailyMemoryDrill) => {
    requestSeq.current += 1;
    setTimerRequest({
      nonce: requestSeq.current,
      routineName: `${daily.drill.name} · ${daily.chipLabel}`,
      level: daily.drill.difficulty,
      config: daily.drill.defaultConfig,
      autoStart: false,
      drillId: daily.drill.id,
      dailyDrill: daily,
    });
    setTab('timer');
  }, []);

  // 자율 쉐도우: 라운드/휴식 설정을 조정할 수 있도록 자동 시작 없이 대기 상태로 연다
  const openFreeShadow = useCallback(() => {
    requestSeq.current += 1;
    setTimerRequest({
      nonce: requestSeq.current,
      routineName: FREE_SHADOW_ROUTINE_NAME,
      level: 'intermediate',
      config: createFreeShadowConfig(DEFAULT_TIMER_CONFIG),
      autoStart: false,
    });
    setTab('timer');
  }, []);

  const runPending = useCallback(
    (pending: PendingAction) => {
      if (pending.type === 'routine') runRoutine(pending.routine, false);
      else if (pending.type === 'drill') startDrill(pending.drill);
      else if (pending.type === 'memoryDrill') startMemoryDrill(pending.drill);
      else if (pending.type === 'dailyMemoryDrill') startDailyMemoryDrill(pending.daily);
      else if (pending.type === 'freeShadow') openFreeShadow();
    },
    [runRoutine, startDrill, startMemoryDrill, startDailyMemoryDrill, openFreeShadow],
  );

  // ---- 잠금 검사 후 시작 (open 아니면 로그인/Pro 모달 + 대기 동작 저장) ----------
  const openGate = useCallback((mode: GateMode, featureLabel?: string | null) => {
    setGate({ mode, featureLabel: featureLabel ?? null });
  }, []);

  const handleStartRoutine = useCallback(
    (routine: Routine) => {
      const ctx = ctxRef.current;
      const access = resolveRoutineAccess(routine.id, ctx);
      if (access === 'open') {
        pendingRef.current = null;
        // 클라우드 설정 + 비로그인: 기본 체험 루틴은 1라운드만 (맛보기)
        const trial = ctx.cloudConfigured && !ctx.signedIn && routine.id === FREE_TRIAL_ROUTINE_ID;
        runRoutine(routine, trial);
        return;
      }
      pendingRef.current = { type: 'routine', routine };
      openGate('login', routine.name);
    },
    [runRoutine, openGate],
  );

  const handleStartDrill = useCallback(
    (drill: DrillDefinition) => {
      const access = resolveDrillAccess(drill.id, ctxRef.current);
      if (access === 'open') {
        pendingRef.current = null;
        startDrill(drill);
        return;
      }
      pendingRef.current = { type: 'drill', drill };
      openGate(access === 'pro_required' ? 'pro' : 'login', drill.name);
    },
    [startDrill, openGate],
  );

  const handleStartMemoryDrill = useCallback(
    (drill: MemoryDrillDefinition) => {
      const access = resolveDrillAccess(drill.id, ctxRef.current);
      if (access === 'open') {
        pendingRef.current = null;
        startMemoryDrill(drill);
        return;
      }
      pendingRef.current = { type: 'memoryDrill', drill };
      openGate(access === 'pro_required' ? 'pro' : 'login', drill.name);
    },
    [startMemoryDrill, openGate],
  );

  // 오늘의 암기 드릴 — 고정 암기 드릴과 같은 잠금 정책(기본 id: memory_basic)을 그대로 따른다
  const handleStartDailyMemoryDrill = useCallback(
    (daily: DailyMemoryDrill) => {
      const access = resolveDrillAccess(daily.drill.id, ctxRef.current);
      if (access === 'open') {
        pendingRef.current = null;
        startDailyMemoryDrill(daily);
        return;
      }
      pendingRef.current = { type: 'dailyMemoryDrill', daily };
      openGate(access === 'pro_required' ? 'pro' : 'login', `${daily.drill.name} · ${daily.chipLabel}`);
    },
    [startDailyMemoryDrill, openGate],
  );

  const handleOpenFreeShadow = useCallback(() => {
    const access = resolveFreeShadowAccess(ctxRef.current);
    if (access === 'open') {
      pendingRef.current = null;
      openFreeShadow();
      return;
    }
    pendingRef.current = { type: 'freeShadow' };
    openGate('login', t('gate.freeShadowFeature'));
  }, [openFreeShadow, openGate]);

  const handleOpenProMenu = useCallback(() => {
    const access = resolveProMenuAccess(ctxRef.current);
    if (access === 'login_required') {
      pendingRef.current = { type: 'proMenu' };
      openGate('login', t('gate.proGateFeature'));
      return;
    }
    pendingRef.current = null;
    openGate('pro');
  }, [openGate]);

  const handleCloseGate = useCallback(() => {
    pendingRef.current = null;
    setGate(null);
  }, []);

  const handleChangeGateMode = useCallback((mode: GateMode) => {
    setGate((prev) => (prev ? { ...prev, mode } : { mode }));
  }, []);

  // 로그인 성공 감지: 대기 중이던 기능을 이어서 시작하거나, 필요하면 Pro 안내로 넘긴다
  useEffect(() => {
    if (!cloud.session || !gate || gate.mode !== 'login') return;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) {
      setGate(null);
      return;
    }
    if (pending.type === 'proMenu') {
      setGate({ mode: 'pro', featureLabel: null });
      return;
    }
    const signedInCtx: EntitlementContext = {
      cloudConfigured: true,
      signedIn: true,
      tier: entitlement.status.tier,
    };
    if (pending.type === 'routine') {
      setGate(null);
      runRoutine(pending.routine, false);
      return;
    }
    if (pending.type === 'drill' || pending.type === 'memoryDrill' || pending.type === 'dailyMemoryDrill') {
      const pendingDrillId = pending.type === 'dailyMemoryDrill' ? pending.daily.drill.id : pending.drill.id;
      const pendingName =
        pending.type === 'dailyMemoryDrill' ? pending.daily.drill.name : pending.drill.name;
      const access = resolveDrillAccess(pendingDrillId, signedInCtx);
      if (access === 'pro_required') {
        pendingRef.current = pending;
        setGate({ mode: 'pro', featureLabel: pendingName });
        return;
      }
      setGate(null);
      runPending(pending);
      return;
    }
    setGate(null);
    runPending(pending);
  }, [cloud.session, gate, entitlement.status.tier, runRoutine, runPending]);

  // 영수증 인증·등급 갱신으로 Pro 권한이 생기면 Pro 모달에 대기 중이던 기능을 이어서 실행
  useEffect(() => {
    if (!gate || gate.mode !== 'pro') return;
    const pending = pendingRef.current;
    if (!pending || pending.type === 'proMenu') return;
    if (!hasProAccess(entitlement.status.tier)) return;
    pendingRef.current = null;
    setGate(null);
    runPending(pending);
  }, [gate, entitlement.status.tier, runPending]);

  const handleVerified = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    setGate(null);
    if (pending && pending.type !== 'proMenu') runPending(pending);
  }, [runPending]);

  // 타이머 안쪽(대기 화면·설정 모달)에서 잠긴 드릴/자율 모드를 골랐을 때
  const handleLockedDrill = useCallback(
    (drillId: string, name: string) => {
      const access = resolveDrillAccess(drillId, ctxRef.current);
      pendingRef.current = null;
      openGate(access === 'pro_required' ? 'pro' : 'login', name);
    },
    [openGate],
  );

  const handleLockedFreeShadow = useCallback(
    (access: AccessLevel) => {
      pendingRef.current = null;
      openGate(access === 'pro_required' ? 'pro' : 'login', t('gate.freeShadowFeature'));
    },
    [openGate],
  );

  const goHome = useCallback(() => setTab('home'), []);
  const openCoach = useCallback(() => setTab('coach'), []);

  const getRoutineAccess = useCallback((routineId: string) => resolveRoutineAccess(routineId, entitlementCtx), [entitlementCtx]);
  const getDrillAccess = useCallback((drillId: string) => resolveDrillAccess(drillId, entitlementCtx), [entitlementCtx]);
  const getFreeShadowAccess = useCallback(() => resolveFreeShadowAccess(ctxRef.current), []);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar style="light" />
        {!loaded ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.accent} size="large" />
          </View>
        ) : (
          <>
            <View style={styles.content}>
              <ErrorBoundary resetKey={tab} onGoHome={goHome}>
                {/* 탭 전환에도 타이머가 끊기지 않도록 4개 화면을 모두 마운트한 채 숨긴다 */}
                <View style={[styles.screen, tab !== 'home' && styles.hidden]}>
                  <HomeScreen
                    selectedCoachId={data.selectedCoachId}
                    sessions={data.sessions}
                    onStartRoutine={handleStartRoutine}
                    onStartDrill={handleStartDrill}
                    onStartMemoryDrill={handleStartMemoryDrill}
                    onStartDailyMemoryDrill={handleStartDailyMemoryDrill}
                    onOpenCoach={openCoach}
                    onOpenFreeShadow={handleOpenFreeShadow}
                    cloudConfigured={cloud.configured}
                    entitlement={entitlement.status}
                    getRoutineAccess={getRoutineAccess}
                    getDrillAccess={getDrillAccess}
                    onOpenEntitlement={handleOpenProMenu}
                  />
                </View>
                <View style={[styles.screen, tab !== 'timer' && styles.hidden]}>
                  <TimerScreen
                    request={timerRequest}
                    selectedCoachId={data.selectedCoachId}
                    customCombos={data.customCombos}
                    soundEnabled={data.soundEnabled}
                    voiceEnabled={data.voiceEnabled}
                    punchCounterEnabled={data.punchCounterEnabled}
                    onToggleSound={actions.setSoundEnabled}
                    onToggleVoice={actions.setVoiceEnabled}
                    onTogglePunchCounter={actions.setPunchCounterEnabled}
                    onSessionComplete={actions.addSession}
                    onRunningChange={setTimerRunning}
                    onOpenCoach={openCoach}
                    onGoHome={goHome}
                    loginPromptEnabled={cloud.configured && !cloud.session}
                    onPressLoginPrompt={() => {
                      pendingRef.current = null;
                      openGate('login');
                    }}
                    getDrillAccess={getDrillAccess}
                    onLockedDrill={handleLockedDrill}
                    getFreeShadowAccess={getFreeShadowAccess}
                    onLockedFreeShadow={handleLockedFreeShadow}
                    maxRounds={cloud.configured && !cloud.session ? FREE_TRIAL_ROUNDS : undefined}
                  />
                </View>
                <View style={[styles.screen, tab !== 'coach' && styles.hidden]}>
                  <CoachScreen
                    selectedCoachId={data.selectedCoachId}
                    customCombos={data.customCombos}
                    onSelectCoach={actions.selectCoach}
                    onAddCustomCombo={actions.addCustomCombo}
                    onDeleteCustomCombo={actions.deleteCustomCombo}
                  />
                </View>
                <View style={[styles.screen, tab !== 'history' && styles.hidden]}>
                  <HistoryScreen
                    sessions={data.sessions}
                    customCombos={data.customCombos}
                    selectedCoachId={data.selectedCoachId}
                    onApplySyncedData={actions.applySyncedData}
                    onResetHistory={actions.resetHistory}
                    onGoHome={goHome}
                    cloud={cloud}
                    entitlementStatus={entitlement.status}
                    onOpenEntitlement={(mode) => openGate(mode)}
                  />
                </View>
              </ErrorBoundary>
            </View>
            <BottomTabBar active={tab} onChange={setTab} timerRunning={timerRunning} />
            <EntitlementGateModal
              visible={!!gate}
              mode={gate?.mode ?? 'login'}
              featureLabel={gate?.featureLabel ?? null}
              onClose={handleCloseGate}
              onChangeMode={handleChangeGateMode}
              cloud={cloud}
              entitlement={entitlement}
              onVerified={handleVerified}
            />
          </>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
  content: { flex: 1 },
  screen: { flex: 1 },
  hidden: { display: 'none' },
});
