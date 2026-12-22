import test from 'node:test';
import assert from 'node:assert/strict';
import { getUser, authClaims, userPk, SUB_PATTERN } from '../src/auth.mjs';
import { makeEvent } from './helpers.mjs';

test('getUser returns null when there is no authorizer or no valid sub', () => {
  assert.equal(getUser(makeEvent({ path: '/me' })), null);
  assert.equal(getUser({}), null);
  assert.equal(getUser(undefined), null);
  assert.equal(getUser(makeEvent({ sub: '' })), null);
  assert.equal(getUser(makeEvent({ sub: 'has space' })), null);
  assert.equal(getUser(makeEvent({ sub: 'a#b' })), null);
  assert.equal(getUser(makeEvent({ sub: 'x'.repeat(129) })), null);
  assert.equal(getUser({ requestContext: { authorizer: { jwt: { claims: [] } } } }), null);
});

test('getUser reads HTTP API v2 JWT claims (sub, email, username)', () => {
  const event = makeEvent({
    sub: '9f1c2d3e-aaaa-bbbb-cccc-1234567890ab',
    claims: {
      sub: '9f1c2d3e-aaaa-bbbb-cccc-1234567890ab',
      email: 'boxer@example.com',
      username: 'Google_1111',
      identity_provider: 'Google',
    },
  });
  const user = getUser(event);
  assert.equal(user.sub, '9f1c2d3e-aaaa-bbbb-cccc-1234567890ab');
  assert.equal(user.email, 'boxer@example.com');
  assert.equal(user.username, 'Google_1111');
  assert.equal(user.provider, 'Google');
});

test('getUser also accepts REST authorizer.claims shape and identities JSON', () => {
  const event = {
    requestContext: {
      authorizer: {
        claims: {
          sub: 'kakao-sub-1',
          identities: JSON.stringify([{ providerName: 'Kakao' }]),
        },
      },
    },
  };
  const user = getUser(event);
  assert.equal(user.sub, 'kakao-sub-1');
  assert.equal(user.provider, 'Kakao');
});

test('authClaims / userPk guard against malformed input', () => {
  assert.equal(authClaims(null), null);
  assert.equal(SUB_PATTERN.test('abc_DEF-123'), true);
  assert.equal(userPk('abc'), 'USER#abc');
  assert.throws(() => userPk('a#b'));
  assert.throws(() => userPk(''));
  assert.throws(() => userPk(undefined));
});
