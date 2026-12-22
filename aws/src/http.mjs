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

export function methodOf(event) {
  return (event?.requestContext?.http?.method ?? event?.httpMethod ?? 'GET').toUpperCase();
}

export function pathOf(event) {
  return event?.rawPath ?? event?.path ?? '/';
}

export function queryOf(event) {
  return event?.queryStringParameters ?? {};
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
