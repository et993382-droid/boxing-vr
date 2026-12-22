import { describe, expect, it } from 'vitest';
import {
  BASE_COMBOS,
  DEFAULT_CUSTOM_COMBO_HINT,
  LEVEL_LABELS,
  LEVEL_ORDER,
  MAX_COMBO_TOKENS,
  MIN_COMBO_TOKENS,
  PUNCH_TOKENS,
  PUNCH_TOKEN_ORDER,
  buildCustomCombo,
  comboBadgeSummary,
  comboCalloutText,
  comboSpeechText,
  comboTokenBadges,
  defaultComboName,
  getBaseCombosForLevel,
  getComboById,
  getCombosForLevel,
  getCustomCombosForLevel,
  isCoachRecommended,
  isLevel,
  isPunchTokenId,
  makeCustomComboId,
  sanitizeCustomCombo,
  tokenBadgeText,
  tokensToCallout,
  validateCustomComboDraft,
} from '../src/core/combos';
import { COACH_IDS } from '../src/core/coaches';
import type { Combo, PunchTokenId } from '../src/core/types';

const CUSTOM: Combo = {
  id: 'custom-1',
  level: 'beginner',
  name: '원 · 위빙 · 훅',
  tokens: ['jab', 'weave', 'hook'],
  hint: '내가 만든 콤보',
  custom: true,
};

describe('combos — 펀치 토큰 사전', () => {
  it('배지/라벨/콜아웃 표기가 명세와 일치한다', () => {
    expect(PUNCH_TOKENS.jab).toMatchObject({ badge: '1', label: '쨉', callout: '원', kind: 'punch' });
    expect(PUNCH_TOKENS.straight).toMatchObject({ badge: '2', label: '스트레이트', callout: '투', kind: 'punch' });
    expect(PUNCH_TOKENS.hook).toMatchObject({ badge: '3', label: '훅', callout: '훅', kind: 'punch' });
    expect(PUNCH_TOKENS.upper).toMatchObject({ badge: '4', label: '어퍼', callout: '어퍼', kind: 'punch' });
    expect(PUNCH_TOKENS.slip).toMatchObject({ badge: 'SL', label: '슬립', callout: '슬립', kind: 'defense' });
    expect(PUNCH_TOKENS.weave).toMatchObject({ badge: 'WV', label: '위빙', callout: '위빙', kind: 'defense' });
    expect(PUNCH_TOKEN_ORDER).toEqual(['jab', 'straight', 'hook', 'upper', 'slip', 'weave']);
    expect(tokenBadgeText('straight')).toBe('2 스트레이트');
    expect(tokenBadgeText('slip')).toBe('SL 슬립');
    expect(comboTokenBadges(['jab', 'straight', 'hook'])).toEqual(['1 쨉', '2 스트레이트', '3 훅']);
    expect(comboBadgeSummary({ tokens: ['jab', 'straight', 'hook'] })).toBe('1 · 2 · 3');
  });

  it('isPunchTokenId / isLevel 이 올바르게 판별한다', () => {
    expect(isPunchTokenId('jab')).toBe(true);
    expect(isPunchTokenId('kick')).toBe(false);
    expect(isLevel('beginner')).toBe(true);
    expect(isLevel('expert')).toBe(false);
    expect(LEVEL_LABELS).toEqual({ beginner: '입문', intermediate: '중급', advanced: '고급' });
    expect(LEVEL_ORDER).toEqual(['beginner', 'intermediate', 'advanced']);
  });
});

describe('combos — 기본 콤보 사전 36종', () => {
  it('레벨별 12종씩 총 36종이 있고 id 가 모두 고유하다', () => {
    expect(BASE_COMBOS).toHaveLength(36);
    for (const level of LEVEL_ORDER) {
      expect(getBaseCombosForLevel(level)).toHaveLength(12);
    }
    const ids = new Set(BASE_COMBOS.map((c) => c.id));
    expect(ids.size).toBe(36);
  });

  it('모든 기본 콤보가 유효한 펀치 토큰(2~8개), 이름, 힌트, 추천 코치를 가진다', () => {
    for (const combo of BASE_COMBOS) {
      expect(combo.custom).toBeUndefined();
      expect(combo.tokens.length).toBeGreaterThanOrEqual(MIN_COMBO_TOKENS);
      expect(combo.tokens.length).toBeLessThanOrEqual(MAX_COMBO_TOKENS);
      for (const t of combo.tokens) expect(PUNCH_TOKEN_ORDER).toContain(t);
      expect(combo.name.trim().length).toBeGreaterThan(0);
      expect(combo.hint.trim().length).toBeGreaterThan(0);
      expect(Array.isArray(combo.coachIds)).toBe(true);
      expect((combo.coachIds ?? []).length).toBeGreaterThan(0);
      for (const cid of combo.coachIds ?? []) expect(COACH_IDS).toContain(cid);
    }
  });

  it('각 코치는 레벨마다 추천 콤보를 최소 1개 이상 가진다', () => {
    for (const level of LEVEL_ORDER) {
      const list = getBaseCombosForLevel(level);
      for (const cid of COACH_IDS) {
        expect(list.some((c) => c.coachIds?.includes(cid))).toBe(true);
      }
    }
  });

  it('콤보 이름은 한국어 복싱 용어로 자연스럽게 지어져 있고, 콜아웃 문구는 토큰에서 계산된다', () => {
    expect(getComboById('b-1-2-3')?.name).toBe('원 · 투 · 훅');
    expect(getComboById('b-1-1')?.name).toBe('더블 잽');
    expect(getComboById('i-1-4-3-2')?.name).toBe('원 · 어퍼 · 훅 · 투');
    for (const combo of BASE_COMBOS) {
      expect(comboCalloutText(combo)).toBe(`${tokensToCallout(combo.tokens)}!`);
      expect(combo.name.length).toBeGreaterThan(0);
    }
  });

  it('콜아웃/TTS/기본 이름 표기가 맞다', () => {
    const combo = getComboById('b-1-2-3')!;
    expect(comboCalloutText(combo)).toBe('원 · 투 · 훅!');
    expect(comboSpeechText(combo)).toBe('원투훅!');
    expect(defaultComboName(['straight', 'hook'])).toBe('투 · 훅');
    expect(comboCalloutText({ tokens: ['slip', 'weave', 'upper'] })).toBe('슬립 · 위빙 · 어퍼!');
  });

  it('TTS 문구는 쉼표 없이 붙여 읽고, 방어 토큰 옆에서만 공백 1칸을 둔다', () => {
    // 펀치 토큰끼리는 공백 없이 붙인다
    expect(comboSpeechText({ tokens: ['jab', 'jab', 'straight'] })).toBe('원원투!');
    expect(comboSpeechText({ tokens: ['jab', 'straight'] })).toBe('원투!');
    expect(comboSpeechText({ tokens: ['jab', 'straight', 'hook'] })).toBe('원투훅!');
    expect(comboSpeechText({ tokens: ['jab', 'straight', 'upper'] })).toBe('원투어퍼!');
    expect(comboSpeechText({ tokens: ['hook', 'upper'] })).toBe('훅어퍼!');
    // 방어 토큰(슬립·위빙) 앞뒤로는 공백 1칸
    expect(comboSpeechText({ tokens: ['slip', 'straight'] })).toBe('슬립 투!');
    expect(comboSpeechText({ tokens: ['weave', 'hook'] })).toBe('위빙 훅!');
    expect(comboSpeechText({ tokens: ['jab', 'straight', 'slip'] })).toBe('원투 슬립!');
    expect(comboSpeechText({ tokens: ['jab', 'straight', 'weave', 'hook'] })).toBe('원투 위빙 훅!');
    expect(comboSpeechText({ tokens: ['jab', 'straight', 'slip', 'straight', 'hook'] })).toBe('원투 슬립 투훅!');
    expect(comboSpeechText({ tokens: ['jab', 'straight', 'hook', 'slip', 'straight', 'upper', 'hook'] })).toBe(
      '원투훅 슬립 투어퍼훅!',
    );
    // 방어 토큰이 연달아 오면 각각 공백으로 구분하되 공백이 겹치지 않는다
    expect(comboSpeechText({ tokens: ['slip', 'weave'] })).toBe('슬립 위빙!');
    expect(comboSpeechText({ tokens: ['jab', 'slip', 'weave', 'upper', 'hook'] })).toBe('원 슬립 위빙 어퍼훅!');
    // 기본 콤보 36종 전체에 쉼표가 없고, 공백은 방어 토큰 옆에서만 나타난다
    for (const c of BASE_COMBOS) {
      const text = comboSpeechText(c);
      expect(text).not.toContain(',');
      expect(text.endsWith('!')).toBe(true);
      expect(text).not.toMatch(/\s{2,}/);
      expect(text).not.toBe('!');
      const hasDefense = c.tokens.some((t) => PUNCH_TOKENS[t].kind === 'defense');
      if (!hasDefense) expect(text).not.toContain(' ');
    }
  });

  it('레벨별 풀에 내 콤보가 앞에 붙고 다른 레벨 콤보는 제외된다', () => {
    const intermediateCustom: Combo = { ...CUSTOM, id: 'custom-2', level: 'intermediate' };
    const beginnerPool = getCombosForLevel('beginner', [CUSTOM, intermediateCustom]);
    expect(beginnerPool[0].id).toBe('custom-1');
    expect(beginnerPool).toHaveLength(13);
    expect(beginnerPool.some((c) => c.id === 'custom-2')).toBe(false);

    expect(getCustomCombosForLevel([CUSTOM, intermediateCustom], 'intermediate').map((c) => c.id)).toEqual(['custom-2']);
    expect(getCombosForLevel('advanced', [CUSTOM])).toHaveLength(12);
  });

  it('getComboById 는 기본/내 콤보를 모두 찾는다', () => {
    expect(getComboById('a-1-2-3-4-3-2')?.level).toBe('advanced');
    expect(getComboById('custom-1', [CUSTOM])?.name).toBe('원 · 위빙 · 훅');
    expect(getComboById('없는-id')).toBeUndefined();
  });

  it('isCoachRecommended: 기본 콤보는 추천 코치에 포함, 내 콤보는 항상 true', () => {
    expect(isCoachRecommended(getComboById('b-slip-2')!, 'wonhyung')).toBe(true);
    expect(isCoachRecommended(getComboById('b-slip-2')!, 'gwanjang')).toBe(false);
    expect(isCoachRecommended(CUSTOM, 'jinwoo')).toBe(true);
  });
});

describe('combos — 내 콤보 검증/생성/정리', () => {
  it('validateCustomComboDraft 가 정상 초안을 통과시킨다', () => {
    expect(validateCustomComboDraft({ level: 'beginner', tokens: ['jab', 'straight'] })).toEqual({ ok: true });
    expect(
      validateCustomComboDraft({ level: 'advanced', tokens: ['jab', 'slip', 'hook', 'weave'], name: '이름', hint: '팁' }),
    ).toEqual({ ok: true });
  });

  it('잘못된 초안을 이유와 함께 거부한다', () => {
    expect(validateCustomComboDraft({ level: 'no', tokens: ['jab', 'straight'] })).toMatchObject({ ok: false });
    expect(validateCustomComboDraft({ level: 'beginner', tokens: 'jab' })).toMatchObject({ ok: false });
    expect(validateCustomComboDraft({ level: 'beginner', tokens: ['jab'] })).toEqual({
      ok: false,
      error: '펀치를 최소 2개 이상 넣어 주세요.',
    });
    expect(
      validateCustomComboDraft({
        level: 'beginner',
        tokens: Array<PunchTokenId>(MAX_COMBO_TOKENS + 1).fill('jab'),
      }),
    ).toMatchObject({ ok: false });
    expect(validateCustomComboDraft({ level: 'beginner', tokens: ['jab', 'kick'] })).toMatchObject({ ok: false });
    expect(validateCustomComboDraft({ level: 'beginner', tokens: ['jab', 'straight'], name: 5 })).toMatchObject({ ok: false });
    expect(validateCustomComboDraft({ level: 'beginner', tokens: ['jab', 'straight'], hint: {} })).toMatchObject({ ok: false });
  });

  it('buildCustomCombo 는 이름이 비면 펀치 순서로 자동 이름을 만들고 custom=true 를 붙인다', () => {
    const combo = buildCustomCombo(
      { level: 'intermediate', tokens: ['jab', 'weave', 'upper'], name: '   ', hint: '' },
      { id: 'custom-test', nowMs: 1000, rand: 0.5 },
    );
    expect(combo).toEqual({
      id: 'custom-test',
      level: 'intermediate',
      name: '원 · 위빙 · 어퍼',
      tokens: ['jab', 'weave', 'upper'],
      hint: DEFAULT_CUSTOM_COMBO_HINT,
      custom: true,
    });
  });

  it('buildCustomCombo 는 이름/힌트 공백 제거·길이 제한을 적용한다', () => {
    const longName = '가'.repeat(40);
    const longHint = '나'.repeat(100);
    const combo = buildCustomCombo(
      { level: 'advanced', tokens: ['jab', 'straight'], name: `  ${longName}  `, hint: longHint },
      { id: 'c1' },
    );
    expect(combo.name).toHaveLength(24);
    expect(combo.hint).toHaveLength(60);
  });

  it('buildCustomCombo 는 잘못된 초안이면 예외를 던진다', () => {
    expect(() => buildCustomCombo({ level: 'beginner', tokens: ['jab'] })).toThrow();
    expect(() => buildCustomCombo({ level: 'beginner', tokens: ['jab', 'unknown' as PunchTokenId] })).toThrow();
  });

  it('id 를 지정하지 않으면 custom- 접두사의 id 를 만든다', () => {
    const combo = buildCustomCombo({ level: 'beginner', tokens: ['jab', 'straight'] }, { nowMs: 1700000000000, rand: 0.25 });
    expect(combo.id.startsWith('custom-')).toBe(true);
    expect(combo.id).toBe(makeCustomComboId(1700000000000, 0.25));
  });

  it('sanitizeCustomCombo 는 저장된 내 콤보를 방어적으로 정리한다', () => {
    expect(sanitizeCustomCombo({ id: 'x', level: 'beginner', tokens: ['jab', 'hook'], name: '원 훅', hint: '힌트' })).toEqual({
      id: 'x',
      level: 'beginner',
      tokens: ['jab', 'hook'],
      name: '원 훅',
      hint: '힌트',
      custom: true,
    });
    expect(sanitizeCustomCombo({ id: 'x', level: 'beginner', tokens: ['jab', 'hook'] })?.name).toBe('원 · 훅');
    expect(sanitizeCustomCombo({ id: 'x', level: 'beginner', tokens: ['jab'] })).toBeNull();
    expect(sanitizeCustomCombo({ id: 'x', level: 'beginner', tokens: ['jab', 'nope'] })).toBeNull();
    expect(sanitizeCustomCombo({ id: '', level: 'beginner', tokens: ['jab', 'hook'] })).toBeNull();
    expect(sanitizeCustomCombo({ id: 'x', level: 'x', tokens: ['jab', 'hook'] })).toBeNull();
    expect(sanitizeCustomCombo(null)).toBeNull();
    expect(sanitizeCustomCombo('str')).toBeNull();
  });
});
