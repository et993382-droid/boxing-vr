/**
 * 복싱 VR — 앱 진입점.
 *
 * 화면 라우팅(홈 / 미트 / 스파링 / 복기 보관함 / 복기 / 설정)과
 * 설정 로드·저장, 사운드 엔진 초기화를 담당한다. 모두 온디바이스(서버 없음).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native';
import { colors } from './src/theme';
import { soundEngine } from './src/audio/SoundEngine';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type AppSettings } from './src/storage/replayStorage';
import { HomeScreen } from './src/ui/HomeScreen';
import { SettingsScreen } from './src/ui/SettingsScreen';
import { MittScreen } from './src/ui/MittScreen';
import { SparringScreen } from './src/ui/SparringScreen';
import { ReplayListScreen } from './src/ui/ReplayListScreen';
import { ReplayScreen } from './src/ui/ReplayScreen';
import { ErrorBoundary } from './src/ui/ErrorBoundary';

type Route =
  | { name: 'home' }
  | { name: 'mitt' }
  | { name: 'sparring' }
  | { name: 'replays' }
  | { name: 'replay'; id: string }
  | { name: 'settings' };

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // 앱 시작: 오디오 모드 설정·에셋 preload(플레이어는 지연 생성) + 설정 로드
  useEffect(() => {
    let alive = true;
    void soundEngine.init().catch((err) => console.warn('[App] sound init failed', err));
    loadSettings().then((s) => {
      if (!alive) return;
      setSettings(s);
      setSettingsLoaded(true);
      soundEngine.setMuted(s.muted);
      soundEngine.setHapticsEnabled(s.haptics);
    });
    return () => {
      alive = false;
      soundEngine.stopAll();
    };
  }, []);

  // 설정 변경 시 사운드 엔진 반영 + 저장
  useEffect(() => {
    soundEngine.setMuted(settings.muted);
    soundEngine.setHapticsEnabled(settings.haptics);
    if (settingsLoaded) void saveSettings(settings);
  }, [settings, settingsLoaded]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const goHome = useCallback(() => setRoute({ name: 'home' }), []);
  const routeResetKey = route.name === 'replay' ? `replay:${route.id}` : route.name;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar style="light" />
        <ErrorBoundary resetKey={routeResetKey} onGoHome={goHome}>
          {route.name === 'home' ? (
            <HomeScreen
              settings={settings}
              onChangeSettings={updateSettings}
              onStartMitt={() => setRoute({ name: 'mitt' })}
              onStartSparring={() => setRoute({ name: 'sparring' })}
              onOpenReplays={() => setRoute({ name: 'replays' })}
              onOpenSettings={() => setRoute({ name: 'settings' })}
              onOpenReplay={(id) => setRoute({ name: 'replay', id })}
            />
          ) : null}

          {route.name === 'settings' ? (
            <SettingsScreen settings={settings} onChangeSettings={updateSettings} onBack={goHome} />
          ) : null}

          {route.name === 'mitt' ? <MittScreen settings={settings} onChangeSettings={updateSettings} onBack={goHome} /> : null}

          {route.name === 'sparring' ? (
            <SparringScreen
              settings={settings}
              onChangeSettings={updateSettings}
              onBack={goHome}
              onOpenReplay={(id) => setRoute({ name: 'replay', id })}
            />
          ) : null}

          {route.name === 'replays' ? (
            <ReplayListScreen onBack={goHome} onOpenReplay={(id) => setRoute({ name: 'replay', id })} />
          ) : null}

          {route.name === 'replay' ? (
            <ReplayScreen
              recordId={route.id}
              vrMode={settings.vrMode}
              onToggleVr={() => updateSettings({ vrMode: !settings.vrMode })}
              onBack={() => setRoute({ name: 'replays' })}
            />
          ) : null}
        </ErrorBoundary>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg,
  },
});
