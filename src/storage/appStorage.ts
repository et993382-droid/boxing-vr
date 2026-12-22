/** AsyncStorage 입출력 래퍼 (순수 파싱은 src/core/storage.ts) */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { APP_DATA_KEY, parseAppData, serializeAppData, type AppData } from '../core/storage';

export async function loadAppData(): Promise<AppData> {
  try {
    const raw = await AsyncStorage.getItem(APP_DATA_KEY);
    return parseAppData(raw);
  } catch (err) {
    console.warn('[appStorage] load failed', err);
    return parseAppData(null);
  }
}

export async function saveAppData(data: AppData): Promise<void> {
  try {
    await AsyncStorage.setItem(APP_DATA_KEY, serializeAppData(data));
  } catch (err) {
    console.warn('[appStorage] save failed', err);
  }
}
