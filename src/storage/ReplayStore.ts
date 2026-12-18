/**
 * 스파링 기보(SparringRecord) 영구 저장소.
 *
 * AsyncStorage 를 감싼 얇은 계층이며, 테스트에서는 KeyValueStorage 를 메모리 구현으로 주입한다.
 * - 목록(메타데이터)은 인덱스 키에, 각 기보 본문은 개별 키에 저장한다.
 * - 최근 MAX_REPLAYS 개만 유지한다.
 */

import type { BoxerStyle } from '../types';
import type { MatchResult, SparringRecord } from '../game/SparringEngine';

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export const REPLAY_INDEX_KEY = '@boxing-vr/replays/index:v1';
export const REPLAY_RECORD_KEY_PREFIX = '@boxing-vr/replays/record:v1/';
export const MAX_REPLAYS = 20;

export interface ReplayMeta {
  id: string;
  createdAt: number;
  finishedAt: number;
  style: BoxerStyle;
  styleName: string;
  result: MatchResult;
  finishReason: 'decision' | 'ko';
  rounds: number;
  roundSeconds: number;
  playerHp: number;
  aiHp: number;
  exchangeCount: number;
  judgeScore: { player: number; ai: number };
  durationMs: number;
}

export function toReplayMeta(record: SparringRecord): ReplayMeta {
  return {
    id: record.id,
    createdAt: record.createdAt,
    finishedAt: record.finishedAt,
    style: record.style,
    styleName: record.styleName,
    result: record.result,
    finishReason: record.finishReason,
    rounds: record.rounds,
    roundSeconds: record.roundSeconds,
    playerHp: record.playerHp,
    aiHp: record.aiHp,
    exchangeCount: record.exchanges.length,
    judgeScore: record.judgeScore,
    durationMs: record.durationMs,
  };
}

/** 저장된 JSON이 SparringRecord 형태인지 최소한으로 검증한다. */
export function isSparringRecord(value: unknown): value is SparringRecord {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    r.version === 1 &&
    typeof r.id === 'string' &&
    typeof r.style === 'string' &&
    typeof r.result === 'string' &&
    Array.isArray(r.exchanges) &&
    typeof r.createdAt === 'number'
  );
}

export class ReplayStore {
  private readonly storage: KeyValueStorage;
  private readonly maxRecords: number;

  constructor(storage: KeyValueStorage, maxRecords: number = MAX_REPLAYS) {
    this.storage = storage;
    this.maxRecords = Math.max(1, maxRecords);
  }

  private recordKey(id: string): string {
    return REPLAY_RECORD_KEY_PREFIX + id;
  }

  async list(): Promise<ReplayMeta[]> {
    const raw = await this.storage.getItem(REPLAY_INDEX_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      const metas = parsed.filter(
        (m): m is ReplayMeta =>
          typeof m === 'object' && m !== null && typeof (m as ReplayMeta).id === 'string',
      );
      return metas.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      return [];
    }
  }

  async get(id: string): Promise<SparringRecord | null> {
    const raw = await this.storage.getItem(this.recordKey(id));
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return isSparringRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /** 기보 저장. 같은 id가 있으면 갱신하고, 최대 개수를 넘으면 오래된 것부터 지운다. */
  async save(record: SparringRecord): Promise<ReplayMeta[]> {
    const meta = toReplayMeta(record);
    let metas = (await this.list()).filter((m) => m.id !== record.id);
    metas.unshift(meta);
    metas.sort((a, b) => b.createdAt - a.createdAt);
    const keep = metas.slice(0, this.maxRecords);
    const removed = metas.slice(this.maxRecords);

    await this.storage.setItem(this.recordKey(record.id), JSON.stringify(record));
    for (const old of removed) {
      await this.storage.removeItem(this.recordKey(old.id));
    }
    await this.storage.setItem(REPLAY_INDEX_KEY, JSON.stringify(keep));
    return keep;
  }

  async remove(id: string): Promise<ReplayMeta[]> {
    const metas = (await this.list()).filter((m) => m.id !== id);
    await this.storage.removeItem(this.recordKey(id));
    await this.storage.setItem(REPLAY_INDEX_KEY, JSON.stringify(metas));
    return metas;
  }

  async clear(): Promise<void> {
    const metas = await this.list();
    for (const m of metas) await this.storage.removeItem(this.recordKey(m.id));
    await this.storage.removeItem(REPLAY_INDEX_KEY);
  }
}

/** 테스트용 메모리 저장소 */
export class MemoryStorage implements KeyValueStorage {
  private map = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.map.delete(key);
  }

  size(): number {
    return this.map.size;
  }
}
