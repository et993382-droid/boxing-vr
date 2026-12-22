import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * AsyncStorage 는 vi.hoisted 로 가짜 저장소를 만들어 대체한다.
 * (실제 저장소는 네이티브 모듈이라 vitest node 환경에서는 동작하지 않음)
 */
const { storageMock } = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    storageMock: {
      store,
      getItem: vi.fn(async (key: string) => store.get(key) ?? null),
      setItem: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      removeItem: vi.fn(async (key: string) => {
        store.delete(key);
      }),
    },
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({ default: storageMock }));

type Ga4Module = typeof import('../src/analytics/ga4');

const CLIENT_ID_KEY = '@okboxing-trainer/ga4-client-id:v1';
const COLLECT_URL = 'https://www.google-analytics.com/mp/collect';
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const fetchMock = vi.fn();

/** 모듈 상태(clientId·sessionId 캐시)를 초기화하기 위해 매번 새로 import 한다 */
async function freshGa4(): Promise<Ga4Module> {
  vi.resetModules();
  return import('../src/analytics/ga4');
}

function enableGa4(measurementId = 'G-TEST123456', apiSecret = 'secret_abc') {
  process.env.EXPO_PUBLIC_GA4_MEASUREMENT_ID = measurementId;
  process.env.EXPO_PUBLIC_GA4_API_SECRET = apiSecret;
}

function disableGa4() {
  delete process.env.EXPO_PUBLIC_GA4_MEASUREMENT_ID;
  delete process.env.EXPO_PUBLIC_GA4_API_SECRET;
}

interface SentBody {
  client_id: string;
  events: Array<{ name: string; params: Record<string, unknown> }>;
}

function sentCall(index: number): { url: string; init: RequestInit; body: SentBody } {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  return { url, init, body: JSON.parse(String(init.body)) as SentBody };
}

beforeEach(() => {
  storageMock.store.clear();
  storageMock.getItem.mockClear();
  storageMock.setItem.mockClear();
  storageMock.removeItem.mockClear();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 204 } as Response);
  vi.stubGlobal('fetch', fetchMock);
  disableGa4();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  disableGa4();
});

describe('ga4 — 미설정 시 no-op', () => {
  it('환경변수가 없으면 어떤 함수도 fetch·AsyncStorage 를 건드리지 않고 에러 없이 끝난다', async () => {
    const ga4 = await freshGa4();
    expect(ga4.isGa4Enabled()).toBe(false);
    expect(ga4.getGa4Config()).toBeNull();

    await expect(ga4.trackEvent('workout_start', { level: 'beginner' })).resolves.toBeUndefined();
    await expect(ga4.trackScreenView('home')).resolves.toBeUndefined();
    await expect(
      ga4.trackWorkoutStart({ level: 'beginner', coachId: 'gwanjang', roundSec: 180, totalRounds: 3 }),
    ).resolves.toBeUndefined();
    await expect(
      ga4.trackWorkoutComplete({
        level: 'beginner',
        coachId: 'gwanjang',
        totalRounds: 3,
        durationSec: 600,
        punchCount: 50,
      }),
    ).resolves.toBeUndefined();
    await expect(ga4.trackCoachSelect('sangmyung')).resolves.toBeUndefined();
    await expect(ga4.trackComboCustomAdd(6)).resolves.toBeUndefined();
    await expect(ga4.trackLoginSuccess('google')).resolves.toBeUndefined();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(storageMock.getItem).not.toHaveBeenCalled();
    expect(storageMock.setItem).not.toHaveBeenCalled();
  });

  it('둘 중 하나만 설정되어 있으면 여전히 no-op 이다', async () => {
    process.env.EXPO_PUBLIC_GA4_MEASUREMENT_ID = 'G-TEST123456';
    // secret 없음
    let ga4 = await freshGa4();
    expect(ga4.isGa4Enabled()).toBe(false);
    await ga4.trackEvent('screen_view', { screen_name: 'home' });
    expect(fetchMock).not.toHaveBeenCalled();

    disableGa4();
    process.env.EXPO_PUBLIC_GA4_API_SECRET = 'secret_abc';
    // measurement id 없음
    ga4 = await freshGa4();
    expect(ga4.isGa4Enabled()).toBe(false);
    await ga4.trackEvent('screen_view', { screen_name: 'home' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('공백만 있는 값도 미설정으로 본다', async () => {
    enableGa4('   ', 'secret_abc');
    const ga4 = await freshGa4();
    expect(ga4.isGa4Enabled()).toBe(false);
    await ga4.trackEvent('screen_view', { screen_name: 'home' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('ga4 — client_id 영속·재사용', () => {
  it('익명 UUID v4 를 만들어 AsyncStorage 에 저장하고 이후 이벤트에서 재사용한다', async () => {
    enableGa4();
    const ga4 = await freshGa4();

    await ga4.trackEvent('screen_view', { screen_name: 'home' });
    await ga4.trackEvent('coach_select', { coach_id: 'wonhyung' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = sentCall(0).body.client_id;
    const second = sentCall(1).body.client_id;

    expect(first).toMatch(UUID_V4_RE);
    expect(second).toBe(first);

    // 저장소 읽기 1회 + 쓰기 1회 (캐시 덕분에 두 번째 이벤트는 건드리지 않음)
    expect(storageMock.getItem).toHaveBeenCalledTimes(1);
    expect(storageMock.getItem).toHaveBeenCalledWith(CLIENT_ID_KEY);
    expect(storageMock.setItem).toHaveBeenCalledTimes(1);
    expect(storageMock.store.get(CLIENT_ID_KEY)).toBe(first);
  });

  it('저장된 client_id 가 있으면 새로 만들지 않고 그대로 쓴다 (앱 재시작 시나리오)', async () => {
    const existing = '11111111-2222-4333-8444-555555555555';
    storageMock.store.set(CLIENT_ID_KEY, existing);
    enableGa4();

    const ga4 = await freshGa4();
    await ga4.trackEvent('screen_view', { screen_name: 'home' });

    expect(sentCall(0).body.client_id).toBe(existing);
    expect(storageMock.setItem).not.toHaveBeenCalled();
  });

  it('저장된 값이 UUID 형식이 아니면 새 UUID 로 교체한다', async () => {
    storageMock.store.set(CLIENT_ID_KEY, 'not-a-uuid');
    enableGa4();
    const ga4 = await freshGa4();

    await ga4.trackEvent('screen_view', { screen_name: 'home' });

    const id = sentCall(0).body.client_id;
    expect(id).toMatch(UUID_V4_RE);
    expect(storageMock.store.get(CLIENT_ID_KEY)).toBe(id);
  });

  it('동시에 여러 이벤트를 보내도 client_id 생성은 한 번만 한다', async () => {
    enableGa4();
    const ga4 = await freshGa4();

    await Promise.all([
      ga4.trackEvent('screen_view', { screen_name: 'home' }),
      ga4.trackEvent('coach_select', { coach_id: 'gwanjang' }),
      ga4.trackEvent('combo_custom_add', { label_length: 5 }),
    ]);

    expect(storageMock.getItem).toHaveBeenCalledTimes(1);
    expect(storageMock.setItem).toHaveBeenCalledTimes(1);
    const ids = [0, 1, 2].map((i) => sentCall(i).body.client_id);
    expect(new Set(ids).size).toBe(1);

    const byName = new Map(fetchMock.mock.calls.map((_, i) => [sentCall(i).body.events[0].name, sentCall(i).body.client_id]));
    expect(byName.size).toBe(3);
  });

  it('AsyncStorage 가 실패해도 이벤트는 메모리 client_id 로 보내고 예외를 던지지 않는다', async () => {
    storageMock.getItem.mockRejectedValueOnce(new Error('storage read fail'));
    storageMock.setItem.mockRejectedValueOnce(new Error('storage write fail'));
    enableGa4();
    const ga4 = await freshGa4();

    await expect(ga4.trackEvent('screen_view', { screen_name: 'timer' })).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentCall(0).body.client_id).toMatch(UUID_V4_RE);
  });
});

describe('ga4 — URL·payload 전송 형식', () => {
  it('Measurement Protocol 엔드포인트로 client_id·events[0].name·params·engagement_time_msec·session_id 를 POST 한다', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    const beforeSec = Math.floor(Date.now() / 1000);

    await ga4.trackEvent('coach_select', { coach_id: 'sangmyung' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init, body } = sentCall(0);

    expect(url).toBe(`${COLLECT_URL}?measurement_id=G-TEST123456&api_secret=secret_abc`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });

    expect(Object.keys(body).sort()).toEqual(['client_id', 'events']);
    expect(body.client_id).toMatch(UUID_V4_RE);
    expect(body.events).toHaveLength(1);
    expect(body.events[0].name).toBe('coach_select');

    const params = body.events[0].params;
    expect(params.coach_id).toBe('sangmyung');
    expect(params.engagement_time_msec).toBe(100);
    expect(typeof params.session_id).toBe('number');
    expect(params.session_id as number).toBeGreaterThanOrEqual(beforeSec);
    expect(params.session_id as number).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });

  it('measurement_id·api_secret 은 URL 인코딩된다', async () => {
    enableGa4('G-TEST 123', 'sec/ret+=');
    const ga4 = await freshGa4();
    await ga4.trackEvent('screen_view', { screen_name: 'home' });

    expect(sentCall(0).url).toBe(
      `${COLLECT_URL}?measurement_id=${encodeURIComponent('G-TEST 123')}&api_secret=${encodeURIComponent('sec/ret+=')}`,
    );
  });

  it('engagement_time_msec 를 명시하면 기본값 100 대신 그 값을 쓴다', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    await ga4.trackEvent('workout_complete', { engagement_time_msec: 2500 });

    expect(sentCall(0).body.events[0].params.engagement_time_msec).toBe(2500);
  });

  it('빈 이벤트 이름은 보내지 않고, undefined·NaN 파라미터는 걸러낸다', async () => {
    enableGa4();
    const ga4 = await freshGa4();

    await ga4.trackEvent('   ', { a: 1 });
    expect(fetchMock).not.toHaveBeenCalled();

    await ga4.trackEvent('workout_start', { level: 'beginner', coach_id: undefined, extra: Number.NaN });
    const params = sentCall(0).body.events[0].params;
    expect(params.level).toBe('beginner');
    expect('coach_id' in params).toBe(false);
    expect('extra' in params).toBe(false);
  });

  it('같은 세션 안에서는 session_id 가 유지되고, 30분 이상 비면 새 세션 id 로 롤링한다', async () => {
    vi.useFakeTimers();
    const start = new Date('2026-12-23T09:00:00.000Z');
    vi.setSystemTime(start);
    enableGa4();
    const ga4 = await freshGa4();

    await ga4.trackEvent('screen_view', { screen_name: 'home' });
    const firstSession = sentCall(0).body.events[0].params.session_id;
    expect(firstSession).toBe(Math.floor(start.getTime() / 1000));

    // 10분 뒤 — 같은 세션
    vi.setSystemTime(new Date(start.getTime() + 10 * 60 * 1000));
    await ga4.trackEvent('coach_select', { coach_id: 'jinwoo' });
    expect(sentCall(1).body.events[0].params.session_id).toBe(firstSession);

    // 마지막 이벤트(10분 시점)로부터 31분 뒤 — 새 세션
    const later = new Date(start.getTime() + (10 + 31) * 60 * 1000);
    vi.setSystemTime(later);
    await ga4.trackEvent('coach_select', { coach_id: 'jinwoo' });
    const thirdSession = sentCall(2).body.events[0].params.session_id;
    expect(thirdSession).toBe(Math.floor(later.getTime() / 1000));
    expect(thirdSession).not.toBe(firstSession);
  });
});

describe('ga4 — 실패해도 앱에 영향을 주지 않는다', () => {
  it('fetch 가 reject 해도 예외를 전파하지 않는다', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    fetchMock.mockRejectedValueOnce(new Error('network down'));

    await expect(
      ga4.trackWorkoutStart({ level: 'intermediate', coachId: 'gwanjang', roundSec: 180, totalRounds: 6 }),
    ).resolves.toBeUndefined();

    // 다음 이벤트는 정상 동작해야 한다
    await ga4.trackCoachSelect('gwanjang');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fetch 가 동기적으로 던져도 예외를 전파하지 않는다', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    fetchMock.mockImplementationOnce(() => {
      throw new Error('sync boom');
    });

    await expect(ga4.trackEvent('screen_view', { screen_name: 'history' })).resolves.toBeUndefined();
  });

  it('HTTP 4xx/5xx 응답이어도 조용히 지나간다 (응답 본문을 읽지 않는다)', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    const badResponse = { ok: false, status: 400, json: vi.fn(), text: vi.fn() };
    fetchMock.mockResolvedValueOnce(badResponse as unknown as Response);

    await expect(ga4.trackScreenView('home')).resolves.toBeUndefined();
    expect(badResponse.json).not.toHaveBeenCalled();
    expect(badResponse.text).not.toHaveBeenCalled();
  });
});

describe('ga4 — 편의 함수 이벤트 이름·파라미터', () => {
  it('trackScreenView → screen_view (screen_name·firebase_screen·firebase_screen_class)', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    await ga4.trackScreenView('timer');

    const ev = sentCall(0).body.events[0];
    expect(ev.name).toBe('screen_view');
    expect(ev.params).toMatchObject({
      screen_name: 'timer',
      firebase_screen: 'timer',
      firebase_screen_class: 'timer',
      engagement_time_msec: 100,
    });
    expect(typeof ev.params.session_id).toBe('number');
  });

  it('trackWorkoutStart → workout_start (level·coach_id·round_sec·total_rounds)', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    await ga4.trackWorkoutStart({ level: 'advanced', coachId: 'sangmyung', roundSec: 180, totalRounds: 9 });

    const ev = sentCall(0).body.events[0];
    expect(ev.name).toBe('workout_start');
    expect(ev.params).toMatchObject({
      level: 'advanced',
      coach_id: 'sangmyung',
      round_sec: 180,
      total_rounds: 9,
      engagement_time_msec: 100,
    });
    expect(typeof ev.params.session_id).toBe('number');
  });

  it('trackWorkoutComplete → workout_complete (level·coach_id·total_rounds·duration_sec·punch_count)', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    await ga4.trackWorkoutComplete({
      level: 'beginner',
      coachId: 'wonhyung',
      totalRounds: 3,
      durationSec: 615,
      punchCount: 142,
    });

    const ev = sentCall(0).body.events[0];
    expect(ev.name).toBe('workout_complete');
    expect(ev.params).toMatchObject({
      level: 'beginner',
      coach_id: 'wonhyung',
      total_rounds: 3,
      duration_sec: 615,
      punch_count: 142,
      engagement_time_msec: 100,
    });
    expect(typeof ev.params.session_id).toBe('number');
  });

  it('trackCoachSelect → coach_select (coach_id)', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    await ga4.trackCoachSelect('jinwoo');

    const ev = sentCall(0).body.events[0];
    expect(ev.name).toBe('coach_select');
    expect(ev.params).toMatchObject({ coach_id: 'jinwoo', engagement_time_msec: 100 });
  });

  it('trackComboCustomAdd → combo_custom_add (label_length)', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    await ga4.trackComboCustomAdd(7);

    const ev = sentCall(0).body.events[0];
    expect(ev.name).toBe('combo_custom_add');
    expect(ev.params).toMatchObject({ label_length: 7, engagement_time_msec: 100 });
  });

  it('trackLoginSuccess → login_success (provider) — 추후 로그인 화면 연동용', async () => {
    enableGa4();
    const ga4 = await freshGa4();
    await ga4.trackLoginSuccess('google');

    const ev = sentCall(0).body.events[0];
    expect(ev.name).toBe('login_success');
    expect(ev.params).toMatchObject({ provider: 'google', engagement_time_msec: 100 });
  });

  it('편의 함수 모두 같은 세션 session_id 와 같은 client_id 를 공유한다', async () => {
    enableGa4();
    const ga4 = await freshGa4();

    await ga4.trackScreenView('home');
    await ga4.trackCoachSelect('gwanjang');
    await ga4.trackWorkoutStart({ level: 'beginner', coachId: 'gwanjang', roundSec: 180, totalRounds: 3 });
    await ga4.trackWorkoutComplete({
      level: 'beginner',
      coachId: 'gwanjang',
      totalRounds: 3,
      durationSec: 600,
      punchCount: 100,
    });
    await ga4.trackComboCustomAdd(4);
    await ga4.trackLoginSuccess('kakao');

    expect(fetchMock).toHaveBeenCalledTimes(6);
    const calls = fetchMock.mock.calls.map((_, i) => sentCall(i));
    expect(calls.map((c) => c.body.events[0].name)).toEqual([
      'screen_view',
      'coach_select',
      'workout_start',
      'workout_complete',
      'combo_custom_add',
      'login_success',
    ]);
    expect(new Set(calls.map((c) => c.body.client_id)).size).toBe(1);
    expect(new Set(calls.map((c) => c.body.events[0].params.session_id)).size).toBe(1);
    for (const c of calls) {
      expect(c.url).toBe(`${COLLECT_URL}?measurement_id=G-TEST123456&api_secret=secret_abc`);
    }
  });
});
