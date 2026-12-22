import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  APP_SCHEME,
  LOGOUT_URI,
  OAUTH_SCOPES,
  REDIRECT_URI,
  getCloudConfig,
  isCloudConfigured,
  normalizeApiBase,
  normalizeCognitoDomain,
  readCloudEnv,
  resolveCloudConfig,
} from '../src/auth/config';

const ENV_KEYS = [
  'EXPO_PUBLIC_API_BASE',
  'EXPO_PUBLIC_COGNITO_DOMAIN',
  'EXPO_PUBLIC_COGNITO_CLIENT_ID',
  'EXPO_PUBLIC_COGNITO_REGION',
] as const;

const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const VALID = {
  apiBase: 'https://abc123.execute-api.ap-northeast-2.amazonaws.com',
  cognitoDomain: 'okboxing-123456789012-dev.auth.ap-northeast-2.amazoncognito.com',
  clientId: '1exampleclientid',
  region: 'ap-northeast-2',
};

describe('auth config — 상수/정규화', () => {
  it('딥링크 스킴과 콜백 URI 는 app.json scheme(okboxing) 과 일치한다', () => {
    expect(APP_SCHEME).toBe('okboxing');
    expect(REDIRECT_URI).toBe('okboxing://auth/callback');
    expect(LOGOUT_URI).toBe('okboxing://');
    expect(OAUTH_SCOPES).toBe('openid profile');
  });

  it('normalizeCognitoDomain 은 프로토콜·경로·대문자를 정리한다', () => {
    expect(normalizeCognitoDomain('https://OKBOXING-dev.auth.ap-northeast-2.amazoncognito.com/oauth2/authorize')).toBe(
      'okboxing-dev.auth.ap-northeast-2.amazoncognito.com',
    );
    expect(normalizeCognitoDomain('  okboxing-dev.auth.ap-northeast-2.amazoncognito.com/  ')).toBe(
      'okboxing-dev.auth.ap-northeast-2.amazoncognito.com',
    );
    expect(normalizeCognitoDomain('')).toBe('');
  });

  it('normalizeApiBase 는 끝 슬래시를 제거한다', () => {
    expect(normalizeApiBase(' https://abc.execute-api.ap-northeast-2.amazonaws.com/// ')).toBe(
      'https://abc.execute-api.ap-northeast-2.amazonaws.com',
    );
  });

  it('resolveCloudConfig 가 입력을 정리해 돌려준다', () => {
    expect(
      resolveCloudConfig({
        apiBase: 'https://abc.execute-api.ap-northeast-2.amazonaws.com/',
        cognitoDomain: 'https://okboxing-dev.auth.ap-northeast-2.amazoncognito.com/',
        clientId: '  client-1  ',
        region: ' ap-northeast-2 ',
      }),
    ).toEqual({
      apiBase: 'https://abc.execute-api.ap-northeast-2.amazonaws.com',
      cognitoDomain: 'okboxing-dev.auth.ap-northeast-2.amazoncognito.com',
      clientId: 'client-1',
      region: 'ap-northeast-2',
    });
  });
});

describe('auth config — 미설정 폴백', () => {
  it('EXPO_PUBLIC_* 가 하나도 없으면 isCloudConfigured() 는 false (로컬 저장 모드)', () => {
    expect(readCloudEnv()).toEqual({ apiBase: '', cognitoDomain: '', clientId: '', region: '' });
    expect(isCloudConfigured()).toBe(false);
    expect(getCloudConfig().apiBase).toBe('');
  });

  it('일부만 채워져도 false 로 남는다', () => {
    process.env.EXPO_PUBLIC_API_BASE = VALID.apiBase;
    process.env.EXPO_PUBLIC_COGNITO_DOMAIN = VALID.cognitoDomain;
    process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID = VALID.clientId;
    // region 빠짐
    expect(isCloudConfigured()).toBe(false);
    expect(isCloudConfigured({ ...VALID, cognitoDomain: '' })).toBe(false);
    expect(isCloudConfigured({ ...VALID, clientId: '' })).toBe(false);
    expect(isCloudConfigured({ ...VALID, apiBase: '' })).toBe(false);
    expect(isCloudConfigured({ ...VALID, region: '' })).toBe(false);
  });

  it('형식이 잘못된 값은 설정 완료로 보지 않는다', () => {
    expect(isCloudConfigured({ ...VALID, apiBase: 'abc.execute-api.amazonaws.com' })).toBe(false);
    expect(isCloudConfigured({ ...VALID, apiBase: 'ftp://example.com' })).toBe(false);
    expect(isCloudConfigured({ ...VALID, cognitoDomain: 'localhost' })).toBe(false);
    expect(isCloudConfigured({ ...VALID, region: 'ap northeast 2' })).toBe(false);
  });

  it('네 값이 모두 유효할 때만 true 와 설정값을 돌려준다', () => {
    process.env.EXPO_PUBLIC_API_BASE = `${VALID.apiBase}/`;
    process.env.EXPO_PUBLIC_COGNITO_DOMAIN = `https://${VALID.cognitoDomain}/`;
    process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID = VALID.clientId;
    process.env.EXPO_PUBLIC_COGNITO_REGION = VALID.region;

    expect(isCloudConfigured()).toBe(true);
    expect(getCloudConfig()).toEqual(VALID);
  });
});
