import { describe, expect, it } from 'vitest';
import { EntitlementApiError, createEntitlementApi, type FetchLike } from '../src/entitlement/entitlementApi';

type Call = { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } };

function makeFetch(
  responder: (url: string, init?: Call['init']) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>,
) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return responder(url, init);
  };
  return { fetchImpl, calls };
}

const jsonRes = (status: number, data: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
});

describe('entitlementApi — GET /entitlement/status', () => {
  it('Bearer 토큰으로 /entitlement/status 를 호출하고 응답을 정규화한다', async () => {
    const { fetchImpl, calls } = makeFetch(async () =>
      jsonRes(200, { tier: 'member_receipt', source: 'receipt', verifiedAt: 1798588800000, priceKrw: 4900 }),
    );
    const api = createEntitlementApi({ apiBase: 'https://api.example.com///', fetchImpl });
    const status = await api.getStatus('access-tok');
    expect(status).toEqual({ tier: 'member_receipt', source: 'receipt', verifiedAt: 1798588800000, priceKrw: 4900 });
    expect(calls[0].url).toBe('https://api.example.com/entitlement/status');
    expect(calls[0].init?.method).toBe('GET');
    expect(calls[0].init?.headers).toEqual({ Authorization: 'Bearer access-tok' });
    expect(calls[0].init?.body).toBeUndefined();
  });

  it('응답이 비었거나 이상해도 안전한 기본값(free · 4900)을 돌려준다', async () => {
    const { fetchImpl } = makeFetch(async () => jsonRes(200, { tier: 'unknown' }));
    const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
    expect(await api.getStatus('tok')).toEqual({ tier: 'free', source: 'none', verifiedAt: 0, priceKrw: 4900 });
  });

  it('401 은 UNAUTHORIZED 로그인 안내 메시지로 변환한다', async () => {
    const { fetchImpl } = makeFetch(async () => jsonRes(401, { error: 'UNAUTHORIZED' }));
    const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
    await expect(api.getStatus('bad')).rejects.toMatchObject({ name: 'EntitlementApiError', status: 401, code: 'UNAUTHORIZED' });
    try {
      await api.getStatus('bad');
    } catch (err) {
      expect((err as EntitlementApiError).message).toContain('로그인이 필요해요');
    }
  });

  it('네트워크 오류는 status 0 · NETWORK_ERROR 로 오프라인 안내를 돌려준다', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('offline');
    };
    const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
    await expect(api.getStatus('tok')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
    try {
      await api.getStatus('tok');
    } catch (err) {
      expect((err as EntitlementApiError).message).toContain('서버에 연결할 수 없어요');
    }
  });
});

describe('entitlementApi — POST /entitlement/receipt-verify', () => {
  it('영수증 base64 와 mimeType 을 JSON 으로 보내고 성공 응답을 돌려준다', async () => {
    const { fetchImpl, calls } = makeFetch(async () =>
      jsonRes(200, {
        ok: true,
        entitlement: { tier: 'member_receipt', source: 'receipt', verifiedAt: 5000, priceKrw: 4900 },
        verification: { merchant: 'OK복싱', approvedAt: '2026-12-20', amountKrw: 150000 },
      }),
    );
    const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
    const res = await api.verifyReceipt('tok', { imageBase64: 'QUJD', mimeType: 'image/jpeg' });
    expect(res).toEqual({
      ok: true,
      entitlement: { tier: 'member_receipt', source: 'receipt', verifiedAt: 5000, priceKrw: 4900 },
      verification: { merchant: 'OK복싱', approvedAt: '2026-12-20', amountKrw: 150000 },
    });
    expect(calls[0].url).toBe('https://api.example.com/entitlement/receipt-verify');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toEqual({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' });
    expect(JSON.parse(calls[0].init?.body ?? '')).toEqual({ imageBase64: 'QUJD', mimeType: 'image/jpeg' });
  });

  it('중복(409) · 불일치(422) · 미연결(503) · 읽기 실패(422) 를 상태별 한국어 메시지로 매핑한다', async () => {
    const cases: Array<[number, string, string]> = [
      [409, 'DUPLICATE_RECEIPT', '이미 인증에 사용한 영수증'],
      [422, 'RECEIPT_MERCHANT_MISMATCH', '제휴 체육관 가맹점 영수증이 아니에요'],
      [422, 'RECEIPT_DATE_OUT_OF_RANGE', '결제일이 너무 오래됐거나'],
      [422, 'RECEIPT_AMOUNT_INVALID', '승인 금액을 확인할 수 없어요'],
      [422, 'RECEIPT_UNREADABLE', '영수증 내용을 읽지 못했어요'],
      [503, 'PROVIDER_NOT_CONFIGURED', '아직 연결되지 않았어요'],
      [502, 'PROVIDER_ERROR', '영수증 확인 중 문제가 생겼어요'],
      [413, 'IMAGE_TOO_LARGE', '사진 용량이 너무 커요'],
      [415, 'UNSUPPORTED_IMAGE', '지원하지 않는 이미지 형식'],
    ];
    for (const [status, code, expected] of cases) {
      const { fetchImpl } = makeFetch(async () => jsonRes(status, { error: code, message: 'server text' }));
      const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
      try {
        await api.verifyReceipt('tok', { imageBase64: 'QUJD', mimeType: 'image/jpeg' });
        throw new Error(`should fail: ${code}`);
      } catch (err) {
        expect(err, code).toBeInstanceOf(EntitlementApiError);
        expect((err as EntitlementApiError).status, code).toBe(status);
        expect((err as EntitlementApiError).code, code).toBe(code);
        expect((err as EntitlementApiError).message, code).toContain(expected);
      }
    }
  });

  it('본문이 JSON 이 아니어도 상태 코드로 오류를 만든다', async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json');
      },
    });
    const api = createEntitlementApi({ apiBase: 'https://api.example.com', fetchImpl });
    await expect(api.verifyReceipt('tok', { imageBase64: 'QUJD', mimeType: 'image/jpeg' })).rejects.toMatchObject({
      status: 500,
      code: null,
    });
  });
});
