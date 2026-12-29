import test from 'node:test';
import assert from 'node:assert/strict';
import { TOMBSTONE_TTL_SECONDS } from '../src/db.mjs';
import { createMemoryRepo, makeCombo, makeSession } from './helpers.mjs';
import {
  getMe,
  getSync,
  lwwWins,
  postSync,
  profileItem,
  putMe,
  validateComboRecord,
  validateMePatch,
  validateProfileRecord,
  validateSessionRecord,
  validateSyncPush,
  DEFAULT_ENTITLEMENT,
} from '../src/sync.mjs';

const SUB_A = 'sub-user-a';
const SUB_B = 'sub-user-b';

// ---------------------------------------------------------------------------
// 검증
// ---------------------------------------------------------------------------
test('validateSessionRecord accepts a valid session and rejects malformed ones', () => {
  const ok = validateSessionRecord(makeSession('sess-1'));
  assert.equal(ok.ok, true);
  assert.equal(ok.value.id, 'sess-1');
  assert.equal(ok.value.deletedAt, null);

  const cases = [
    makeSession('sess-1', { id: 'bad id!' }),
    makeSession('sess-1', { level: 'god' }),
    makeSession('sess-1', { coachId: 'nobody' }),
    makeSession('sess-1', { rounds: -1 }),
    makeSession('sess-1', { punches: 1.5 }),
    makeSession('sess-1', { completed: 'yes' }),
    makeSession('sess-1', { startedAt: 'not-a-date' }),
    makeSession('sess-1', { dateKey: '2026/12/23' }),
    makeSession('sess-1', { updatedAt: 0 }),
    makeSession('sess-1', { deletedAt: -5 }),
    null,
  ];
  for (const raw of cases) {
    assert.equal(validateSessionRecord(raw).ok, false, JSON.stringify(raw));
  }
});

test('validateSessionRecord accepts the optional drillId and rejects unknown drill ids', () => {
  const plain = validateSessionRecord(makeSession('sess-plain'));
  assert.equal(plain.ok, true);
  assert.equal('drillId' in plain.value, false);

  const drill = validateSessionRecord(makeSession('sess-drill', { drillId: 'finish_burst' }));
  assert.equal(drill.ok, true);
  assert.equal(drill.value.drillId, 'finish_burst');
  // 암기 드릴 4종 id 도 유효한 drillId 로 받아들인다 (PR #14)
  for (const memoryId of ['memory_basic', 'memory_counter', 'memory_combo7', 'memory_finish8']) {
    const memory = validateSessionRecord(makeSession('sess-memory', { drillId: memoryId }));
    assert.equal(memory.ok, true, memoryId);
    assert.equal(memory.value.drillId, memoryId);
  }
  assert.equal(validateSessionRecord(makeSession('sess-x', { drillId: null })).value.drillId, undefined);
  assert.equal(validateSessionRecord(makeSession('sess-x', { drillId: 'not_a_drill' })).ok, false);
  assert.equal(validateSessionRecord(makeSession('sess-x', { drillId: 123 })).ok, false);
});

test('postSync round-trips the optional drillId through DynamoDB items', async () => {
  const repo = createMemoryRepo();
  const res = await postSync(
    repo,
    SUB_A,
    { sessions: [makeSession('sess-drill', { updatedAt: 5000, drillId: 'combo_ladder' })] },
    10_000,
  );
  assert.equal(res.ok, true);
  assert.equal(res.value.applied.sessions, 1);
  const pulled = await getSync(repo, SUB_A, 0, 10_001);
  assert.equal(pulled.ok, true);
  assert.equal(pulled.value.sessions[0].drillId, 'combo_ladder');
  assert.equal(pulled.value.sessions[0].id, 'sess-drill');

  // 암기 드릴 세션도 drillId 가 그대로 왕복된다
  const memoryRes = await postSync(
    repo,
    SUB_A,
    { sessions: [makeSession('sess-memory-drill', { updatedAt: 6000, drillId: 'memory_finish8' })] },
    11_000,
  );
  assert.equal(memoryRes.ok, true);
  const pulledMemory = await getSync(repo, SUB_A, 5001, 11_001);
  assert.equal(pulledMemory.ok, true);
  assert.equal(pulledMemory.value.sessions[0].drillId, 'memory_finish8');
});

test('validateComboRecord accepts custom combos 2..8 tokens and rejects others', () => {
  const ok = validateComboRecord(makeCombo('custom-1'));
  assert.equal(ok.ok, true);
  assert.equal(ok.value.custom, true);
  assert.deepEqual(ok.value.tokens, ['jab', 'straight']);

  assert.equal(validateComboRecord(makeCombo('c1', { tokens: ['jab'] })).ok, false);
  assert.equal(validateComboRecord(makeCombo('c1', { tokens: ['jab', 'kick'] })).ok, false);
  assert.equal(validateComboRecord(makeCombo('c1', { name: 'x'.repeat(25) })).ok, false);
  assert.equal(validateComboRecord(makeCombo('c1', { hint: 'x'.repeat(61) })).ok, false);
  assert.equal(validateComboRecord(makeCombo('c1', { level: 'nope' })).ok, false);
  assert.equal(validateComboRecord(makeCombo('c1', { updatedAt: null })).ok, false);
});

test('validateProfileRecord only reads editable fields (entitlement/gymCode ignored)', () => {
  const res = validateProfileRecord({
    nickname: '  은선  ',
    preferredCoachId: 'sangmyung',
    preferredLevel: 'beginner',
    updatedAt: 500,
    entitlement: 'lifetime_pro',
    gymCode: 'OKGYM',
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, {
    nickname: '은선',
    preferredCoachId: 'sangmyung',
    preferredLevel: 'beginner',
    updatedAt: 500,
  });
  assert.equal('entitlement' in res.value, false);
  assert.equal('gymCode' in res.value, false);

  assert.equal(validateProfileRecord({ nickname: 'x'.repeat(25), updatedAt: 1 }).ok, false);
  assert.equal(validateProfileRecord({ preferredCoachId: 'nobody', updatedAt: 1 }).ok, false);
  assert.equal(validateProfileRecord({ preferredLevel: 'master', updatedAt: 1 }).ok, false);
  assert.equal(validateProfileRecord({ updatedAt: 0 }).ok, false);
  assert.equal(validateProfileRecord({ nickname: 123, updatedAt: 1 }).ok, false);
});

test('validateMePatch ignores server-only fields and validates editable ones', () => {
  const res = validateMePatch({
    nickname: '은선',
    entitlement: 'lifetime_pro',
    gymCode: 'HACK',
    sub: 'someone-else',
    pk: 'USER#victim',
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.value.patch, { nickname: '은선' });
  assert.deepEqual(Object.keys(res.value.patch), ['nickname']);

  assert.equal(validateMePatch({ nickname: 5 }).ok, false);
  assert.equal(validateMePatch({ preferredCoachId: 'nobody' }).ok, false);
  assert.equal(validateMePatch({ updatedAt: -1 }).ok, false);
  assert.equal(validateMePatch(null).ok, false);
});

test('validateSyncPush rejects duplicates, non-arrays and oversized payloads', () => {
  assert.equal(validateSyncPush({ sessions: [makeSession('a'), makeSession('a')] }).ok, false);
  assert.equal(validateSyncPush({ sessions: 'nope' }).ok, false);
  assert.equal(validateSyncPush({ customCombos: [makeCombo('c', { tokens: [] })] }).ok, false);
  assert.equal(validateSyncPush({ since: -1 }).ok, false);
  assert.equal(validateSyncPush([]).ok, false);
  const ok = validateSyncPush({ sessions: [makeSession('a')], customCombos: [makeCombo('c')], since: 10 });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.since, 10);
});

// ---------------------------------------------------------------------------
// LWW 규칙
// ---------------------------------------------------------------------------
test('lwwWins: newer updatedAt wins, ties prefer tombstones', () => {
  assert.equal(lwwWins({ updatedAt: 200 }, { updatedAt: 100 }), true);
  assert.equal(lwwWins({ updatedAt: 100 }, { updatedAt: 200 }), false);
  assert.equal(lwwWins({ updatedAt: 100 }, undefined), true);

  // 같은 시각: 톰스톤이 이긴다
  assert.equal(lwwWins({ updatedAt: 100, deletedAt: 100 }, { updatedAt: 100 }), true);
  assert.equal(lwwWins({ updatedAt: 100 }, { updatedAt: 100, deletedAt: 100 }), false);
  assert.equal(lwwWins({ updatedAt: 100, deletedAt: 100 }, { updatedAt: 100, deletedAt: 100 }), false);
  assert.equal(lwwWins({ updatedAt: 100 }, { updatedAt: 100 }), false);
});

// ---------------------------------------------------------------------------
// POST /sync · GET /sync
// ---------------------------------------------------------------------------
test('postSync stores records under USER#<sub> and getSync returns them incrementally', async () => {
  const repo = createMemoryRepo();
  const now = 10_000;
  const res = await postSync(repo, SUB_A, {
    sessions: [makeSession('sess-1', { updatedAt: 5000 }), makeSession('sess-2', { updatedAt: 6000 })],
    customCombos: [makeCombo('custom-1', { updatedAt: 5500 })],
  }, now);

  assert.equal(res.ok, true);
  assert.deepEqual(res.value.applied, { profile: false, sessions: 2, customCombos: 1 });
  assert.equal(res.value.serverTime, now);
  assert.equal(res.value.sessions.length, 2);
  assert.equal(res.value.customCombos.length, 1);

  // 키는 전부 USER#<sub> 아래에만 생긴다
  for (const item of repo.entries()) {
    assert.equal(item.pk, `USER#${SUB_A}`);
    assert.equal(item.gsi1pk, `USER#${SUB_A}`);
    assert.equal(item.type === 'session' || item.type === 'combo', true);
  }

  // since 이후 항목만 증분 조회
  const incremental = await getSync(repo, SUB_A, 5500, now + 1);
  assert.equal(incremental.ok, true);
  assert.equal(incremental.value.sessions.length, 1);
  assert.equal(incremental.value.sessions[0].id, 'sess-2');
  assert.equal(incremental.value.customCombos.length, 0);

  const all = await getSync(repo, SUB_A, 0, now + 1);
  assert.equal(all.value.sessions.length, 2);
  assert.equal(all.value.customCombos.length, 1);
});

test('postSync is idempotent and older writes never overwrite newer ones (LWW)', async () => {
  const repo = createMemoryRepo();
  await postSync(repo, SUB_A, { sessions: [makeSession('sess-1', { updatedAt: 5000, rounds: 3 })] }, 10_000);

  // 같은 배치를 다시 보내도 결과는 하나 (동시각 덮어쓰기는 멱등)
  const again = await postSync(repo, SUB_A, { sessions: [makeSession('sess-1', { updatedAt: 5000, rounds: 3 })] }, 10_001);
  assert.equal(again.value.applied.sessions, 1);
  assert.equal(repo.entries().filter((it) => it.sk === 'SESSION#sess-1').length, 1);

  // 더 오래된 레코드는 무시
  const stale = await postSync(repo, SUB_A, { sessions: [makeSession('sess-1', { updatedAt: 4000, rounds: 1 })] }, 10_002);
  assert.equal(stale.value.applied.sessions, 0);
  assert.equal(stale.value.skipped.sessions, 1);

  // 더 새로운 레코드가 이긴다
  const newer = await postSync(repo, SUB_A, { sessions: [makeSession('sess-1', { updatedAt: 6000, rounds: 5 })] }, 10_003);
  assert.equal(newer.value.applied.sessions, 1);

  const pulled = await getSync(repo, SUB_A, 0, 10_004);
  assert.equal(pulled.value.sessions.length, 1);
  assert.equal(pulled.value.sessions[0].rounds, 5);
  assert.equal(pulled.value.sessions[0].updatedAt, 6000);
});

test('soft delete keeps a tombstone with deletedAt + ttl and prevents resurrection', async () => {
  const repo = createMemoryRepo();
  await postSync(repo, SUB_A, { customCombos: [makeCombo('custom-1', { updatedAt: 5000 })] }, 10_000);

  // 동시각 톰스톤이 이긴다
  const del = await postSync(repo, SUB_A, {
    customCombos: [makeCombo('custom-1', { updatedAt: 5000, deletedAt: 5000 })],
  }, 10_001);
  assert.equal(del.value.applied.customCombos, 1);

  const stored = repo.entries().find((it) => it.sk === 'COMBO#custom-1');
  assert.equal(stored.deletedAt, 5000);
  assert.equal(stored.ttl, Math.floor(5000 / 1000) + TOMBSTONE_TTL_SECONDS);

  // 같은 시각의 살아있는 레코드가 뒤늦게 와도 톰스톤을 되살리지 못한다
  const resurrect = await postSync(repo, SUB_A, {
    customCombos: [makeCombo('custom-1', { updatedAt: 5000 })],
  }, 10_002);
  assert.equal(resurrect.value.applied.customCombos, 0);
  assert.equal(resurrect.value.skipped.customCombos, 1);

  const pulled = await getSync(repo, SUB_A, 4999, 10_003);
  assert.equal(pulled.value.customCombos.length, 1);
  assert.equal(pulled.value.customCombos[0].deletedAt, 5000);

  // 더 새로운 살아있는 레코드는 톰스톤을 이긴다
  const revived = await postSync(repo, SUB_A, {
    customCombos: [makeCombo('custom-1', { updatedAt: 7000 })],
  }, 10_004);
  assert.equal(revived.value.applied.customCombos, 1);
  const after = await getSync(repo, SUB_A, 0, 10_005);
  assert.equal(after.value.customCombos[0].deletedAt, undefined);
  assert.equal(after.value.customCombos[0].updatedAt, 7000);
});

// ---------------------------------------------------------------------------
// sub 격리
// ---------------------------------------------------------------------------
test('data is strictly isolated by JWT sub — forged pk/sub in the body is ignored', async () => {
  const repo = createMemoryRepo();
  await postSync(repo, SUB_A, {
    sessions: [makeSession('sess-a', { updatedAt: 5000, routineName: 'A의 루틴' })],
    // 본문에 남의 sub/pk 를 심어도 무시해야 한다
    pk: `USER#${SUB_B}`,
    sub: SUB_B,
  }, 10_000);
  await postSync(repo, SUB_B, {
    sessions: [makeSession('sess-b', { updatedAt: 5000, routineName: 'B의 루틴' })],
  }, 10_001);

  const a = await getSync(repo, SUB_A, 0, 10_002);
  const b = await getSync(repo, SUB_B, 0, 10_003);
  assert.deepEqual(a.value.sessions.map((s) => s.id), ['sess-a']);
  assert.deepEqual(b.value.sessions.map((s) => s.id), ['sess-b']);

  for (const item of repo.entries()) {
    assert.ok(item.pk === `USER#${SUB_A}` || item.pk === `USER#${SUB_B}`);
    assert.equal(item.gsi1pk, item.pk);
  }
  assert.equal(repo.entries().filter((it) => it.pk === `USER#${SUB_A}`).length, 1);
  assert.equal(repo.entries().filter((it) => it.pk === `USER#${SUB_B}`).length, 1);
});

// ---------------------------------------------------------------------------
// 프로필 · 읽기 전용 확장 슬롯(entitlement / gymCode)
// ---------------------------------------------------------------------------
test('getMe returns default profile with free entitlement and null gymCode', async () => {
  const repo = createMemoryRepo();
  const res = await getMe(repo, SUB_A);
  assert.equal(res.ok, true);
  assert.deepEqual(res.value.profile, {
    nickname: '',
    preferredCoachId: null,
    preferredLevel: null,
    entitlement: DEFAULT_ENTITLEMENT,
    gymCode: null,
    updatedAt: 0,
  });
  assert.equal(DEFAULT_ENTITLEMENT, 'free');
});

test('PUT /me updates editable fields and preserves server-only entitlement/gymCode', async () => {
  const repo = createMemoryRepo();
  const pk = `USER#${SUB_A}`;
  // 관리자가 부여한 상태라고 가정: OK복싱 회원 + 매장 코드
  await repo.putIfNewer(profileItem(pk, {
    nickname: '기존',
    preferredCoachId: 'gwanjang',
    preferredLevel: 'intermediate',
    entitlement: 'gym_member',
    gymCode: 'OK-001',
    updatedAt: 1000,
  }));

  const res = await putMe(repo, SUB_A, { nickname: '은선', preferredCoachId: 'jinwoo' }, 2000);
  assert.equal(res.ok, true);
  assert.equal(res.value.applied, true);
  assert.equal(res.value.profile.nickname, '은선');
  assert.equal(res.value.profile.preferredCoachId, 'jinwoo');
  // 서버 전용 필드는 그대로
  assert.equal(res.value.profile.entitlement, 'gym_member');
  assert.equal(res.value.profile.gymCode, 'OK-001');
  assert.equal(res.value.profile.updatedAt, 2000);
});

test('client PUT /me cannot escalate entitlement or set gymCode (server ignores them)', async () => {
  const repo = createMemoryRepo();
  const pk = `USER#${SUB_A}`;

  // 1) 신규 사용자: free 가 유지된다
  const first = await putMe(repo, SUB_A, {
    entitlement: 'lifetime_pro',
    gymCode: 'OK-SECRET',
    nickname: '은선',
  }, 2000);
  assert.equal(first.ok, true);
  assert.equal(first.value.profile.entitlement, 'free');
  assert.equal(first.value.profile.gymCode, null);
  assert.equal(first.value.profile.nickname, '은선');

  // 2) entitlement 만 보내면 아무것도 바뀌지 않는다
  const onlyEscalation = await putMe(repo, SUB_A, { entitlement: 'lifetime_pro' }, 3000);
  assert.equal(onlyEscalation.value.applied, false);
  assert.equal(onlyEscalation.value.profile.entitlement, 'free');
  assert.equal(onlyEscalation.value.profile.updatedAt, 2000);

  // 3) gym_member 인 사용자가 lifetime_pro 를 요청해도 gym_member 유지
  await repo.putIfNewer(profileItem(pk, {
    nickname: '은선',
    preferredCoachId: null,
    preferredLevel: null,
    entitlement: 'gym_member',
    gymCode: 'OK-001',
    updatedAt: 4000,
  }));
  const attack = await putMe(repo, SUB_A, {
    entitlement: 'lifetime_pro',
    gymCode: 'HACK',
    nickname: '새이름',
  }, 5000);
  assert.equal(attack.value.profile.entitlement, 'gym_member');
  assert.equal(attack.value.profile.gymCode, 'OK-001');
  assert.equal(attack.value.profile.nickname, '새이름');

  const me = await getMe(repo, SUB_A);
  assert.equal(me.value.profile.entitlement, 'gym_member');
  assert.equal(me.value.profile.gymCode, 'OK-001');
});

test('POST /sync profile push cannot escalate entitlement/gymCode either', async () => {
  const repo = createMemoryRepo();
  const res = await postSync(repo, SUB_A, {
    profile: {
      nickname: '은선',
      preferredCoachId: 'sangmyung',
      preferredLevel: 'beginner',
      updatedAt: 5000,
      entitlement: 'lifetime_pro',
      gymCode: 'HACK',
    },
  }, 6000);
  assert.equal(res.ok, true);
  assert.equal(res.value.applied.profile, true);
  assert.equal(res.value.profile.entitlement, 'free');
  assert.equal(res.value.profile.gymCode, null);
  assert.equal(res.value.profile.nickname, '은선');

  const stored = repo.entries().find((it) => it.sk === 'PROFILE');
  assert.equal(stored.data.entitlement, 'free');
  assert.equal(stored.data.gymCode, null);
});

test('PUT /me ignores stale updatedAt and getSync validates since', async () => {
  const repo = createMemoryRepo();
  await putMe(repo, SUB_A, { nickname: '최신' }, 5000);
  const stale = await putMe(repo, SUB_A, { nickname: '옛날' }, 3000);
  assert.equal(stale.value.applied, false);
  assert.equal(stale.value.profile.nickname, '최신');

  const bad = await getSync(repo, SUB_A, -1, 6000);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'INVALID_QUERY');
});
