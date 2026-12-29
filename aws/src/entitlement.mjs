/**
 * OK복싱 트레이너 이용 권한(엔타이틀먼트) — 회원 영수증 인증 + 평생 소장(₩4,900) 슬롯.
 *
 * 등급(tier): 'free' | 'member_receipt' | 'pro_lifetime'
 *   - free            : 로그인만 한 기본 이용자
 *   - member_receipt  : OK복싱 체육관 결제 영수증 AI 인증으로 무료 해금
 *   - pro_lifetime    : 외부 유저 1회 결제(₩4,900) 평생 소장 (스토어 결제 실연동은 아직 없음 — 가짜 승인 금지)
 *
 * GET  /entitlement/status         → { tier, source, verifiedAt, priceKrw }
 * POST /entitlement/receipt-verify → 영수증 이미지(base64)에서 가맹점명·결제일시·승인금액만 검증
 *
 * 개인정보·중복 방지
 *   - 이미지 원본은 어떤 저장소·로그에도 남기지 않는다. OCR 어댑터에 넘긴 버퍼는 호출 직후 0으로 채운다.
 *   - 저장하는 것은 `SHA-256(normalizedMerchant|approvedAt|amount)` 해시뿐이며,
 *     pk = 'RECEIPT_HASH#<hash>' 항목을 attribute_not_exists 조건부 쓰기로 선점해 동일 영수증의 재사용(다른 계정 포함)을 막는다.
 *   - 가맹점명·금액·결제일시 원문은 DynamoDB 에 저장하지 않는다.
 */

import { createHash } from 'node:crypto';
import { userPk } from './auth.mjs';
import { isConditionalCheckFailed } from './db.mjs';
import { getProfile, profileItem } from './sync.mjs';

export const ENTITLEMENT_TIERS = ['free', 'member_receipt', 'pro_lifetime'];
export const ENTITLEMENT_SOURCES = ['none', 'receipt', 'purchase'];

export const DEFAULT_PRO_PRICE_KRW = 4900;
export const DEFAULT_MAX_AGE_DAYS = 365;
export const DEFAULT_MIN_AMOUNT_KRW = 0;
export const DEFAULT_MERCHANT_KEYWORDS = ['OK복싱', '오케이복싱', 'OKBOXING', 'OK BOXING'];

/** DynamoDB 아이템 키 — ENTiTLEMENT 는 USER#<sub> 아래, 영수증 해시는 전역(RECEIPT_HASH#<hash>) */
export const ENTITLEMENT_SK = 'ENTITLEMENT';
export const RECEIPT_HASH_PREFIX = 'RECEIPT_HASH#';
export const RECEIPT_HASH_SK = 'RECEIPT';

/** 영수증 이미지 최대 크기 — HTTP API → Lambda 동기 호출 본문 한도(6MB) 안에 base64 로 실리도록 4MB 로 제한 */
export const MAX_RECEIPT_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_RECEIPT_BASE64_CHARS = Math.ceil(MAX_RECEIPT_IMAGE_BYTES / 3) * 4;
export const SUPPORTED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const RECEIPT_ERROR_MESSAGES = {
  INVALID_BODY: '영수증 이미지가 필요합니다.',
  IMAGE_TOO_LARGE: '사진 용량이 너무 커요. 조금 멀리서 다시 찍어 주세요.',
  UNSUPPORTED_IMAGE: '지원하지 않는 이미지 형식이에요. JPG · PNG · WEBP 사진을 올려 주세요.',
  PROVIDER_NOT_CONFIGURED: '영수증 자동 확인이 아직 연결되지 않았어요. 체육관에서 직접 확인받아 주세요.',
  PROVIDER_ERROR: '영수증 확인 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.',
  RECEIPT_UNREADABLE: '영수증 내용을 읽지 못했어요. 밝은 곳에서 글자가 선명하게 다시 찍어 주세요.',
  RECEIPT_MERCHANT_MISMATCH: 'OK복싱 가맹점 영수증이 아니에요. OK복싱 결제 영수증을 찍어 주세요.',
  RECEIPT_DATE_OUT_OF_RANGE: '결제일이 너무 오래됐거나 아직 결제되지 않은 영수증이에요.',
  RECEIPT_AMOUNT_INVALID: '승인 금액을 확인할 수 없어요. 금액이 보이게 다시 찍어 주세요.',
  DUPLICATE_RECEIPT: '이미 인증에 사용한 영수증이에요. 같은 영수증은 한 번만 인증할 수 있어요.',
};

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseNonNegInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.trunc(n);
}

/** 환경변수에서 엔타이틀먼트 설정을 읽는다 (가격·키워드·유효기간 모두 배포 파라미터로 조절 가능) */
export function entitlementConfigFromEnv(env = process.env) {
  const priceKrw = parseNonNegInt(env?.PRO_LIFETIME_PRICE_KRW, DEFAULT_PRO_PRICE_KRW);
  const maxAgeDaysRaw = parseNonNegInt(env?.RECEIPT_MAX_AGE_DAYS, DEFAULT_MAX_AGE_DAYS);
  const minAmountKrw = parseNonNegInt(env?.RECEIPT_MIN_AMOUNT_KRW, DEFAULT_MIN_AMOUNT_KRW);
  const rawKeywords = typeof env?.RECEIPT_MERCHANT_KEYWORDS === 'string' ? env.RECEIPT_MERCHANT_KEYWORDS : '';
  const merchantKeywords = rawKeywords
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    priceKrw: priceKrw > 0 ? priceKrw : DEFAULT_PRO_PRICE_KRW,
    maxAgeDays: maxAgeDaysRaw > 0 ? maxAgeDaysRaw : DEFAULT_MAX_AGE_DAYS,
    minAmountKrw,
    merchantKeywords: merchantKeywords.length > 0 ? merchantKeywords : [...DEFAULT_MERCHANT_KEYWORDS],
  };
}

// ---------------------------------------------------------------------------
// 정규화 (가맹점 · 결제일시 · 금액)
// ---------------------------------------------------------------------------
/** 가맹점명 비교용 정규화 — 소문자·공백/문장부호 제거·법인 표기 제거 */
export function normalizeMerchant(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\(주\)|㈜|주식회사|유한회사/g, '')
    .replace(/[\s\-_.,:;·'"`~!@#$%^&*()[\]{}<>/\\|+]/g, '');
}

/** 가맹점명에서 OK복싱 키워드를 찾는다 — 일치한 원래 키워드(설정값) 또는 null */
export function matchMerchantKeyword(merchant, keywords = DEFAULT_MERCHANT_KEYWORDS) {
  const norm = normalizeMerchant(merchant);
  if (!norm) return null;
  for (const keyword of keywords) {
    const k = normalizeMerchant(keyword);
    if (k && norm.includes(k)) return keyword;
  }
  return null;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function validYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** epoch ms → 한국(Asia/Seoul) 달력 날짜 YYYY-MM-DD */
export function kstDateKey(ms) {
  const shifted = new Date(ms + KST_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/**
 * 결제일시 문자열을 YYYY-MM-DD 로 정규화한다.
 * 지원: ISO(YYYY-MM-DD[THH:mm...]) · YYYY.MM.DD · YYYY/MM/DD · YYYY년 M월 D일 · YYYYMMDD · MM/DD/YYYY(Textract) · epoch ms/Date
 */
export function normalizeApprovedAt(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : kstDateKey(value.getTime());
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // 초 단위 epoch(10자리)도 허용
    const ms = value < 1e12 ? value * 1000 : value;
    return kstDateKey(ms);
  }
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 64) return null;

  // ISO 시각(타임존 포함)은 실제 시각으로 해석해 KST 날짜로 바꾼다
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw) && /(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : kstDateKey(ms);
  }

  let m;
  if ((m = raw.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s].*)?$/))) {
    return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = raw.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/))) {
    return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = raw.match(/^(\d{4})(\d{2})(\d{2})$/))) {
    return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  // Textract AnalyzeExpense 의 INVOICE_RECEIPT_DATE 는 MM/DD/YYYY(또는 MM/DD/YY)
  if ((m = raw.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/))) {
    let month = Number(m[1]);
    let day = Number(m[2]);
    if (month > 12 && day <= 12) {
      const tmp = month;
      month = day;
      day = tmp;
    }
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    return validYmd(year, month, day);
  }
  return null;
}

/** 승인금액 문자열/숫자 → 정수 원(KRW). 숫자가 아니면 null */
export function parseAmountKrw(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.round(value);
  }
  if (typeof value !== 'string') return null;
  const cleaned = value
    .trim()
    .replace(/₩|원|KRW/gi, '')
    .replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/** 중복 인증 방지용 해시 — SHA-256(normalizedMerchant|approvedAt|amount) */
export function computeReceiptHash({ merchant, approvedAt, amount }) {
  const canonical = `${normalizeMerchant(merchant)}|${approvedAt}|${amount}`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** 오늘(한국 날짜) 기준 며칠 전 결제인지 (미래 날짜면 음수) */
export function receiptAgeDays(approvedAt, nowMs) {
  const dateMs = Date.parse(`${approvedAt}T00:00:00.000Z`);
  if (Number.isNaN(dateMs)) return null;
  const shifted = new Date(nowMs + KST_OFFSET_MS);
  const todayMs = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return Math.round((todayMs - dateMs) / DAY_MS);
}

/**
 * OCR 추출값 검증 — 가맹점 키워드 · 결제일 범위(최근 maxAgeDays일) · 승인금액.
 * @returns {{ ok: true, value: { merchant: string, matchedKeyword: string, approvedAt: string, amount: number, hash: string } } | { ok: false, code: string }}
 */
export function validateReceiptExtraction(extraction, { config = entitlementConfigFromEnv(), nowMs = Date.now() } = {}) {
  if (!isObj(extraction)) return { ok: false, code: 'RECEIPT_UNREADABLE' };

  const rawMerchant = typeof extraction.merchant === 'string' ? extraction.merchant.trim() : '';
  if (!rawMerchant) return { ok: false, code: 'RECEIPT_UNREADABLE' };
  const matchedKeyword = matchMerchantKeyword(rawMerchant, config.merchantKeywords);
  if (!matchedKeyword) return { ok: false, code: 'RECEIPT_MERCHANT_MISMATCH' };

  const approvedAt = normalizeApprovedAt(extraction.approvedAt);
  if (!approvedAt) return { ok: false, code: 'RECEIPT_UNREADABLE' };
  const ageDays = receiptAgeDays(approvedAt, nowMs);
  if (ageDays === null || ageDays < 0 || ageDays > config.maxAgeDays) {
    return { ok: false, code: 'RECEIPT_DATE_OUT_OF_RANGE' };
  }

  const amount = parseAmountKrw(extraction.amount);
  if (amount === null || amount <= 0 || amount < (config.minAmountKrw ?? 0)) {
    return { ok: false, code: 'RECEIPT_AMOUNT_INVALID' };
  }

  const merchant = normalizeMerchant(rawMerchant);
  const hash = computeReceiptHash({ merchant, approvedAt, amount });
  return { ok: true, value: { merchant, matchedKeyword, approvedAt, amount, hash } };
}

// ---------------------------------------------------------------------------
// 이미지 페이로드 검증 (base64 → 바이트 · 매직바이트로 형식 판별)
// ---------------------------------------------------------------------------
export function detectImageMime(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  const ascii = Buffer.from(bytes.subarray(0, 12)).toString('ascii');
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * 요청 본문에서 base64 이미지를 꺼내 바이트로 디코드한다.
 * data URL 접두어(data:image/jpeg;base64,...)는 허용하고, 선언된 mimeType 은 믿지 않는다(매직바이트로 판별).
 */
export function extractReceiptImage(body) {
  if (!isObj(body) || typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
    return { ok: false, status: 400, code: 'INVALID_BODY' };
  }
  let raw = body.imageBase64.trim();
  if (raw.startsWith('data:')) {
    const comma = raw.indexOf(',');
    if (comma < 0) return { ok: false, status: 400, code: 'UNSUPPORTED_IMAGE' };
    raw = raw.slice(comma + 1);
  }
  const compact = raw.replace(/\s+/g, '');
  if (!compact) return { ok: false, status: 400, code: 'INVALID_BODY' };
  if (compact.length > MAX_RECEIPT_BASE64_CHARS) return { ok: false, status: 413, code: 'IMAGE_TOO_LARGE' };
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return { ok: false, status: 400, code: 'UNSUPPORTED_IMAGE' };
  }
  const bytes = Buffer.from(compact, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_RECEIPT_IMAGE_BYTES) {
    try { bytes.fill(0); } catch { /* noop */ }
    return { ok: false, status: 413, code: 'IMAGE_TOO_LARGE' };
  }
  const mimeType = detectImageMime(bytes);
  if (!mimeType) {
    bytes.fill(0);
    return { ok: false, status: 415, code: 'UNSUPPORTED_IMAGE' };
  }
  return { ok: true, bytes, mimeType };
}

// ---------------------------------------------------------------------------
// 상태 조회 · 부여
// ---------------------------------------------------------------------------
function makeStatus(tier, source, verifiedAt, config) {
  return {
    tier,
    source,
    verifiedAt: Number.isFinite(verifiedAt) ? Math.trunc(verifiedAt) : 0,
    priceKrw: config.priceKrw,
  };
}

function freeStatus(config) {
  return makeStatus('free', 'none', 0, config);
}

/**
 * GET /entitlement/status — 사용자 엔타이틀먼트 조회.
 * 전용 ENTITLEMENT 항목이 없으면 기존 PROFILE.entitlement 슬롯(gym_member/lifetime_pro)을 폴백으로 읽는다(이전 데이터 호환).
 */
export async function getEntitlement(repo, sub, { config = entitlementConfigFromEnv() } = {}) {
  const pk = userPk(sub);
  const item = await repo.get(pk, ENTITLEMENT_SK);
  if (isObj(item) && ENTITLEMENT_TIERS.includes(item.tier) && item.tier !== 'free') {
    const defaultSource = item.tier === 'pro_lifetime' ? 'purchase' : 'receipt';
    return makeStatus(
      item.tier,
      ENTITLEMENT_SOURCES.includes(item.source) ? item.source : defaultSource,
      typeof item.verifiedAt === 'number' ? item.verifiedAt : 0,
      config,
    );
  }
  const profile = await getProfile(repo, pk);
  if (profile.entitlement === 'lifetime_pro') return makeStatus('pro_lifetime', 'purchase', 0, config);
  if (profile.entitlement === 'gym_member') return makeStatus('member_receipt', 'receipt', 0, config);
  return freeStatus(config);
}

/**
 * 엔타이틀먼트 부여 — ENTITLEMENT 항목을 쓰고, 기존 PROFILE.entitlement 슬롯에도 반영한다.
 * (닉네임 등 프로필의 다른 필드는 그대로 보존)
 */
export async function grantEntitlement(repo, sub, { tier, source, verifiedAt, config = entitlementConfigFromEnv() }) {
  const pk = userPk(sub);
  const prev = await repo.get(pk, ENTITLEMENT_SK);
  const prevUpdatedAt = typeof prev?.updatedAt === 'number' ? prev.updatedAt : 0;
  const at = Number.isFinite(verifiedAt) ? Math.trunc(verifiedAt) : Date.now();
  const updatedAt = Math.max(at, prevUpdatedAt + 1);
  await repo.putIfNewer({
    pk,
    sk: ENTITLEMENT_SK,
    type: 'entitlement',
    tier,
    source,
    verifiedAt: at,
    priceKrw: config.priceKrw,
    updatedAt,
  });

  // 기존 화면(AccountSyncCard Chip · /me · /sync)이 읽는 PROFILE.entitlement 슬롯도 맞춰 둔다
  const legacy = tier === 'pro_lifetime' ? 'lifetime_pro' : tier === 'member_receipt' ? 'gym_member' : 'free';
  const profile = await getProfile(repo, pk);
  if (profile.entitlement !== legacy) {
    const next = { ...profile, entitlement: legacy, updatedAt: Math.max(updatedAt, profile.updatedAt + 1) };
    await repo.putIfNewer(profileItem(pk, next));
  }
  return makeStatus(tier, source, at, config);
}

// ---------------------------------------------------------------------------
// POST /entitlement/receipt-verify
// ---------------------------------------------------------------------------
function fail(status, code) {
  return { status, body: { error: code, message: RECEIPT_ERROR_MESSAGES[code] ?? RECEIPT_ERROR_MESSAGES.PROVIDER_ERROR } };
}

/**
 * OK복싱 결제 영수증 검증 → member_receipt 부여.
 * @param {object} repo  DynamoDB repo (get · put · putIfNewer)
 * @param {string} sub   JWT sub
 * @param {unknown} body { imageBase64 }
 * @param {{ provider: { verify: Function }, config?: object, now?: number }} deps
 */
export async function verifyReceipt(repo, sub, body, deps = {}) {
  const config = deps.config ?? entitlementConfigFromEnv();
  const now = typeof deps.now === 'number' ? deps.now : Date.now();
  const provider = deps.provider;

  const image = extractReceiptImage(body);
  if (!image.ok) return fail(image.status, image.code);

  try {
    if (!provider || typeof provider.verify !== 'function' || provider.isConfigured === false) {
      return fail(503, 'PROVIDER_NOT_CONFIGURED');
    }

    let result;
    try {
      result = await provider.verify({ imageBytes: image.bytes, mimeType: image.mimeType });
    } catch (err) {
      console.error('[entitlement] receipt provider threw', err?.name ?? 'Error');
      return fail(502, 'PROVIDER_ERROR');
    }

    if (!result || result.ok !== true) {
      const code = result?.code;
      if (code === 'PROVIDER_NOT_CONFIGURED') return fail(503, 'PROVIDER_NOT_CONFIGURED');
      if (code === 'UNREADABLE') return fail(422, 'RECEIPT_UNREADABLE');
      return fail(502, 'PROVIDER_ERROR');
    }

    const checked = validateReceiptExtraction(result.extraction, { config, nowMs: now });
    if (!checked.ok) return fail(422, checked.code);
    const { matchedKeyword, approvedAt, amount, hash } = checked.value;

    // 동일 영수증 중복 인증 차단 — 해시 항목을 조건부 쓰기(attribute_not_exists)로 원자적으로 선점한다.
    // 저장되는 것은 해시와 생성 시각뿐: 이미지·가맹점명·금액·결제일시 원문은 남지 않는다.
    try {
      await repo.put({
        pk: `${RECEIPT_HASH_PREFIX}${hash}`,
        sk: RECEIPT_HASH_SK,
        type: 'receipt_hash',
        createdAt: now,
      });
    } catch (err) {
      if (isConditionalCheckFailed(err)) return fail(409, 'DUPLICATE_RECEIPT');
      throw err;
    }

    const current = await getEntitlement(repo, sub, { config });
    const verification = { merchant: matchedKeyword, approvedAt, amountKrw: amount };
    if (current.tier === 'pro_lifetime') {
      // 이미 평생 소장이면 등급을 낮추지 않는다
      return { status: 200, body: { ok: true, entitlement: current, verification } };
    }
    const entitlement = await grantEntitlement(repo, sub, {
      tier: 'member_receipt',
      source: 'receipt',
      verifiedAt: now,
      config,
    });
    return { status: 200, body: { ok: true, entitlement, verification } };
  } finally {
    // 원본 이미지 바이트는 메모리에서 즉시 0으로 채워 폐기한다
    if (image.ok && image.bytes && typeof image.bytes.fill === 'function') image.bytes.fill(0);
  }
}
