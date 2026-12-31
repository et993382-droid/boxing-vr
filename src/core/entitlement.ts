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
  title: '로그인하고 기록을 이어서 쌓아요',
  lockedTitle: '로그인하고 이어서 시작하세요',
  body: '라운드 기록·스트릭·내 콤보를 소셜 계정으로 안전하게 저장해요. 기기를 바꿔도 그대로 이어져요.',
  lockedBody: '다른 루틴과 드릴은 로그인한 뒤 바로 이어서 시작할 수 있어요.',
  tierHint: '제휴 체육관 회원 영수증 인증 · ₩4,900 평생 소장 안내도 로그인 후 이어집니다.',
  skipLabel: '지금은 이 기기에만 저장할게요',
  closeLabel: '닫기',
} as const;

export const SESSION_SAVE_BANNER_COPY = {
  title: '이 라운드 기록, 클라우드에 저장할까요?',
  body: '로그인하면 기기를 바꿔도 기록·스트릭이 이어져요.',
  actionLabel: '로그인하고 저장',
  dismissLabel: '이 기기에만',
} as const;

export const PRO_GATE_COPY = {
  title: '원투레이너 Pro',
  priceLine: PRO_LIFETIME_PRICE_LINE,
  benefits: [
    '암기 드릴 4종 — 시퀀스를 외우고 신호만으로 치는 체육관식 드릴',
    '앞으로 추가되는 Pro 전용 드릴·루틴도 평생 포함',
    '한 번 결제로 끝 — 구독 없음, 기기를 바꿔도 유지',
  ],
  receiptTitle: '제휴 체육관 회원이신가요?',
  receiptDesc: '제휴 체육관 결제 영수증을 인증하면 ₩4,900 없이 무료로 열려요.',
  receiptActionLabel: '영수증으로 무료 해금',
  purchaseActionLabel: '₩4,900 · 1회 결제 평생 소장',
  purchasePendingNote: '스토어 결제는 다음 업데이트에서 열려요. 그동안 제휴 체육관 회원은 영수증 인증으로 무료로 해금할 수 있어요.',
  purchaseProcessingLabel: '스토어 결제 창 여는 중…',
  purchaseVerifyingLabel: '결제 확인 중…',
  restoreProcessingLabel: '구매 내역 확인 중…',
  purchaseSuccessNote: '결제가 확인됐어요! 이제 모든 기능을 평생 이용할 수 있어요.',
  purchasePendingApprovalNote: '결제가 아직 승인 대기 중이에요. 승인이 완료되면 ‘구매 복원’으로 확인할 수 있어요.',
  restoreActionLabel: '구매 복원',
  restoreHint: '이미 결제한 적이 있다면 스토어 구매 내역을 다시 확인해요.',
  restoreEmptyNote: '이 기기 계정에서 복원할 구매 내역을 찾지 못했어요.',
  restoreSuccessNote: '구매를 복원했어요. 이제 모든 기능을 평생 이용할 수 있어요.',
  alreadyOwnedNote: '이미 평생 소장을 이용 중이에요. 결제 창을 다시 열지 않아요.',
  confirmLabel: '확인',
  activeTitle: '이미 모든 기능을 이용 중이에요',
  closeLabel: '닫기',
} as const;

export const RECEIPT_VERIFY_COPY = {
  title: '제휴 체육관 결제 영수증 인증',
  subtitle: '제휴 체육관 결제 영수증을 찍으면 회원으로 확인돼 모든 기능이 무료로 열려요.',
  privacyNote: '카드번호·개인정보는 가리고 찍어도 됩니다',
  purposeNote: '리뷰 작성 조건 없음 · 제휴 체육관 회원 자격 확인용',
  discardNote: '영수증 사진은 확인 즉시 폐기되며 어디에도 저장되지 않아요.',
  cameraLabel: '영수증 촬영',
  libraryLabel: '앨범에서 선택',
  retryLabel: '다시 찍기',
  successMessage: '제휴 체육관 회원 인증 완료! 이제 모든 기능을 무료로 이용할 수 있어요.',
  loginFirstNote: '영수증 인증은 로그인 후 이용할 수 있어요.',
  loginFirstAction: '로그인하러 가기',
  closeLabel: '닫기',
  verifyingLabel: '영수증 확인 중…',
} as const;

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
export function receiptErrorMessage(code: string | null | undefined): string {
  switch (code) {
    case 'PROVIDER_NOT_CONFIGURED':
      return '영수증 자동 확인이 아직 연결되지 않았어요. 체육관에서 직접 확인받아 주세요.';
    case 'DUPLICATE_RECEIPT':
      return '이미 인증에 사용한 영수증이에요. 같은 영수증은 한 번만 인증할 수 있어요.';
    case 'RECEIPT_MERCHANT_MISMATCH':
      return '제휴 체육관 가맹점 영수증이 아니에요. 제휴 체육관 결제 영수증을 찍어 주세요.';
    case 'RECEIPT_DATE_OUT_OF_RANGE':
      return '결제일이 너무 오래됐거나 아직 결제되지 않은 영수증이에요.';
    case 'RECEIPT_AMOUNT_INVALID':
      return '승인 금액을 확인할 수 없어요. 금액이 보이게 다시 찍어 주세요.';
    case 'RECEIPT_UNREADABLE':
      return '영수증 내용을 읽지 못했어요. 밝은 곳에서 글자가 선명하게 다시 찍어 주세요.';
    case 'UNSUPPORTED_IMAGE':
      return '지원하지 않는 이미지 형식이에요. JPG · PNG · WEBP 사진을 올려 주세요.';
    case 'IMAGE_TOO_LARGE':
      return '사진 용량이 너무 커요. 조금 멀리서 다시 찍어 주세요.';
    case 'INVALID_BODY':
      return '영수증 사진을 다시 선택해 주세요.';
    case 'UNAUTHORIZED':
      return '로그인이 필요해요. 다시 로그인한 뒤 시도해 주세요.';
    case 'NETWORK_ERROR':
      return '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';
    case 'PROVIDER_ERROR':
      return '영수증 확인 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    default:
      return '영수증을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
  }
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
      message: '스토어 결제 연동을 준비 중이에요. 결제가 승인되면 서버 확인 후 한 번만 적용돼요.',
    };
  }
  return {
    canPurchase: true,
    status: 'ready',
    message: '스토어 결제 후 서버 확인을 거쳐 평생 소장이 활성화돼요.',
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

/** 결제·복원 실패 코드별 사용자 안내 (스토어/서버 어느 쪽에서 왔든 같은 문구를 쓴다) */
export function purchaseErrorMessage(code: string | null | undefined): string {
  switch (code) {
    case 'BILLING_NOT_CONFIGURED':
      return '스토어 결제 확인이 아직 준비되지 않았어요. 제휴 체육관 회원은 영수증 인증으로 무료로 열 수 있어요.';
    case 'BILLING_DISABLED':
      return PRO_GATE_COPY.purchasePendingNote;
    case 'IOS_NOT_CONFIGURED':
      return 'iPhone(iOS) 앱스토어 결제는 아직 준비 중이에요. 제휴 체육관 회원은 영수증 인증으로 무료로 열 수 있어요.';
    case 'STORE_UNAVAILABLE':
      return '스토어 결제를 시작할 수 없어요. 앱을 최신 버전으로 업데이트한 뒤 다시 시도해 주세요.';
    case 'STORE_TIMEOUT':
      return '스토어 응답이 오지 않았어요. 잠시 후 다시 시도해 주세요.';
    case 'PURCHASE_CANCELED':
      return '결제가 취소됐어요. 다시 시도해 주세요.';
    case 'PURCHASE_PENDING':
      return '결제가 아직 승인 대기 중이에요. 승인이 끝나면 ‘구매 복원’으로 확인해 주세요.';
    case 'PURCHASE_ALREADY_USED':
      return '이미 다른 계정에 등록된 결제예요. 구매했던 계정으로 로그인해 주세요.';
    case 'PURCHASE_ALREADY_OWNED':
      return '이미 구매한 상품이에요. ‘구매 복원’으로 확인해 주세요.';
    case 'PURCHASE_NOT_FOUND':
      return 'Google Play에서 결제 내역을 찾지 못했어요.';
    case 'PURCHASE_INVALID':
      return '결제 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
    case 'PRODUCT_MISMATCH':
      return '평생 소장 상품 정보가 달라요. 앱을 최신 버전으로 업데이트한 뒤 다시 시도해 주세요.';
    case 'PRODUCT_NOT_AVAILABLE':
      return '스토어에 평생 소장 상품이 아직 등록되지 않았어요. 잠시 후 다시 시도해 주세요.';
    case 'PLAY_API_ERROR':
      return 'Google Play 결제 확인 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    case 'APPLE_API_ERROR':
      return 'App Store 결제 확인 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    case 'TRANSACTION_NOT_FOUND':
      return 'App Store에서 결제 내역을 찾지 못했어요.';
    case 'TRANSACTION_INVALID':
      return 'App Store 거래 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
    case 'TRANSACTION_REVOKED':
      return '환불되었거나 취소된 결제예요. 다시 결제해 주세요.';
    case 'PURCHASE_IN_FLIGHT':
      return '결제가 이미 진행 중이에요. 잠시만 기다려 주세요.';
    case 'INVALID_BODY':
      return '결제 정보가 올바르지 않아요. 다시 시도해 주세요.';
    case 'UNAUTHORIZED':
      return '로그인이 필요해요. 다시 로그인한 뒤 시도해 주세요.';
    case 'NETWORK_ERROR':
      return '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.';
    default:
      return '결제를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
  }
}
