/**
 * 한국어 복싱 콤보 사전 + 펀치 토큰/내 콤보 생성 순수 로직.
 *
 * - 레벨(입문/중급/고급)별 콤보 12종씩 총 36종
 * - 펀치 번호 배지: 1 쨉 · 2 투 · 3 훅 · 4 어퍼 · SL 슬립 · WV 위빙
 * - 콜아웃 표기: 원 · 투 · 훅! (TTS 도 같은 표기를 읽는다)
 */

import type { CoachId, Combo, Level, PunchTokenId } from './types';
import { getActiveLocale, t, tKey } from '../i18n';

export interface PunchTokenInfo {
  id: PunchTokenId;
  /** 배지 숫자/약어 (1, 2, 3, 4, SL, WV) */
  badge: string;
  /** 동작 이름 (쨉, 투, ...) */
  label: string;
  /** 콤보 콜아웃 표기 (원, 투, ...) */
  callout: string;
  /** 펀치/방어 구분 */
  kind: 'punch' | 'defense';
}

export const PUNCH_TOKENS: Record<PunchTokenId, PunchTokenInfo> = {
  jab: { id: 'jab', badge: '1', label: '쨉', callout: '원', kind: 'punch' },
  straight: { id: 'straight', badge: '2', label: '투', callout: '투', kind: 'punch' },
  hook: { id: 'hook', badge: '3', label: '훅', callout: '훅', kind: 'punch' },
  upper: { id: 'upper', badge: '4', label: '어퍼', callout: '어퍼', kind: 'punch' },
  slip: { id: 'slip', badge: 'SL', label: '슬립', callout: '슬립', kind: 'defense' },
  weave: { id: 'weave', badge: 'WV', label: '위빙', callout: '위빙', kind: 'defense' },
};

export const PUNCH_TOKEN_ORDER: PunchTokenId[] = ['jab', 'straight', 'hook', 'upper', 'slip', 'weave'];

/** 현재 로케일로 번역된 펀치 토큰 정보 (배지·동작 이름·콜아웃 표기) */
export function getPunchTokenInfo(token: PunchTokenId): PunchTokenInfo {
  const base = PUNCH_TOKENS[token];
  return {
    ...base,
    label: tKey(`punch.${token}.label`),
    callout: tKey(`punch.${token}.callout`),
  };
}

export const LEVEL_ORDER: Level[] = ['beginner', 'intermediate', 'advanced'];

export const LEVEL_LABELS: Record<Level, string> = {
  beginner: '입문',
  intermediate: '중급',
  advanced: '고급',
};

/** 현재 로케일의 난이도 라벨 */
export function getLevelLabel(level: Level): string {
  return t(`level.${level}`);
}

export function isLevel(value: unknown): value is Level {
  return value === 'beginner' || value === 'intermediate' || value === 'advanced';
}

export function isPunchTokenId(value: unknown): value is PunchTokenId {
  return typeof value === 'string' && (PUNCH_TOKEN_ORDER as string[]).includes(value);
}

export const MIN_COMBO_TOKENS = 2;
export const MAX_COMBO_TOKENS = 8;
export const MAX_COMBO_NAME_LENGTH = 24;
export const MAX_COMBO_HINT_LENGTH = 60;
export const MAX_CUSTOM_COMBOS = 30;

// ---------------------------------------------------------------------------
// 기본 콤보 사전 (레벨별 12종)
// ---------------------------------------------------------------------------
const BEGINNER_COMBOS: Combo[] = [
  {
    id: 'b-1-2',
    level: 'beginner',
    name: '원 · 투',
    tokens: ['jab', 'straight'],
    hint: '잽으로 거리를 재고, 투로 직선을 꽂아!',
    coachIds: ['sangmyung', 'gwanjang'],
  },
  {
    id: 'b-1-1',
    level: 'beginner',
    name: '더블 잽',
    tokens: ['jab', 'jab'],
    hint: '가볍게 두 번! 두 번째 잽은 살짝 더 길게.',
    coachIds: ['sangmyung', 'jinwoo'],
  },
  {
    id: 'b-1-1-2',
    level: 'beginner',
    name: '더블 잽 · 투',
    tokens: ['jab', 'jab', 'straight'],
    hint: '잽-잽으로 리듬을 만든 뒤 투로 마무리.',
    coachIds: ['sangmyung', 'jinwoo'],
  },
  {
    id: 'b-1-2-1',
    level: 'beginner',
    name: '원 · 투 · 원',
    tokens: ['jab', 'straight', 'jab'],
    hint: '치고 들어가 다시 잽으로 거리를 회수해.',
    coachIds: ['sangmyung'],
  },
  {
    id: 'b-1-3',
    level: 'beginner',
    name: '원 · 훅',
    tokens: ['jab', 'hook'],
    hint: '잽으로 시선을 묶고 옆으로 훅!',
    coachIds: ['gwanjang'],
  },
  {
    id: 'b-2-3',
    level: 'beginner',
    name: '투 · 훅',
    tokens: ['straight', 'hook'],
    hint: '투 뒤 자연스럽게 훅으로 연결해.',
    coachIds: ['gwanjang'],
  },
  {
    id: 'b-1-2-3',
    level: 'beginner',
    name: '원 · 투 · 훅',
    tokens: ['jab', 'straight', 'hook'],
    hint: '기본 1-2에 훅까지. 상체 회전을 살려!',
    coachIds: ['gwanjang', 'sangmyung'],
  },
  {
    id: 'b-slip-2',
    level: 'beginner',
    name: '슬립 · 투',
    tokens: ['slip', 'straight'],
    hint: '머리를 살짝 옆으로 피하고 그 자리에서 투!',
    coachIds: ['wonhyung'],
  },
  {
    id: 'b-weave-3',
    level: 'beginner',
    name: '위빙 · 훅',
    tokens: ['weave', 'hook'],
    hint: 'U자로 숙였다 일어나며 훅을 감아 올려!',
    coachIds: ['wonhyung'],
  },
  {
    id: 'b-1-4',
    level: 'beginner',
    name: '원 · 어퍼',
    tokens: ['jab', 'upper'],
    hint: '잽으로 앞을 막고 아래에서 어퍼를 받쳐!',
    coachIds: ['gwanjang'],
  },
  {
    id: 'b-1-2-slip',
    level: 'beginner',
    name: '원 · 투 · 슬립',
    tokens: ['jab', 'straight', 'slip'],
    hint: '투까지 치고 바로 슬립으로 반격에 대비해.',
    coachIds: ['wonhyung', 'sangmyung'],
  },
  {
    id: 'b-1-1-3',
    level: 'beginner',
    name: '더블 잽 · 훅',
    tokens: ['jab', 'jab', 'hook'],
    hint: '잽 두 번으로 박자를 만든 뒤 훅으로 꺾어!',
    coachIds: ['jinwoo', 'gwanjang'],
  },
];

const INTERMEDIATE_COMBOS: Combo[] = [
  {
    id: 'i-1-2-3-2',
    level: 'intermediate',
    name: '원 · 투 · 훅 · 투',
    tokens: ['jab', 'straight', 'hook', 'straight'],
    hint: '1-2-3 뒤 투로 한 번 더 밀어붙여.',
    coachIds: ['sangmyung', 'gwanjang'],
  },
  {
    id: 'i-1-1-2-3',
    level: 'intermediate',
    name: '더블 잽 · 투 · 훅',
    tokens: ['jab', 'jab', 'straight', 'hook'],
    hint: '더블 잽으로 리듬을 타고 1-2-3을 이어.',
    coachIds: ['sangmyung', 'jinwoo'],
  },
  {
    id: 'i-1-2-slip-2-3',
    level: 'intermediate',
    name: '원 · 투 · 슬립 · 투 · 훅',
    tokens: ['jab', 'straight', 'slip', 'straight', 'hook'],
    hint: '원-투 후 슬립으로 흘리고 카운터 투-훅!',
    coachIds: ['wonhyung'],
  },
  {
    id: 'i-3-2-1',
    level: 'intermediate',
    name: '훅 · 투 · 잽',
    tokens: ['hook', 'straight', 'jab'],
    hint: '훅으로 좁혀 들어가 투-잽으로 거리를 벌려.',
    coachIds: ['wonhyung', 'jinwoo'],
  },
  {
    id: 'i-1-2-weave-3',
    level: 'intermediate',
    name: '원 · 투 · 위빙 · 훅',
    tokens: ['jab', 'straight', 'weave', 'hook'],
    hint: '투 뒤 위빙으로 빠지며 훅 카운터!',
    coachIds: ['wonhyung'],
  },
  {
    id: 'i-1-4-3-2',
    level: 'intermediate',
    name: '원 · 어퍼 · 훅 · 투',
    tokens: ['jab', 'upper', 'hook', 'straight'],
    hint: '잽-어퍼로 틀고 훅-투로 끝까지 몰아쳐!',
    coachIds: ['gwanjang'],
  },
  {
    id: 'i-2-3-2',
    level: 'intermediate',
    name: '투 · 훅 · 투',
    tokens: ['straight', 'hook', 'straight'],
    hint: '직선-옆-직선 삼단 콤보. 허리 회전에 집중!',
    coachIds: ['gwanjang'],
  },
  {
    id: 'i-slip-2-3',
    level: 'intermediate',
    name: '슬립 · 투 · 훅',
    tokens: ['slip', 'straight', 'hook'],
    hint: '슬립으로 들어가 투-훅으로 반격!',
    coachIds: ['wonhyung'],
  },
  {
    id: 'i-1-2-3-4',
    level: 'intermediate',
    name: '원 · 투 · 훅 · 어퍼',
    tokens: ['jab', 'straight', 'hook', 'upper'],
    hint: '기본기 총집합. 마지막 어퍼를 크게!',
    coachIds: ['gwanjang', 'jinwoo'],
  },
  {
    id: 'i-1-1-2-slip-3',
    level: 'intermediate',
    name: '더블 잽 · 투 · 슬립 · 훅',
    tokens: ['jab', 'jab', 'straight', 'slip', 'hook'],
    hint: '치고-치고-피하고-훅. 리듬을 끊지 마.',
    coachIds: ['sangmyung', 'wonhyung'],
  },
  {
    id: 'i-weave-2-3-2',
    level: 'intermediate',
    name: '위빙 · 투 · 훅 · 투',
    tokens: ['weave', 'straight', 'hook', 'straight'],
    hint: '위빙 후 바로 1-2-3 리듬으로 밀어.',
    coachIds: ['wonhyung', 'jinwoo'],
  },
  {
    id: 'i-1-4-1-2',
    level: 'intermediate',
    name: '원 · 어퍼 · 원 · 투',
    tokens: ['jab', 'upper', 'jab', 'straight'],
    hint: '어퍼 뒤 잽으로 끊고 투로 마무리.',
    coachIds: ['gwanjang', 'sangmyung'],
  },
];

const ADVANCED_COMBOS: Combo[] = [
  {
    id: 'a-1-2-3-4-3-2',
    level: 'advanced',
    name: '원 · 투 · 훅 · 어퍼 · 훅 · 투',
    tokens: ['jab', 'straight', 'hook', 'upper', 'hook', 'straight'],
    hint: '6연타 파워 콤보. 호흡을 끊지 말고 폭발적으로!',
    coachIds: ['gwanjang'],
  },
  {
    id: 'a-1-1-2-3-4',
    level: 'advanced',
    name: '더블 잽 · 투 · 훅 · 어퍼',
    tokens: ['jab', 'jab', 'straight', 'hook', 'upper'],
    hint: '더블 잽으로 들어가 1-2-3-4로 마무리.',
    coachIds: ['jinwoo', 'gwanjang'],
  },
  {
    id: 'a-1-2-slip-3-4-2',
    level: 'advanced',
    name: '원 · 투 · 슬립 · 훅 · 어퍼 · 투',
    tokens: ['jab', 'straight', 'slip', 'hook', 'upper', 'straight'],
    hint: '원-투 후 슬립으로 파고들어 훅-어퍼-투!',
    coachIds: ['wonhyung'],
  },
  {
    id: 'a-1-2-weave-1-4-3-2',
    level: 'advanced',
    name: '원 · 투 · 위빙 · 잽 · 어퍼 · 훅 · 투',
    tokens: ['jab', 'straight', 'weave', 'jab', 'upper', 'hook', 'straight'],
    hint: '위빙으로 각을 틀고 7연타로 몰아붙여!',
    coachIds: ['wonhyung', 'gwanjang'],
  },
  {
    id: 'a-3-2-slip-3-4',
    level: 'advanced',
    name: '훅 · 투 · 슬립 · 훅 · 어퍼',
    tokens: ['hook', 'straight', 'slip', 'hook', 'upper'],
    hint: '훅-투 뒤 슬립, 다시 훅-어퍼로 반격!',
    coachIds: ['wonhyung'],
  },
  {
    id: 'a-1-4-3-2-weave-2',
    level: 'advanced',
    name: '잽 · 어퍼 · 훅 · 투 · 위빙 · 투',
    tokens: ['jab', 'upper', 'hook', 'straight', 'weave', 'straight'],
    hint: '어퍼-훅-투 후 위빙으로 빠져 투 카운터.',
    coachIds: ['gwanjang', 'wonhyung'],
  },
  {
    id: 'a-1-2-1-2-3-2-3',
    level: 'advanced',
    name: '원 · 투 · 원 · 투 · 훅 · 투 · 훅',
    tokens: ['jab', 'straight', 'jab', 'straight', 'hook', 'straight', 'hook'],
    hint: '페이스를 끌어올리는 7연타 러시!',
    coachIds: ['jinwoo', 'sangmyung'],
  },
  {
    id: 'a-1-2-3-slip-2-4-3',
    level: 'advanced',
    name: '원 · 투 · 훅 · 슬립 · 투 · 어퍼 · 훅',
    tokens: ['jab', 'straight', 'hook', 'slip', 'straight', 'upper', 'hook'],
    hint: '3까지 치고 슬립으로 빠진 뒤 2-4-3 카운터!',
    coachIds: ['wonhyung', 'gwanjang'],
  },
  {
    id: 'a-weave-3-2-1-4',
    level: 'advanced',
    name: '위빙 · 훅 · 투 · 잽 · 어퍼',
    tokens: ['weave', 'hook', 'straight', 'jab', 'upper'],
    hint: '파고들어 훅-투-잽-어퍼로 각을 뒤집어.',
    coachIds: ['jinwoo', 'wonhyung'],
  },
  {
    id: 'a-1-1-2-3-slip-4-3-2',
    level: 'advanced',
    name: '더블 잽 · 투 · 훅 · 슬립 · 어퍼 · 훅 · 투',
    tokens: ['jab', 'jab', 'straight', 'hook', 'slip', 'upper', 'hook', 'straight'],
    hint: '최대 8연타. 중간 슬립에서 리듬을 바꿔!',
    coachIds: ['gwanjang', 'jinwoo'],
  },
  {
    id: 'a-2-3-4-3-2-1',
    level: 'advanced',
    name: '투 · 훅 · 어퍼 · 훅 · 투 · 잽',
    tokens: ['straight', 'hook', 'upper', 'hook', 'straight', 'jab'],
    hint: '안쪽을 비집는 연속 공격, 마지막 잽으로 거리 확보.',
    coachIds: ['gwanjang', 'sangmyung'],
  },
  {
    id: 'a-1-2-3-2-slip-weave-4-3',
    level: 'advanced',
    name: '원 · 투 · 훅 · 투 · 슬립 · 위빙 · 어퍼 · 훅',
    tokens: ['jab', 'straight', 'hook', 'straight', 'slip', 'weave', 'upper', 'hook'],
    hint: '슬립-위빙으로 흘린 뒤 어퍼-훅! 체력 승부.',
    coachIds: ['jinwoo', 'wonhyung'],
  },
];

export const BASE_COMBOS: Combo[] = [...BEGINNER_COMBOS, ...INTERMEDIATE_COMBOS, ...ADVANCED_COMBOS];

/** 기본 콤보(한국어 원본)를 현재 로케일의 이름·팁으로 바꾼다. 내 콤보는 사용자가 쓴 그대로 둔다. */
function localizeCombo(combo: Combo): Combo {
  if (combo.custom) return combo;
  const name = tKey(`combo.${combo.id}.name`);
  const hint = tKey(`combo.${combo.id}.hint`);
  return { ...combo, name, hint };
}

export function getBaseCombosForLevel(level: Level): Combo[] {
  return BASE_COMBOS.filter((c) => c.level === level).map(localizeCombo);
}

export function getCustomCombosForLevel(customCombos: Combo[], level: Level): Combo[] {
  return customCombos.filter((c) => c.level === level);
}

/** 해당 레벨의 기본 콤보 + 같은 레벨의 내 콤보 (내 콤보가 앞에 온다) */
export function getCombosForLevel(level: Level, customCombos: Combo[] = []): Combo[] {
  return [...getCustomCombosForLevel(customCombos, level), ...getBaseCombosForLevel(level)];
}

export function getComboById(id: string, customCombos: Combo[] = []): Combo | undefined {
  const found = customCombos.find((c) => c.id === id) ?? BASE_COMBOS.find((c) => c.id === id);
  return found ? localizeCombo(found) : undefined;
}

// ---------------------------------------------------------------------------
// 표기 헬퍼
// ---------------------------------------------------------------------------
export function tokensToCallout(tokens: PunchTokenId[]): string {
  return tokens.map((t) => getPunchTokenInfo(t).callout).join(' · ');
}

/** 콤보 콜아웃 배너 문구: '원 · 투 · 훅!' */
export function comboCalloutText(combo: Pick<Combo, 'tokens'>): string {
  return `${tokensToCallout(combo.tokens)}!`;
}

/**
 * TTS 문구: '원투훅!' · '원원투!' · '원투 위빙 훅!' (한국어)
 * 영어(en): 'Jab, cross, hook!' — 쉼표로 또박또박 이어 읽힌다.
 */
export function comboSpeechText(combo: Pick<Combo, 'tokens'>): string {
  const { tokens } = combo;
  if (getActiveLocale() === 'en') {
    const words = tokens.map((tok) => getPunchTokenInfo(tok).callout.toLowerCase());
    if (words.length === 0) return '';
    const joined = words.join(', ');
    return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}!`;
  }
  let out = '';
  tokens.forEach((t, i) => {
    const isDefense = PUNCH_TOKENS[t].kind === 'defense';
    const prevIsDefense = i > 0 && PUNCH_TOKENS[tokens[i - 1]].kind === 'defense';
    if (i > 0 && (isDefense || prevIsDefense)) out += ' ';
    out += getPunchTokenInfo(t).callout;
  });
  return `${out}!`;
}

/** 기본 콤보 이름: '원 · 투 · 훅' */
export function defaultComboName(tokens: PunchTokenId[]): string {
  return tokensToCallout(tokens);
}

/** 펀치 번호 배지 문자열: '1 쨉' */
export function tokenBadgeText(token: PunchTokenId): string {
  const info = getPunchTokenInfo(token);
  return `${info.badge} ${info.label}`;
}

export function comboTokenBadges(tokens: PunchTokenId[]): string[] {
  return tokens.map((t) => tokenBadgeText(t));
}

export function comboBadgeSummary(combo: Pick<Combo, 'tokens'>): string {
  return combo.tokens.map((t) => PUNCH_TOKENS[t].badge).join(' · ');
}

// ---------------------------------------------------------------------------
// 내 콤보 생성·검증
// ---------------------------------------------------------------------------
export interface CustomComboDraft {
  level: Level;
  tokens: PunchTokenId[];
  name?: string;
  hint?: string;
}

export type ValidationResult = { ok: true } | { ok: false; error: string };

export function validateCustomComboDraft(draft: {
  level: unknown;
  tokens: unknown;
  name?: unknown;
  hint?: unknown;
}): ValidationResult {
  if (!isLevel(draft.level)) return { ok: false, error: t('combo.error.level') };
  if (!Array.isArray(draft.tokens)) return { ok: false, error: t('combo.error.tokens') };
  if (draft.tokens.length < MIN_COMBO_TOKENS) {
    return { ok: false, error: t('combo.error.minTokens', { min: MIN_COMBO_TOKENS }) };
  }
  if (draft.tokens.length > MAX_COMBO_TOKENS) {
    return { ok: false, error: t('combo.error.maxTokens', { max: MAX_COMBO_TOKENS }) };
  }
  if (draft.tokens.some((t) => !isPunchTokenId(t))) {
    return { ok: false, error: t('combo.error.unknownToken') };
  }
  if (draft.name !== undefined && typeof draft.name !== 'string') {
    return { ok: false, error: t('combo.error.name') };
  }
  if (draft.hint !== undefined && typeof draft.hint !== 'string') {
    return { ok: false, error: t('combo.error.hint') };
  }
  return { ok: true };
}

export function makeCustomComboId(nowMs: number = Date.now(), rand: number = Math.random()): string {
  const r = Math.floor(Math.abs(rand) * 36 ** 4).toString(36).padStart(4, '0').slice(0, 4);
  return `custom-${nowMs.toString(36)}-${r}`;
}

export const DEFAULT_CUSTOM_COMBO_HINT = '내가 만든 콤보 — 리듬을 타고 이어 쳐 보자!';

export interface BuildCustomComboOptions {
  id?: string;
  nowMs?: number;
  rand?: number;
}

/** 검증된 초안으로 저장용 내 콤보를 만든다. 초안이 잘못되면 예외를 던진다. */
export function buildCustomCombo(draft: CustomComboDraft, opts: BuildCustomComboOptions = {}): Combo {
  const check = validateCustomComboDraft(draft);
  if (!check.ok) throw new Error(check.error);

  const tokens = [...draft.tokens];
  const rawName = (draft.name ?? '').trim().slice(0, MAX_COMBO_NAME_LENGTH);
  const rawHint = (draft.hint ?? '').trim().slice(0, MAX_COMBO_HINT_LENGTH);
  return {
    id: opts.id ?? makeCustomComboId(opts.nowMs ?? Date.now(), opts.rand ?? Math.random()),
    level: draft.level,
    name: rawName || defaultComboName(tokens),
    tokens,
    hint: rawHint || t('combo.customHint'),
    custom: true,
  };
}

/** 저장소에서 읽은 내 콤보를 방어적으로 정리한다. 형식이 깨졌으면 null. */
export function sanitizeCustomCombo(raw: unknown): Combo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.length === 0) return null;
  if (!isLevel(obj.level)) return null;
  if (!Array.isArray(obj.tokens) || obj.tokens.length < MIN_COMBO_TOKENS || obj.tokens.length > MAX_COMBO_TOKENS) {
    return null;
  }
  if (obj.tokens.some((t) => !isPunchTokenId(t))) return null;
  const tokens = obj.tokens as PunchTokenId[];
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, MAX_COMBO_NAME_LENGTH) : defaultComboName(tokens);
  const hint = typeof obj.hint === 'string' && obj.hint.trim() ? obj.hint.trim().slice(0, MAX_COMBO_HINT_LENGTH) : DEFAULT_CUSTOM_COMBO_HINT;
  return {
    id: obj.id,
    level: obj.level,
    name,
    tokens,
    hint,
    custom: true,
  };
}

/** 코치가 추천하는 콤보인지 (내 콤보는 항상 포함) */
export function isCoachRecommended(combo: Combo, coachId: CoachId): boolean {
  if (combo.custom) return true;
  return Array.isArray(combo.coachIds) && combo.coachIds.includes(coachId);
}
