import { describe, expect, it } from 'vitest';
import appJson from '../app.json';
import * as playBillingBackend from '../aws/src/playBilling.mjs';
import {
  PRO_GATE_COPY,
  PRO_LIFETIME_PRODUCT_ID,
  PRO_LIFETIME_PRODUCT_TYPE,
  purchaseErrorMessage,
} from '../src/core/entitlement';
import { EntitlementApiError, createEntitlementApi, type FetchLike } from '../src/entitlement/entitlementApi';
import {
  StoreBillingError,
  createReactNativeIapDriver,
  createStorePurchaseAdapter,
  isStoreBillingEnabled,
  mapIapErrorCode,
  type IapModuleLike,
  type StoreBillingDriver,
  type StorePurchaseHandle,
} from '../src/entitlement/purchaseAdapter';

const PRODUCT_ID = PRO_LIFETIME_PRODUCT_ID;
const TOKEN = 'purchase-token-test-123';

function makeHandle(overrides: Partial<StorePurchaseHandle> = {}): StorePurchaseHandle {
  return {
    platform: 'android',
    productId: PRODUCT_ID,
    purchaseToken: TOKEN,
    purchaseState: 'purchased',
    nativePurchase: { productId: PRODUCT_ID, purchaseToken: TOKEN, purchaseState: 'purchased' },
    ...overrides,
  };
}

type MockIap = IapModuleLike & {
  calls: Array<{ name: string; args: unknown[] }>;
  emitPurchase: (purchase: unknown) => void;
  emitError: (error: unknown) => void;
  finishCalls: Array<{ purchase: unknown; isConsumable: boolean }>;
  listenerCount: () => number;
};

function createMockIap(overrides: Partial<IapModuleLike> & { ready?: boolean; auto?: 'purchase' | 'error' | 'none' } = {}): MockIap {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const purchaseListeners = new Set<(p: unknown) => void>();
  const errorListeners = new Set<(e: unknown) => void>();
  const finishCalls: Array<{ purchase: unknown; isConsumable: boolean }> = [];
  let nextPurchase: unknown = {
    productId: PRODUCT_ID,
    purchaseToken: TOKEN,
    purchaseState: 'purchased',
  };
  let nextError: unknown = { code: 'user-cancelled' };
  const auto = overrides.auto ?? 'none';

  const iap: MockIap = {
    calls,
    finishCalls,
    listenerCount: () => purchaseListeners.size + errorListeners.size,
    emitPurchase: (p) => {
      for (const l of [...purchaseListeners]) l(p);
    },
    emitError: (e) => {
      for (const l of [...errorListeners]) l(e);
    },
    isNitroReady: () => overrides.ready ?? true,
    initConnection: async () => {
      calls.push({ name: 'initConnection', args: [] });
      return true;
    },
    fetchProducts: async (req) => {
      calls.push({ name: 'fetchProducts', args: [req] });
      return overrides.fetchProducts ? overrides.fetchProducts(req) : [{ id: PRODUCT_ID, displayPrice: '₩4,900', title: '원투레이너 Pro 평생 소장' }];
    },
    requestPurchase: async (req) => {
      calls.push({ name: 'requestPurchase', args: [req] });
      const mode = overrides.auto ?? auto;
      if (mode === 'purchase') {
        setTimeout(() => iap.emitPurchase(nextPurchase), 0);
      } else if (mode === 'error') {
        setTimeout(() => iap.emitError(nextError), 0);
      }
      return undefined;
    },
    purchaseUpdatedListener: (listener) => {
      purchaseListeners.add(listener);
      return { remove: () => purchaseListeners.delete(listener) };
    },
    purchaseErrorListener: (listener) => {
      errorListeners.add(listener);
      return { remove: () => errorListeners.delete(listener) };
    },
    getAvailablePurchases: async () => {
      calls.push({ name: 'getAvailablePurchases', args: [] });
      return overrides.getAvailablePurchases
        ? overrides.getAvailablePurchases()
        : [
            { productId: PRODUCT_ID, purchaseToken: TOKEN, purchaseState: 'purchased' },
            { productId: 'other_product', purchaseToken: 'other-token', purchaseState: 'purchased' },
            { productId: PRODUCT_ID, purchaseToken: 'pending-token', purchaseState: 'pending' },
          ];
    },
    finishTransaction: async (args) => {
      finishCalls.push(args);
      calls.push({ name: 'finishTransaction', args: [args] });
      return true;
    },
    ...overrides,
  };
  return iap;
}

describe('스토어 결제 플래그 · 오류 코드 매핑', () => {
  it('EXPO_PUBLIC_ENABLE_STORE_BILLING 는 기본 꺼짐이고 true/1/yes/on 만 켠다', () => {
    expect(isStoreBillingEnabled(undefined)).toBe(false);
    expect(isStoreBillingEnabled('')).toBe(false);
    expect(isStoreBillingEnabled('false')).toBe(false);
    expect(isStoreBillingEnabled('true')).toBe(true);
    expect(isStoreBillingEnabled(' 1 ')).toBe(true);
    expect(isStoreBillingEnabled('YES')).toBe(true);
    expect(isStoreBillingEnabled('on')).toBe(true);
  });

  it('react-native-iap(OpenIAP) 오류 코드를 앱 공통 코드로 매핑한다', () => {
    expect(mapIapErrorCode('user-cancelled')).toBe('PURCHASE_CANCELED');
    expect(mapIapErrorCode('pending')).toBe('PURCHASE_PENDING');
    expect(mapIapErrorCode('deferred-payment')).toBe('PURCHASE_PENDING');
    expect(mapIapErrorCode('already-owned')).toBe('PURCHASE_ALREADY_OWNED');
    expect(mapIapErrorCode('sku-not-found')).toBe('PRODUCT_NOT_AVAILABLE');
    expect(mapIapErrorCode('network-error')).toBe('NETWORK_ERROR');
    expect(mapIapErrorCode('service-timeout')).toBe('STORE_TIMEOUT');
    expect(mapIapErrorCode('billing-unavailable')).toBe('STORE_UNAVAILABLE');
    expect(mapIapErrorCode('weird-unknown')).toBe('STORE_UNAVAILABLE');
  });

  it('결제 오류 코드별 한국어 안내가 서로 다르고 브랜드/리뷰 문구가 없다', () => {
    const codes = [
      'BILLING_NOT_CONFIGURED',
      'BILLING_DISABLED',
      'IOS_NOT_CONFIGURED',
      'STORE_UNAVAILABLE',
      'STORE_TIMEOUT',
      'PURCHASE_CANCELED',
      'PURCHASE_PENDING',
      'PURCHASE_ALREADY_USED',
      'PURCHASE_ALREADY_OWNED',
      'PURCHASE_NOT_FOUND',
      'PURCHASE_INVALID',
      'PRODUCT_MISMATCH',
      'PRODUCT_NOT_AVAILABLE',
      'PLAY_API_ERROR',
      'INVALID_BODY',
      'UNAUTHORIZED',
      'NETWORK_ERROR',
    ];
    const messages = codes.map((c) => purchaseErrorMessage(c));
    for (const m of messages) {
      expect(m.length).toBeGreaterThan(10);
      expect(m).toMatch(/[가-힣]/);
    }
    expect(new Set(messages).size).toBe(codes.length);
    expect(purchaseErrorMessage('PURCHASE_ALREADY_USED')).toContain('다른 계정');
    expect(purchaseErrorMessage('BILLING_DISABLED')).toBe(PRO_GATE_COPY.purchasePendingNote);
    expect(purchaseErrorMessage('IOS_NOT_CONFIGURED')).toContain('준비 중');
    expect(purchaseErrorMessage('SOMETHING_ELSE')).toBe(purchaseErrorMessage(null));

    const all = JSON.stringify([PRO_GATE_COPY, messages]);
    expect(all).not.toContain('OK복싱');
    expect(all).not.toContain('오케이복싱');
    expect(all).not.toContain('상도');
    expect(all).not.toContain('리뷰');
  });

  it('상품 ID·패키지명이 백엔드 기본값 · app.json 과 일치한다', () => {
    expect(PRODUCT_ID).toBe('onetwotrainer_pro_lifetime');
    expect(PRO_LIFETIME_PRODUCT_TYPE).toBe('in-app');
    const defaults = (playBillingBackend as any).playBillingConfigFromEnv({});
    expect(defaults.productId).toBe(PRODUCT_ID);
    expect(defaults.packageName).toBe(appJson.expo.android.package);
    expect(defaults.configured).toBe(false);
  });
});

describe('react-native-iap 드라이버 — 이벤트 기반 1회 결제 · 복원 · 거래 완료', () => {
  it('상품 조회: initConnection → fetchProducts({ skus, type: in-app }) → 가격/제목 반환', async () => {
    const iap = createMockIap();
    const driver = createReactNativeIapDriver(iap);
    expect(driver.isReady()).toBe(true);
    const details = await driver.fetchProduct(PRODUCT_ID);
    expect(details).toEqual({ productId: PRODUCT_ID, displayPrice: '₩4,900', title: '원투레이너 Pro 평생 소장' });
    expect(iap.calls[0].name).toBe('initConnection');
    expect(iap.calls[1]).toEqual({ name: 'fetchProducts', args: [{ skus: [PRODUCT_ID], type: 'in-app' }] });

    // 등록되지 않은 상품은 null
    const empty = createReactNativeIapDriver(createMockIap({ fetchProducts: async () => [] }));
    expect(await empty.fetchProduct(PRODUCT_ID)).toBeNull();
  });

  it('purchase: requestPurchase 후 purchaseUpdatedListener 이벤트로 purchaseToken 을 받고 리스너를 정리한다', async () => {
    const iap = createMockIap({ auto: 'purchase' });
    const driver = createReactNativeIapDriver(iap);
    const handle = await driver.purchase(PRODUCT_ID);
    expect(handle.productId).toBe(PRODUCT_ID);
    expect(handle.purchaseToken).toBe(TOKEN);
    expect(handle.purchaseState).toBe('purchased');
    expect(iap.listenerCount()).toBe(0);
    const req = iap.calls.find((c) => c.name === 'requestPurchase')?.args[0];
    expect(req).toEqual({ request: { google: { skus: [PRODUCT_ID] } }, type: 'in-app' });

    // 거래 완료는 서버 검증 성공 후 호출된다 — isConsumable:false + 원본 purchase 객체 그대로
    await driver.finishTransaction(handle);
    expect(iap.finishCalls).toEqual([{ purchase: handle.nativePurchase, isConsumable: false }]);
  });

  it('다른 상품의 이벤트는 무시하고 내 상품 이벤트만 받는다', async () => {
    const iap = createMockIap();
    const driver = createReactNativeIapDriver(iap);
    const promise = driver.purchase(PRODUCT_ID);
    await new Promise((r) => setTimeout(r, 5));
    iap.emitPurchase({ productId: 'other_product', purchaseToken: 'other', purchaseState: 'purchased' });
    iap.emitPurchase({ productId: PRODUCT_ID, purchaseToken: TOKEN, purchaseState: 'purchased' });
    const handle = await promise;
    expect(handle.purchaseToken).toBe(TOKEN);
    expect(iap.listenerCount()).toBe(0);
  });

  it('user-cancelled 오류 이벤트 → StoreBillingError(PURCHASE_CANCELED) · 리스너 정리', async () => {
    const iap = createMockIap({ auto: 'error' });
    const driver = createReactNativeIapDriver(iap);
    await expect(driver.purchase(PRODUCT_ID)).rejects.toMatchObject({ name: 'StoreBillingError', code: 'PURCHASE_CANCELED' });
    expect(iap.listenerCount()).toBe(0);
  });

  it('승인 대기(pending) purchaseState 이벤트 → handle.purchaseState=pending 으로 돌려준다', async () => {
    const iap = createMockIap();
    const driver = createReactNativeIapDriver(iap);
    const promise = driver.purchase(PRODUCT_ID);
    await new Promise((r) => setTimeout(r, 5));
    iap.emitPurchase({ productId: PRODUCT_ID, purchaseToken: null, purchaseState: 'pending' });
    const handle = await promise;
    expect(handle.purchaseState).toBe('pending');
    expect(handle.purchaseToken).toBe('');
  });

  it('이벤트가 오지 않으면 STORE_TIMEOUT 으로 실패하고 리스너를 정리한다', async () => {
    const iap = createMockIap();
    const driver = createReactNativeIapDriver(iap, { purchaseTimeoutMs: 20 });
    await expect(driver.purchase(PRODUCT_ID)).rejects.toMatchObject({ code: 'STORE_TIMEOUT' });
    expect(iap.listenerCount()).toBe(0);
  });

  it('availablePurchases: 토큰이 있는 소유 구매를 핸들로 돌려준다', async () => {
    const iap = createMockIap();
    const driver = createReactNativeIapDriver(iap);
    const list = await driver.availablePurchases();
    // 드라이버는 토큰이 있는 모든 구매를 그대로 돌려주고, 내 상품 필터는 어댑터 restore() 가 한다
    expect(list.map((h) => h.purchaseToken)).toEqual([TOKEN, 'other-token', 'pending-token']);
    expect(list.find((h) => h.purchaseToken === 'pending-token')?.purchaseState).toBe('pending');
    // purchaseToken 이 없는 항목은 핸들에서 빠진다
    const noToken = createReactNativeIapDriver(
      createMockIap({ getAvailablePurchases: async () => [{ productId: PRODUCT_ID, purchaseToken: null, purchaseState: 'purchased' }] }),
    );
    expect(await noToken.availablePurchases()).toEqual([]);
  });
});

describe('createStorePurchaseAdapter — 플래그 꺼짐 · iOS · Android 실제 흐름', () => {
  function makeDriver(overrides: Partial<StoreBillingDriver> = {}): StoreBillingDriver & { finished: StorePurchaseHandle[] } {
    const finished: StorePurchaseHandle[] = [];
    return {
      finished,
      isReady: () => true,
      fetchProduct: async () => ({ productId: PRODUCT_ID, displayPrice: '₩4,900', title: '평생 소장' }),
      purchase: async () => makeHandle(),
      availablePurchases: async () => [],
      finishTransaction: async (handle) => {
        finished.push(handle);
      },
      ...overrides,
    };
  }

  it('플래그가 꺼져 있으면(기본) purchase/restore 모두 BILLING_DISABLED — 드라이버를 호출하지 않고 승인 0건', async () => {
    let driverCalls = 0;
    const driver = makeDriver({
      purchase: async () => {
        driverCalls += 1;
        return makeHandle();
      },
    });
    const adapter = createStorePurchaseAdapter({ billingEnabled: false, platform: 'android', driver });
    expect(adapter.available).toBe(false);
    expect(adapter.attempt().status).toBe('disabled');
    expect(adapter.attempt().message).toContain('스토어 결제는 다음 업데이트');

    const outcome = await adapter.purchase();
    expect(outcome).toMatchObject({ status: 'unavailable', code: 'BILLING_DISABLED' });
    expect(outcome.status === 'unavailable' && outcome.message).toContain('스토어 결제는 다음 업데이트');
    const restored = await adapter.restore();
    expect(restored).toMatchObject({ status: 'unavailable', code: 'BILLING_DISABLED' });
    expect(driverCalls).toBe(0);
    expect(await adapter.fetchDetails()).toBeNull();
    expect(await adapter.finish(makeHandle())).toBe(false);
    expect(driver.finished.length).toBe(0);
  });

  it('iOS 는 아직 준비 중으로 명확히 실패한다 (purchase · restore 모두 IOS_NOT_CONFIGURED)', async () => {
    const driver = makeDriver();
    const adapter = createStorePurchaseAdapter({ billingEnabled: true, platform: 'ios', driver });
    expect(adapter.available).toBe(false);
    const outcome = await adapter.purchase();
    expect(outcome).toMatchObject({ status: 'unavailable', code: 'IOS_NOT_CONFIGURED' });
    expect(outcome.status === 'unavailable' && outcome.message).toContain('iPhone(iOS)');
    expect(await adapter.restore()).toMatchObject({ status: 'unavailable', code: 'IOS_NOT_CONFIGURED' });
  });

  it('네이티브 모듈이 없거나 준비되지 않으면 STORE_UNAVAILABLE — 크래시 없음', async () => {
    const adapterNull = createStorePurchaseAdapter({ billingEnabled: true, platform: 'android', driver: null });
    expect(adapterNull.available).toBe(false);
    expect(adapterNull.attempt().status).toBe('not_connected');
    expect(await adapterNull.purchase()).toMatchObject({ status: 'unavailable', code: 'STORE_UNAVAILABLE' });

    const notReady = makeDriver({ isReady: () => false });
    const adapterNotReady = createStorePurchaseAdapter({ billingEnabled: true, platform: 'android', driver: notReady });
    expect(await adapterNotReady.purchase()).toMatchObject({ status: 'unavailable', code: 'STORE_UNAVAILABLE' });
    expect(await adapterNotReady.restore()).toMatchObject({ status: 'unavailable', code: 'STORE_UNAVAILABLE' });
  });

  it('Android · 준비됨: 구매 성공 → 서버 검증에 쓸 purchaseToken 핸들 반환, finish 는 검증 성공 후에만 호출된다', async () => {
    const driver = makeDriver();
    const adapter = createStorePurchaseAdapter({ billingEnabled: true, platform: 'android', driver });
    expect(adapter.available).toBe(true);
    expect(adapter.attempt().status).toBe('ready');

    const details = await adapter.fetchDetails();
    expect(details?.displayPrice).toBe('₩4,900');

    const outcome = await adapter.purchase();
    expect(outcome.status).toBe('purchased');
    if (outcome.status !== 'purchased') throw new Error('expected purchased');
    expect(outcome.handle.purchaseToken).toBe(TOKEN);
    // 구매 시점에는 거래를 완료하지 않는다 — 서버 검증 전 finishTransaction 금지
    expect(driver.finished.length).toBe(0);
    expect(await adapter.finish(outcome.handle)).toBe(true);
    expect(driver.finished).toEqual([outcome.handle]);
  });

  it('사용자 취소 · 승인 대기 · 이미 소유 · 실패 코드를 구분한다', async () => {
    const cancelAdapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({
        purchase: async () => {
          throw new StoreBillingError('PURCHASE_CANCELED');
        },
      }),
    });
    expect(await cancelAdapter.purchase()).toEqual({ status: 'cancelled' });

    const pendingAdapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({
        purchase: async () => {
          throw new StoreBillingError('PURCHASE_PENDING');
        },
      }),
    });
    expect(await pendingAdapter.purchase()).toEqual({ status: 'pending' });

    const ownedAdapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({
        purchase: async () => {
          throw new StoreBillingError('PURCHASE_ALREADY_OWNED');
        },
      }),
    });
    expect(await ownedAdapter.purchase()).toMatchObject({ status: 'error', code: 'PURCHASE_ALREADY_OWNED' });

    const pendingHandleAdapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({ purchase: async () => makeHandle({ purchaseState: 'pending', purchaseToken: '' }) }),
    });
    expect(await pendingHandleAdapter.purchase()).toMatchObject({ status: 'pending' });

    const brokenAdapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({
        purchase: async () => makeHandle({ purchaseToken: '' }),
      }),
    });
    expect(await brokenAdapter.purchase()).toMatchObject({ status: 'error', code: 'PURCHASE_INVALID' });
  });

  it('restore: 내 상품의 구매 완료 핸들만 돌려주고, 없으면 none, 실패는 error', async () => {
    const list = [
      makeHandle(),
      makeHandle({ productId: 'other_product', purchaseToken: 'other' }),
      makeHandle({ purchaseState: 'pending', purchaseToken: 'pending' }),
    ];
    const adapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({ availablePurchases: async () => list }),
    });
    const restored = await adapter.restore();
    expect(restored.status).toBe('restored');
    if (restored.status !== 'restored') throw new Error('expected restored');
    expect(restored.purchases.map((p) => p.purchaseToken)).toEqual([TOKEN]);

    const noneAdapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({ availablePurchases: async () => [] }),
    });
    expect(await noneAdapter.restore()).toEqual({ status: 'none' });

    const errorAdapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({
        availablePurchases: async () => {
          throw new StoreBillingError('STORE_UNAVAILABLE');
        },
      }),
    });
    expect(await errorAdapter.restore()).toMatchObject({ status: 'error', code: 'STORE_UNAVAILABLE' });
  });

  it('finishTransaction 실패는 false 로 돌려주고 throw 하지 않는다', async () => {
    const adapter = createStorePurchaseAdapter({
      billingEnabled: true,
      platform: 'android',
      driver: makeDriver({
        finishTransaction: async () => {
          throw new StoreBillingError('STORE_UNAVAILABLE');
        },
      }),
    });
    expect(await adapter.finish(makeHandle())).toBe(false);
  });
});

describe('entitlementApi — POST /entitlement/purchase-verify', () => {
  type Call = { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } };
  const jsonRes = (status: number, data: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  });

  it('platform·productId·purchaseToken 을 Bearer 토큰과 함께 보내고 서버 검증 등급을 돌려준다', async () => {
    const calls: Call[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return jsonRes(200, {
        ok: true,
        entitlement: { tier: 'pro_lifetime', source: 'purchase', verifiedAt: 5000, priceKrw: 4900 },
        verification: { platform: 'android', productId: PRODUCT_ID },
      });
    };
    const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
    const res = await api.verifyPurchase('access-tok', { platform: 'android', productId: PRODUCT_ID, purchaseToken: TOKEN });
    expect(res).toEqual({
      ok: true,
      entitlement: { tier: 'pro_lifetime', source: 'purchase', verifiedAt: 5000, priceKrw: 4900 },
      verification: { platform: 'android', productId: PRODUCT_ID },
    });
    expect(calls[0].url).toBe('https://api.example.com/entitlement/purchase-verify');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toEqual({ Authorization: 'Bearer access-tok', 'Content-Type': 'application/json' });
    expect(JSON.parse(calls[0].init?.body ?? '')).toEqual({
      platform: 'android',
      productId: PRODUCT_ID,
      purchaseToken: TOKEN,
    });
  });

  it('결제 오류 코드를 상태별 결제 안내 문구로 매핑한다 (409 이미 사용 · 503 미설정 · 422 대기/취소)', async () => {
    const cases: Array<[number, string, string]> = [
      [409, 'PURCHASE_ALREADY_USED', '다른 계정'],
      [503, 'BILLING_NOT_CONFIGURED', '아직 준비되지 않았어요'],
      [422, 'PURCHASE_PENDING', '승인 대기'],
      [422, 'PURCHASE_CANCELED', '취소'],
      [422, 'PURCHASE_NOT_FOUND', '찾지 못했어요'],
      [422, 'PURCHASE_INVALID', '확인하지 못했어요'],
      [400, 'PRODUCT_MISMATCH', '상품 정보가 달라요'],
      [502, 'PLAY_API_ERROR', 'Google Play 결제 확인 중 문제'],
      [401, 'UNAUTHORIZED', '로그인이 필요해요'],
    ];
    for (const [status, code, expected] of cases) {
      const fetchImpl: FetchLike = async () => jsonRes(status, { error: code, code, message: 'server text' });
      const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
      try {
        await api.verifyPurchase('tok', { platform: 'android', productId: PRODUCT_ID, purchaseToken: TOKEN });
        throw new Error(`should fail: ${code}`);
      } catch (err) {
        expect(err, code).toBeInstanceOf(EntitlementApiError);
        expect((err as EntitlementApiError).status, code).toBe(status);
        expect((err as EntitlementApiError).code, code).toBe(code);
        expect((err as EntitlementApiError).message, code).toContain(expected);
      }
    }
  });

  it('네트워크 오류는 status 0 · NETWORK_ERROR 결제 안내를 돌려준다', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('offline');
    };
    const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
    await expect(
      api.verifyPurchase('tok', { platform: 'android', productId: PRODUCT_ID, purchaseToken: TOKEN }),
    ).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});
