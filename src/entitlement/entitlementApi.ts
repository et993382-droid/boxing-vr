/**
 * 원투레이너 엔타이틀먼트 API 클라이언트 (fetch 래퍼 — 순수, vitest 검증 가능).
 *
 *   GET  /entitlement/status         현재 등급 { tier, source, verifiedAt, priceKrw }
 *   POST /entitlement/receipt-verify { imageBase64 } → 제휴 체육관 결제 영수증 AI 인증
 *   POST /entitlement/purchase-verify { platform: 'android', productId, purchaseToken }
 *                                    { platform: 'ios', productId, transactionId, signedTransactionInfo? }
 *                                    → 스토어(Google Play · App Store) 구매 서버 검증
 *
 * 영수증 이미지는 이 클라이언트가 메모리에서 서버로 한 번 보내고 끝낸다 — 저장하지 않는다.
 * purchaseToken 도 서버로 한 번 보낼 뿐 기기에 저장하지 않는다.
 */

import {
  normalizeEntitlementStatus,
  purchaseErrorMessage,
  receiptErrorMessage,
  type EntitlementStatus,
  type PurchaseVerifyPayload,
} from '../core/entitlement';

export type { PurchaseVerifyPayload };

export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class EntitlementApiError extends Error {
  /** HTTP 상태 코드 (0 = 네트워크 오류) */
  readonly status: number;
  /** 서버가 돌려준 error 코드 (예: DUPLICATE_RECEIPT · PROVIDER_NOT_CONFIGURED) */
  readonly code: string | null;

  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.name = 'EntitlementApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ReceiptVerificationSummary {
  merchant: string | null;
  approvedAt: string | null;
  amountKrw: number | null;
}

export interface ReceiptVerifyResult {
  ok: boolean;
  entitlement: EntitlementStatus;
  verification?: ReceiptVerificationSummary;
}

export interface PurchaseVerificationSummary {
  platform: 'android' | 'ios' | null;
  productId: string | null;
}

export interface PurchaseVerifyResult {
  ok: boolean;
  entitlement: EntitlementStatus;
  verification?: PurchaseVerificationSummary;
}

export interface EntitlementApi {
  getStatus(token: string): Promise<EntitlementStatus>;
  verifyReceipt(token: string, payload: { imageBase64: string; mimeType: string }): Promise<ReceiptVerifyResult>;
  verifyPurchase(token: string, payload: PurchaseVerifyPayload): Promise<PurchaseVerifyResult>;
}

function parseVerification(raw: unknown): ReceiptVerificationSummary | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  return {
    merchant: typeof obj.merchant === 'string' ? obj.merchant : null,
    approvedAt: typeof obj.approvedAt === 'string' ? obj.approvedAt : null,
    amountKrw: typeof obj.amountKrw === 'number' && Number.isFinite(obj.amountKrw) ? Math.trunc(obj.amountKrw) : null,
  };
}

function parsePurchaseVerification(raw: unknown): PurchaseVerificationSummary | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  return {
    platform: obj.platform === 'android' || obj.platform === 'ios' ? obj.platform : null,
    productId: typeof obj.productId === 'string' ? obj.productId : null,
  };
}

export function createEntitlementApi(options: { apiBase: string; fetchImpl?: FetchLike }): EntitlementApi {
  const base = options.apiBase.replace(/\/+$/, '');
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function request(
    path: string,
    token: string,
    init: { method: string; body?: unknown },
    messageFor: (code: string | null) => string = receiptErrorMessage,
  ): Promise<unknown> {
    let res: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      res = await fetchImpl(`${base}${path}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    } catch {
      throw new EntitlementApiError(
        0,
        'NETWORK_ERROR',
        messageFor('NETWORK_ERROR'),
      );
    }

    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // 본문 없음
    }
    if (!res.ok) {
      const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
      // 서버 오류 본문은 { error: CODE, code: CODE, message } — error 우선, 없으면 code
      const code =
        typeof obj.error === 'string' ? obj.error : typeof obj.code === 'string' ? obj.code : null;
      if (res.status === 401) {
        throw new EntitlementApiError(401, code ?? 'UNAUTHORIZED', messageFor('UNAUTHORIZED'));
      }
      throw new EntitlementApiError(res.status, code, messageFor(code));
    }
    return data;
  }

  return {
    getStatus: async (token) => {
      const data = await request('/entitlement/status', token, { method: 'GET' });
      return normalizeEntitlementStatus(data);
    },
    verifyReceipt: async (token, payload) => {
      const data = await request('/entitlement/receipt-verify', token, {
        method: 'POST',
        body: { imageBase64: payload.imageBase64, mimeType: payload.mimeType },
      });
      const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
      return {
        ok: obj.ok === true,
        entitlement: normalizeEntitlementStatus(obj.entitlement),
        ...(obj.verification !== undefined ? { verification: parseVerification(obj.verification) } : {}),
      };
    },
    verifyPurchase: async (token, payload) => {
      const body =
        payload.platform === 'ios'
          ? {
              platform: 'ios',
              productId: payload.productId,
              transactionId: payload.transactionId,
              ...(payload.signedTransactionInfo ? { signedTransactionInfo: payload.signedTransactionInfo } : {}),
            }
          : { platform: 'android', productId: payload.productId, purchaseToken: payload.purchaseToken };
      const data = await request(
        '/entitlement/purchase-verify',
        token,
        { method: 'POST', body },
        purchaseErrorMessage,
      );
      const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
      const verification = parsePurchaseVerification(obj.verification);
      return {
        ok: obj.ok === true,
        entitlement: normalizeEntitlementStatus(obj.entitlement),
        ...(verification ? { verification } : {}),
      };
    },
  };
}
