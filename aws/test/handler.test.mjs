import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.mjs';
import { createMemoryRepo, makeCombo, makeEvent, makeSession } from './helpers.mjs';

const SUB_A = 'sub-user-a';
const SUB_B = 'sub-user-b';

function setup(nowValue = 10_000) {
  const repo = createMemoryRepo();
  const handler = createHandler({ repo, now: () => nowValue, stage: 'test' });
  return { repo, handler };
}

const parse = (res) => JSON.parse(res.body);

test('GET /health is public and returns ok', async () => {
  const { handler } = setup();
  const res = await handler(makeEvent({ method: 'GET', path: '/health' }));
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).ok, true);
  assert.equal(parse(res).service, 'okboxing-api');
  assert.equal(parse(res).stage, 'test');
});

test('OPTIONS preflight returns 204 with CORS headers', async () => {
  const { handler } = setup();
  const res = await handler({ rawPath: '/sync', requestContext: { http: { method: 'OPTIONS' } } });
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
  assert.match(res.headers['Access-Control-Allow-Methods'], /PUT/);
});

test('protected routes reject unauthenticated requests with 401', async () => {
  const { handler } = setup();
  const requests = [
    makeEvent({ method: 'GET', path: '/me' }),
    makeEvent({ method: 'PUT', path: '/me', body: { nickname: 'x' } }),
    makeEvent({ method: 'GET', path: '/sync' }),
    makeEvent({ method: 'POST', path: '/sync', body: {} }),
    makeEvent({ method: 'GET', path: '/me', sub: 'bad sub!' }),
  ];
  for (const event of requests) {
    const res = await handler(event);
    assert.equal(res.statusCode, 401, `${event.requestContext.http.method} ${event.rawPath}`);
    assert.equal(parse(res).error, 'UNAUTHORIZED');
  }
});

test('GET /me returns default profile, PUT /me updates nickname', async () => {
  const { handler } = setup(10_000);
  const first = await handler(makeEvent({ method: 'GET', path: '/me', sub: SUB_A }));
  assert.equal(first.statusCode, 200);
  assert.deepEqual(parse(first).profile, {
    nickname: '',
    preferredCoachId: null,
    preferredLevel: null,
    entitlement: 'free',
    gymCode: null,
    updatedAt: 0,
  });

  const put = await handler(makeEvent({
    method: 'PUT',
    path: '/me',
    sub: SUB_A,
    body: { nickname: '은선', preferredCoachId: 'sangmyung', preferredLevel: 'beginner' },
  }));
  assert.equal(put.statusCode, 200);
  assert.equal(parse(put).applied, true);
  assert.equal(parse(put).profile.nickname, '은선');
  assert.equal(parse(put).profile.entitlement, 'free');

  const second = await handler(makeEvent({ method: 'GET', path: '/me', sub: SUB_B }));
  assert.equal(parse(second).profile.nickname, ''); // 다른 사용자에게는 보이지 않는다
});

test('PUT /me with entitlement escalation is ignored (stays free / previous value)', async () => {
  const { handler, repo } = setup(10_000);
  // 관리자가 부여한 상태를 흉내: gym_member
  const item = repo.entries().find((it) => it.sk === 'PROFILE');
  assert.equal(item, undefined);
  const direct = {
    pk: `USER#${SUB_A}`,
    sk: 'PROFILE',
    type: 'profile',
    updatedAt: 100,
    data: {
      nickname: '',
      preferredCoachId: null,
      preferredLevel: null,
      entitlement: 'gym_member',
      gymCode: 'OK-001',
    },
    gsi1pk: `USER#${SUB_A}`,
    gsi1sk: '000000000000100#PROFILE',
  };
  await repo.putIfNewer(direct);

  const res = await handler(makeEvent({
    method: 'PUT',
    path: '/me',
    sub: SUB_A,
    body: { entitlement: 'lifetime_pro', gymCode: 'HACK', nickname: '은선' },
  }));
  assert.equal(res.statusCode, 200);
  const body = parse(res);
  assert.equal(body.profile.entitlement, 'gym_member');
  assert.equal(body.profile.gymCode, 'OK-001');
  assert.equal(body.profile.nickname, '은선');

  const re = await handler(makeEvent({ method: 'GET', path: '/me', sub: SUB_A }));
  assert.equal(parse(re).profile.entitlement, 'gym_member');
});

test('POST /me invalid body returns 400', async () => {
  const { handler } = setup();
  const noBody = await handler(makeEvent({ method: 'PUT', path: '/me', sub: SUB_A }));
  assert.equal(noBody.statusCode, 400);
  const broken = await handler(makeEvent({ method: 'PUT', path: '/me', sub: SUB_A, body: '{broken' }));
  assert.equal(broken.statusCode, 400);
  const badNick = await handler(makeEvent({ method: 'PUT', path: '/me', sub: SUB_A, body: { nickname: 123 } }));
  assert.equal(badNick.statusCode, 400);
  assert.equal(parse(badNick).error, 'INVALID_BODY');
});

test('POST /sync then GET /sync works end-to-end and isolates users', async () => {
  const { handler, repo } = setup(10_000);
  const push = await handler(makeEvent({
    method: 'POST',
    path: '/sync',
    sub: SUB_A,
    body: {
      profile: { nickname: '은선', preferredCoachId: 'gwanjang', preferredLevel: 'intermediate', updatedAt: 9000 },
      sessions: [makeSession('s1', { updatedAt: 8000 }), makeSession('s2', { updatedAt: 9500 })],
      customCombos: [makeCombo('c1', { updatedAt: 8500 })],
    },
  }));
  assert.equal(push.statusCode, 200);
  const pushed = parse(push);
  assert.equal(pushed.applied.sessions, 2);
  assert.equal(pushed.applied.customCombos, 1);
  assert.equal(pushed.applied.profile, true);
  assert.equal(pushed.serverTime, 10_000);
  assert.equal(pushed.sessions.length, 2);

  const pullA = await handler(makeEvent({ method: 'GET', path: '/sync', sub: SUB_A, query: { since: '8500' } }));
  assert.equal(pullA.statusCode, 200);
  assert.deepEqual(parse(pullA).sessions.map((s) => s.id), ['s2']);
  assert.equal(parse(pullA).customCombos.length, 0);

  const pullB = await handler(makeEvent({ method: 'GET', path: '/sync', sub: SUB_B }));
  assert.equal(pullB.statusCode, 200);
  assert.equal(parse(pullB).sessions.length, 0);
  assert.equal(parse(pullB).customCombos.length, 0);
  assert.equal(parse(pullB).profile, null);

  assert.equal(repo.entries().every((it) => it.pk === `USER#${SUB_A}`), true);
});

test('POST /sync rejects invalid records, GET /sync rejects bad since', async () => {
  const { handler } = setup();
  const bad = await handler(makeEvent({
    method: 'POST',
    path: '/sync',
    sub: SUB_A,
    body: { sessions: [makeSession('s1', { level: 'god' })] },
  }));
  assert.equal(bad.statusCode, 400);
  assert.equal(parse(bad).error, 'INVALID_RECORD');
  assert.ok(Array.isArray(parse(bad).details));

  const badSince = await handler(makeEvent({ method: 'GET', path: '/sync', sub: SUB_A, query: { since: 'abc' } }));
  assert.equal(badSince.statusCode, 400);
  assert.equal(parse(badSince).error, 'INVALID_QUERY');

  const noBody = await handler(makeEvent({ method: 'POST', path: '/sync', sub: SUB_A }));
  assert.equal(noBody.statusCode, 400);
});

test('unknown paths return 404 and wrong methods return 405', async () => {
  const { handler } = setup();
  const notFound = await handler(makeEvent({ method: 'GET', path: '/nope', sub: SUB_A }));
  assert.equal(notFound.statusCode, 404);
  const wrongMethod = await handler(makeEvent({ method: 'POST', path: '/me', sub: SUB_A, body: {} }));
  assert.equal(wrongMethod.statusCode, 405);
  const healthPost = await handler(makeEvent({ method: 'POST', path: '/health' }));
  assert.equal(healthPost.statusCode, 405);
});
