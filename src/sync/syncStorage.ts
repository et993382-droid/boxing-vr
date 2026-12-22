/** 동기화 미러(SyncState) AsyncStorage 입출력 — 항상 로컬에 남아 오프라인에서도 동작한다 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseSyncState, serializeSyncState, type SyncState } from './syncEngine';

export const SYNC_STATE_KEY = '@okboxing-trainer/sync-state:v1';

export async function loadSyncState(): Promise<SyncState> {
  try {
    const raw = await AsyncStorage.getItem(SYNC_STATE_KEY);
    return parseSyncState(raw);
  } catch (err) {
    console.warn('[syncStorage] load failed', err);
    return parseSyncState(null);
  }
}

export async function saveSyncState(state: SyncState): Promise<void> {
  try {
    await AsyncStorage.setItem(SYNC_STATE_KEY, serializeSyncState(state));
  } catch (err) {
    console.warn('[syncStorage] save failed', err);
  }
}
