/**
 * 백엔드(aws/src/entitlement.mjs · receiptOcr.mjs)의 영수증 검증 핵심 로직을 Vitest 에서도 검증한다.
 * (같은 로직이 aws/test/entitlement.test.mjs 에서 node:test 로도 더 넓게 검증된다)
 */

import { describe, expect, it } from 'vitest';
// aws/src/*.mjs Lambda 모듈은 별도 TS 타입 선언이 없다 — any 로 불러와 런타임 동작을 검증한다
import * as entitlementMod from '../aws/src/entitlement.mjs';
import * as receiptOcrMod from '../aws/src/receiptOcr.mjs';

const {
  computeReceiptHash,
  getEntitlement,
  normalizeApprovedAt,
  normalizeMerchant,
  parseAmountKrw,
  validateReceiptExtraction,
  verifyReceipt,
}: {
  computeReceiptHash: (input: { merchant: string; approvedAt: string; amount: number }) => string;
  getEntitlement: (repo: unknown, sub: string, opts: { config: unknown }) => Promise<{ tier: string; source: string; verifiedAt: number; priceKrw: number }>;
  normalizeApprovedAt: (value: unknown) => string | null;
  normalizeMerchant: (value: unknown) => string;
  parseAmountKrw: (value: unknown) => number | null;
  validateReceiptExtraction: (
    extraction: unknown,
    opts: { config: unknown; nowMs: number },
  ) =>
    | { ok: true; value: { merchant: string; matchedKeyword: string | null; matchedBy: string; matchedValue: string; approvedAt: string; amount: number; hash: string } }
    | { ok: false; code: string };
  verifyReceipt: (
    repo: unknown,
    sub: string,
    body: unknown,
    deps: { provider: unknown; config: unknown; now: number },
  ) => Promise<{ status: number; body: Record<string, any> }>;
} = entitlementMod as any;
const { createReceiptOcrProvider }: { createReceiptOcrProvider: (env: Record<string, string | undefined>) => { isConfigured: boolean; verify: (i: unknown) => Promise<unknown> } } =
  receiptOcrMod as any;

const NOW = Date.UTC(2026, 11, 30, 0, 0, 0); // 2026-12-30 09:00 KST
const JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]).toString('base64');

interface RepoItem {
  pk: string;
  sk: string;
  [key: string]: unknown;
}

/** db.mjs · createMemoryRepo 와 같은 규칙의 최소 인메모리 repo */
function createMiniRepo() {
  const store = new Map<string, RepoItem>();
  const key = (pk: string, sk: string) => `${pk}|${sk}`;
  return {
    store,
    async get(pk: string, sk: string) {
      const item = store.get(key(pk, sk));
      return item ? structuredClone(item) : null;
    },
    async put(item: RepoItem) {
      const k = key(item.pk, item.sk);
      if (store.has(k)) {
        const err = new Error('ConditionalCheckFailedException');
        err.name = 'ConditionalCheckFailedException';
        throw err;
      }
      store.set(k, structuredClone(item));
      return { ok: true };
    },
    async putIfNewer(item: RepoItem & { updatedAt: number; deletedAt?: number }) {
      const k = key(item.pk, item.sk);
      const cur = store.get(k);
      if (cur && typeof cur.updatedAt === 'number' && cur.updatedAt >= item.updatedAt) return { ok: false, stale: true };
      store.set(k, structuredClone(item));
      return { ok: true };
    },
    entries(): RepoItem[] {
      return [...store.values()];
    },
  };
}

const CONFIG = { priceKrw: 4900, maxAgeDays: 365, minAmountKrw: 0, merchantKeywords: ['OK복싱', '오케이복싱', 'OKBOXING'] };
const VALID = { merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: '150,000원' };

function mockProvider(extraction: unknown) {
  return { isConfigured: true, async verify() { return { ok: true, extraction }; } };
}

describe('영수증 해시 — SHA-256(normalizedMerchant|approvedAt|amount)', () => {
  it('같은 정규화 값은 항상 같은 64자 hex 해시, 금액·날짜·가맹점이 다르면 달라진다', () => {
    const base = computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 });
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(computeReceiptHash({ merchant: 'ok복싱 상도점', approvedAt: '2026-12-20', amount: 150000 })).toBe(base);
    expect(computeReceiptHash({ merchant: '(주) OK 복싱 상도점 ', approvedAt: '2026-12-20', amount: 150000 })).toBe(base);
    expect(computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150001 })).not.toBe(base);
    expect(computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-21', amount: 150000 })).not.toBe(base);
    expect(computeReceiptHash({ merchant: '오케이복싱 상도점', approvedAt: '2026-12-20', amount: 150000 })).not.toBe(base);
  });

  it('가맹점 · 날짜 · 금액 정규화', () => {
    expect(normalizeMerchant(' (주) OK 복싱 ')).toBe('ok복싱');
    expect(normalizeApprovedAt('2026.12.20')).toBe('2026-12-20');
    expect(normalizeApprovedAt('12/20/2026')).toBe('2026-12-20');
    expect(normalizeApprovedAt('2026년 12월 20일')).toBe('2026-12-20');
    expect(parseAmountKrw('₩150,000')).toBe(150000);
    expect(parseAmountKrw('금액없음')).toBeNull();
  });

  it('검증 규칙: 가맹점 키워드 · 최근 365일 · 승인금액 > 0', () => {
    const ok = validateReceiptExtraction(VALID, { config: CONFIG, nowMs: NOW });
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error('expected ok');
    expect(ok.value.matchedKeyword).toBe('OK복싱');
    expect(ok.value.approvedAt).toBe('2026-12-20');
    expect(ok.value.amount).toBe(150000);
    expect(ok.value.hash).toBe(computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 }));

    const codeOf = (r: unknown) => (r as { code?: string }).code;
    expect(codeOf(validateReceiptExtraction({ ...VALID, merchant: '동네 슈퍼' }, { config: CONFIG, nowMs: NOW }))).toBe('RECEIPT_MERCHANT_MISMATCH');
    expect(codeOf(validateReceiptExtraction({ ...VALID, approvedAt: '2024-01-01' }, { config: CONFIG, nowMs: NOW }))).toBe('RECEIPT_DATE_OUT_OF_RANGE');
    expect(codeOf(validateReceiptExtraction({ ...VALID, approvedAt: '2027-02-01' }, { config: CONFIG, nowMs: NOW }))).toBe('RECEIPT_DATE_OUT_OF_RANGE');
    expect(codeOf(validateReceiptExtraction({ ...VALID, amount: '0' }, { config: CONFIG, nowMs: NOW }))).toBe('RECEIPT_AMOUNT_INVALID');
    expect(codeOf(validateReceiptExtraction({ ...VALID, approvedAt: '어제' }, { config: CONFIG, nowMs: NOW }))).toBe('RECEIPT_UNREADABLE');
  });

  it('실물 OK복싱 영수증(상호 오케이복심 · 02-816-1230 · 99884271 · 양녕로 257) — 상호/전화/가맹점 번호/도로명 주소로 인정, 무관한 매장은 거절', () => {
    const real = {
      merchant: '오케이복심',
      phone: '02-816-1230',
      merchantNumber: '99884271',
      address: '서울 동작구 양녕로 257 지하1층(상도1동)',
      approvedAt: '2026/07/13 17:39:10',
      amount: '330,000원',
    };
    const ok = validateReceiptExtraction(real, { config: CONFIG, nowMs: NOW });
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error('expected ok');
    // CONFIG 는 기본 키워드에 오케이복심 이 없는 사용자 정의 목록 → 키워드는 빗나가고 전화번호로 인정된다
    expect(ok.value.matchedKeyword).toBeNull();
    expect(ok.value.matchedBy).toBe('phone');
    expect(ok.value.approvedAt).toBe('2026-07-13');
    expect(ok.value.amount).toBe(330000);

    // 기본 설정(코드 기본 키워드)에서는 오케이복심 자체가 키워드로 인정된다
    const defaultOk = validateReceiptExtraction(real, { config: { ...CONFIG, merchantKeywords: ['OK복싱', '오케이복싱', 'OKBOXING', 'OK BOXING', '오케이복심'] }, nowMs: NOW });
    expect(defaultOk.ok).toBe(true);
    if (!defaultOk.ok) throw new Error('expected ok');
    expect(defaultOk.value.matchedKeyword).toBe('오케이복심');

    const codeOf = (r: unknown) => (r as { code?: string }).code;
    // 상호가 안 읽히고 전화번호만 하이픈 없이 찍혀도 통과
    expect(
      validateReceiptExtraction(
        { merchant: null, rawText: 'TEL: 028161230', approvedAt: '2026-07-13', amount: 330000 },
        { config: CONFIG, nowMs: NOW },
      ).ok,
    ).toBe(true);
    // 도시/지역명만 있는 무관한 영수증은 거절
    expect(
      codeOf(
        validateReceiptExtraction(
          { merchant: '스타벅스 동작점', address: '서울 동작구', approvedAt: '2026-07-13', amount: 5000 },
          { config: CONFIG, nowMs: NOW },
        ),
      ),
    ).toBe('RECEIPT_MERCHANT_MISMATCH');
  });
});

describe('영수증 인증 — 중복 차단 · 저장 최소화', () => {
  it('성공 시 member_receipt 부여, 저장은 해시 아이템(해시·생성시각)뿐 — 이미지·원문 저장 0건', async () => {
    const repo = createMiniRepo();
    const res = await verifyReceipt(repo, 'sub-a', { imageBase64: JPEG_B64 }, { provider: mockProvider(VALID), config: CONFIG, now: NOW });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.entitlement).toEqual({ tier: 'member_receipt', source: 'receipt', verifiedAt: NOW, priceKrw: 4900 });

    const hashItems = repo.entries().filter((it) => String(it.pk).startsWith('RECEIPT_HASH#'));
    expect(hashItems.length).toBe(1);
    expect(hashItems[0].pk).toBe(
      `RECEIPT_HASH#${computeReceiptHash({ merchant: 'OK복싱 상도점', approvedAt: '2026-12-20', amount: 150000 })}`,
    );
    expect(Object.keys(hashItems[0]).sort()).toEqual(['createdAt', 'pk', 'sk', 'type']);
    const serialized = JSON.stringify(repo.entries());
    expect(serialized).not.toContain(JPEG_B64);
    expect(serialized).not.toContain('150,000');
    expect(serialized).not.toContain('상도점');

    expect(await getEntitlement(repo, 'sub-a', { config: CONFIG })).toEqual({
      tier: 'member_receipt',
      source: 'receipt',
      verifiedAt: NOW,
      priceKrw: 4900,
    });
  });

  it('같은 영수증은 두 번째 인증도, 다른 계정도 409 DUPLICATE_RECEIPT 로 차단된다', async () => {
    const repo = createMiniRepo();
    const first = await verifyReceipt(repo, 'sub-a', { imageBase64: JPEG_B64 }, { provider: mockProvider(VALID), config: CONFIG, now: NOW });
    expect(first.status).toBe(200);

    const sameUser = await verifyReceipt(repo, 'sub-a', { imageBase64: JPEG_B64 }, { provider: mockProvider(VALID), config: CONFIG, now: NOW });
    expect(sameUser.status).toBe(409);
    expect(sameUser.body.error).toBe('DUPLICATE_RECEIPT');

    const otherUser = await verifyReceipt(repo, 'sub-b', { imageBase64: JPEG_B64 }, { provider: mockProvider(VALID), config: CONFIG, now: NOW });
    expect(otherUser.status).toBe(409);
    expect(otherUser.body.error).toBe('DUPLICATE_RECEIPT');
    expect((await getEntitlement(repo, 'sub-b', { config: CONFIG })).tier).toBe('free');
  });

  it('가맹점 불일치는 422 이고 해시도 저장하지 않는다', async () => {
    const repo = createMiniRepo();
    const res = await verifyReceipt(repo, 'sub-a', { imageBase64: JPEG_B64 }, {
      provider: mockProvider({ ...VALID, merchant: '편의점 CU' }),
      config: CONFIG,
      now: NOW,
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('RECEIPT_MERCHANT_MISMATCH');
    expect(repo.entries().length).toBe(0);
  });
});

describe('OCR 공급자 미설정 — 절대 자동 승인하지 않는다', () => {
  it('RECEIPT_OCR_PROVIDER 가 비어 있으면 503 PROVIDER_NOT_CONFIGURED 이고 아무 것도 저장되지 않는다', async () => {
    const provider = createReceiptOcrProvider({});
    expect(provider.isConfigured).toBe(false);
    const repo = createMiniRepo();
    const res = await verifyReceipt(repo, 'sub-a', { imageBase64: JPEG_B64 }, { provider, config: CONFIG, now: NOW });
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('PROVIDER_NOT_CONFIGURED');
    expect(repo.entries().length).toBe(0);
    expect((await getEntitlement(repo, 'sub-a', { config: CONFIG })).tier).toBe('free');
  });

  it('알 수 없는 공급자 이름 · http URL 누락도 PROVIDER_NOT_CONFIGURED', async () => {
    for (const env of [{ RECEIPT_OCR_PROVIDER: 'unknown-ai' }, { RECEIPT_OCR_PROVIDER: 'http', RECEIPT_OCR_API_URL: '' }]) {
      const provider = createReceiptOcrProvider(env);
      const res = await verifyReceipt(createMiniRepo(), 'sub-a', { imageBase64: JPEG_B64 }, { provider, config: CONFIG, now: NOW });
      expect(res.status, JSON.stringify(env)).toBe(503);
      expect(res.body.error).toBe('PROVIDER_NOT_CONFIGURED');
    }
  });

  it('공급자에 전달된 이미지 바이트는 검증 직후 0으로 채워진다', async () => {
    let seen: Uint8Array | null = null;
    const provider = {
      isConfigured: true,
      async verify({ imageBytes }: { imageBytes: Uint8Array }) {
        seen = imageBytes;
        return { ok: true, extraction: VALID };
      },
    };
    const repo = createMiniRepo();
    const res = await verifyReceipt(repo, 'sub-a', { imageBase64: JPEG_B64 }, { provider, config: CONFIG, now: NOW });
    expect(res.status).toBe(200);
    expect(seen).not.toBeNull();
    expect([...(seen as unknown as Uint8Array)]).toEqual(new Array(16).fill(0));
  });
});
