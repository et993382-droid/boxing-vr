import { describe, expect, it } from 'vitest';
import { SyncApiError, createSyncApi, type FetchLike } from '../src/sync/syncApi';

function makeFetch(
  responder: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }> | ReturnType<FetchLike>,
) {
  const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = [];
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

describe('syncApi — 요청 형식', () => {
  it('getSync 는 /sync?since= 를 쓰고 Authorization: Bearer 토큰을 붙인다', async () => {
    const { fetchImpl, calls } = makeFetch(async () => jsonRes(200, { serverTime: 100, profile: null, sessions: [], customCombos: [] }));
    const api = createSyncApi({ apiBase: 'https://api.example.com///', fetchImpl });

    const res = await api.getSync('access-token-1', 12345);
    expect(res.serverTime).toBe(100);
    expect(calls[0].url).toBe('https://api.example.com/sync?since=12345');
    expect(calls[0].init?.method).toBe('GET');
    expect(calls[0].init?.headers).toEqual({ Authorization: 'Bearer access-token-1' });
    expect(calls[0].init?.body).toBeUndefined();

    await api.getSync('t');
    expect(calls[1].url).toBe('https://api.example.com/sync?since=0');
  });

  it('postSync 는 POST + JSON 본문 + Content-Type 을 보낸다', async () => {
    const { fetchImpl, calls } = makeFetch(async () => jsonRes(200, { serverTime: 200, profile: null, sessions: [], customCombos: [] }));
    const api = createSyncApi({ apiBase: 'https://api.example.com', fetchImpl });
    const payload = {
      profile: { nickname: '은선', preferredCoachId: null, preferredLevel: null, updatedAt: 10 },
      sessions: [],
      customCombos: [],
      since: 5,
    };

    await api.postSync('tok', payload);
    expect(calls[0].url).toBe('https://api.example.com/sync');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toEqual({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' });
    expect(JSON.parse(calls[0].init?.body ?? '')).toEqual(payload);
  });

  it('getMe / putMe 는 /me 를 쓰고 putMe 는 편집 필드만 보낸다', async () => {
    const { fetchImpl, calls } = makeFetch(async () => jsonRes(200, { applied: true, profile: {} }));
    const api = createSyncApi({ apiBase: 'https://api.example.com', fetchImpl });

    await api.getMe('tok');
    expect(calls[0].url).toBe('https://api.example.com/me');
    expect(calls[0].init?.method).toBe('GET');

    await api.putMe('tok', { nickname: '은선', preferredCoachId: 'sangmyung', updatedAt: 100 });
    expect(calls[1].url).toBe('https://api.example.com/me');
    expect(calls[1].init?.method).toBe('PUT');
    const body = JSON.parse(calls[1].init?.body ?? '');
    expect(body).toEqual({ nickname: '은선', preferredCoachId: 'sangmyung', updatedAt: 100 });
    expect('entitlement' in body).toBe(false);
    expect('gymCode' in body).toBe(false);
  });
});

describe('syncApi — 오류 처리', () => {
  it('401 은 UNAUTHORIZED SyncApiError 로 변환한다', async () => {
    const { fetchImpl } = makeFetch(async () => jsonRes(401, { error: 'UNAUTHORIZED', message: '로그인이 필요합니다.' }));
    const api = createSyncApi({ apiBase: 'https://api.example.com', fetchImpl });
    await expect(api.getSync('bad')).rejects.toMatchObject({
      name: 'SyncApiError',
      status: 401,
      code: 'UNAUTHORIZED',
    });
    await expect(api.getSync('bad')).rejects.toBeInstanceOf(SyncApiError);
  });

  it('400 검증 오류는 서버 error 코드를 보존한다', async () => {
    const { fetchImpl } = makeFetch(async () => jsonRes(400, { error: 'INVALID_RECORD', details: ['sessions[0]: level'] }));
    const api = createSyncApi({ apiBase: 'https://api.example.com', fetchImpl });
    try {
      await api.postSync('tok', { sessions: [], customCombos: [] });
      throw new Error('should fail');
    } catch (err) {
      expect(err).toBeInstanceOf(SyncApiError);
      expect((err as SyncApiError).status).toBe(400);
      expect((err as SyncApiError).code).toBe('INVALID_RECORD');
    }
  });

  it('네트워크 오류는 status 0 · NETWORK_ERROR 로 오프라인 안내를 돌려준다', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('offline');
    };
    const api = createSyncApi({ apiBase: 'https://api.example.com', fetchImpl });
    await expect(api.getSync('tok')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
    try {
      await api.getSync('tok');
    } catch (err) {
      expect((err as SyncApiError).message).toContain('오프라인');
    }
  });

  it('응답 본문이 JSON 이 아니어도 상태 코드로 오류를 만든다', async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json');
      },
    });
    const api = createSyncApi({ apiBase: 'https://api.example.com', fetchImpl });
    await expect(api.getSync('tok')).rejects.toMatchObject({ status: 500, code: null });
  });
});
