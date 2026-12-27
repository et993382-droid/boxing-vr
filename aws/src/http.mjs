/**
 * API Gateway HTTP API (payload v2) 이벤트 헬퍼.
 * modumoa(aws/src/http.mjs)와 같은 규약을 쓰고, PUT 메서드를 추가로 허용한다.
 */

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
};

export function json(statusCode, data, extraHeaders = {}) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS, ...extraHeaders },
    body: JSON.stringify(data),
  };
}

/** 302 리다이렉트 — 네이버 콜백 → 앱 딥링크(okboxing://) 전달에만 쓴다. 응답은 캐시하지 않는다 */
export function redirect(location, extraHeaders = {}) {
  return {
    statusCode: 302,
    headers: {
      Location: location,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      ...extraHeaders,
    },
    body: '',
  };
}

export function methodOf(event) {
  return (event?.requestContext?.http?.method ?? event?.httpMethod ?? 'GET').toUpperCase();
}

export function pathOf(event) {
  return event?.rawPath ?? event?.path ?? '/';
}

export function queryOf(event) {
  return event?.queryStringParameters ?? {};
}

/**
 * API Gateway 가 직접 채우는 신뢰 값(domainName · stage)만 골라 돌려준다.
 * Host · X-Forwarded-Host 같은 요청 헤더는 위조할 수 있으므로 절대 여기에 싣지 않는다.
 */
export function requestContextOf(event) {
  const rc = event?.requestContext;
  return {
    domainName: typeof rc?.domainName === 'string' ? rc.domainName : '',
    stage: typeof rc?.stage === 'string' ? rc.stage : '',
  };
}

/** 본문 파싱 — 실패하면 null */
export function bodyOf(event) {
  if (!event?.body) return null;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** OPTIONS 프리플라이트 응답 (해당하면 반환, 아니면 null) */
export function preflight(event) {
  if (methodOf(event) !== 'OPTIONS') return null;
  return { statusCode: 204, headers: CORS_HEADERS, body: '' };
}
