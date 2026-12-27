/**
 * 인증 컨텍스트 추출 (API Gateway HTTP API · Lambda authorizer)
 *
 * - API Gateway 가 authorizer(src/authorizer.mjs)로 토큰을 검증한 뒤 클레임을 컨텍스트에 넣어준다.
 *     · HTTP API Lambda authorizer(간이 응답): event.requestContext.authorizer.lambda
 *     · (호환) HTTP API 기본 JWT authorizer:   event.requestContext.authorizer.jwt.claims
 *     · (호환) REST API / Lambda authorizer:    event.requestContext.authorizer.claims
 * - 모든 데이터는 이 JWT 의 sub 만 기준으로 격리한다 (요청 본문의 sub/pk 는 절대 신뢰하지 않는다).
 * - Google·카카오는 Cognito sub(UUID), 네이버 로그인은 Lambda 가 발급한 서명 토큰의 sub `naver:<id>` 를 쓴다.
 */

/** Cognito sub(UUID) 는 물론 네이버 로그인 `naver:<id>` 도 허용 — URL-safe 문자만이라 key injection 을 원천 차단한다 */
export const SUB_PATTERN = /^(?:naver:)?[A-Za-z0-9_-]{1,128}$/;

export function authClaims(event) {
  const authorizer = event?.requestContext?.authorizer;
  if (!authorizer || typeof authorizer !== 'object') return null;
  // HTTP API v2 JWT authorizer
  if (authorizer.jwt && typeof authorizer.jwt.claims === 'object' && authorizer.jwt.claims !== null) {
    return authorizer.jwt.claims;
  }
  // REST API / Lambda authorizer 호환
  if (authorizer.claims && typeof authorizer.claims === 'object') return authorizer.claims;
  // HTTP API Lambda authorizer(간이 응답) — 컨텍스트는 authorizer.lambda 로 들어온다
  if (authorizer.lambda && typeof authorizer.lambda === 'object' && !Array.isArray(authorizer.lambda)) {
    const lambda = authorizer.lambda;
    if (typeof lambda.claims === 'string') {
      try {
        const parsed = JSON.parse(lambda.claims);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {
        // 무시
      }
    }
    if (typeof lambda.sub === 'string') return lambda;
  }
  return null;
}

function parseIdentityProvider(claims) {
  // Cognito 는 identities 를 JSON 문자열로도, identity_provider 를 평문으로도 넣는다
  if (typeof claims.identity_provider === 'string' && claims.identity_provider) return claims.identity_provider;
  if (typeof claims.identities === 'string') {
    try {
      const list = JSON.parse(claims.identities);
      if (Array.isArray(list) && list[0]?.providerName) return String(list[0].providerName);
    } catch {
      // 무시
    }
  }
  return null;
}

/** 검증된 사용자 컨텍스트 — 토큰이 없거나 sub 가 이상하면 null */
export function getUser(event) {
  const claims = authClaims(event);
  if (!claims) return null;
  const sub = typeof claims.sub === 'string' ? claims.sub.trim() : '';
  if (!SUB_PATTERN.test(sub)) return null;
  return {
    sub,
    username: typeof claims.username === 'string' ? claims.username : null,
    email: typeof claims.email === 'string' ? claims.email : null,
    provider: parseIdentityProvider(claims),
  };
}

/** DynamoDB 파티션 키 — JWT sub 로만 만든다: USER#<sub> */
export function userPk(sub) {
  if (typeof sub !== 'string' || !SUB_PATTERN.test(sub)) throw new Error('invalid sub');
  return `USER#${sub}`;
}
