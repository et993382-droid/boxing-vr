/**
 * 초경량 GA4 Measurement Protocol 분석 모듈.
 *
 * - 네이티브 SDK 없이 표준 fetch + AsyncStorage 만으로 GA4 Measurement Protocol 에
 *   이벤트를 보낸다. (앱 용량·빌드 설정 변경 없음)
 * - 환경변수 `EXPO_PUBLIC_GA4_MEASUREMENT_ID`, `EXPO_PUBLIC_GA4_API_SECRET` 이 둘 다
 *   있을 때만 동작하며, 하나라도 없으면 조용히 no-op 한다(에러·네트워크 요청 없음).
 * - 모든 함수는 fire-and-forget — 분석 전송 실패가 앱 UX 를 절대 막지 않는다.
 * - 익명 client_id(UUID v4)는 AsyncStorage 에 한 번만 저장해 재사용한다.
 * - GA4 보고서 집계에 필요한 engagement_time_msec(기본 100)과 session_id 를 함께 넣는다.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CoachId, Level } from '../core/types';

export const GA4_COLLECT_URL = 'https://www.google-analytics.com/mp/collect';
export const GA4_CLIENT_ID_KEY = '@okboxing-trainer/ga4-client-id:v1';
/** GA4 이벤트가 보고서에 잡히려면 필요 — 명시하지 않으면 100ms 로 채운다 */
export const GA4_DEFAULT_ENGAGEMENT_TIME_MSEC = 100;
/** GA4 세션 타임아웃(30분). 이보다 오래 비면 새 session_id 로 롤링한다 */
export const GA4_SESSION_TIMEOUT_MS = 30 * 60 * 1000;

export type Ga4ParamValue = string | number | boolean;
export type Ga4Params = Record<string, Ga4ParamValue | undefined>;

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface Ga4Config {
  measurementId: string;
  apiSecret: string;
}

export interface WorkoutStartParams {
  level: Level;
  coachId: CoachId;
  roundSec: number;
  totalRounds: number;
}

export interface WorkoutCompleteParams {
  level: Level;
  coachId: CoachId;
  totalRounds: number;
  durationSec: number;
  punchCount: number;
}

function readEnvValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * GA4 설정을 환경변수에서 읽는다. 둘 중 하나라도 비어 있으면 null(비활성).
 *
 * Expo 는 `EXPO_PUBLIC_*` 환경변수를 번들 시점에 정적 치환하므로 반드시
 * `process.env.EXPO_PUBLIC_...` 형태의 직접 접근으로 읽어야 한다(구조분해 금지).
 */
export function getGa4Config(): Ga4Config | null {
  const measurementId = readEnvValue(process.env.EXPO_PUBLIC_GA4_MEASUREMENT_ID);
  const apiSecret = readEnvValue(process.env.EXPO_PUBLIC_GA4_API_SECRET);
  if (!measurementId || !apiSecret) return null;
  return { measurementId, apiSecret };
}

/** 환경변수가 설정되어 분석이 켜진 상태인지 여부 */
export function isGa4Enabled(): boolean {
  return getGa4Config() !== null;
}

/** Hermes·웹 모두에서 동작하도록 crypto.randomUUID 에 의존하지 않고 UUID v4 를 만든다 */
function createUuid(): string {
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } })
    .crypto;
  let bytes: number[];
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const arr = new Uint8Array(16);
    cryptoObj.getRandomValues(arr);
    bytes = Array.from(arr);
  } else {
    bytes = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---- client_id (익명 UUID, AsyncStorage 영속) -------------------------------
let cachedClientId: string | null = null;
let pendingClientId: Promise<string> | null = null;

async function loadOrCreateClientId(): Promise<string> {
  try {
    const stored = await AsyncStorage.getItem(GA4_CLIENT_ID_KEY);
    if (stored && UUID_V4_RE.test(stored)) {
      cachedClientId = stored;
      return stored;
    }
  } catch {
    // 저장소 읽기 실패 → 새 id 생성으로 넘어간다
  }
  const created = createUuid();
  cachedClientId = created;
  try {
    await AsyncStorage.setItem(GA4_CLIENT_ID_KEY, created);
  } catch {
    // 저장에 실패해도 이번 실행 동안은 메모리 id 로 계속 보낸다
  }
  return created;
}

/** AsyncStorage 에 저장된 익명 UUID client_id 를 가져오고, 없으면 만들어 저장한다. */
export async function getOrCreateClientId(): Promise<string> {
  if (cachedClientId) return cachedClientId;
  if (!pendingClientId) {
    pendingClientId = loadOrCreateClientId().finally(() => {
      pendingClientId = null;
    });
  }
  return pendingClientId;
}

// ---- session_id (GA4 세션: 마지막 이벤트 후 30분) ---------------------------
let currentSessionId: number | null = null;
let lastEventAt = 0;

function getSessionId(now: number): number {
  if (currentSessionId === null || now - lastEventAt > GA4_SESSION_TIMEOUT_MS) {
    currentSessionId = Math.floor(now / 1000);
  }
  lastEventAt = now;
  return currentSessionId;
}

// ---- 이벤트 전송 -------------------------------------------------------------
function sanitizeParams(params: Ga4Params | undefined): Record<string, Ga4ParamValue> {
  const out: Record<string, Ga4ParamValue> = {};
  if (!params) return out;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    out[key] = value;
  }
  return out;
}

function buildCollectUrl(config: Ga4Config): string {
  return `${GA4_COLLECT_URL}?measurement_id=${encodeURIComponent(config.measurementId)}&api_secret=${encodeURIComponent(config.apiSecret)}`;
}

/**
 * GA4 Measurement Protocol 로 단일 이벤트를 보낸다.
 *
 * - 환경변수 미설정 시 아무것도 하지 않는다(no-op).
 * - 실패(네트워크 오류·저장소 오류 등)는 모두 삼킨다 — 반환 Promise 는 절대 reject 되지 않는다.
 */
export async function trackEvent(name: string, params: Ga4Params = {}): Promise<void> {
  const config = getGa4Config();
  if (!config) return;
  const eventName = typeof name === 'string' ? name.trim() : '';
  if (!eventName) return;

  try {
    const now = Date.now();
    const clientId = await getOrCreateClientId();
    const cleaned = sanitizeParams(params);
    const merged: Record<string, Ga4ParamValue> = {
      ...cleaned,
      engagement_time_msec: cleaned.engagement_time_msec ?? GA4_DEFAULT_ENGAGEMENT_TIME_MSEC,
      session_id: cleaned.session_id ?? getSessionId(now),
    };
    const body = JSON.stringify({
      client_id: clientId,
      events: [{ name: eventName, params: merged }],
    });
    await fetch(buildCollectUrl(config), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
  } catch {
    // fire-and-forget — 분석 전송 실패는 조용히 무시한다
  }
}

// ---- 편의 함수 ---------------------------------------------------------------
/** 탭/화면 진입. GA4 앱 스트림의 화면 보고용 파라미터를 함께 보낸다. */
export function trackScreenView(screenName: string): Promise<void> {
  return trackEvent('screen_view', {
    screen_name: screenName,
    firebase_screen: screenName,
    firebase_screen_class: screenName,
  });
}

/** 훈련(라운드) 시작 — 세션의 첫 라운드가 시작될 때 한 번 보낸다. */
export function trackWorkoutStart({ level, coachId, roundSec, totalRounds }: WorkoutStartParams): Promise<void> {
  return trackEvent('workout_start', {
    level,
    coach_id: coachId,
    round_sec: roundSec,
    total_rounds: totalRounds,
  });
}

/** 훈련 완료(또는 기록이 저장된 종료) */
export function trackWorkoutComplete({
  level,
  coachId,
  totalRounds,
  durationSec,
  punchCount,
}: WorkoutCompleteParams): Promise<void> {
  return trackEvent('workout_complete', {
    level,
    coach_id: coachId,
    total_rounds: totalRounds,
    duration_sec: durationSec,
    punch_count: punchCount,
  });
}

/** 코치 선택 */
export function trackCoachSelect(coachId: CoachId): Promise<void> {
  return trackEvent('coach_select', { coach_id: coachId });
}

/** 내 콤보 추가 — 콤보 이름(라벨) 길이만 익명 지표로 보낸다 */
export function trackComboCustomAdd(labelLength: number): Promise<void> {
  return trackEvent('combo_custom_add', { label_length: labelLength });
}

/** 로그인 성공 (추후 로그인 화면 연동용 — 현재 앱에는 로그인 UI 없음) */
export function trackLoginSuccess(provider: string): Promise<void> {
  return trackEvent('login_success', { provider });
}
