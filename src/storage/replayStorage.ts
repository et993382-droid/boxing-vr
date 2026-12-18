/** AsyncStorage 기반 기본 ReplayStore 인스턴스 및 앱 설정 저장 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseSettings, serializeSettings, SETTINGS_KEY, type AppSettings } from './appSettings';
import { ReplayStore, type KeyValueStorage } from './ReplayStore';

export * from './appSettings';

const asyncStorageAdapter: KeyValueStorage = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
};

export const replayStore = new ReplayStore(asyncStorageAdapter);

export async function loadSettings(): Promise<AppSettings> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    return parseSettings(raw);
  } catch {
    return parseSettings(null);
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    await AsyncStorage.setItem(SETTINGS_KEY, serializeSettings(settings));
  } catch {
    // 저장 실패해도 앱 동작에는 영향 없음
  }
}
