/**
 * OK복싱 결제 영수증 OCR/비전 검증 — 어댑터/인터페이스 계층.
 *
 * 영수증 이미지에서 **가맹점명 · 결제일시 · 승인금액** 세 가지 힌트만 뽑아 돌려준다.
 * 이미지 원본은 이 모듈 어디에도 저장·로깅하지 않는다(메모리에서만 쓰고 호출자가 즉시 0으로 채운다).
 *
 * 어댑터 선택은 환경변수 `RECEIPT_OCR_PROVIDER`:
 *   - ''(비어 있음) / 알 수 없는 값 → PROVIDER_NOT_CONFIGURED (절대 자동 승인하지 않는다)
 *   - 'textract' → Amazon Textract AnalyzeExpense (Lambda IAM 의 textract:AnalyzeExpense)
 *   - 'http'     → 외부 AI/비전 OCR HTTP API (RECEIPT_OCR_API_URL + 선택 RECEIPT_OCR_API_KEY)
 *
 * 공급자 미연결 환경에서 "무조건 승인"으로 흘러가는 경로는 없다. 단위 테스트에서만 가짜 추출기를 주입한다.
 */

export const RECEIPT_OCR_PROVIDER_NAMES = ['textract', 'http'];
export const PROVIDER_NOT_CONFIGURED = 'PROVIDER_NOT_CONFIGURED';

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * 환경변수에서 영수증 OCR 검증 어댑터를 만든다.
 * @param {Record<string, string | undefined>} env
 * @param {{ analyzeExpense?: (bytes: Uint8Array) => Promise<unknown>, fetchImpl?: typeof fetch }} deps
 */
export function createReceiptOcrProvider(env = process.env, deps = {}) {
  const name = typeof env?.RECEIPT_OCR_PROVIDER === 'string' ? env.RECEIPT_OCR_PROVIDER.trim().toLowerCase() : '';
  if (name === 'textract') return createTextractProvider(deps);
  if (name === 'http') {
    return createHttpProvider({
      url: env.RECEIPT_OCR_API_URL,
      apiKey: env.RECEIPT_OCR_API_KEY,
      fetchImpl: deps.fetchImpl,
    });
  }
  return createNotConfiguredProvider();
}

/** 미설정 어댑터 — 항상 PROVIDER_NOT_CONFIGURED. 어떤 입력도 승인하지 않는다. */
export function createNotConfiguredProvider() {
  return {
    name: 'none',
    isConfigured: false,
    async verify() {
      return { ok: false, code: PROVIDER_NOT_CONFIGURED };
    },
  };
}

/**
 * Textract AnalyzeExpense 응답에서 가맹점명·결제일시·승인금액 텍스트만 골라낸다.
 * @param {unknown} response
 * @returns {{ merchant: string | null, approvedAt: string | null, amount: string | null }}
 */
export function parseTextractExpense(response) {
  const doc = isObj(response) && Array.isArray(response.ExpenseDocuments) ? response.ExpenseDocuments[0] : null;
  const fields = isObj(doc) && Array.isArray(doc.SummaryFields) ? doc.SummaryFields : [];
  const pick = (types) => {
    for (const type of types) {
      const field = fields.find((f) => isObj(f?.Type) && f.Type.Text === type);
      const text = field?.ValueDetection?.Text;
      if (typeof text === 'string' && text.trim()) return text.trim();
    }
    return null;
  };
  return {
    merchant: pick(['VENDOR_NAME', 'NAME']),
    approvedAt: pick(['INVOICE_RECEIPT_DATE', 'DATE']),
    amount: pick(['TOTAL', 'AMOUNT_DUE', 'INVOICE_RECEIPT_TOTAL']),
  };
}

async function defaultAnalyzeExpense(imageBytes) {
  // @aws-sdk/client-textract 는 aws/package.json dependencies 에 포함 — Lambda 번들에 함께 들어간다.
  const { TextractClient, AnalyzeExpenseCommand } = await import('@aws-sdk/client-textract');
  const client = new TextractClient({});
  try {
    return await client.send(new AnalyzeExpenseCommand({ Document: { Bytes: imageBytes } }));
  } finally {
    try {
      client.destroy?.();
    } catch {
      // 정리 실패는 무시
    }
  }
}

/** Amazon Textract AnalyzeExpense 어댑터 */
export function createTextractProvider({ analyzeExpense } = {}) {
  const runner = typeof analyzeExpense === 'function' ? analyzeExpense : defaultAnalyzeExpense;
  return {
    name: 'textract',
    isConfigured: true,
    async verify({ imageBytes }) {
      let response;
      try {
        response = await runner(imageBytes);
      } catch (err) {
        console.error('[receiptOcr] textract analyze failed', err?.name ?? 'Error');
        return { ok: false, code: 'PROVIDER_ERROR' };
      }
      const extraction = parseTextractExpense(response);
      if (!extraction.merchant && !extraction.approvedAt && !extraction.amount) {
        return { ok: false, code: 'UNREADABLE' };
      }
      return { ok: true, extraction };
    },
  };
}

/**
 * 외부 AI/비전 OCR HTTP API 어댑터.
 * 요청: POST <RECEIPT_OCR_API_URL>  { imageBase64, mimeType }
 * 응답: 200 JSON { merchant, approvedAt, amount }  (또는 { extraction: { ... } })
 */
export function createHttpProvider({ url, apiKey, fetchImpl } = {}) {
  const endpoint = typeof url === 'string' ? url.trim() : '';
  const configured = /^https?:\/\/[^\s]+$/i.test(endpoint);
  const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : (input, init) => fetch(input, init);
  return {
    name: 'http',
    isConfigured: configured,
    async verify({ imageBytes, mimeType }) {
      if (!configured) return { ok: false, code: PROVIDER_NOT_CONFIGURED };
      try {
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${String(apiKey)}` } : {}),
          },
          body: JSON.stringify({ imageBase64: Buffer.from(imageBytes).toString('base64'), mimeType }),
        });
        const ok = res?.ok === true || (typeof res?.status === 'number' && res.status >= 200 && res.status < 300);
        if (!ok) return { ok: false, code: 'PROVIDER_ERROR' };
        const data = await res.json();
        const src = isObj(data?.extraction) ? data.extraction : data;
        if (!isObj(src)) return { ok: false, code: 'UNREADABLE' };
        const extraction = {
          merchant: typeof src.merchant === 'string' ? src.merchant : null,
          approvedAt: src.approvedAt ?? null,
          amount: src.amount ?? src.amountKrw ?? null,
        };
        if (!extraction.merchant && !extraction.approvedAt && !extraction.amount) {
          return { ok: false, code: 'UNREADABLE' };
        }
        return { ok: true, extraction };
      } catch (err) {
        console.error('[receiptOcr] http provider failed', err?.name ?? 'Error');
        return { ok: false, code: 'PROVIDER_ERROR' };
      }
    },
  };
}
