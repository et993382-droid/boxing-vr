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
const {
  createReceiptOcrProvider,
  createTextractProvider,
  parseTextractDocumentText,
}: {
  createReceiptOcrProvider: (env: Record<string, string | undefined>, deps?: { detectDocumentText?: (bytes: Uint8Array) => Promise<unknown> }) => { isConfigured: boolean; verify: (i: unknown) => Promise<unknown> };
  createTextractProvider: (deps?: { detectDocumentText?: (bytes: Uint8Array) => Promise<unknown> }) => {
    name: string;
    isConfigured: boolean;
    verify: (input: { imageBytes: Uint8Array; mimeType: string }) => Promise<{ ok: boolean; code?: string; extraction?: Record<string, any> }>;
  };
  parseTextractDocumentText: (response: unknown) => {
    merchant: string | null;
    approvedAt: string | null;
    amount: string | null;
    phone?: string;
    address?: string;
    merchantNumber?: string;
    rawText?: string;
  };
} = receiptOcrMod as any;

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

describe('Textract DetectDocumentText — 한국어 영수증 LINE 블록 파싱 (AnalyzeExpense 전환)', () => {
  const doc = (lines: string[]) => ({ Blocks: lines.flatMap((Text) => [{ BlockType: 'LINE', Text }, { BlockType: 'WORD', Text }]) });
  // 실물 OK복싱 상도점 KSnet 카드영수증(2026-12-31 제보 사진)에서 읽힌 LINE 블록
  const REAL_LINES = [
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
  const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
  const defaultConfig = (entitlementMod as any).entitlementConfigFromEnv({});

  it('실물 OK복싱 영수증 LINE 블록 → 오케이복심·2026-07-13·330,000원 정확 추출 + PASS', async () => {
    const extraction = parseTextractDocumentText(doc(REAL_LINES));
    expect(extraction.merchant).toBe('오케이복심');
    expect(extraction.approvedAt).toBe('2026-07-13');
    expect(extraction.amount).toBe('330,000원');
    expect(extraction.phone).toBe('02-816-1230');
    expect(extraction.address).toBe('서울 동작구 양녕로 257 지하1층(상도1동)');
    expect(extraction.merchantNumber).toBe('99884271');
    expect(extraction.rawText).toContain('거래일시: 2026/07/13 17:39:10');

    const provider = createTextractProvider({ detectDocumentText: async () => doc(REAL_LINES) });
    expect(provider.name).toBe('textract');
    expect(provider.isConfigured).toBe(true);
    const out = await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' });
    expect(out.ok).toBe(true);

    const checked = validateReceiptExtraction(out.extraction, { config: defaultConfig, nowMs: NOW });
    expect(checked.ok).toBe(true);
    if (!checked.ok) throw new Error('expected ok');
    expect(checked.value.matchedKeyword).toBe('오케이복심');
    expect(checked.value.approvedAt).toBe('2026-07-13');
    expect(checked.value.amount).toBe(330000);
    expect(checked.value.hash).toBe(computeReceiptHash({ merchant: '오케이복심', approvedAt: '2026-07-13', amount: 330000 }));

    // 핸들러 E2E — 200 member_receipt, 저장은 해시뿐(rawText 미저장)
    const repo = createMiniRepo();
    const res = await verifyReceipt(repo, 'sub-a', { imageBase64: JPEG_B64 }, { provider, config: defaultConfig, now: NOW });
    expect(res.status).toBe(200);
    expect(res.body.entitlement.tier).toBe('member_receipt');
    expect(res.body.verification).toEqual({ merchant: '오케이복심', approvedAt: '2026-07-13', amountKrw: 330000 });
    expect(JSON.stringify(repo.entries())).not.toContain('오케이복심');
    expect(JSON.stringify(repo.entries())).not.toContain('330,000');
  });

  it('무관한 매장 영수증(스타벅스 등) → REJECT (RECEIPT_MERCHANT_MISMATCH)', async () => {
    const provider = createTextractProvider({
      detectDocumentText: async () =>
        doc(['스타벅스 동작점', '서울 동작구 상도로 123', 'TEL:02-816-0000', '가맹:99884270', '합계 5,000원', '거래일시: 2026/12/20 09:12:00']),
    });
    const out = await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' });
    expect(out.ok).toBe(true);
    const checked = validateReceiptExtraction(out.extraction, { config: defaultConfig, nowMs: NOW });
    expect(checked.ok).toBe(false);
    expect((checked as { code?: string }).code).toBe('RECEIPT_MERCHANT_MISMATCH');
  });

  it('빈 Blocks → UNREADABLE', async () => {
    for (const response of [{ Blocks: [] }, { Blocks: [{ BlockType: 'WORD', Text: '상호' }] }, {}, null]) {
      const provider = createTextractProvider({ detectDocumentText: async () => response });
      const out = await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' });
      expect(out).toEqual({ ok: false, code: 'UNREADABLE' });
    }
  });

  it('Textract 예외(AccessDeniedException 등) → PROVIDER_ERROR + 안전한 메타 로그만 남김', async () => {
    const logged: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args);
    let out: { ok: boolean; code?: string };
    try {
      const provider = createTextractProvider({
        detectDocumentText: async () => {
          const err = new Error('not authorized — 상호:오케이복심 330,000원') as Error & { code?: string; $metadata?: { httpStatusCode?: number } };
          err.name = 'AccessDeniedException';
          err.code = 'AccessDeniedException';
          err.$metadata = { httpStatusCode: 400 };
          throw err;
        },
      });
      out = await provider.verify({ imageBytes: bytes, mimeType: 'image/jpeg' });
    } finally {
      console.error = original;
    }
    expect(out).toEqual({ ok: false, code: 'PROVIDER_ERROR' });
    expect(logged.length).toBe(1);
    expect(logged[0][1]).toEqual({ name: 'AccessDeniedException', code: 'AccessDeniedException', httpStatusCode: 400 });
    const serialized = JSON.stringify(logged);
    expect(serialized).not.toContain('오케이복심');
    expect(serialized).not.toContain('330,000');
    expect(serialized).not.toContain('stack');
  });
});
