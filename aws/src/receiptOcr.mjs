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
 *   - 'textract' → Amazon Textract DetectDocumentText (Lambda IAM 의 textract:DetectDocumentText)
 *       · AWS 문서 기준 DetectDocumentText 는 한국어를 공식 지원(Category 3, 1,000장 $1.50)
 *       · AnalyzeExpense 는 영어 전용(Category 1, 1,000장 $10)이라 한국어 영수증을 못 읽어 전환했다
 *   - 'ocrspace' → OCR.space Parse API (RECEIPT_OCR_API_KEY 필수 · 선택 RECEIPT_OCR_API_URL 로 PRO 엔드포인트)
 *       · 글자 원문(ParsedText)만 받아 Textract 와 같은 줄 단위 추출기(parseReceiptText)로 힌트를 뽑는다
 *       · 무료 키는 이미지 1MB 제한 — 넘으면 호출하지 않고 IMAGE_TOO_LARGE
 *   - 'http'     → 외부 AI/비전 OCR HTTP API (RECEIPT_OCR_API_URL + 선택 RECEIPT_OCR_API_KEY)
 *
 * 공급자 미연결 환경에서 "무조건 승인"으로 흘러가는 경로는 없다. 단위 테스트에서만 가짜 추출기를 주입한다.
 */

export const RECEIPT_OCR_PROVIDER_NAMES = ['textract', 'ocrspace', 'http'];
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

/** 가맹점명·날짜·금액 외의 선택 증거(전화·주소·가맹점 번호・원문)가 있을 때만 extraction 에 붙인다 */
function attachEvidence(extraction, evidence) {
  for (const [key, raw] of Object.entries(evidence)) {
    const value = optionalEvidence(raw);
    if (value) extraction[key] = value;
  }
  return extraction;
}

/**
 * Textract 응답(DetectDocumentText·AnalyzeExpense 공통 Blocks 구조)에서 LINE 텍스트만 모아 원문을 만든다.
 * 줄 순서는 Textract 가 준 순서(위→아래) 그대로다.
 */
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
 * @param {{ detectDocumentText?: (bytes: Uint8Array) => Promise<unknown>, fetchImpl?: typeof fetch }} deps
 */
export function createReceiptOcrProvider(env = process.env, deps = {}) {
  const name = typeof env?.RECEIPT_OCR_PROVIDER === 'string' ? env.RECEIPT_OCR_PROVIDER.trim().toLowerCase() : '';
  if (name === 'textract') return createTextractProvider(deps);
  if (name === 'ocrspace') {
    return createOcrSpaceProvider({
      apiKey: env.RECEIPT_OCR_API_KEY,
      url: env.RECEIPT_OCR_API_URL,
      fetchImpl: deps.fetchImpl,
    });
  }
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

// ---------------------------------------------------------------------------
// Textract DetectDocumentText — 한국어 영수증 LINE 텍스트에서 힌트 추출
// ---------------------------------------------------------------------------
function cleanLabelValue(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/^[\s:：.\-]+/, '').replace(/\s+/g, ' ').trim();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 년·월·일이 실제 달력에 있는 날짜인지 확인하고 YYYY-MM-DD 로 돌려준다 */
function toIsoDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * 상호 라벨 — `상호` · `가맹점명` · `업소명` · `매장명`.
 * 라벨 뒤에는 콜론(`:`)이나 공백이 와야 한다 — `가맹점명·주소가 …` 같은 안내 문구를 상호로 잡지 않기 위함이다.
 * 숫자가 오는 `가맹:99884271` 은 가맹점 번호(extractMerchantNumber)다.
 */
const MERCHANT_LABEL_RE = /(?:^|[\s(（\[])(?:상호명?|가맹점\s*명|업소명|매장명)\s*(?:[:：]\s*|\s+)(.*)$/;

function extractMerchant(lines) {
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(MERCHANT_LABEL_RE);
    if (!m) continue;
    let value = cleanLabelValue(m[1]);
    // 라벨과 값이 다른 줄에 찍힌 2단 레이아웃 — 다음 줄이 라벨/숫자로 시작하지 않으면 상호로 쓴다
    if (!value && i + 1 < lines.length) {
      const next = lines[i + 1].trim();
      if (next && !/[:：]/.test(next) && !/^\d/.test(next)) value = cleanLabelValue(next);
    }
    if (!value) continue;
    if (/^[\d\s\-().]+$/.test(value)) continue;
    return value.slice(0, 120);
  }
  return null;
}

/** 금액 토큰 — 콤마 구분 숫자(`330,000` / `330,000원`) 또는 `원`이 붙은 숫자(`330000원`)만 인정한다 */
const AMOUNT_TOKEN_RE = /(?:₩\s*)?((?:\d{1,3}(?:,\d{3})+)(?:\s*원)?|\d+\s*원)/g;

/** 승인금액 라벨 우선순위 — 앞 라벨이 없을 때만 뒤 라벨을 본다 */
const AMOUNT_LABELS = ['승인금액', '합계', '결제금액', '총액', '금액'];

function findAmountTokens(text) {
  if (typeof text !== 'string' || !text) return [];
  const out = [];
  AMOUNT_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = AMOUNT_TOKEN_RE.exec(text)) !== null) {
    const token = m[1].replace(/\s+/g, ' ').trim();
    const value = Number(token.replace(/[^\d]/g, ''));
    if (Number.isFinite(value) && value > 0) out.push({ token, value });
    if (m.index === AMOUNT_TOKEN_RE.lastIndex) AMOUNT_TOKEN_RE.lastIndex += 1;
  }
  return out;
}

function extractAmount(lines) {
  for (const label of AMOUNT_LABELS) {
    for (let i = 0; i < lines.length; i += 1) {
      const idx = lines[i].indexOf(label);
      if (idx < 0) continue;
      const sameLine = findAmountTokens(lines[i].slice(idx + label.length));
      if (sameLine.length > 0) return sameLine[0].token;
      // 값이 오른쪽 열이라 다음 줄에 찍힌 경우 — 바로 다음 줄에 금액 토큰 하나만 있을 때
      if (i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        if (AMOUNT_LABELS.some((l) => nextLine.includes(l))) continue;
        const nextTokens = findAmountTokens(nextLine);
        if (nextTokens.length === 1) return nextTokens[0].token;
      }
    }
  }
  // 라벨이 없으면 가장 큰 원화 금액(예: 330,000원 / 330,000)
  const all = findAmountTokens(lines.join('\n'));
  if (all.length === 0) return null;
  let best = all[0];
  for (const t of all) if (t.value > best.value) best = t;
  return best.token;
}

/** 한국어 카드영수증 날짜 — `2026/07/13 17:39:10` · `2026-07-13` · `2026.07.13` · `2026년 7월 13일` · `26/07/13` */
const FULL_YEAR_DATE_RE = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})/;
const KOREAN_DATE_RE = /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/;
const SHORT_YEAR_DATE_RE = /(?:^|[^\d])(\d{2})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/;

function findDateInText(text) {
  if (typeof text !== 'string' || !text) return null;
  let m = text.match(FULL_YEAR_DATE_RE);
  if (m) return toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = text.match(KOREAN_DATE_RE);
  if (m) return toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = text.match(SHORT_YEAR_DATE_RE);
  if (m) return toIsoDate(2000 + Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

const DATE_LABELS = ['거래일시', '승인일시', '결제일시', '거래일자', '승인일자', '결제일자', '거래일', '승인일', '일시'];

function extractApprovedAt(lines) {
  for (const label of DATE_LABELS) {
    for (let i = 0; i < lines.length; i += 1) {
      const idx = lines[i].indexOf(label);
      if (idx < 0) continue;
      const fromLabel = findDateInText(lines[i].slice(idx + label.length));
      if (fromLabel) return fromLabel;
      if (i + 1 < lines.length) {
        const nextDate = findDateInText(lines[i + 1]);
        if (nextDate) return nextDate;
      }
    }
  }
  for (const line of lines) {
    const date = findDateInText(line);
    if (date) return date;
  }
  return null;
}

/** 전화번호 라벨 — `TEL` · `전화` · `전화번호`. `TEL)1544-4700`(카드사 문의) 같은 다른 표기는 거르게 구분자를 제한한다 */
const PHONE_LABEL_RE = /(?:TEL|전화번호|전화|대표번호)\s*[:：.\-]?\s*(0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4})(?!\d)/gi;

function extractPhone(lines) {
  const found = [];
  for (const line of lines) {
    PHONE_LABEL_RE.lastIndex = 0;
    let m;
    while ((m = PHONE_LABEL_RE.exec(line)) !== null) {
      const phone = m[1].replace(/\s+/g, ' ').trim();
      if (phone) found.push(phone);
    }
  }
  if (found.length === 0) return null;
  // 매장(서울 02) 전화번호를 우선 — 카드사 안내 번호(1544-…)가 먼저 찍혀 있어도 매장 번호를 고른다
  return found.find((p) => p.replace(/\D/g, '').startsWith('02')) ?? found[0];
}

const ADDRESS_LABEL_RE = /(?:^|[\s(（])(?:매장|사업장)?\s*주소\s*(?:[:：]|\s)\s*(.+)$/;
/** 라벨 없는 도로명 주소 줄 — `서울 동작구 양녕로 257 지하1층(상도1동)` */
const ROAD_ADDRESS_RE = /^(?:서울|부산|대구|인천|광주|대전|울산|세종|경기도?|강원도?|충청?[북남]도?|전라?[북남]도?|경상?[북남]도?|제주도?)\S*\s+\S*(?:구|군|시)\s+\S*(?:로|길)\s*\d+/;

function extractAddress(lines) {
  for (const line of lines) {
    const m = line.match(ADDRESS_LABEL_RE);
    if (!m) continue;
    const value = cleanLabelValue(m[1]);
    if (value) return value.slice(0, 200);
  }
  for (const line of lines) {
    if (ROAD_ADDRESS_RE.test(line)) return line.slice(0, 200);
  }
  return null;
}

/** 가맹점 번호 — `가맹:99884271` · `가맹점:99884271` · `가맹점번호 99884271` */
const MERCHANT_NUMBER_RE = /(?:가맹점\s*번호|가맹점|가맹)\s*[:：.\-]?\s*(\d{5,12})(?!\d)/;

function extractMerchantNumber(lines) {
  for (const line of lines) {
    const m = line.match(MERCHANT_NUMBER_RE);
    if (m) return m[1];
  }
  return null;
}

/**
 * Textract DetectDocumentText 응답(Blocks)에서 한국어 영수증 힌트를 추출한다.
 *   - merchant   : `상호` / `가맹점명` / `업소명` 라벨 뒤 텍스트(없으면 null — 매칭은 rawText 로도 된다)
 *   - approvedAt : 날짜/일시 패턴을 YYYY-MM-DD 로 정규화
 *   - amount     : 승인금액·합계·결제금액·총액·금액 줄 우선 → 없으면 가장 큰 원화 금액
 *   - phone / address / merchantNumber / rawText : 읽힌 경우에만 첨부(저장·로그 금지)
 * @param {unknown} response
 * @returns {{ merchant: string | null, approvedAt: string | null, amount: string | null,
 *             phone?: string, address?: string, merchantNumber?: string, rawText?: string }}
 */
export function parseTextractDocumentText(response) {
  const blocks = isObj(response) && Array.isArray(response.Blocks) ? response.Blocks : [];
  return parseReceiptText(collectTextractLines(blocks));
}

/**
 * 줄바꿈으로 구분된 영수증 OCR 원문에서 힌트를 뽑는다 (Textract · OCR.space 공통).
 * 탭(표 형식 출력의 칸 구분)은 공백으로 바꾸고, 원문은 MAX_EVIDENCE_TEXT_CHARS 까지만 쓴다.
 * @param {unknown} text
 */
export function parseReceiptText(text) {
  const normalized = typeof text === 'string' ? text.replace(/\r\n?/g, '\n').replace(/\t+/g, ' ') : '';
  const rawText = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_EVIDENCE_TEXT_CHARS);
  const lines = rawText
    ? rawText.split('\n').map((l) => l.trim()).filter(Boolean)
    : [];
  const extraction = {
    merchant: extractMerchant(lines),
    approvedAt: extractApprovedAt(lines),
    amount: extractAmount(lines),
  };
  return attachEvidence(extraction, {
    phone: extractPhone(lines),
    address: extractAddress(lines),
    merchantNumber: extractMerchantNumber(lines),
    rawText,
  });
}

async function defaultDetectDocumentText(imageBytes) {
  // @aws-sdk/client-textract 는 aws/package.json dependencies 에 포함 — Lambda 번들에 함께 들어간다.
  const { TextractClient, DetectDocumentTextCommand } = await import('@aws-sdk/client-textract');
  const client = new TextractClient({});
  try {
    return await client.send(new DetectDocumentTextCommand({ Document: { Bytes: imageBytes } }));
  } finally {
    try {
      client.destroy?.();
    } catch {
      // 정리 실패는 무시
    }
  }
}

/**
 * Textract 예외에서 로그에 남겨도 안전한 진단 메타만 고른다.
 * 예외 메시지·스택·요청/응답 본문·영수증 원문은 절대 남기지 않는다.
 */
function safeTextractErrorMeta(err) {
  if (!isObj(err) && typeof err !== 'function') {
    return { name: typeof err };
  }
  const meta = {};
  if (typeof err.name === 'string' && err.name.trim()) meta.name = err.name.trim().slice(0, 120);
  if (typeof err.code === 'string' && err.code.trim()) meta.code = err.code.trim().slice(0, 120);
  const status = err.$metadata?.httpStatusCode;
  if (typeof status === 'number' && Number.isFinite(status)) meta.httpStatusCode = status;
  return meta;
}

/** Amazon Textract DetectDocumentText 어댑터 (한국어 공식 지원 · Category 3) */
export function createTextractProvider({ detectDocumentText } = {}) {
  const runner = typeof detectDocumentText === 'function' ? detectDocumentText : defaultDetectDocumentText;
  return {
    name: 'textract',
    isConfigured: true,
    async verify({ imageBytes }) {
      let response;
      try {
        response = await runner(imageBytes);
      } catch (err) {
        console.error('[receiptOcr] textract DetectDocumentText failed', safeTextractErrorMeta(err));
        return { ok: false, code: 'PROVIDER_ERROR' };
      }
      const extraction = parseTextractDocumentText(response);
      // 글자를 한 줄도 못 읽었을 때만 UNREADABLE. 매장·날짜·금액 판정은 validateReceiptExtraction 이 한다.
      if (!extraction.rawText) {
        return { ok: false, code: 'UNREADABLE' };
      }
      return { ok: true, extraction };
    },
  };
}

// ---------------------------------------------------------------------------
// OCR.space Parse API — 글자 원문만 받아 parseReceiptText 로 힌트 추출
// ---------------------------------------------------------------------------
export const OCR_SPACE_DEFAULT_URL = 'https://api.ocr.space/parse/image';
/** OCR.space 무료 키의 이미지 크기 한도(1MB). 넘으면 호출하지 않는다. */
export const OCR_SPACE_FREE_MAX_BYTES = 1024 * 1024;
/** Lambda Timeout(29s) 안에서 끝나도록 OCR.space 응답을 기다리는 최대 시간 */
export const OCR_SPACE_TIMEOUT_MS = 20_000;

function isOcrSpaceSizeError(data) {
  const messages = [data?.ErrorMessage, data?.ErrorDetails]
    .flat()
    .filter((m) => typeof m === 'string')
    .join(' ')
    .toLowerCase();
  return messages.includes('file size') || messages.includes('maximum permissible');
}

/**
 * OCR.space 어댑터.
 * 요청: POST <url> (application/x-www-form-urlencoded) · 헤더 apikey
 *       base64Image=data:<mime>;base64,... · OCREngine=2(한국어 자동 인식) · isTable=true(줄 단위) · scale · detectOrientation
 * 응답: { ParsedResults: [{ FileParseExitCode, ParsedText }], IsErroredOnProcessing, OCRExitCode, ErrorMessage }
 * 로그에는 종료 코드·HTTP 상태만 남긴다(원문·이미지·키 금지).
 */
export function createOcrSpaceProvider({ apiKey, url, maxBytes, timeoutMs, fetchImpl } = {}) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const customUrl = typeof url === 'string' ? url.trim() : '';
  const endpoint = /^https:\/\/[^\s]+$/i.test(customUrl) ? customUrl : OCR_SPACE_DEFAULT_URL;
  const limit = typeof maxBytes === 'number' && maxBytes > 0 ? maxBytes : OCR_SPACE_FREE_MAX_BYTES;
  const waitMs = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : OCR_SPACE_TIMEOUT_MS;
  const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : (input, init) => fetch(input, init);
  return {
    name: 'ocrspace',
    isConfigured: key.length > 0,
    async verify({ imageBytes, mimeType }) {
      if (!key) return { ok: false, code: PROVIDER_NOT_CONFIGURED };
      const size = imageBytes?.byteLength ?? imageBytes?.length ?? 0;
      if (size > limit) return { ok: false, code: 'IMAGE_TOO_LARGE' };
      const mime = typeof mimeType === 'string' && /^image\/[a-z0-9.+-]+$/i.test(mimeType) ? mimeType : 'image/jpeg';
      const form = new URLSearchParams({
        base64Image: `data:${mime};base64,${Buffer.from(imageBytes).toString('base64')}`,
        OCREngine: '2',
        isTable: 'true',
        scale: 'true',
        detectOrientation: 'true',
      });
      let data;
      try {
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: { apikey: key, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: AbortSignal.timeout(waitMs),
        });
        const status = typeof res?.status === 'number' ? res.status : 0;
        if (!(res?.ok === true || (status >= 200 && status < 300))) {
          console.error('[receiptOcr] ocrspace http error', { httpStatusCode: status });
          return { ok: false, code: 'PROVIDER_ERROR' };
        }
        data = await res.json();
      } catch (err) {
        console.error('[receiptOcr] ocrspace request failed', { name: err?.name ?? 'Error' });
        return { ok: false, code: 'PROVIDER_ERROR' };
      }
      if (!isObj(data)) return { ok: false, code: 'PROVIDER_ERROR' };
      if (data.IsErroredOnProcessing === true) {
        if (isOcrSpaceSizeError(data)) return { ok: false, code: 'IMAGE_TOO_LARGE' };
        console.error('[receiptOcr] ocrspace processing error', { ocrExitCode: data.OCRExitCode ?? null });
        return { ok: false, code: 'PROVIDER_ERROR' };
      }
      const results = Array.isArray(data.ParsedResults) ? data.ParsedResults : [];
      const text = results
        .filter((r) => isObj(r) && Number(r.FileParseExitCode) === 1 && typeof r.ParsedText === 'string')
        .map((r) => r.ParsedText)
        .join('\n');
      const extraction = parseReceiptText(text);
      if (!extraction.rawText) return { ok: false, code: 'UNREADABLE' };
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
