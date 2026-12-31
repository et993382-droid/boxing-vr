/**
 * 원투레이너 이용 권한(엔타이틀먼트) 정책 — 단일 정책 파일.
 *
 * 등급(tier)
 *   - free           : 로그인만 한 기본 이용자
 *   - member_receipt : 제휴 체육관 결제 영수증 AI 인증으로 무료 해금
 *   - pro_lifetime   : 외부 유저 1회 결제(₩4,900) 평생 소장
 *
 * 무료/유료 기능 경계는 이 파일의 ACCESS POLICY 한 곳에서만 정한다. (나중에 조정하려면 여기만 고친다)
 *
 *   1) 클라우드 미설정(.env 없음) — "클라우드 연결 전 · 로컬 저장 모드"
 *        → 모든 기능 open (기존과 100% 동일한 로컬 저장 모드, 잠금 0건)
 *   2) 클라우드 설정 + 비로그인 — 맛보기
 *        → open           : 기본 체험 루틴 1라운드('shadow-beginner') · 기본 드릴 1종('jab_step')
 *        → login_required : 나머지 루틴 · 가이드 드릴 · 자율 쉐도우 → 소셜 로그인 유도
 *        → 암기 드릴은 로그인 후 Pro 안내(member_receipt/pro_lifetime)
 *   3) 로그인(free) — 기록·클라우드 저장 사용
 *        → 기본 루틴·가이드 드릴·자율 쉐도우 open, 암기 드릴 4종은 pro_required (₩4,900 평생 소장 / 회원 영수증 무료 해금)
 *   4) member_receipt · pro_lifetime — 모든 기능 open
 *
 * 이 파일은 React Native·Expo 에 의존하지 않는 순수 모듈이다 (vitest 로 전부 검증).
 */

import { t, tKey, type TranslationKey } from '../i18n';

export type EntitlementTier = 'free' | 'member_receipt' | 'pro_lifetime';
export type EntitlementSource = 'none' | 'receipt' | 'purchase';

export interface EntitlementStatus {
  tier: EntitlementTier;
  source: EntitlementSource;
  /** 서버가 마지막으로 인증한 시각 (epoch ms · 0 = 인증 기록 없음) */
  verifiedAt: number;
  /** 외부 유저 평생 소장 1회 결제 가격 (원) */
  priceKrw: number;
}

export type AccessLevel = 'open' | 'login_required' | 'pro_required';

export interface EntitlementContext {
  /** EXPO_PUBLIC_* 클라우드 설정이 모두 있는지 */
  cloudConfigured: boolean;
  /** 소셜 로그인 세션이 있는지 */
  signedIn: boolean;
  tier: EntitlementTier;
}

// ---------------------------------------------------------------------------
// 상수 · 문구
// ---------------------------------------------------------------------------
export const ENTITLEMENT_TIERS: EntitlementTier[] = ['free', 'member_receipt', 'pro_lifetime'];
export const ENTITLEMENT_SOURCES: EntitlementSource[] = ['none', 'receipt', 'purchase'];

export const PRO_LIFETIME_PRICE_KRW = 4900;
export const PRO_LIFETIME_PRICE_LABEL = '₩4,900';
export const PRO_LIFETIME_PRICE_LINE = '1회 결제 · 평생 소장';
/** 스토어(Google Play · App Store)에 등록하는 평생 소장 비소모성 상품 ID (백엔드 PlayBillingProductId·AppleProductId 기본값과 같아야 한다) */
export const PRO_LIFETIME_PRODUCT_ID = 'pro_lifetime';
export const PRO_LIFETIME_PRODUCT_TYPE = 'in-app' as const;

export const ENTITLEMENT_TIER_LABELS: Record<EntitlementTier, string> = {
  free: '무료 이용',
  member_receipt: '제휴 체육관 회원',
  pro_lifetime: '평생 소장',
};

/** 현재 로케일의 등급 라벨 */
export function getEntitlementTierLabel(tier: EntitlementTier): string {
  return tKey(`entitlement.tier.${tier}`);
}

/** 현재 로케일의 평생 소장 가격 안내 문구 ('1회 결제 · 평생 소장' / 'One-time purchase · yours forever') */
export function getProLifetimePriceLine(): string {
  return t('entitlement.priceLine');
}

/** 원화 표기 — 4900 → '₩4,900' */
export function formatKrw(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return PRO_LIFETIME_PRICE_LABEL;
  return `₩${Math.trunc(amount).toLocaleString('en-US')}`;
}

// ---------------------------------------------------------------------------
// ACCESS POLICY — 무료 체험 · 로그인 · Pro 경계
// ---------------------------------------------------------------------------
/** 비로그인 무료 체험: 기본 체험 루틴은 1라운드까지만 */
export const FREE_TRIAL_ROUTINE_ID = 'shadow-beginner';
/** 비로그인 무료 체험: 기본 가이드 드릴 1종 */
export const FREE_TRIAL_DRILL_ID = 'jab_step';
export const FREE_TRIAL_ROUNDS = 1;

/** Pro(회원 인증 또는 평생 소장) 전용 드릴 — 암기 드릴 4종 */
export const PRO_DRILL_IDS: readonly string[] = [
  'memory_basic',
  'memory_counter',
  'memory_combo7',
  'memory_finish8',
];

export function isProDrillId(drillId: string | null | undefined): boolean {
  return typeof drillId === 'string' && PRO_DRILL_IDS.includes(drillId);
}

export function hasProAccess(tier: EntitlementTier): boolean {
  return tier === 'member_receipt' || tier === 'pro_lifetime';
}

/** 루틴(빠른 시작 4종) 접근 등급 */
export function resolveRoutineAccess(routineId: string, ctx: EntitlementContext): AccessLevel {
  if (!ctx.cloudConfigured) return 'open';
  if (routineId === FREE_TRIAL_ROUTINE_ID) return 'open';
  if (!ctx.signedIn) return 'login_required';
  return 'open';
}

/** 드릴(가이드 4종 · 암기 4종) 접근 등급 */
export function resolveDrillAccess(drillId: string, ctx: EntitlementContext): AccessLevel {
  if (!ctx.cloudConfigured) return 'open';
  if (isProDrillId(drillId)) {
    // 로그인 전에는 먼저 소셜 로그인을, 로그인 후 free 이면 평생 소장/회원 인증 안내를 띄운다
    if (!ctx.signedIn) return 'login_required';
    return hasProAccess(ctx.tier) ? 'open' : 'pro_required';
  }
  if (drillId === FREE_TRIAL_DRILL_ID) return 'open';
  if (!ctx.signedIn) return 'login_required';
  return 'open';
}

/** 자율 쉐도우(코치 없음) 타이머 접근 등급 */
export function resolveFreeShadowAccess(ctx: EntitlementContext): AccessLevel {
  if (!ctx.cloudConfigured) return 'open';
  return ctx.signedIn ? 'open' : 'login_required';
}

/** Pro 메뉴(엔타이틀먼트 안내·해금) 진입 등급 */
export function resolveProMenuAccess(ctx: EntitlementContext): AccessLevel {
  if (!ctx.cloudConfigured) return 'open';
  if (!ctx.signedIn) return 'login_required';
  return hasProAccess(ctx.tier) ? 'open' : 'pro_required';
}

/** 비로그인 체험 설정 — 루틴 라운드 수를 FREE_TRIAL_ROUNDS(1)로 제한한다 */
export function applyTrialConfig<T extends { rounds: number }>(config: T): T {
  if (config.rounds <= FREE_TRIAL_ROUNDS) return config;
  return { ...config, rounds: FREE_TRIAL_ROUNDS };
}

/** 기본값 (서버 응답 전 · 미설정 · 로그아웃 상태) */
export function createDefaultEntitlementStatus(priceKrw: number = PRO_LIFETIME_PRICE_KRW): EntitlementStatus {
  return { tier: 'free', source: 'none', verifiedAt: 0, priceKrw };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 서버·로컬 캐시의 엔타이틀먼트 JSON 을 방어적으로 해석한다 */
export function normalizeEntitlementStatus(raw: unknown): EntitlementStatus {
  const base = createDefaultEntitlementStatus();
  if (!isPlainObject(raw)) return base;
  const tier = typeof raw.tier === 'string' && (ENTITLEMENT_TIERS as string[]).includes(raw.tier)
    ? (raw.tier as EntitlementTier)
    : 'free';
  const source = typeof raw.source === 'string' && (ENTITLEMENT_SOURCES as string[]).includes(raw.source)
    ? (raw.source as EntitlementSource)
    : tier === 'member_receipt'
      ? 'receipt'
      : tier === 'pro_lifetime'
        ? 'purchase'
        : 'none';
  const verifiedAt =
    typeof raw.verifiedAt === 'number' && Number.isFinite(raw.verifiedAt) && raw.verifiedAt > 0
      ? Math.trunc(raw.verifiedAt)
      : 0;
  const priceKrw =
    typeof raw.priceKrw === 'number' && Number.isFinite(raw.priceKrw) && raw.priceKrw >= 0
      ? Math.trunc(raw.priceKrw)
      : PRO_LIFETIME_PRICE_KRW;
  return { tier, source, verifiedAt, priceKrw };
}

// ---------------------------------------------------------------------------
// 화면 문구 (단일 정책 파일에서 관리 · "리뷰"는 조건으로 쓰지 않는다)
// ---------------------------------------------------------------------------
export const LOGIN_PROMPT_COPY = {
  get title() { return t('entitlement.login.title'); },
  get lockedTitle() { return t('entitlement.login.lockedTitle'); },
  get body() { return t('entitlement.login.body'); },
  get lockedBody() { return t('entitlement.login.lockedBody'); },
  get tierHint() { return t('entitlement.login.tierHint'); },
  get skipLabel() { return t('entitlement.login.skipLabel'); },
  get closeLabel() { return t('entitlement.login.closeLabel'); },
};

export const SESSION_SAVE_BANNER_COPY = {
  get title() { return t('entitlement.sessionSave.title'); },
  get body() { return t('entitlement.sessionSave.body'); },
  get actionLabel() { return t('entitlement.sessionSave.actionLabel'); },
  get dismissLabel() { return t('entitlement.sessionSave.dismissLabel'); },
};

export const PRO_GATE_COPY = {
  get title() { return t('entitlement.pro.title'); },
  get priceLine() { return t('entitlement.priceLine'); },
  get benefits(): string[] {
    return [t('entitlement.pro.benefit.0'), t('entitlement.pro.benefit.1'), t('entitlement.pro.benefit.2')];
  },
  get receiptTitle() { return t('entitlement.pro.receiptTitle'); },
  get receiptDesc() { return t('entitlement.pro.receiptDesc'); },
  get receiptActionLabel() { return t('entitlement.pro.receiptActionLabel'); },
  get purchaseActionLabel() { return t('entitlement.pro.purchaseActionLabel'); },
  get purchasePendingNote() { return t('entitlement.pro.purchasePendingNote'); },
  get purchaseProcessingLabel() { return t('entitlement.pro.purchaseProcessingLabel'); },
  get purchaseVerifyingLabel() { return t('entitlement.pro.purchaseVerifyingLabel'); },
  get restoreProcessingLabel() { return t('entitlement.pro.restoreProcessingLabel'); },
  get purchaseSuccessNote() { return t('entitlement.pro.purchaseSuccessNote'); },
  get purchasePendingApprovalNote() { return t('entitlement.pro.purchasePendingApprovalNote'); },
  get restoreActionLabel() { return t('entitlement.pro.restoreActionLabel'); },
  get restoreHint() { return t('entitlement.pro.restoreHint'); },
  get restoreEmptyNote() { return t('entitlement.pro.restoreEmptyNote'); },
  get restoreSuccessNote() { return t('entitlement.pro.restoreSuccessNote'); },
  get alreadyOwnedNote() { return t('entitlement.pro.alreadyOwnedNote'); },
  get confirmLabel() { return t('entitlement.pro.confirmLabel'); },
  get activeTitle() { return t('entitlement.pro.activeTitle'); },
  get closeLabel() { return t('entitlement.pro.closeLabel'); },
};

export const RECEIPT_VERIFY_COPY = {
  get title() { return t('entitlement.receipt.title'); },
  get subtitle() { return t('entitlement.receipt.subtitle'); },
  get privacyNote() { return t('entitlement.receipt.privacyNote'); },
  get purposeNote() { return t('entitlement.receipt.purposeNote'); },
  get discardNote() { return t('entitlement.receipt.discardNote'); },
  get cameraLabel() { return t('entitlement.receipt.cameraLabel'); },
  get libraryLabel() { return t('entitlement.receipt.libraryLabel'); },
  get retryLabel() { return t('entitlement.receipt.retryLabel'); },
  get successMessage() { return t('entitlement.receipt.successMessage'); },
  get loginFirstNote() { return t('entitlement.receipt.loginFirstNote'); },
  get loginFirstAction() { return t('entitlement.receipt.loginFirstAction'); },
  get closeLabel() { return t('entitlement.receipt.closeLabel'); },
  get verifyingLabel() { return t('entitlement.receipt.verifyingLabel'); },
};

export type ReceiptErrorCode =
  | 'PROVIDER_NOT_CONFIGURED'
  | 'DUPLICATE_RECEIPT'
  | 'RECEIPT_MERCHANT_MISMATCH'
  | 'RECEIPT_DATE_OUT_OF_RANGE'
  | 'RECEIPT_AMOUNT_INVALID'
  | 'RECEIPT_UNREADABLE'
  | 'UNSUPPORTED_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'INVALID_BODY'
  | 'UNAUTHORIZED'
  | 'NETWORK_ERROR'
  | 'PROVIDER_ERROR';

/** 서버(aws/src/entitlement.mjs)와 같은 상한 — 4MB 원본 ≈ base64 5.6M자 (HTTP API → Lambda 6MB 본문 한도 안) */
export const MAX_RECEIPT_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_RECEIPT_BASE64_CHARS = Math.ceil(MAX_RECEIPT_IMAGE_BYTES / 3) * 4;

/** 사진을 서버로 보내기 전에 클라이언트에서 먼저 용량을 확인한다 (초과 시 업로드하지 않음) */
export function checkReceiptBase64Size(
  base64: string,
): { ok: true } | { ok: false; code: 'INVALID_BODY' | 'IMAGE_TOO_LARGE' } {
  if (typeof base64 !== 'string') return { ok: false, code: 'INVALID_BODY' };
  const compact = base64.trim().replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!compact) return { ok: false, code: 'INVALID_BODY' };
  if (compact.length > MAX_RECEIPT_BASE64_CHARS) return { ok: false, code: 'IMAGE_TOO_LARGE' };
  return { ok: true };
}

/** 영수증 인증 실패 코드 → 사용자 안내 문구 (성공/중복/불일치/미연결 상태별) */
const RECEIPT_ERROR_KEYS: Record<string, TranslationKey> = {
  PROVIDER_NOT_CONFIGURED: 'entitlement.receiptError.PROVIDER_NOT_CONFIGURED',
  DUPLICATE_RECEIPT: 'entitlement.receiptError.DUPLICATE_RECEIPT',
  RECEIPT_MERCHANT_MISMATCH: 'entitlement.receiptError.RECEIPT_MERCHANT_MISMATCH',
  RECEIPT_DATE_OUT_OF_RANGE: 'entitlement.receiptError.RECEIPT_DATE_OUT_OF_RANGE',
  RECEIPT_AMOUNT_INVALID: 'entitlement.receiptError.RECEIPT_AMOUNT_INVALID',
  RECEIPT_UNREADABLE: 'entitlement.receiptError.RECEIPT_UNREADABLE',
  UNSUPPORTED_IMAGE: 'entitlement.receiptError.UNSUPPORTED_IMAGE',
  IMAGE_TOO_LARGE: 'entitlement.receiptError.IMAGE_TOO_LARGE',
  INVALID_BODY: 'entitlement.receiptError.INVALID_BODY',
  UNAUTHORIZED: 'entitlement.receiptError.UNAUTHORIZED',
  NETWORK_ERROR: 'entitlement.receiptError.NETWORK_ERROR',
  PROVIDER_ERROR: 'entitlement.receiptError.PROVIDER_ERROR',
};

/** 영수증 인증 실패 코드 → 사용자 안내 문구 (성공/중복/불일치/미연결 상태별) */
export function receiptErrorMessage(code: string | null | undefined): string {
  const key = (code && RECEIPT_ERROR_KEYS[code]) || 'entitlement.receiptError.default';
  return t(key);
}

// ---------------------------------------------------------------------------
// 스토어 결제(Google Play Billing) 어댑터 계약 — 실연동 전까지 절대 승인하지 않는다
// ---------------------------------------------------------------------------
export type PurchaseAttemptStatus = 'disabled' | 'not_connected' | 'ready';

export interface PurchaseAttempt {
  /** 이 상태에서 결제를 진행할 수 있는지 (false 면 승인 절대 없음) */
  canPurchase: boolean;
  status: PurchaseAttemptStatus;
  message: string;
}

/**
 * 스토어 결제 시도 가능 여부를 판정한다.
 * - EXPO_PUBLIC_ENABLE_STORE_BILLING 이 꺼져 있으면 disabled
 * - 플래그만 켜져 있고 Google Play Billing 실연동이 없으면 not_connected
 * 어떤 경우에도 여기서 "승인됨"을 만들지 않는다(가짜 결제 승인 금지).
 */
export function describePurchaseAttempt(flags: { billingEnabled: boolean; storeConnected: boolean }): PurchaseAttempt {
  if (!flags.billingEnabled) {
    return { canPurchase: false, status: 'disabled', message: PRO_GATE_COPY.purchasePendingNote };
  }
  if (!flags.storeConnected) {
    return {
      canPurchase: false,
      status: 'not_connected',
      message: t('entitlement.purchaseAttempt.notConnected'),
    };
  }
  return {
    canPurchase: true,
    status: 'ready',
    message: t('entitlement.purchaseAttempt.ready'),
  };
}

// ---------------------------------------------------------------------------
// 스토어 결제 검증 요청 계약 (Android = Google Play · iOS = App Store)
// ---------------------------------------------------------------------------
export type PurchaseVerifyPayload =
  | { platform: 'android'; productId: string; purchaseToken: string }
  | { platform: 'ios'; productId: string; transactionId: string; signedTransactionInfo?: string };

// ---------------------------------------------------------------------------
// Google Play 결제 · 구매 복원 오류 코드 → 안내 문구
// ---------------------------------------------------------------------------
export type PurchaseErrorCode =
  | 'BILLING_NOT_CONFIGURED'
  | 'BILLING_DISABLED'
  | 'IOS_NOT_CONFIGURED'
  | 'STORE_UNAVAILABLE'
  | 'STORE_TIMEOUT'
  | 'PURCHASE_CANCELED'
  | 'PURCHASE_PENDING'
  | 'PURCHASE_ALREADY_USED'
  | 'PURCHASE_ALREADY_OWNED'
  | 'PURCHASE_NOT_FOUND'
  | 'PURCHASE_INVALID'
  | 'PRODUCT_MISMATCH'
  | 'PRODUCT_NOT_AVAILABLE'
  | 'PLAY_API_ERROR'
  | 'APPLE_API_ERROR'
  | 'TRANSACTION_NOT_FOUND'
  | 'TRANSACTION_INVALID'
  | 'TRANSACTION_REVOKED'
  | 'PURCHASE_IN_FLIGHT'
  | 'INVALID_BODY'
  | 'UNAUTHORIZED'
  | 'NETWORK_ERROR';

const PURCHASE_ERROR_KEYS: Record<string, TranslationKey> = {
  BILLING_NOT_CONFIGURED: 'entitlement.purchaseError.BILLING_NOT_CONFIGURED',
  BILLING_DISABLED: 'entitlement.purchaseError.BILLING_DISABLED',
  IOS_NOT_CONFIGURED: 'entitlement.purchaseError.IOS_NOT_CONFIGURED',
  STORE_UNAVAILABLE: 'entitlement.purchaseError.STORE_UNAVAILABLE',
  STORE_TIMEOUT: 'entitlement.purchaseError.STORE_TIMEOUT',
  PURCHASE_CANCELED: 'entitlement.purchaseError.PURCHASE_CANCELED',
  PURCHASE_PENDING: 'entitlement.purchaseError.PURCHASE_PENDING',
  PURCHASE_ALREADY_USED: 'entitlement.purchaseError.PURCHASE_ALREADY_USED',
  PURCHASE_ALREADY_OWNED: 'entitlement.purchaseError.PURCHASE_ALREADY_OWNED',
  PURCHASE_NOT_FOUND: 'entitlement.purchaseError.PURCHASE_NOT_FOUND',
  PURCHASE_INVALID: 'entitlement.purchaseError.PURCHASE_INVALID',
  PRODUCT_MISMATCH: 'entitlement.purchaseError.PRODUCT_MISMATCH',
  PRODUCT_NOT_AVAILABLE: 'entitlement.purchaseError.PRODUCT_NOT_AVAILABLE',
  PLAY_API_ERROR: 'entitlement.purchaseError.PLAY_API_ERROR',
  APPLE_API_ERROR: 'entitlement.purchaseError.APPLE_API_ERROR',
  TRANSACTION_NOT_FOUND: 'entitlement.purchaseError.TRANSACTION_NOT_FOUND',
  TRANSACTION_INVALID: 'entitlement.purchaseError.TRANSACTION_INVALID',
  TRANSACTION_REVOKED: 'entitlement.purchaseError.TRANSACTION_REVOKED',
  PURCHASE_IN_FLIGHT: 'entitlement.purchaseError.PURCHASE_IN_FLIGHT',
  INVALID_BODY: 'entitlement.purchaseError.INVALID_BODY',
  UNAUTHORIZED: 'entitlement.purchaseError.UNAUTHORIZED',
  NETWORK_ERROR: 'entitlement.purchaseError.NETWORK_ERROR',
};

/** 결제·복원 실패 코드별 사용자 안내 (스토어/서버 어느 쪽에서 왔든 같은 문구를 쓴다) */
export function purchaseErrorMessage(code: string | null | undefined): string {
  const key = (code && PURCHASE_ERROR_KEYS[code]) || 'entitlement.purchaseError.default';
  return t(key);
}
