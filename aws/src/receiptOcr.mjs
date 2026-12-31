/**
 * OK복싱 결제 영수증 OCR/비전 검증 — 어댑터/인터페이스 계층.
 *
 * 영수증 이미지에서 **가맹점명 · 결제일시 · 승인금액** 세 가지 힌트를 뽑고,
 * 상호가 열전사 흐려짐으로 잘못 읽힐 때(예: 오케이복싱 → 오케이복심)를 대비해
 * **전화번호(phone) · 주소(address) · 가맹점 번호(merchantNumber) · OCR 원문(rawText)**
 * 증거를 *읽힌 경우에만* 함께 돌려준다(없으면 키 자체를 넣지 않는다).
 * 이미지 원본과 원문은 이 모듈 어디에도 저장·로깅하지 않는다(메모리에서만 쓰고 호출자가 즉시 0으로 채운다).
 * 추출값은 entitlement.mjs 가 매칭에만 쓰고 DynamoDB·로그에는 해시만 남긴다.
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

/** OCR 원문(rawText) 최대 보관 길이 — 영수증 한 장 분량이면 충분하고, 과도한 페이로드를 막는다 */
export const MAX_EVIDENCE_TEXT_CHARS = 8192;

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function optionalEvidence(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > MAX_EVIDENCE_TEXT_CHARS ? trimmed.slice(0, MAX_EVIDENCE_TEXT_CHARS) : trimmed;
}

/** 가맹점명·날짜·금액 외의 선택 증거(전화·주소·가맹점 번호·원문)가 있을 때만 extraction 에 붙인다 */
function attachEvidence(extraction, evidence) {
  for (const [key, raw] of Object.entries(evidence)) {
    const value = optionalEvidence(raw);
    if (value) extraction[key] = value;
  }
  return extraction;
}

/** AnalyzeExpense 의 Blocks(DetectDocumentText 와 동일)에서 LINE 텍스트만 모아 원문을 만든다 */
export function collectTextractLines(blocks) {
  if (!Array.isArray(blocks)) return '';
  const lines = [];
  let total = 0;
  for (const block of blocks) {
    if (!isObj(block) || block.BlockType !== 'LINE') continue;
    const text = typeof block.Text === 'string' ? block.Text.trim() : '';
    if (!text) continue;
    if (total + text.length > MAX_EVIDENCE_TEXT_CHARS) break;
    lines.push(text);
    total += text.length + 1;
  }
  return lines.join('\n');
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
 * Textract AnalyzeExpense 응답에서 가맹점명·결제일시·승인금액 텍스트를 골라내고,
 * 읽힌 경우에만 전화(VENDOR_PHONE)·주소(VENDOR_ADDRESS)·원문(Blocks LINE)을 덧붙인다.
 * @param {unknown} response
 * @returns {{ merchant: string | null, approvedAt: string | null, amount: string | null,
 *             phone?: string, address?: string, rawText?: string }}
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
  const extraction = {
    merchant: pick(['VENDOR_NAME', 'NAME']),
    approvedAt: pick(['INVOICE_RECEIPT_DATE', 'DATE']),
    amount: pick(['TOTAL', 'AMOUNT_DUE', 'INVOICE_RECEIPT_TOTAL']),
  };
  return attachEvidence(extraction, {
    phone: pick(['VENDOR_PHONE', 'PHONE']),
    address: pick(['VENDOR_ADDRESS', 'ADDRESS']),
    rawText: isObj(doc) ? collectTextractLines(doc.Blocks) : '',
  });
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
 * 응답: 200 JSON { merchant, approvedAt, amount, (선택) phone, address, merchantNumber, rawText }
 *        (또는 { extraction: { ... } } · 원문은 rawText 또는 text)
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
        attachEvidence(extraction, {
          phone: src.phone,
          address: src.address,
          merchantNumber: src.merchantNumber ?? src.merchantId,
          rawText: src.rawText ?? src.text,
        });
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
