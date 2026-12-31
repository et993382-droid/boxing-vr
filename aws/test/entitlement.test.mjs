import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.mjs';
import {
  computeReceiptHash,
  entitlementConfigFromEnv,
  getEntitlement,
  grantEntitlement,
  matchMerchantKeyword,
  normalizeApprovedAt,
  normalizeMerchant,
  parseAmountKrw,
  receiptAgeDays,
  validateReceiptExtraction,
  verifyReceipt,
} from '../src/entitlement.mjs';
import {
  createHttpProvider,
  createNotConfiguredProvider,
  createOcrSpaceProvider,
  createReceiptOcrProvider,
  createTextractProvider,
  OCR_SPACE_DEFAULT_URL,
  OCR_SPACE_FREE_MAX_BYTES,
  parseReceiptText,
  parseTextractDocumentText,
} from '../src/receiptOcr.mjs';
import { createMemoryRepo, makeEvent } from './helpers.mjs';

const SUB_A = 'sub-member-a';
const SUB_B = 'sub-member-b';
const NOW = Date.UTC(2026, 11, 30, 0, 0, 0); // 2026-12-30 09:00 KST

/** 최소 JPEG 매직바이트(FF D8 FF …) 픽스처 — 실제 이미지 내용은 필요 없다 */
const JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]).toString('base64');
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]).toString('base64');

const parse = (res) => JSON.parse(res.body);

function makeProvider(extraction, options = {}) {
  const calls = [];
  return {
    calls,
    isConfigured: true,
    name: 'mock',
    async verify(input) {
      calls.push(input);
      if (options.throws) throw new Error('boom');
      if (options.fail) return { ok: false, code: options.fail };
      return { ok: true, extraction: typeof extraction === 'function' ? extraction(input) : extraction };
    },
  };
}

function setup({ provider, config, now = NOW, env } = {}) {
  const repo = createMemoryRepo();
  const previous = {};
  if (env) {
    for (const [k, v] of Object.entries(env)) {
      previous[k] = process.env[k];
      process.env[k] = v;
    }
  }
  try {
    const handler = createHandler({
      repo,
      now: () => now,
      stage: 'test',
      ...(provider ? { receiptProvider: provider } : {}),
      ...(config ? { entitlementConfig: config } : {}),
    });
    return { repo, handler };
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const VALID_EXTRACTION = { merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: '150,000원' };

// ---------------------------------------------------------------------------
// 라우트 · 인증
// ---------------------------------------------------------------------------
test('GET /entitlement/status requires login and returns free tier with priceKrw 4900 by default', async () => {
  const { handler } = setup({ provider: makeProvider(VALID_EXTRACTION) });
  const unauth = await handler(makeEvent({ method: 'GET', path: '/entitlement/status' }));
  assert.equal(unauth.statusCode, 401);
  assert.equal(parse(unauth).error, 'UNAUTHORIZED');

  const res = await handler(makeEvent({ method: 'GET', path: '/entitlement/status', sub: SUB_A }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(parse(res), { tier: 'free', source: 'none', verifiedAt: 0, priceKrw: 4900 });
});

test('entitlement routes reject wrong methods and unauthenticated receipt uploads', async () => {
  const { handler } = setup({ provider: makeProvider(VALID_EXTRACTION) });
  const wrongPost = await handler(makeEvent({ method: 'POST', path: '/entitlement/status', sub: SUB_A, body: {} }));
  assert.equal(wrongPost.statusCode, 405);
  const wrongGet = await handler(makeEvent({ method: 'GET', path: '/entitlement/receipt-verify', sub: SUB_A }));
  assert.equal(wrongGet.statusCode, 405);
  const unauth = await handler(makeEvent({ method: 'POST', path: '/entitlement/receipt-verify', body: { imageBase64: JPEG_B64 } }));
  assert.equal(unauth.statusCode, 401);
  assert.equal(parse(unauth).error, 'UNAUTHORIZED');
});

test('receipt-verify returns PROVIDER_NOT_CONFIGURED when no OCR provider is configured (never auto-approves)', async () => {
  // 환경변수·어댑터 미설정 기본 상태 — 어떤 이미지도 승인하지 않는다
  delete process.env.RECEIPT_OCR_PROVIDER;
  delete process.env.RECEIPT_OCR_API_URL;
  const { handler, repo } = setup({});
  const res = await handler(makeEvent({
    method: 'POST',
    path: '/entitlement/receipt-verify',
    sub: SUB_A,
    body: { imageBase64: JPEG_B64, mimeType: 'image/jpeg' },
  }));
  assert.equal(res.statusCode, 503);
  assert.equal(parse(res).error, 'PROVIDER_NOT_CONFIGURED');
  assert.match(parse(res).message, /아직 연결되지 않았어요/);
  // 아무것도 저장되지 않고 등급도 free 그대로다
  assert.equal(repo.entries().length, 0);
  const status = await handler(makeEvent({ method: 'GET', path: '/entitlement/status', sub: SUB_A }));
  assert.equal(parse(status).tier, 'free');
});

// ---------------------------------------------------------------------------
// 영수증 인증 성공 · 저장 최소화
// ---------------------------------------------------------------------------
test('valid OK복싱 receipt grants member_receipt and stores only the receipt hash (no image, no raw fields)', async () => {
  const provider = makeProvider(VALID_EXTRACTION);
  const { handler, repo } = setup({ provider });
  const res = await handler(makeEvent({
    method: 'POST',
    path: '/entitlement/receipt-verify',
    sub: SUB_A,
    body: { imageBase64: `data:image/jpeg;base64,${JPEG_B64}` },
  }));
  assert.equal(res.statusCode, 200);
  const body = parse(res);
  assert.equal(body.ok, true);
  assert.deepEqual(body.entitlement, { tier: 'member_receipt', source: 'receipt', verifiedAt: NOW, priceKrw: 4900 });
  assert.deepEqual(body.verification, { merchant: 'OK복싱', approvedAt: '2026-12-20', amountKrw: 150000 });

  // provider 는 매직바이트로 판별한 mimeType 과 원본 바이트를 받는다
  assert.equal(provider.calls.length, 1);
  assert.equal(provider.calls[0].mimeType, 'image/jpeg');

  // 저장 아이템: RECEIPT_HASH#<hash> · ENTITLEMENT · PROFILE(gym_member 미러) 뿐
  const entries = repo.entries();
  const hashItem = entries.find((it) => String(it.pk).startsWith('RECEIPT_HASH#'));
  assert.ok(hashItem, 'receipt hash item saved');
  assert.equal(hashItem.pk, `RECEIPT_HASH#${computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 })}`);
  assert.equal(hashItem.sk, 'RECEIPT');
  assert.deepEqual(Object.keys(hashItem).sort(), ['createdAt', 'pk', 'sk', 'type']);

  const entItem = entries.find((it) => it.sk === 'ENTITLEMENT');
  assert.equal(entItem.pk, `USER#${SUB_A}`);
  assert.equal(entItem.tier, 'member_receipt');
  assert.equal(entItem.source, 'receipt');
  assert.equal(entItem.verifiedAt, NOW);

  const profileItem = entries.find((it) => it.sk === 'PROFILE');
  assert.equal(profileItem.data.entitlement, 'gym_member');

  // 이미지 원본(base64)·가맹점명·금액 원문은 DynamoDB 어디에도 남지 않는다
  const serialized = JSON.stringify(entries);
  assert.equal(serialized.includes(JPEG_B64), false);
  assert.equal(serialized.includes('imageBase64'), false);
  assert.equal(serialized.includes('상도점'), false);
  assert.equal(serialized.includes('150,000'), false);

  // 상태 조회에도 반영된다
  const status = await handler(makeEvent({ method: 'GET', path: '/entitlement/status', sub: SUB_A }));
  assert.deepEqual(parse(status), { tier: 'member_receipt', source: 'receipt', verifiedAt: NOW, priceKrw: 4900 });
});

test('image bytes handed to the OCR provider are zero-filled after verification (memory discard)', async () => {
  let seenBytes = null;
  const provider = {
    isConfigured: true,
    async verify({ imageBytes }) {
      seenBytes = imageBytes;
      assert.equal(imageBytes[0], 0xff);
      return { ok: true, extraction: VALID_EXTRACTION };
    },
  };
  const { handler } = setup({ provider });
  const res = await handler(makeEvent({
    method: 'POST',
    path: '/entitlement/receipt-verify',
    sub: SUB_A,
    body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(res.statusCode, 200);
  assert.ok(seenBytes);
  assert.equal(seenBytes.length, 16);
  assert.deepEqual([...seenBytes], new Array(16).fill(0));
  assert.equal(JSON.stringify(parse(res)).includes(JPEG_B64), false);
});

// ---------------------------------------------------------------------------
// 중복 차단
// ---------------------------------------------------------------------------
test('same receipt cannot be verified twice — 409 DUPLICATE_RECEIPT for the same and other accounts', async () => {
  const { handler, repo } = setup({ provider: makeProvider(VALID_EXTRACTION) });
  const first = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(first.statusCode, 200);

  // 같은 사용자 — 표현만 다를 뿐 같은 가맹점·일자·금액이면 같은 해시로 차단
  const again = await handler(makeEvent({
    method: 'POST',
    path: '/entitlement/receipt-verify',
    sub: SUB_A,
    body: { imageBase64: PNG_B64 },
  }));
  assert.equal(again.statusCode, 409);
  assert.equal(parse(again).error, 'DUPLICATE_RECEIPT');

  // 다른 계정도 같은 영수증으로는 해금 불가
  const otherUser = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_B, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(otherUser.statusCode, 409);
  assert.equal(parse(otherUser).error, 'DUPLICATE_RECEIPT');
  const statusB = await handler(makeEvent({ method: 'GET', path: '/entitlement/status', sub: SUB_B }));
  assert.equal(parse(statusB).tier, 'free');

  // 해시 아이템은 하나뿐
  assert.equal(repo.entries().filter((it) => String(it.pk).startsWith('RECEIPT_HASH#')).length, 1);
});

test('merchant spelling/spacing differences normalize to the same hash, different amount/date do not', async () => {
  assert.equal(
    computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 }),
    computeReceiptHash({ merchant: 'ok복싱 상도점', approvedAt: '2026-12-20', amount: 150000 }),
  );
  assert.equal(
    computeReceiptHash({ merchant: ' (주) OK 복싱 상도점 ', approvedAt: '2026-12-20', amount: 150000 }),
    computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 }),
  );
  assert.notEqual(
    computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 }),
    computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 160000 }),
  );
  assert.notEqual(
    computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 }),
    computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-21', amount: 150000 }),
  );
  assert.equal(/^[0-9a-f]{64}$/.test(computeReceiptHash({ merchant: 'OK복싱', approvedAt: '2026-12-20', amount: 1 })), true);

  // 같은 날·같은 금액을 다른 표기(주식회사 표기·점 표기·통화 기호)로 추출해도 같은 해시로 중복 차단된다
  const { handler } = setup({ provider: makeProvider({ merchant: '오케이복싱 상도점', approvedAt: '2026.12.20', amount: '150,000' }) });
  const first = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(first.statusCode, 200);
  const second = validateReceiptExtraction(
    { merchant: '(주) 오케이복싱 상도점 ', approvedAt: '2026-12-20', amount: '₩150,000' },
    { nowMs: NOW },
  );
  assert.equal(second.ok, true);
  assert.equal(second.value.hash, computeReceiptHash({ merchant: '오케이복싱 상도점', approvedAt: '2026-12-20', amount: 150000 }));
  const dup = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(dup.statusCode, 409);
});

// ---------------------------------------------------------------------------
// 불일치 · 형식 오류
// ---------------------------------------------------------------------------
test('non OK복싱 merchant is rejected with RECEIPT_MERCHANT_MISMATCH and no entitlement is granted', async () => {
  const { handler, repo } = setup({ provider: makeProvider({ ...VALID_EXTRACTION, merchant: '동네 편의점' }) });
  const res = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).error, 'RECEIPT_MERCHANT_MISMATCH');
  assert.match(parse(res).message, /OK복싱 가맹점 영수증이 아니에요/);
  // 실패한 시도는 해시도 소비하지 않는다
  assert.equal(repo.entries().length, 0);
});

test('receipt date must be within the configured window (too old / future rejected)', async () => {
  const old = setup({ provider: makeProvider({ ...VALID_EXTRACTION, approvedAt: '2025-12-28' }) });
  const oldRes = await old.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(oldRes.statusCode, 422);
  assert.equal(parse(oldRes).error, 'RECEIPT_DATE_OUT_OF_RANGE');

  const future = setup({ provider: makeProvider({ ...VALID_EXTRACTION, approvedAt: '2027-01-05' }) });
  const futureRes = await future.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(futureRes.statusCode, 422);
  assert.equal(parse(futureRes).error, 'RECEIPT_DATE_OUT_OF_RANGE');

  // 설정으로 기간을 줄일 수 있다 (예: 30일)
  const strict = setup({
    provider: makeProvider({ ...VALID_EXTRACTION, approvedAt: '2026-11-01' }),
    config: { priceKrw: 4900, merchantKeywords: ['OK복싱'], maxAgeDays: 30, minAmountKrw: 0 },
  });
  const strictRes = await strict.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(strictRes.statusCode, 422);
  assert.equal(parse(strictRes).error, 'RECEIPT_DATE_OUT_OF_RANGE');
});

test('invalid amount is rejected and configurable minimum amount is enforced', async () => {
  const bad = setup({ provider: makeProvider({ ...VALID_EXTRACTION, amount: '0' }) });
  const badRes = await bad.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(badRes.statusCode, 422);
  assert.equal(parse(badRes).error, 'RECEIPT_AMOUNT_INVALID');

  const missing = setup({ provider: makeProvider({ ...VALID_EXTRACTION, amount: null }) });
  const missingRes = await missing.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(missingRes.statusCode, 422);
  assert.equal(parse(missingRes).error, 'RECEIPT_AMOUNT_INVALID');

  const min = setup({
    provider: makeProvider({ ...VALID_EXTRACTION, amount: '50,000' }),
    config: { priceKrw: 4900, merchantKeywords: ['OK복싱'], maxAgeDays: 365, minAmountKrw: 100000 },
  });
  const minRes = await min.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(minRes.statusCode, 422);
  assert.equal(parse(minRes).error, 'RECEIPT_AMOUNT_INVALID');
});

test('provider failures map to UNREADABLE(422) / PROVIDER_ERROR(502) without leaking details', async () => {
  const unreadable = setup({ provider: makeProvider(VALID_EXTRACTION, { fail: 'UNREADABLE' }) });
  const r1 = await unreadable.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(r1.statusCode, 422);
  assert.equal(parse(r1).error, 'RECEIPT_UNREADABLE');

  const throwing = setup({ provider: makeProvider(VALID_EXTRACTION, { throws: true }) });
  const r2 = await throwing.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(r2.statusCode, 502);
  assert.equal(parse(r2).error, 'PROVIDER_ERROR');
  assert.equal(JSON.stringify(parse(r2)).includes('boom'), false);

  const misconfigured = setup({ provider: createNotConfiguredProvider() });
  const r3 = await misconfigured.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(r3.statusCode, 503);
  assert.equal(parse(r3).error, 'PROVIDER_NOT_CONFIGURED');
});

test('invalid base64, unsupported image, missing body and oversize images are rejected before OCR', async () => {
  const provider = makeProvider(VALID_EXTRACTION);
  const { handler, repo } = setup({ provider });

  const noBody = await handler(makeEvent({ method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A }));
  assert.equal(noBody.statusCode, 400);
  assert.equal(parse(noBody).error, 'INVALID_BODY');

  const empty = await handler(makeEvent({ method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: '   ' } }));
  assert.equal(empty.statusCode, 400);

  const notBase64 = await handler(makeEvent({ method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: 'not base64!!' } }));
  assert.equal(notBase64.statusCode, 400);
  assert.equal(parse(notBase64).error, 'UNSUPPORTED_IMAGE');

  const notImage = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A,
    body: { imageBase64: Buffer.from('hello world, this is plain text').toString('base64') },
  }));
  assert.equal(notImage.statusCode, 415);
  assert.equal(parse(notImage).error, 'UNSUPPORTED_IMAGE');

  // 4MB 초과 (base64 길이 기준)
  const huge = Buffer.alloc(4 * 1024 * 1024 + 8, 0xff);
  huge[0] = 0xff; huge[1] = 0xd8; huge[2] = 0xff;
  const tooBig = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A,
    body: { imageBase64: huge.toString('base64') },
  }));
  assert.equal(tooBig.statusCode, 413);
  assert.equal(parse(tooBig).error, 'IMAGE_TOO_LARGE');

  // OCR 은 한 번도 호출되지 않았다
  assert.equal(provider.calls.length, 0);
  assert.equal(repo.entries().length, 0);
});

test('PNG and WEBP images are accepted (magic bytes decide, not declared mimeType)', async () => {
  const png = setup({ provider: makeProvider(VALID_EXTRACTION) });
  const r1 = await png.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A,
    body: { imageBase64: PNG_B64, mimeType: 'image/jpeg' },
  }));
  assert.equal(r1.statusCode, 200);
  assert.equal(png.repo.entries().filter((it) => it.sk === 'RECEIPT').length, 1);

  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(4)]);
  const p2 = setup({ provider: makeProvider({ ...VALID_EXTRACTION, amount: 120000 }) });
  const r2 = await p2.handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A,
    body: { imageBase64: webp.toString('base64') },
  }));
  assert.equal(r2.statusCode, 200);
});

// ---------------------------------------------------------------------------
// 등급 규칙
// ---------------------------------------------------------------------------
test('pro_lifetime is preserved when a receipt is verified; member_receipt can verify another receipt again', async () => {
  const repo = createMemoryRepo();
  const config = entitlementConfigFromEnv({});
  await grantEntitlement(repo, SUB_A, { tier: 'pro_lifetime', source: 'purchase', verifiedAt: NOW - 1000, config });
  const status = await getEntitlement(repo, SUB_A, { config });
  assert.equal(status.tier, 'pro_lifetime');
  assert.equal(status.source, 'purchase');

  const provider = makeProvider(VALID_EXTRACTION);
  const res = await verifyReceipt(repo, SUB_A, { imageBase64: JPEG_B64 }, { provider, config, now: NOW });
  assert.equal(res.status, 200);
  assert.equal(res.body.entitlement.tier, 'pro_lifetime');
  assert.equal(res.body.entitlement.source, 'purchase');

  // 다른 사용자는 첫 영수증으로 member_receipt → 두 번째 영수증으로 갱신 가능
  const p2 = makeProvider({ ...VALID_EXTRACTION, approvedAt: '2026-12-25', amount: '80,000' });
  const first = await verifyReceipt(repo, SUB_B, { imageBase64: JPEG_B64 }, { provider: p2, config, now: NOW });
  assert.equal(first.status, 200);
  assert.equal(first.body.entitlement.tier, 'member_receipt');
  const p3 = makeProvider({ ...VALID_EXTRACTION, approvedAt: '2026-12-28', amount: '90,000' });
  const second = await verifyReceipt(repo, SUB_B, { imageBase64: JPEG_B64 }, { provider: p3, config, now: NOW + 5000 });
  assert.equal(second.status, 200);
  assert.equal(second.body.entitlement.verifiedAt, NOW + 5000);
});

test('legacy PROFILE.entitlement slot (gym_member / lifetime_pro) is respected when no ENTITLEMENT item exists', async () => {
  const repo = createMemoryRepo();
  const config = entitlementConfigFromEnv({});
  await grantEntitlement(repo, SUB_A, { tier: 'member_receipt', source: 'receipt', verifiedAt: 111, config });
  // ENTITLEMENT 항목을 지우고 PROFILE 슬롯만 남긴 예전 데이터를 흉내
  const ent = repo.entries().find((it) => it.sk === 'ENTITLEMENT');
  const repo2 = createMemoryRepo(repo.entries().filter((it) => it !== ent));
  const status = await getEntitlement(repo2, SUB_A, { config });
  assert.deepEqual(status, { tier: 'member_receipt', source: 'receipt', verifiedAt: 0, priceKrw: 4900 });

  await grantEntitlement(repo2, SUB_B, { tier: 'pro_lifetime', source: 'purchase', verifiedAt: 5, config });
  const entB = repo2.entries().find((it) => it.sk === 'ENTITLEMENT' && it.pk === `USER#${SUB_B}`);
  const repo3 = createMemoryRepo(repo2.entries().filter((it) => it !== entB));
  assert.equal((await getEntitlement(repo3, SUB_B, { config })).tier, 'pro_lifetime');
});

test('grantEntitlement keeps the rest of the profile (nickname) intact', async () => {
  const repo = createMemoryRepo();
  const config = entitlementConfigFromEnv({});
  await repo.putIfNewer({
    pk: `USER#${SUB_A}`, sk: 'PROFILE', type: 'profile', updatedAt: 500,
    data: { nickname: '은선', preferredCoachId: 'sangmyung', preferredLevel: 'beginner', entitlement: 'free', gymCode: null },
    gsi1pk: `USER#${SUB_A}`, gsi1sk: '000000000000500#PROFILE',
  });
  await grantEntitlement(repo, SUB_A, { tier: 'member_receipt', source: 'receipt', verifiedAt: NOW, config });
  const profile = repo.entries().find((it) => it.sk === 'PROFILE');
  assert.equal(profile.data.nickname, '은선');
  assert.equal(profile.data.preferredCoachId, 'sangmyung');
  assert.equal(profile.data.entitlement, 'gym_member');
  assert.equal(profile.updatedAt, Math.max(NOW, 501));
});

// ---------------------------------------------------------------------------
// 순수 정규화 함수
// ---------------------------------------------------------------------------
test('normalizeMerchant / matchMerchantKeyword', () => {
  assert.equal(normalizeMerchant(' (주) OK 복싱 상도점 '), 'ok복싱상도점');
  assert.equal(matchMerchantKeyword('OK복싱 상도점', ['OK복싱']), 'OK복싱');
  assert.equal(matchMerchantKeyword('오케이 복싱', ['OK복싱', '오케이복싱']), '오케이복싱');
  assert.equal(matchMerchantKeyword('OK BOXING GYM', ['OKBOXING']), 'OKBOXING');
  assert.equal(matchMerchantKeyword('다른 가게', ['OK복싱']), null);
  assert.equal(matchMerchantKeyword('', ['OK복싱']), null);
  assert.equal(matchMerchantKeyword(null, ['OK복싱']), null);
});

test('normalizeApprovedAt accepts the date formats receipts and OCR engines produce', () => {
  assert.equal(normalizeApprovedAt('2026-12-20'), '2026-12-20');
  assert.equal(normalizeApprovedAt('2026.12.5'), '2026-12-05');
  assert.equal(normalizeApprovedAt('2026/12/20 14:33'), '2026-12-20');
  assert.equal(normalizeApprovedAt('2026년 12월 20일 14:33'), '2026-12-20');
  assert.equal(normalizeApprovedAt('20261220'), '2026-12-20');
  // 외부 OCR 이 돌려주는 MM/DD/YYYY · MM/DD/YY
  assert.equal(normalizeApprovedAt('12/20/2026'), '2026-12-20');
  assert.equal(normalizeApprovedAt('12/20/26'), '2026-12-20');
  // ISO 시각(UTC)은 한국 날짜로 변환: 2026-12-29T16:40:00Z = 2026-12-30 01:40 KST
  assert.equal(normalizeApprovedAt('2026-12-29T16:40:00Z'), '2026-12-30');
  assert.equal(normalizeApprovedAt('2026-12-29T16:40:00+09:00'), '2026-12-29');
  // epoch ms
  assert.equal(normalizeApprovedAt(Date.UTC(2026, 11, 29, 16, 40)), '2026-12-30');
  // 없는 날짜 · 이상한 값
  assert.equal(normalizeApprovedAt('2026-02-30'), null);
  assert.equal(normalizeApprovedAt('어제'), null);
  assert.equal(normalizeApprovedAt(null), null);
  assert.equal(normalizeApprovedAt(undefined), null);
});

test('parseAmountKrw parses Korean receipt amount formats and rejects garbage', () => {
  assert.equal(parseAmountKrw('150,000원'), 150000);
  assert.equal(parseAmountKrw('₩150,000'), 150000);
  assert.equal(parseAmountKrw('150000'), 150000);
  assert.equal(parseAmountKrw('150,000.00'), 150000);
  assert.equal(parseAmountKrw(150000), 150000);
  assert.equal(parseAmountKrw('0'), null);
  assert.equal(parseAmountKrw('-5000'), null);
  assert.equal(parseAmountKrw('금액 없음'), null);
  assert.equal(parseAmountKrw(null), null);
});

test('receiptAgeDays counts Korean calendar days', () => {
  // NOW = 2026-12-30 09:00 KST
  assert.equal(receiptAgeDays('2026-12-30', NOW), 0);
  assert.equal(receiptAgeDays('2026-12-29', NOW), 1);
  assert.equal(receiptAgeDays('2025-12-30', NOW), 365);
  assert.equal(receiptAgeDays('2025-12-31', NOW), 364);
  assert.equal(receiptAgeDays('2026-12-31', NOW), -1);
});

test('validateReceiptExtraction is case/keyword-configurable and requires all three fields', () => {
  const config = { priceKrw: 4900, merchantKeywords: ['테스트짐'], maxAgeDays: 365, minAmountKrw: 0 };
  const ok = validateReceiptExtraction({ merchant: '테스트짐 강남', approvedAt: '2026-12-01', amount: '200,000' }, { config, nowMs: NOW });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.matchedKeyword, '테스트짐');
  assert.equal(ok.value.amount, 200000);
  assert.equal(ok.value.hash, computeReceiptHash({ merchant: '테스트짐 강남', approvedAt: '2026-12-01', amount: 200000 }));

  assert.equal(validateReceiptExtraction({ merchant: 'OK복싱', approvedAt: '2026-12-01', amount: 1000 }, { config, nowMs: NOW }).code, 'RECEIPT_MERCHANT_MISMATCH');
  assert.equal(validateReceiptExtraction({ merchant: '', approvedAt: '2026-12-01', amount: 1000 }, { config, nowMs: NOW }).code, 'RECEIPT_UNREADABLE');
  assert.equal(validateReceiptExtraction({ merchant: '테스트짐', approvedAt: 'x', amount: 1000 }, { config, nowMs: NOW }).code, 'RECEIPT_UNREADABLE');
  assert.equal(validateReceiptExtraction({ merchant: '테스트짐', approvedAt: '2026-12-01', amount: 'oops' }, { config, nowMs: NOW }).code, 'RECEIPT_AMOUNT_INVALID');
  assert.equal(validateReceiptExtraction(null, { config, nowMs: NOW }).code, 'RECEIPT_UNREADABLE');
});

test('entitlementConfigFromEnv reads deployment parameters with safe defaults', () => {
  assert.deepEqual(entitlementConfigFromEnv({}), {
    priceKrw: 4900,
    maxAgeDays: 365,
    minAmountKrw: 0,
    merchantKeywords: ['OK복싱', '오케이복싱', 'OKBOXING', 'OK BOXING', '오케이복심'],
    merchantPhones: ['02-816-1230'],
    merchantIds: ['99884271'],
    merchantAddresses: ['양녕로 257'],
  });
  assert.deepEqual(
    entitlementConfigFromEnv({
      PRO_LIFETIME_PRICE_KRW: '5900',
      RECEIPT_MAX_AGE_DAYS: '90',
      RECEIPT_MIN_AMOUNT_KRW: '10000',
      RECEIPT_MERCHANT_KEYWORDS: 'OK복싱, 오케이복싱 ,',
      RECEIPT_MERCHANT_PHONES: '02-999-0000, 031-111-2222',
      RECEIPT_MERCHANT_IDS: '12345678',
      RECEIPT_MERCHANT_ADDRESSES: '테헤란로 1',
    }),
    {
      priceKrw: 5900,
      maxAgeDays: 90,
      minAmountKrw: 10000,
      merchantKeywords: ['OK복싱', '오케이복싱'],
      merchantPhones: ['02-999-0000', '031-111-2222'],
      merchantIds: ['12345678'],
      merchantAddresses: ['테헤란로 1'],
    },
  );
  assert.equal(entitlementConfigFromEnv({ PRO_LIFETIME_PRICE_KRW: 'abc' }).priceKrw, 4900);
  assert.equal(entitlementConfigFromEnv({ RECEIPT_MAX_AGE_DAYS: '0' }).maxAgeDays, 365);
});

// ---------------------------------------------------------------------------
// 실물 OK복싱 상도점 영수증(열전사 흐려짐) 매칭 — 상호·전화·가맹점 번호·도로명 주소
// ---------------------------------------------------------------------------
const REAL_RECEIPT = {
  merchant: '오케이복심',
  phone: '02-816-1230',
  merchantNumber: '99884271',
  address: '서울 동작구 양녕로 257 지하1층(상도1동)',
  approvedAt: '2026/07/13 17:39:10',
  amount: '330,000원',
};

test('real OK복싱 receipt (상호 오케이복심 · 02-816-1230 · 99884271 · 양녕로 257) passes validation and grants member_receipt', async () => {
  const config = entitlementConfigFromEnv({});
  const ok = validateReceiptExtraction({ ...REAL_RECEIPT }, { config, nowMs: NOW });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.matchedKeyword, '오케이복심');
  assert.equal(ok.value.matchedBy, 'keyword');
  assert.equal(ok.value.approvedAt, '2026-07-13');
  assert.equal(ok.value.amount, 330000);
  assert.equal(
    ok.value.hash,
    computeReceiptHash({ merchant: '오케이복심', approvedAt: '2026-07-13', amount: 330000 }),
  );

  const { handler } = setup({ provider: makeProvider({ ...REAL_RECEIPT }) });
  const res = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(res.statusCode, 200);
  const body = parse(res);
  assert.equal(body.ok, true);
  assert.equal(body.entitlement.tier, 'member_receipt');
  assert.deepEqual(body.verification, { merchant: '오케이복심', approvedAt: '2026-07-13', amountKrw: 330000 });
});

test('phone number identifies the gym with hyphen/spacing variants in OCR text (02-816-1230 · 028161230 · 02 816 1230)', () => {
  const config = entitlementConfigFromEnv({});
  for (const rawText of [
    '상호:알수없음\nTEL:02-816-1230',
    '상호:알수없음 TEL:028161230',
    'TEL:02 816 1230\n서울 동작구',
    'TEL:02.816.1230',
    'TEL:02 - 816 - 1230\n가맹:11112222',
    'TEL:02-816-1230 99884271',
  ]) {
    const res = validateReceiptExtraction(
      { merchant: null, rawText, approvedAt: '2026-07-13', amount: 330000 },
      { config, nowMs: NOW },
    );
    assert.equal(res.ok, true, rawText);
    assert.equal(res.value.matchedBy, 'phone', rawText);
    assert.equal(res.value.matchedKeyword, null, rawText);
    // 상호가 안 읽혔으면 일치한 매장 식별자를 해시 키로 쓴다(같은 영수증은 같은 해시)
    assert.equal(res.value.merchant, 'phone:028161230', rawText);
  }

  // 상호가 달라도 같은 전화번호면 같은 매장으로 인정된다
  const withName = validateReceiptExtraction(
    { merchant: '오케이복싱 상도점', approvedAt: '2026-07-13', amount: 330000 },
    { config, nowMs: NOW },
  );
  assert.equal(withName.ok, true);
  assert.equal(withName.value.matchedBy, 'keyword');
});

test('merchant number 99884271 or road address 양녕로 257 alone identify OK복싱 상도점 even when the merchant name is misread', () => {
  const config = entitlementConfigFromEnv({});

  const byId = validateReceiptExtraction(
    { merchant: '알수없는상호', rawText: '가맹:99884271', approvedAt: '2026-07-13', amount: 330000 },
    { config, nowMs: NOW },
  );
  assert.equal(byId.ok, true);
  assert.equal(byId.value.matchedBy, 'merchant_id');
  assert.equal(byId.value.matchedValue, '99884271');
  assert.equal(byId.value.matchedKeyword, null);
  assert.equal(byId.value.merchant, '알수없는상호');

  for (const address of ['서울 동작구 양녕로 257 지하1층(상도1동)', '서울 동작구 양녕로257 지하1층', '양녕로 257']) {
    const byAddress = validateReceiptExtraction(
      { merchant: null, address, approvedAt: '2026-07-13', amount: 330000 },
      { config, nowMs: NOW },
    );
    assert.equal(byAddress.ok, true, address);
    assert.equal(byAddress.value.matchedBy, 'address', address);
    assert.equal(byAddress.value.matchedKeyword, null, address);
    assert.equal(byAddress.value.merchant, 'address:양녕로257', address);
  }
});

test('unrelated receipts are rejected even when they contain 서울/동작구 or look-alike digits', () => {
  const config = entitlementConfigFromEnv({});
  const unrelated = [
    { merchant: '스타벅스 동작점', address: '서울 동작구', approvedAt: '2026-12-20', amount: 5000 },
    { merchant: '스타벅스', rawText: '서울 동작구 상도로 123\nTEL:02-816-0000\n가맹:99884270', approvedAt: '2026-12-20', amount: 5000 },
    { merchant: '편의점 CU', rawText: 'TEL:02-816-12300', approvedAt: '2026-12-20', amount: 5000 },
    { merchant: '편의점 CU', address: '서울 동작구 양녕로 2570', approvedAt: '2026-12-20', amount: 5000 },
    { merchant: '편의점 CU', rawText: '서울 동작구 양녕로 25', approvedAt: '2026-12-20', amount: 5000 },
  ];
  for (const extraction of unrelated) {
    const res = validateReceiptExtraction(extraction, { config, nowMs: NOW });
    assert.equal(res.ok, false, JSON.stringify(extraction));
    assert.equal(res.code, 'RECEIPT_MERCHANT_MISMATCH', JSON.stringify(extraction));
  }

  // 예전처럼 상호만 맞으면 통과한다 (기존 동작 유지)
  const keywordOnly = validateReceiptExtraction(
    { merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: '150,000원' },
    { config, nowMs: NOW },
  );
  assert.equal(keywordOnly.ok, true);
  assert.equal(keywordOnly.value.matchedBy, 'keyword');
});

test('merchant identifier lists are configurable by env and an explicit empty list disables that identifier', () => {
  const custom = {
    priceKrw: 4900,
    maxAgeDays: 365,
    minAmountKrw: 0,
    merchantKeywords: ['테스트짐'],
    merchantPhones: [],
    merchantIds: [],
    merchantAddresses: [],
  };
  // 명시적 빈 목록이면 기본 식별자(전화·가맹점 번호·주소)로 통과하지 않는다
  assert.equal(
    validateReceiptExtraction({ merchant: '오케이복심', phone: '02-816-1230', address: '양녕로 257', rawText: '가맹:99884271', approvedAt: '2026-07-13', amount: 330000 }, { config: custom, nowMs: NOW }).code,
    'RECEIPT_MERCHANT_MISMATCH',
  );

  const fromEnv = entitlementConfigFromEnv({
    RECEIPT_MERCHANT_PHONES: '02-999-0000',
    RECEIPT_MERCHANT_IDS: '12345678',
    RECEIPT_MERCHANT_ADDRESSES: '테헤란로 1',
  });
  const changed = validateReceiptExtraction(
    { merchant: '알수없는상호', phone: '02-999-0000', approvedAt: '2026-07-13', amount: 330000 },
    { config: fromEnv, nowMs: NOW },
  );
  assert.equal(changed.ok, true);
  assert.equal(changed.value.matchedBy, 'phone');
  // env 로 바꾼 목록에서는 예전 기본 전화번호가 통과하지 않는다
  assert.equal(
    validateReceiptExtraction({ merchant: '알수없는상호', phone: '02-816-1230', approvedAt: '2026-07-13', amount: 330000 }, { config: fromEnv, nowMs: NOW }).code,
    'RECEIPT_MERCHANT_MISMATCH',
  );
  // 맨 기본 설정은 여전히 기본 목록을 상속한다
  assert.deepEqual(entitlementConfigFromEnv({}).merchantPhones, ['02-816-1230']);
});

// ---------------------------------------------------------------------------
// OCR 어댑터
// ---------------------------------------------------------------------------
test('createReceiptOcrProvider returns the not-configured adapter for empty/unknown provider names', async () => {
  for (const env of [{}, { RECEIPT_OCR_PROVIDER: '' }, { RECEIPT_OCR_PROVIDER: 'openai-magic' }]) {
    const provider = createReceiptOcrProvider(env);
    assert.equal(provider.isConfigured, false);
    const res = await provider.verify({ imageBytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg' });
    assert.deepEqual(res, { ok: false, code: 'PROVIDER_NOT_CONFIGURED' });
  }
});

/** DetectDocumentText 응답 Blocks 픽스처 — LINE 블록만 만들고 WORD 오탐 블록을 조금 섞는다 */
const textractDoc = (lines) => ({
  Blocks: lines.flatMap((Text) => [
    { BlockType: 'LINE', Text },
    { BlockType: 'WORD', Text },
  ]),
});

/** 실물 OK복싱 상도점 KSnet 카드영수증(제보 사진 2026-12-31)에서 읽힌 LINE 텍스트 */
const REAL_RECEIPT_LINES = [
  'KS net',
  '가맹점명·주소가 상세히 다를 경우 신고 안내',
  '여신금융협회 TEL) 02-2011-0777',
  'MS신용승인',
  'NO:002891',
  '상호:오케이복심',
  'T-ID:1N89443996',
  'TEL:02-816-1230',
  '서울 동작구 양녕로 257 지하1층(상도1동)',
  '금액',
  '330,000원',
  '합계',
  '330,000원',
  'KB국민카드 [일시불]',
  '카드번호: 5570 42**-****-406*(S)',
  '거래일시: 2026/07/13 17:39:10',
  '승인번호: 30061232',
  '가맹:99884271',
  '매입:KB국민카드',
  '알림:전자서명전표',
  '문의:TEL)1544-4700',
  'VER:표준1.02J',
];

test('parseTextractDocumentText + textract adapter extract merchant, date and total from Korean receipt LINE blocks', async () => {
  const doc = textractDoc(['상호:OK복싱 상도점', 'TEL:02-816-1230', '거래일시: 2026-12-20 14:33:00', '합계 150,000원']);
  assert.deepEqual(parseTextractDocumentText(doc), {
    merchant: 'OK복싱 상도점',
    approvedAt: '2026-12-20',
    amount: '150,000원',
    phone: '02-816-1230',
    rawText: '상호:OK복싱 상도점\nTEL:02-816-1230\n거래일시: 2026-12-20 14:33:00\n합계 150,000원',
  });
  assert.deepEqual(parseTextractDocumentText({}), { merchant: null, approvedAt: null, amount: null });
  assert.deepEqual(parseTextractDocumentText(null), { merchant: null, approvedAt: null, amount: null });
  assert.deepEqual(parseTextractDocumentText({ Blocks: [] }), { merchant: null, approvedAt: null, amount: null });

  let received = null;
  const provider = createTextractProvider({
    detectDocumentText: async (bytes) => {
      received = bytes;
      return doc;
    },
  });
  assert.equal(provider.name, 'textract');
  assert.equal(provider.isConfigured, true);
  const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
  const ok = await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' });
  assert.equal(ok.ok, true);
  assert.equal(received, bytes);
  assert.equal(ok.extraction.merchant, 'OK복싱 상도점');
  assert.equal(ok.extraction.approvedAt, '2026-12-20');
  assert.equal(ok.extraction.amount, '150,000원');
  const checked = validateReceiptExtraction(ok.extraction, { config: entitlementConfigFromEnv({}), nowMs: NOW });
  assert.equal(checked.ok, true);
  assert.equal(checked.value.approvedAt, '2026-12-20');
  assert.equal(checked.value.amount, 150000);

  // env 선택: RECEIPT_OCR_PROVIDER=textract → detectDocumentText 주입이 그대로 쓰인다
  const fromEnv = createReceiptOcrProvider({ RECEIPT_OCR_PROVIDER: 'textract' }, { detectDocumentText: async () => doc });
  assert.equal(fromEnv.name, 'textract');
  assert.equal((await fromEnv.verify({ imageBytes: bytes, mimeType: 'image/jpeg' })).ok, true);
});

test('real Korean OK복싱 receipt LINE blocks (오케이복심 · 02-816-1230 · 99884271 · 양녕로 257 · 2026/07/13 17:39:10 · 330,000원) → PASS with exact date and amount', async () => {
  const extraction = parseTextractDocumentText(textractDoc(REAL_RECEIPT_LINES));
  assert.equal(extraction.merchant, '오케이복심');
  assert.equal(extraction.approvedAt, '2026-07-13');
  assert.equal(extraction.amount, '330,000원');
  assert.equal(extraction.phone, '02-816-1230');
  assert.equal(extraction.address, '서울 동작구 양녕로 257 지하1층(상도1동)');
  assert.equal(extraction.merchantNumber, '99884271');
  assert.match(extraction.rawText, /^KS net\n/);
  assert.match(extraction.rawText, /가맹:99884271/);

  // 전화번호는 매장 번호(02-816-1230) — 카드사 안내 번호(1544-4700 · 02-2011-0777)를 고르지 않는다
  assert.equal(extraction.phone.includes('1544'), false);
  // 금액은 330,000원 하나 — 승인번호(30061232)·카드번호 조각을 금액으로 잡지 않는다
  assert.equal(extraction.amount, '330,000원');

  const provider = createTextractProvider({ detectDocumentText: async () => textractDoc(REAL_RECEIPT_LINES) });
  const out = await provider.verify({ imageBytes: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: 'image/jpeg' });
  assert.equal(out.ok, true);
  const checked = validateReceiptExtraction(out.extraction, { config: entitlementConfigFromEnv({}), nowMs: NOW });
  assert.equal(checked.ok, true);
  assert.equal(checked.value.matchedKeyword, '오케이복심');
  assert.equal(checked.value.approvedAt, '2026-07-13');
  assert.equal(checked.value.amount, 330000);
  assert.equal(checked.value.hash, computeReceiptHash({ merchant: '오케이복심', approvedAt: '2026-07-13', amount: 330000 }));

  // 핸들러 E2E: 200 member_receipt 부여
  const { handler, repo } = setup({ provider });
  const res = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(res.statusCode, 200);
  const body = parse(res);
  assert.equal(body.entitlement.tier, 'member_receipt');
  assert.deepEqual(body.verification, { merchant: '오케이복심', approvedAt: '2026-07-13', amountKrw: 330000 });
  // 저장된 것은 해시 아이템뿐 — 영수증 원문(rawText)은 DynamoDB 어디에도 남지 않는다
  assert.equal(JSON.stringify(repo.entries()).includes('오케이복심'), false);
  assert.equal(JSON.stringify(repo.entries()).includes('330,000'), false);
});

test('unrelated merchant receipt (스타벅스) with readable text → extraction succeeds but validation REJECTS with RECEIPT_MERCHANT_MISMATCH', async () => {
  const doc = textractDoc([
    '스타벅스 동작점',
    '서울 동작구 상도로 123',
    'TEL:02-816-0000',
    '가맹:99884270',
    '아메리카노 5,000원',
    '합계 5,000원',
    '거래일시: 2026/12/20 09:12:00',
  ]);
  const provider = createTextractProvider({ detectDocumentText: async () => doc });
  const out = await provider.verify({ imageBytes: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: 'image/jpeg' });
  assert.equal(out.ok, true);
  assert.equal(out.extraction.approvedAt, '2026-12-20');
  assert.equal(out.extraction.amount, '5,000원');
  const checked = validateReceiptExtraction(out.extraction, { config: entitlementConfigFromEnv({}), nowMs: NOW });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, 'RECEIPT_MERCHANT_MISMATCH');

  const { handler, repo } = setup({ provider });
  const res = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).error, 'RECEIPT_MERCHANT_MISMATCH');
  assert.equal(repo.entries().length, 0);
});

test('empty Blocks (or WORD blocks without LINE) → UNREADABLE → handler maps to 422 RECEIPT_UNREADABLE', async () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
  const empty = createTextractProvider({ detectDocumentText: async () => ({ Blocks: [] }) });
  assert.deepEqual(await empty.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'UNREADABLE' });

  const noLines = createTextractProvider({ detectDocumentText: async () => ({ Blocks: [{ BlockType: 'WORD', Text: '상호' }] }) });
  assert.deepEqual(await noLines.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'UNREADABLE' });

  const nullDoc = createTextractProvider({ detectDocumentText: async () => null });
  assert.deepEqual(await nullDoc.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'UNREADABLE' });

  const { handler } = setup({ provider: empty });
  const res = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(res.statusCode, 422);
  assert.equal(parse(res).error, 'RECEIPT_UNREADABLE');
});

test('Textract exception (AccessDeniedException) → PROVIDER_ERROR and only safe diagnostics are logged (no receipt text, image or stack)', async () => {
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  let out;
  try {
    const provider = createTextractProvider({
      detectDocumentText: async () => {
        const err = new Error('User: arn:aws:sts::123456789012:assumed-role/x is not authorized to perform: textract:DetectDocumentText 상호:오케이복심 330,000원');
        err.name = 'AccessDeniedException';
        err.code = 'AccessDeniedException';
        err.$metadata = { httpStatusCode: 400, requestId: 'req-secret-id', extendedRequestId: 'ext' };
        err.stack = 'AccessDeniedException: receipt raw text 오케이복심 330,000원 ...';
        throw err;
      },
    });
    out = await provider.verify({ imageBytes: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: 'image/jpeg' });
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(out, { ok: false, code: 'PROVIDER_ERROR' });
  assert.equal(logged.length, 1);
  const [label, meta] = logged[0];
  assert.match(label, /DetectDocumentText/);
  // 안전한 진단 메타만: err.name · err.code · $metadata.httpStatusCode
  assert.deepEqual(meta, { name: 'AccessDeniedException', code: 'AccessDeniedException', httpStatusCode: 400 });
  const serialized = JSON.stringify(logged);
  assert.equal(serialized.includes('오케이복심'), false);
  assert.equal(serialized.includes('330,000'), false);
  assert.equal(serialized.includes('stack'), false);
  assert.equal(serialized.includes('requestId'), false);
  assert.equal(serialized.includes('arn:aws'), false);

  // 핸들러로도 502 PROVIDER_ERROR · 내부 메시지 비노출
  const { handler } = setup({ provider: createTextractProvider({ detectDocumentText: async () => { throw Object.assign(new Error('throttled'), { name: 'ThrottlingException', $metadata: { httpStatusCode: 429 } }); } }) });
  const originalError2 = console.error;
  console.error = () => {};
  let res;
  try {
    res = await handler(makeEvent({ method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 } }));
  } finally {
    console.error = originalError2;
  }
  assert.equal(res.statusCode, 502);
  assert.equal(parse(res).error, 'PROVIDER_ERROR');
  assert.equal(JSON.stringify(parse(res)).includes('throttled'), false);
});

test('textract adapter still verifies when the vendor name is misread (rawText evidence: phone / merchant id / address)', async () => {
  const lines = REAL_RECEIPT_LINES.map((l) => (l === '상호:오케이복심' ? '상호:오게이복쉼' : l));
  const provider = createTextractProvider({ detectDocumentText: async () => textractDoc(lines) });
  const out = await provider.verify({ imageBytes: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: 'image/jpeg' });
  assert.equal(out.ok, true);
  assert.equal(out.extraction.merchant, '오게이복쉼');
  const checked = validateReceiptExtraction(out.extraction, { config: entitlementConfigFromEnv({}), nowMs: NOW });
  assert.equal(checked.ok, true);
  assert.equal(checked.value.matchedBy, 'phone');
  assert.equal(checked.value.matchedKeyword, null);
});

test('parseTextractDocumentText handles Korean date/amount variants and falls back to the largest KRW amount when no label exists', () => {
  const dateVariants = [
    ['거래일시: 2026/07/13 17:39:10', '2026-07-13'],
    ['거래일시: 2026-07-13', '2026-07-13'],
    ['일시 2026.07.13 09:00', '2026-07-13'],
    ['26/07/13', '2026-07-13'],
    ['2026년 7월 13일 17:39', '2026-07-13'],
  ];
  for (const [line, expected] of dateVariants) {
    const ex = parseTextractDocumentText(textractDoc([line]));
    assert.equal(ex.approvedAt, expected, line);
    assert.equal(ex.amount, null, line);
  }
  // 존재하지 않는 날짜는 잡지 않는다
  assert.equal(parseTextractDocumentText(textractDoc(['거래일시: 2026/13/45'])).approvedAt, null);

  // 금액 라벨 우선순위: 승인금액 > 합계 > 결제금액 > 총액 > 금액
  assert.equal(parseTextractDocumentText(textractDoc(['총액 200,000원', '승인금액 330,000원', '합계 310,000원'])).amount, '330,000원');
  assert.equal(parseTextractDocumentText(textractDoc(['금액 100,000원', '합계 330,000원'])).amount, '330,000원');
  // 라벨·값이 다른 줄(2단 레이아웃)
  assert.equal(parseTextractDocumentText(textractDoc(['금액', '330,000원'])).amount, '330,000원');
  // 라벨이 없으면 가장 큰 원화 금액 — 승인번호·카드번호처럼 콤마/원이 없는 숫자는 금액이 아니다
  const fallback = parseTextractDocumentText(textractDoc(['승인번호: 30061232', '소계 30,000원', '카드 5570 42**', '330,000원', '할인 5,000원']));
  assert.equal(fallback.amount, '330,000원');
  assert.equal(parseTextractDocumentText(textractDoc(['승인번호: 30061232'])).amount, null);
});

test('http OCR adapter validates URL config, sends bearer key and never logs image payload', async () => {
  const noUrl = createHttpProvider({ url: '' });
  assert.equal(noUrl.isConfigured, false);
  assert.deepEqual(await noUrl.verify({ imageBytes: new Uint8Array([1]), mimeType: 'image/jpeg' }), {
    ok: false,
    code: 'PROVIDER_NOT_CONFIGURED',
  });

  // HTTP 프로바이더는 PROVIDER_NOT_CONFIGURED 를 직접 돌려준다(verifyReceipt 가 503 으로 매핑)
  const { handler } = setup({ provider: createHttpProvider({ url: '' }) });
  const res = await handler(makeEvent({
    method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 },
  }));
  assert.equal(res.statusCode, 503);
  assert.equal(parse(res).error, 'PROVIDER_NOT_CONFIGURED');

  const calls = [];
  const provider = createHttpProvider({
    url: 'https://ocr.example.com/verify',
    apiKey: 'secret-key',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ merchant: 'OK복싱', approvedAt: '2026-12-20', amount: 150000 }) };
    },
  });
  assert.equal(provider.isConfigured, true);
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const out = await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' });
  assert.equal(out.ok, true);
  assert.deepEqual(out.extraction, { merchant: 'OK복싱', approvedAt: '2026-12-20', amount: 150000 });
  assert.equal(calls[0].url, 'https://ocr.example.com/verify');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-key');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.imageBase64, Buffer.from(bytes).toString('base64'));
  assert.equal(sent.mimeType, 'image/jpeg');

  const failing = createHttpProvider({
    url: 'https://ocr.example.com/verify',
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  assert.deepEqual(await failing.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'PROVIDER_ERROR' });

  const throwing = createHttpProvider({
    url: 'https://ocr.example.com/verify',
    fetchImpl: async () => { throw new Error('offline'); },
  });
  assert.deepEqual(await throwing.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'PROVIDER_ERROR' });

  const emptyBody = createHttpProvider({
    url: 'https://ocr.example.com/verify',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  assert.deepEqual(await emptyBody.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'UNREADABLE' });
});

test('http OCR adapter forwards optional phone/address/merchantNumber/rawText evidence and validates the real receipt', async () => {
  const provider = createHttpProvider({
    url: 'https://ocr.example.com/verify',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        merchant: '오케이복심',
        approvedAt: '2026-07-13',
        amount: 330000,
        phone: '02-816-1230',
        merchantNumber: '99884271',
        text: '가맹:99884271',
      }),
    }),
  });
  const out = await provider.verify({ imageBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: 'image/jpeg' });
  assert.equal(out.ok, true);
  assert.deepEqual(out.extraction, {
    merchant: '오케이복심',
    approvedAt: '2026-07-13',
    amount: 330000,
    phone: '02-816-1230',
    merchantNumber: '99884271',
    rawText: '가맹:99884271',
  });
  const checked = validateReceiptExtraction(out.extraction, { config: entitlementConfigFromEnv({}), nowMs: NOW });
  assert.equal(checked.ok, true);
  assert.equal(checked.value.matchedKeyword, '오케이복심');
});

// ---------------------------------------------------------------------------
// OCR.space 어댑터 (RECEIPT_OCR_PROVIDER=ocrspace)
// ---------------------------------------------------------------------------
function ocrSpaceResponse(parsedText, extra = {}) {
  return {
    ParsedResults: [{ FileParseExitCode: 1, ParsedText: parsedText, ErrorMessage: '', ErrorDetails: '' }],
    OCRExitCode: 1,
    IsErroredOnProcessing: false,
    ...extra,
  };
}

test('parseReceiptText normalizes CRLF/tab table output and matches the Textract LINE parser', () => {
  const tableText = REAL_RECEIPT_LINES.map((l) => l.replace(':', '\t:')).join('\t\r\n') + '\r\n';
  const fromText = parseReceiptText(REAL_RECEIPT_LINES.join('\r\n'));
  const fromTextract = parseTextractDocumentText(textractDoc(REAL_RECEIPT_LINES));
  assert.deepEqual(fromText, fromTextract);
  const fromTable = parseReceiptText(tableText);
  assert.equal(fromTable.approvedAt, '2026-07-13');
  assert.equal(fromTable.amount, '330,000원');
  assert.equal(fromTable.phone, '02-816-1230');
  assert.equal(fromTable.rawText.includes('\t'), false);
  assert.deepEqual(parseReceiptText(''), { merchant: null, approvedAt: null, amount: null });
  assert.deepEqual(parseReceiptText(null), { merchant: null, approvedAt: null, amount: null });
});

test('ocrspace adapter posts base64 image with apikey header and validates the real receipt', async () => {
  const calls = [];
  const provider = createOcrSpaceProvider({
    apiKey: ' K-test-key ',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ocrSpaceResponse(REAL_RECEIPT_LINES.join('\t\r\n')) };
    },
  });
  assert.equal(provider.name, 'ocrspace');
  assert.equal(provider.isConfigured, true);
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const out = await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' });
  assert.equal(out.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, OCR_SPACE_DEFAULT_URL);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.apikey, 'K-test-key');
  assert.equal(calls[0].init.headers.Authorization, undefined);
  const form = new URLSearchParams(calls[0].init.body);
  assert.equal(form.get('base64Image'), `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`);
  assert.equal(form.get('OCREngine'), '2');
  assert.equal(form.get('isTable'), 'true');
  assert.equal(form.get('apikey'), null);
  assert.equal(out.extraction.merchant, '오케이복심');
  assert.equal(out.extraction.merchantNumber, '99884271');
  const checked = validateReceiptExtraction(out.extraction, { config: entitlementConfigFromEnv({}), nowMs: NOW });
  assert.equal(checked.ok, true);
  assert.equal(checked.value.amount, 330000);

  // env 선택: RECEIPT_OCR_PROVIDER=ocrspace + 키 → ocrspace 어댑터, 키 없으면 미설정(503)
  const fromEnv = createReceiptOcrProvider({ RECEIPT_OCR_PROVIDER: 'ocrspace', RECEIPT_OCR_API_KEY: 'K1' }, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ocrSpaceResponse('합계 1원') }) });
  assert.equal(fromEnv.name, 'ocrspace');
  assert.equal(fromEnv.isConfigured, true);
  const noKey = createReceiptOcrProvider({ RECEIPT_OCR_PROVIDER: 'ocrspace', RECEIPT_OCR_API_KEY: '' });
  assert.equal(noKey.isConfigured, false);
  assert.deepEqual(await noKey.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'PROVIDER_NOT_CONFIGURED' });
  const { handler } = setup({ provider: noKey });
  const res = await handler(makeEvent({ method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 } }));
  assert.equal(res.statusCode, 503);
  assert.equal(parse(res).error, 'PROVIDER_NOT_CONFIGURED');
});

test('ocrspace adapter uses a custom https endpoint only when given', async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ocrSpaceResponse('합계 1,000원') }; };
  await createOcrSpaceProvider({ apiKey: 'K', url: 'https://apipro1.ocr.space/parse/image', fetchImpl }).verify({ imageBytes: new Uint8Array([1]), mimeType: 'image/png' });
  await createOcrSpaceProvider({ apiKey: 'K', url: 'http://insecure.example.com', fetchImpl }).verify({ imageBytes: new Uint8Array([1]), mimeType: 'image/png' });
  assert.deepEqual(urls, ['https://apipro1.ocr.space/parse/image', OCR_SPACE_DEFAULT_URL]);
});

test('ocrspace adapter maps oversize images to IMAGE_TOO_LARGE (413) without calling the API', async () => {
  let called = 0;
  const provider = createOcrSpaceProvider({ apiKey: 'K', fetchImpl: async () => { called++; return { ok: true, status: 200, json: async () => ocrSpaceResponse('x') }; } });
  const big = new Uint8Array(OCR_SPACE_FREE_MAX_BYTES + 1);
  big.set([0xff, 0xd8, 0xff, 0xe0]);
  assert.deepEqual(await provider.verify({ imageBytes: big, mimeType: 'image/jpeg' }), { ok: false, code: 'IMAGE_TOO_LARGE' });
  assert.equal(called, 0);

  // 서버가 크기 오류를 돌려줘도 IMAGE_TOO_LARGE
  const sizeError = createOcrSpaceProvider({
    apiKey: 'K',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ IsErroredOnProcessing: true, OCRExitCode: 99, ErrorMessage: ['File failed validation. File size exceeds the maximum permissible file size limit of 1024 KB'] }) }),
  });
  assert.deepEqual(await sizeError.verify({ imageBytes: new Uint8Array([1]), mimeType: 'image/jpeg' }), { ok: false, code: 'IMAGE_TOO_LARGE' });

  // 핸들러는 413 IMAGE_TOO_LARGE 로 응답한다
  const { handler } = setup({ provider: makeProvider(VALID_EXTRACTION, { fail: 'IMAGE_TOO_LARGE' }) });
  const res = await handler(makeEvent({ method: 'POST', path: '/entitlement/receipt-verify', sub: SUB_A, body: { imageBase64: JPEG_B64 } }));
  assert.equal(res.statusCode, 413);
  assert.equal(parse(res).error, 'IMAGE_TOO_LARGE');
});

test('ocrspace adapter maps HTTP/processing/network failures to PROVIDER_ERROR and empty text to UNREADABLE without logging content', async () => {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(JSON.stringify(args));
  try {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
    const cases = [
      async () => ({ ok: false, status: 403, json: async () => 'You may only perform this action upto maximum 180 number of times within 3600 seconds' }),
      async () => ({ ok: true, status: 200, json: async () => ({ IsErroredOnProcessing: true, OCRExitCode: 4, ErrorMessage: ['Timed out waiting for results'] }) }),
      async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); },
      async () => ({ ok: true, status: 200, json: async () => 'not-json-object' }),
    ];
    for (const fetchImpl of cases) {
      const provider = createOcrSpaceProvider({ apiKey: 'K-secret', fetchImpl });
      assert.deepEqual(await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'PROVIDER_ERROR' });
    }
    const empty = createOcrSpaceProvider({ apiKey: 'K', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ocrSpaceResponse('  \r\n ') }) });
    assert.deepEqual(await empty.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'UNREADABLE' });
    const failedPage = createOcrSpaceProvider({ apiKey: 'K', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ParsedResults: [{ FileParseExitCode: -10, ParsedText: '상호:오케이복심' }], IsErroredOnProcessing: false }) }) });
    assert.deepEqual(await failedPage.verify({ imageBytes: bytes, mimeType: 'image/jpeg' }), { ok: false, code: 'UNREADABLE' });
  } finally {
    console.error = original;
  }
  const all = logged.join('\n');
  assert.equal(all.includes('K-secret'), false);
  assert.equal(all.includes(Buffer.from([0xff, 0xd8, 0xff]).toString('base64')), false);
  assert.equal(all.includes('Timed out waiting'), false);
});