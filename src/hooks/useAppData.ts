/**
 * 앱 전역 데이터(선택 코치·토글·내 콤보·세션 기록) 로드·저장 훅.
 * 모든 변경은 src/core/storage.ts 의 순수 함수를 통해 불변 업데이트 후 AsyncStorage 에 저장한다.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  addCustomCombo as addCustomComboPure,
  addSession as addSessionPure,
  applySyncedData as applySyncedDataPure,
  clearSessions,
  createDefaultAppData,
  removeCustomCombo as removeCustomComboPure,
  updateAppSettings,
  type AppData,
  type SyncedDataPatch,
} from '../core/storage';
import type { CoachId, Combo, Session } from '../core/types';
import { loadAppData, saveAppData } from '../storage/appStorage';

export interface AppDataActions {
  selectCoach(id: CoachId): void;
  setSoundEnabled(value: boolean): void;
  setVoiceEnabled(value: boolean): void;
  setPunchCounterEnabled(value: boolean): void;
  addSession(session: Session): void;
  addCustomCombo(combo: Combo): void;
  deleteCustomCombo(id: string): void;
  resetHistory(): void;
  /** 클라우드 동기화 병합 결과를 로컬 데이터에 반영한다 */
  applySyncedData(patch: SyncedDataPatch): void;
}

export function useAppData(): { data: AppData; loaded: boolean; actions: AppDataActions } {
  const [data, setData] = useState<AppData>(() => createDefaultAppData());
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    loadAppData()
      .then((loadedData) => {
        if (!alive) return;
        setData(loadedData);
        setLoaded(true);
      })
      .catch((err) => {
        console.warn('[useAppData] load failed', err);
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    void saveAppData(data);
  }, [data, loaded]);

  const actions = useMemo<AppDataActions>(
    () => ({
      selectCoach: (id) => setData((prev) => updateAppSettings(prev, { selectedCoachId: id })),
      setSoundEnabled: (value) => setData((prev) => updateAppSettings(prev, { soundEnabled: value })),
      setVoiceEnabled: (value) => setData((prev) => updateAppSettings(prev, { voiceEnabled: value })),
      setPunchCounterEnabled: (value) =>
        setData((prev) => updateAppSettings(prev, { punchCounterEnabled: value })),
      addSession: (session) => setData((prev) => addSessionPure(prev, session)),
      addCustomCombo: (combo) => setData((prev) => addCustomComboPure(prev, combo)),
      deleteCustomCombo: (id) => setData((prev) => removeCustomComboPure(prev, id)),
      resetHistory: () => setData((prev) => clearSessions(prev)),
      applySyncedData: (patch) => setData((prev) => applySyncedDataPure(prev, patch)),
    }),
    [],
  );

  return { data, loaded, actions };
}
