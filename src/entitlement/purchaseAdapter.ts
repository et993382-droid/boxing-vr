/**
 * Google Play Billing 스토어 결제 어댑터 — ₩4,900 평생 소장(pro_lifetime) 1회 결제.
 *
 * 원칙
 *   - `EXPO_PUBLIC_ENABLE_STORE_BILLING` 이 꺼져 있으면(기본 false) 아무것도 시작하지 않고
 *     "스토어 결제 준비 중" 안내만 돌려준다 — 가짜 승인 0건 · 크래시 0건.
 *   - 결제가 끝나도 이 어댑터는 등급을 바꾸지 않는다. 구매 토큰(purchaseToken)을
 *     서버(POST /entitlement/purchase-verify)가 Google Play 에서 검증한 뒤에만
 *     `finishTransaction` 으로 거래를 완료한다.
 *   - iOS(앱스토어) 결제는 서버의 Apple 영수증 검증이 생길 때까지 명확한 "준비 중" 안내로 실패한다.
 *   - react-native-iap 네이티브 모듈은 지연 로드하고 실패를 삼킨다 — Expo Go · 웹 · 테스트(Node)
 *     처럼 네이티브 모듈이 없는 환경에서도 모듈 로드/호출이 절대 던지지 않는다.
 *
 * react-native-iap v17 (OpenIAP · react-native-nitro-modules) 기준:
 *   initConnection → fetchProducts({ skus, type: 'in-app' })
 *   requestPurchase → purchaseUpdatedListener / purchaseErrorListener 이벤트로 결과 수신
 *   getAvailablePurchases → 소유 중/미완료 구매 목록
 *   finishTransaction({ purchase, isConsumable: false })
 */

import {
  PRO_GATE_COPY,
  PRO_LIFETIME_PRICE_KRW,
  PRO_LIFETIME_PRODUCT_ID,
  PRO_LIFETIME_PRODUCT_TYPE,
  describePurchaseAttempt,
  formatKrw,
  purchaseErrorMessage,
  type PurchaseAttempt,
} from '../core/entitlement';

/** EXPO_PUBLIC_ENABLE_STORE_BILLING — 'true'/'1'/'yes'/'on' 일 때만 켜짐 (기본 꺼짐) */
export function isStoreBillingEnabled(
  raw: string | undefined = process.env.EXPO_PUBLIC_ENABLE_STORE_BILLING,
): boolean {
  if (typeof raw !== 'string') return false;
  const flag = raw.trim().toLowerCase();
  return flag === 'true' || flag === '1' || flag === 'yes' || flag === 'on';
}

export type StorePlatform = 'android' | 'ios' | 'web' | 'other';

/** 현재 실행 플랫폼 — react-native 가 없으면 'other' (절대 throw 하지 않는다) */
export function detectStorePlatform(): StorePlatform {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    const os = String(rn?.Platform?.OS ?? '').toLowerCase();
    if (os === 'android') return 'android';
    if (os === 'ios') return 'ios';
    if (os === 'web') return 'web';
    return 'other';
  } catch {
    return 'other';
  }
}

export interface StoreProductDetails {
  productId: string;
  /** Google Play 가 알려주는 로컬 통화 표기 가격 (예: ₩4,900) */
  displayPrice: string | null;
  title: string | null;
}

export interface StorePurchaseHandle {
  platform: 'android';
  productId: string;
  purchaseToken: string;
  purchaseState: 'purchased' | 'pending' | 'unknown';
  /** react-native-iap 원본 Purchase 객체 — finishTransaction 에 그대로 넘긴다 */
  nativePurchase: unknown;
}

export type StorePurchaseOutcome =
  | { status: 'purchased'; handle: StorePurchaseHandle }
  | { status: 'pending'; handle?: StorePurchaseHandle }
  | { status: 'cancelled' }
  | { status: 'unavailable'; code: string; message: string }
  | { status: 'error'; code: string; message: string };

export type StoreRestoreOutcome =
  | { status: 'restored'; purchases: StorePurchaseHandle[] }
  | { status: 'none' }
  | { status: 'unavailable'; code: string; message: string }
  | { status: 'error'; code: string; message: string };

/** 스토어 결제 드라이버 계약 — 실제 구현은 react-native-iap, 테스트는 가짜 드라이버를 주입한다 */
export interface StoreBillingDriver {
  isReady(): boolean;
  fetchProduct(productId: string): Promise<StoreProductDetails | null>;
  purchase(productId: string): Promise<StorePurchaseHandle>;
  availablePurchases(): Promise<StorePurchaseHandle[]>;
  finishTransaction(handle: StorePurchaseHandle): Promise<void>;
}

export class StoreBillingError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'StoreBillingError';
    this.code = code;
  }
}

function storeCodeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
  }
  return 'STORE_UNAVAILABLE';
}

function iapErrorCodeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
    if (typeof code === 'number') return String(code);
  }
  return 'unknown';
}

/** react-native-iap(OpenIAP) 오류 코드 → 앱 공통 결제 오류 코드 */
export function mapIapErrorCode(code: string): string {
  const c = String(code ?? '').trim().toLowerCase();
  if (c === 'user-cancelled' || c === 'user-cancel' || c === 'cancelled' || c === 'canceled' || c === 'user_canceled') {
    return 'PURCHASE_CANCELED';
  }
  if (c === 'pending' || c === 'deferred-payment') return 'PURCHASE_PENDING';
  if (c === 'already-owned' || c === 'duplicate-purchase') return 'PURCHASE_ALREADY_OWNED';
  if (c === 'item-unavailable' || c === 'sku-not-found' || c === 'sku-offer-mismatch' || c === 'empty-sku-list') {
    return 'PRODUCT_NOT_AVAILABLE';
  }
  if (c === 'network-error') return 'NETWORK_ERROR';
  if (c === 'service-timeout') return 'STORE_TIMEOUT';
  return 'STORE_UNAVAILABLE';
}

function toPurchaseHandle(raw: unknown): StorePurchaseHandle | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const productId = typeof p.productId === 'string' ? p.productId : '';
  const purchaseToken = typeof p.purchaseToken === 'string' ? p.purchaseToken : '';
  if (!productId) return null;
  const purchaseState = p.purchaseState === 'purchased' || p.purchaseState === 'pending' ? p.purchaseState : 'unknown';
  return {
    platform: 'android',
    productId,
    purchaseToken,
    purchaseState,
    nativePurchase: raw,
  };
}

/** react-native-iap 모듈의 최소 구조 (테스트에서 가짜 모듈을 주입한다) */
export interface IapModuleLike {
  isNitroReady?: () => boolean;
  initConnection: () => Promise<boolean>;
  fetchProducts: (request: { skus: string[]; type: 'in-app' }) => Promise<unknown>;
  requestPurchase: (request: unknown) => Promise<unknown>;
  purchaseUpdatedListener?: (listener: (purchase: unknown) => void) => { remove?: () => void } | null | undefined;
  purchaseErrorListener?: (listener: (error: unknown) => void) => { remove?: () => void } | null | undefined;
  getAvailablePurchases: () => Promise<unknown[]>;
  finishTransaction: (args: { purchase: unknown; isConsumable: boolean }) => Promise<unknown>;
}

export const PURCHASE_EVENT_TIMEOUT_MS = 120_000;

/**
 * react-native-iap 모듈을 StoreBillingDriver 계약으로 감싼다.
 * initConnection 은 성공하면 유지하고, 이벤트 리스너는 결제 1회마다 붙였다 뗀다.
 */
export function createReactNativeIapDriver(
  iap: IapModuleLike,
  options: { purchaseTimeoutMs?: number } = {},
): StoreBillingDriver {
  const timeoutMs =
    typeof options.purchaseTimeoutMs === 'number' && options.purchaseTimeoutMs > 0
      ? options.purchaseTimeoutMs
      : PURCHASE_EVENT_TIMEOUT_MS;
  let connected = false;

  async function ensureConnection(): Promise<boolean> {
    if (connected) return true;
    const ok = await iap.initConnection();
    connected = ok === true;
    return connected;
  }

  return {
    isReady(): boolean {
      try {
        if (typeof iap.isNitroReady === 'function') return iap.isNitroReady() === true;
        return true;
      } catch {
        return false;
      }
    },

    async fetchProduct(productId: string): Promise<StoreProductDetails | null> {
      try {
        if (!(await ensureConnection())) return null;
        const products = await iap.fetchProducts({ skus: [productId], type: PRO_LIFETIME_PRODUCT_TYPE });
        const list = Array.isArray(products) ? products : [];
        const found = list.find(
          (p) => !!p && typeof p === 'object' && (p as { id?: unknown }).id === productId,
        ) as Record<string, unknown> | undefined;
        if (!found) return null;
        return {
          productId,
          displayPrice: typeof found.displayPrice === 'string' ? found.displayPrice : null,
          title:
            typeof found.title === 'string'
              ? found.title
              : typeof found.displayName === 'string'
                ? found.displayName
                : null,
        };
      } catch {
        connected = false;
        return null;
      }
    },

    async purchase(productId: string): Promise<StorePurchaseHandle> {
      let ok = false;
      try {
        ok = await ensureConnection();
      } catch {
        connected = false;
        throw new StoreBillingError('STORE_UNAVAILABLE');
      }
      if (!ok) throw new StoreBillingError('STORE_UNAVAILABLE');

      return new Promise<StorePurchaseHandle>((resolve, reject) => {
        let settled = false;
        const subs: Array<{ remove?: () => void } | null | undefined> = [];
        let timer: ReturnType<typeof setTimeout> | null = null;

        const cleanup = () => {
          if (timer) clearTimeout(timer);
          timer = null;
          for (const sub of subs) {
            try {
              sub?.remove?.();
            } catch {
              // 정리 실패는 무시
            }
          }
          subs.length = 0;
        };
        const settle = (fn: () => void) => {
          if (settled) return;
          settled = true;
          cleanup();
          fn();
        };

        timer = setTimeout(() => settle(() => reject(new StoreBillingError('STORE_TIMEOUT'))), timeoutMs);

        try {
          if (typeof iap.purchaseUpdatedListener === 'function') {
            const sub = iap.purchaseUpdatedListener((raw) => {
              const handle = toPurchaseHandle(raw);
              if (!handle || handle.productId !== productId) return;
              if (handle.purchaseState === 'purchased' && !handle.purchaseToken) return;
              settle(() => resolve(handle));
            });
            if (sub) subs.push(sub);
          }
          if (typeof iap.purchaseErrorListener === 'function') {
            const sub = iap.purchaseErrorListener((error) => {
              const code = mapIapErrorCode(iapErrorCodeOf(error));
              settle(() => reject(new StoreBillingError(code)));
            });
            if (sub) subs.push(sub);
          }
        } catch {
          settle(() => reject(new StoreBillingError('STORE_UNAVAILABLE')));
          return;
        }

        void (async () => {
          try {
            await iap.requestPurchase({
              request: { google: { skus: [productId] } },
              type: PRO_LIFETIME_PRODUCT_TYPE,
            });
          } catch (err) {
            const code = mapIapErrorCode(iapErrorCodeOf(err));
            settle(() => reject(new StoreBillingError(code)));
          }
        })();
      });
    },

    async availablePurchases(): Promise<StorePurchaseHandle[]> {
      let ok = false;
      try {
        ok = await ensureConnection();
      } catch {
        connected = false;
        throw new StoreBillingError('STORE_UNAVAILABLE');
      }
      if (!ok) throw new StoreBillingError('STORE_UNAVAILABLE');
      let list: unknown;
      try {
        list = await iap.getAvailablePurchases();
      } catch (err) {
        const code = mapIapErrorCode(iapErrorCodeOf(err));
        throw new StoreBillingError(code);
      }
      const out: StorePurchaseHandle[] = [];
      for (const raw of Array.isArray(list) ? list : []) {
        const handle = toPurchaseHandle(raw);
        if (handle && handle.purchaseToken) out.push(handle);
      }
      return out;
    },

    async finishTransaction(handle: StorePurchaseHandle): Promise<void> {
      await iap.finishTransaction({ purchase: handle.nativePurchase, isConsumable: false });
    },
  };
}

let cachedNativeDriver: StoreBillingDriver | null | undefined;

/**
 * react-native-iap 네이티브 드라이버를 지연 로드한다.
 * 모듈이 없거나(Expo Go · 웹 · Node 테스트) Nitro 런타임이 없으면 null — 절대 던지지 않는다.
 */
export function loadNativeStoreDriver(): StoreBillingDriver | null {
  if (cachedNativeDriver !== undefined) return cachedNativeDriver;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-iap') as Partial<IapModuleLike> | null | undefined;
    if (!mod || typeof mod.initConnection !== 'function') {
      cachedNativeDriver = null;
      return null;
    }
    const driver = createReactNativeIapDriver(mod as IapModuleLike);
    cachedNativeDriver = driver.isReady() ? driver : null;
  } catch {
    cachedNativeDriver = null;
  }
  return cachedNativeDriver;
}

export interface StorePurchaseAdapterOptions {
  billingEnabled?: boolean;
  storeConnected?: boolean;
  platform?: StorePlatform;
  /** 테스트 주입용 드라이버. undefined 이면 react-native-iap 지연 로더를 쓴다 */
  driver?: StoreBillingDriver | null;
  productId?: string;
}

export interface StorePurchaseAdapter {
  /** 지금 이 상태에서 결제를 진행할 수 있는지 (플래그 · 플랫폼 · 스토어 준비) */
  available: boolean;
  priceLabel: string;
  attempt(): PurchaseAttempt;
  /** Google Play 상품 가격 조회 — 실패하면 null (버튼 가격은 기본 ₩4,900 유지) */
  fetchDetails(): Promise<StoreProductDetails | null>;
  /** 1회 결제 진행 — purchased / pending / cancelled / unavailable / error */
  purchase(): Promise<StorePurchaseOutcome>;
  /** 소유 중인 구매 조회 (구매 복원) */
  restore(): Promise<StoreRestoreOutcome>;
  /** 서버 검증 성공 후에만 호출 — 거래를 완료(확인)한다 */
  finish(handle: StorePurchaseHandle): Promise<boolean>;
}

function precheck(
  billingEnabled: boolean,
  platform: StorePlatform,
  driver: StoreBillingDriver | null,
  driverReady: boolean,
): { ok: true } | { ok: false; code: string; message: string } {
  if (!billingEnabled) {
    return { ok: false, code: 'BILLING_DISABLED', message: PRO_GATE_COPY.purchasePendingNote };
  }
  if (platform === 'ios') {
    return { ok: false, code: 'IOS_NOT_CONFIGURED', message: purchaseErrorMessage('IOS_NOT_CONFIGURED') };
  }
  if (platform !== 'android' || !driver || !driverReady) {
    return { ok: false, code: 'STORE_UNAVAILABLE', message: purchaseErrorMessage('STORE_UNAVAILABLE') };
  }
  return { ok: true };
}

export function createStorePurchaseAdapter(options: StorePurchaseAdapterOptions = {}): StorePurchaseAdapter {
  const billingEnabled = options.billingEnabled ?? isStoreBillingEnabled();
  const platform = options.platform ?? detectStorePlatform();
  const productId = options.productId ?? PRO_LIFETIME_PRODUCT_ID;
  // 플래그가 꺼져 있으면 네이티브 모듈을 아예 건드리지 않는다
  const driver = options.driver !== undefined ? options.driver : billingEnabled ? loadNativeStoreDriver() : null;
  const driverReady = !!driver && driver.isReady();
  const storeConnected = options.storeConnected ?? (billingEnabled && platform === 'android' && driverReady);
  const attempt = describePurchaseAttempt({ billingEnabled, storeConnected });

  const pre = () => precheck(billingEnabled, platform, driver, driverReady);

  return {
    available: attempt.canPurchase,
    priceLabel: formatKrw(PRO_LIFETIME_PRICE_KRW),
    attempt: () => describePurchaseAttempt({ billingEnabled, storeConnected }),

    async fetchDetails(): Promise<StoreProductDetails | null> {
      if (!billingEnabled || platform !== 'android' || !driver || !driverReady) return null;
      try {
        return await driver.fetchProduct(productId);
      } catch {
        return null;
      }
    },

    async purchase(): Promise<StorePurchaseOutcome> {
      const check = pre();
      if (!check.ok) return { status: 'unavailable', code: check.code, message: check.message };
      let handle: StorePurchaseHandle;
      try {
        handle = await driver!.purchase(productId);
      } catch (err) {
        const code = storeCodeOf(err);
        if (code === 'PURCHASE_CANCELED') return { status: 'cancelled' };
        if (code === 'PURCHASE_PENDING') return { status: 'pending' };
        return { status: 'error', code, message: purchaseErrorMessage(code) };
      }
      if (handle.purchaseState === 'pending') return { status: 'pending', handle };
      if (handle.purchaseState !== 'purchased' || !handle.purchaseToken) {
        return { status: 'error', code: 'PURCHASE_INVALID', message: purchaseErrorMessage('PURCHASE_INVALID') };
      }
      return { status: 'purchased', handle };
    },

    async restore(): Promise<StoreRestoreOutcome> {
      const check = pre();
      if (!check.ok) return { status: 'unavailable', code: check.code, message: check.message };
      try {
        const list = await driver!.availablePurchases();
        const mine = list.filter(
          (p) => p.productId === productId && !!p.purchaseToken && p.purchaseState === 'purchased',
        );
        if (mine.length === 0) return { status: 'none' };
        return { status: 'restored', purchases: mine };
      } catch (err) {
        const code = storeCodeOf(err);
        return { status: 'error', code, message: purchaseErrorMessage(code) };
      }
    },

    async finish(handle: StorePurchaseHandle): Promise<boolean> {
      if (!billingEnabled || !driver) return false;
      try {
        await driver.finishTransaction(handle);
        return true;
      } catch (err) {
        console.warn('[purchaseAdapter] finishTransaction failed', storeCodeOf(err));
        return false;
      }
    },
  };
}

export const STORE_PURCHASE_PENDING_NOTE = PRO_GATE_COPY.purchasePendingNote;
