/**
 * OK복싱 데일리 트레이너 — 앱 진입점 (v2 피벗).
 *
 * 하단 탭 4개(홈 / 타이머 / 코치·콤보 / 기록)를 자체 탭바로 구성하고,
 * 전역 데이터(선택 코치·토글·내 콤보·세션 기록)는 AsyncStorage 에 저장한다.
 * 3D(expo-gl/three) 의존성은 완전히 제거했다. 로컬 저장이 기본이며, 클라우드 동기화는
 * .env 설정이 있을 때만 기록 탭의 AccountSyncCard 에서 선택적으로 켜진다 (오프라인 우선).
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
import type { TabKey } from './src/core/types';
import type { Routine } from './src/core/routines';
import type { DrillDefinition } from './src/core/drills';
import type { MemoryDrillDefinition } from './src/core/memoryDrills';
import { DEFAULT_TIMER_CONFIG } from './src/core/timerMachine';
import { FREE_SHADOW_ROUTINE_NAME, createFreeShadowConfig } from './src/core/freeShadow';

export default function App() {
  const { data, loaded, actions } = useAppData();
  const [tab, setTab] = useState<TabKey>('home');
  const [timerRequest, setTimerRequest] = useState<TimerRequest | null>(null);
  const [timerRunning, setTimerRunning] = useState(false);
  const requestSeq = useRef(0);

  // 앱 시작: 오디오 모드 설정 + 4종 WAV preload (플레이어는 지연 생성)
  useEffect(() => {
    void soundEngine.init().catch((err) => console.warn('[App] sound init failed', err));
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

  const startRoutine = useCallback((routine: Routine) => {
    requestSeq.current += 1;
    setTimerRequest({
      nonce: requestSeq.current,
      routineName: routine.name,
      level: routine.level,
      config: routine.config,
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

  const goHome = useCallback(() => setTab('home'), []);
  const openCoach = useCallback(() => setTab('coach'), []);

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
                    onStartRoutine={startRoutine}
                    onStartDrill={startDrill}
                    onStartMemoryDrill={startMemoryDrill}
                    onOpenCoach={openCoach}
                    onOpenFreeShadow={openFreeShadow}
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
                  />
                </View>
              </ErrorBoundary>
            </View>
            <BottomTabBar active={tab} onChange={setTab} timerRunning={timerRunning} />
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
