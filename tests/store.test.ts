import { describe, expect, it } from 'vitest';
import {
  isSparringRecord,
  MAX_REPLAYS,
  MemoryStorage,
  REPLAY_INDEX_KEY,
  REPLAY_RECORD_KEY_PREFIX,
  ReplayStore,
  toReplayMeta,
} from '../src/storage/ReplayStore';
import { DEFAULT_SETTINGS, parseSettings } from '../src/storage/appSettings';
import type { SparringRecord } from '../src/game/SparringEngine';

function makeRecord(id: string, createdAt: number, exchangesCount = 1): SparringRecord {
  return {
    version: 1,
    id,
    createdAt,
    finishedAt: createdAt + 60000,
    style: 'counter',
    styleName: '카운터',
    rounds: 3,
    roundSeconds: 60,
    result: 'win',
    finishReason: 'decision',
    playerHp: 74,
    aiHp: 0,
    judgeScore: { player: 30, ai: 27 },
    roundPoints: [
      { round: 1, player: 10, ai: 9, playerDamage: 30, aiDamage: 18 },
      { round: 2, player: 10, ai: 9, playerDamage: 28, aiDamage: 20 },
      { round: 3, player: 10, ai: 9, playerDamage: 32, aiDamage: 16 },
    ],
    exchanges: Array.from({ length: exchangesCount }, (_, i) => ({
      index: i + 1,
      tMs: (i + 1) * 1000,
      round: 1,
      actor: 'player' as const,
      action: 'straight' as const,
      side: 'R' as const,
      result: 'cleanHit' as const,
      damage: 9,
      distanceCm: 80,
      playerPos: { x: 0, z: 0.22 },
      aiPos: { x: 0, z: 0.6 },
      playerGuard: 'recovering' as const,
      aiGuard: 'open' as const,
      aiState: 'attack' as const,
      playerHpAfter: 100,
      aiHpAfter: 91 - i,
      msSincePlayerPunch: 0,
      lastPlayerPunch: 'straight' as const,
      lastPlayerPunchSide: 'R' as const,
      playerStamina: 90,
      aiStamina: 90,
    })),
    durationMs: 60000,
  };
}

describe('ReplayStore — 기보 영구 저장 (AsyncStorage 어댑터)', () => {
  it('저장 → 목록(최신순) → 조회 → 삭제', async () => {
    const storage = new MemoryStorage();
    const store = new ReplayStore(storage);
    const r1 = makeRecord('spar-1', 1000, 3);
    const r2 = makeRecord('spar-2', 2000, 5);

    await store.save(r1);
    await store.save(r2);

    const list = await store.list();
    expect(list.map((m) => m.id)).toEqual(['spar-2', 'spar-1']);
    expect(list[0]).toEqual(toReplayMeta(r2));
    expect(list[0].exchangeCount).toBe(5);
    expect(list[1].styleName).toBe('카운터');
    expect(list[1].judgeScore).toEqual({ player: 30, ai: 27 });

    const loaded = await store.get('spar-1');
    expect(loaded).toEqual(r1);

    const afterRemove = await store.remove('spar-1');
    expect(afterRemove.map((m) => m.id)).toEqual(['spar-2']);
    expect(await store.get('spar-1')).toBeNull();
    expect(await store.get('spar-2')).not.toBeNull();

    await store.clear();
    expect(await store.list()).toEqual([]);
  });

  it('같은 id 를 다시 저장하면 갱신되고 중복이 생기지 않는다', async () => {
    const store = new ReplayStore(new MemoryStorage());
    await store.save(makeRecord('spar-x', 1000, 2));
    await store.save(makeRecord('spar-x', 1000, 4));
    const list = await store.list();
    expect(list).toHaveLength(1);
    expect(list[0].exchangeCount).toBe(4);
    expect((await store.get('spar-x'))?.exchanges).toHaveLength(4);
  });

  it('최대 개수를 넘으면 오래된 기보부터 지운다', async () => {
    const storage = new MemoryStorage();
    const store = new ReplayStore(storage, 3);
    await store.save(makeRecord('a', 1000));
    await store.save(makeRecord('b', 2000));
    await store.save(makeRecord('c', 3000));
    await store.save(makeRecord('d', 4000));
    const list = await store.list();
    expect(list.map((m) => m.id)).toEqual(['d', 'c', 'b']);
    expect(await store.get('a')).toBeNull();
    // 인덱스와 본문 키가 저장소에 남아 있다
    expect(await storage.getItem(REPLAY_INDEX_KEY)).not.toBeNull();
    expect(await storage.getItem(REPLAY_RECORD_KEY_PREFIX + 'd')).not.toBeNull();
    expect(await storage.getItem(REPLAY_RECORD_KEY_PREFIX + 'a')).toBeNull();
  });

  it('최대 기보 수 기본값은 20개', () => {
    expect(MAX_REPLAYS).toBe(20);
  });

  it('손상된 인덱스/본문 JSON 은 안전하게 무시한다', async () => {
    const storage = new MemoryStorage();
    await storage.setItem(REPLAY_INDEX_KEY, '{broken');
    const store = new ReplayStore(storage);
    expect(await store.list()).toEqual([]);

    await storage.setItem(REPLAY_RECORD_KEY_PREFIX + 'bad', '{"version":1}');
    expect(await store.get('bad')).toBeNull();
    await storage.setItem(REPLAY_RECORD_KEY_PREFIX + 'bad2', 'not json');
    expect(await store.get('bad2')).toBeNull();
    expect(await store.get('missing')).toBeNull();
  });

  it('isSparringRecord 는 최소 필수 필드를 검사한다', () => {
    expect(isSparringRecord(makeRecord('ok', 1))).toBe(true);
    expect(isSparringRecord(null)).toBe(false);
    expect(isSparringRecord({})).toBe(false);
    expect(isSparringRecord({ version: 2, id: 'x', style: 'counter', result: 'win', exchanges: [], createdAt: 1 })).toBe(false);
    expect(isSparringRecord({ version: 1, id: 'x', style: 'counter', result: 'win', exchanges: [], createdAt: 1 })).toBe(true);
  });
});

describe('앱 설정 파싱 (parseSettings)', () => {
  it('null/잘못된 JSON 은 기본 설정', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('42')).toEqual(DEFAULT_SETTINGS);
  });

  it('유효한 필드는 반영하고 잘못된 필드는 기본값으로 대체한다', () => {
    const parsed = parseSettings(
      JSON.stringify({ vrMode: true, inputMode: 'cardboard', muted: true, haptics: false, cameraEngine: 'mediapipe' }),
    );
    expect(parsed).toEqual({
      vrMode: true,
      inputMode: 'cardboard',
      muted: true,
      haptics: false,
      cameraEngine: 'mediapipe',
    });
    const partial = parseSettings(JSON.stringify({ vrMode: 'yes', inputMode: 'spaceship', haptics: true }));
    expect(partial.vrMode).toBe(false);
    expect(partial.inputMode).toBe('simulator');
    expect(partial.haptics).toBe(true);
    expect(partial.muted).toBe(false);
    expect(partial.cameraEngine).toBe('diff');
  });
});
