/**
 * 스토어 결제(Google Play Billing) 추후 실연동용 어댑터 — 현재는 "플래그만" 있고 결제 승인 경로가 없다.
 *
 * 원칙: 스토어 결제를 실제로 붙이기 전에는 어떤 경우에도 평생 소장(pro_lifetime)을 승인하지 않는다.
 *       (가짜 결제 승인 금지 — 실결제는 Google Play 구매 토큰을 서버가 검증한 뒤에만 부여한다)
 */

import {
  PRO_GATE_COPY,
  PRO_LIFETIME_PRICE_KRW,
  describePurchaseAttempt,
  formatKrw,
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

export interface StorePurchaseAdapter {
  available: boolean;
  priceLabel: string;
  /** 결제 시도 결과 — 지금은 절대 '승인'을 만들지 않는다 */
  attempt(): PurchaseAttempt;
}

export function createStorePurchaseAdapter(options: {
  billingEnabled?: boolean;
  storeConnected?: boolean;
} = {}): StorePurchaseAdapter {
  const billingEnabled = options.billingEnabled ?? isStoreBillingEnabled();
  // Google Play Billing 실연동 코드는 아직 없다 — storeConnected 는 항상 false
  const storeConnected = options.storeConnected ?? false;
  const attempt = describePurchaseAttempt({ billingEnabled, storeConnected });
  return {
    available: attempt.canPurchase,
    priceLabel: formatKrw(PRO_LIFETIME_PRICE_KRW),
    attempt: () => describePurchaseAttempt({ billingEnabled, storeConnected }),
  };
}

export const STORE_PURCHASE_PENDING_NOTE = PRO_GATE_COPY.purchasePendingNote;
