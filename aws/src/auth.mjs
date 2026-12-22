/**
 * 인증 컨텍스트 추출 (API Gateway HTTP API v2 JWT Authorizer)
 *
 * - API Gateway 가 Cognito User Pool 의 JWT 를 검증한 뒤
 *   event.requestContext.authorizer.jwt.claims 에 클레임을 넣어준다.
 * - 모든 데이터는 이 JWT 의 sub 만 기준으로 격리한다 (요청 본문의 sub/pk 는 절대 신뢰하지 않는다).
 */

/** Cognito sub 는 UUID — URL-safe 문자만 허용해 key injection 을 원천 차단한다 */
export const SUB_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function authClaims(event) {
  const authorizer = event?.requestContext?.authorizer;
  if (!authorizer || typeof authorizer !== 'object') return null;
  // HTTP API v2 JWT authorizer
  if (authorizer.jwt && typeof authorizer.jwt.claims === 'object' && authorizer.jwt.claims !== null) {
    return authorizer.jwt.claims;
  }
  // REST API / Lambda authorizer 호환
  if (authorizer.claims && typeof authorizer.claims === 'object') return authorizer.claims;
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
