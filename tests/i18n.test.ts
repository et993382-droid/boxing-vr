import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EN,
  KO,
  getActiveLocale,
  getDictionaryKeyParity,
  getMissingTranslationValues,
  getDeviceLocale,
  getLanguageOverride,
  hasTranslationKey,
  normalizeLanguageOverride,
  resetDeviceLocaleCache,
  resolveLocaleFromTag,
  setLanguageOverride,
  subscribeLocale,
  t,
  tKey,
  translate,
  type TranslationKey,
} from '../src/i18n';
import { COACH_IDS, getCoach, getCoaches } from '../src/core/coaches';
import {
  BASE_COMBOS,
  comboCalloutText,
  comboSpeechText,
  getComboById,
  getCombosForLevel,
  getLevelLabel,
  getPunchTokenInfo,
  LEVEL_LABELS,
  PUNCH_TOKEN_ORDER,
  validateCustomComboDraft,
} from '../src/core/combos';
import { DRILL_CUE_KEYS, DRILL_CUE_TEXT, DRILLS, getDrill, getDrillCueText } from '../src/core/drills';
import {
  MEMORY_CUE_KEYS,
  MEMORY_CUE_TEXT,
  MEMORY_DRILLS,
  MEMORY_SIGNAL_ACTION_TEXT,
  generateDailyMemoryDrill,
  getDailyMemoryDifficultySpec,
  getMemoryDrill,
  getMemoryRoundKindLabel,
  memorySequenceText,
} from '../src/core/memoryDrills';
import { QUICK_ROUTINES, getQuickRoutines, routineDurationLabel } from '../src/core/routines';
import { phaseLabel } from '../src/core/timerMachine';
import { formatDuration, formatSessionDate, greetingForHour } from '../src/core/metrics';
import { getLast7Days, getWeekDays, toDateKey } from '../src/core/streak';
import {
  getFreeShadowBadgeText,
  getFreeShadowPhaseCues,
  getFreeShadowRoutineName,
  isFreeShadowRoutineName,
} from '../src/core/freeShadow';
import {
  LOGIN_PROMPT_COPY,
  PRO_GATE_COPY,
  RECEIPT_VERIFY_COPY,
  getEntitlementTierLabel,
  getProLifetimePriceLine,
  purchaseErrorMessage,
  receiptErrorMessage,
} from '../src/core/entitlement';
import { getComboVoiceDurationMs, getCoachVoiceName } from '../src/audio/voiceDurations';
import { COACH_COMBO_VOICE_DURATION_MS_EN, COACH_VOICE_NAMES_EN } from '../src/audio/voiceDurationsEn';

afterEach(() => {
  setLanguageOverride('ko');
});

describe('i18n — 사전 무결성 (ko / en)', () => {
  it('ko 와 en 의 키 집합이 정확히 같고 빠진 키·빈 값이 없다', () => {
    const koKeys = Object.keys(KO).sort();
    const enKeys = Object.keys(EN).sort();
    expect(enKeys).toEqual(koKeys);
    expect(getDictionaryKeyParity()).toEqual({ missingInEn: [], extraInEn: [] });
    expect(getMissingTranslationValues('ko')).toEqual([]);
    expect(getMissingTranslationValues('en')).toEqual([]);
  });

  it('한국어 키가 전부 비어 있지 않은 문자열이고, 영어 값에는 의도된 language.ko 외 한글이 없다', () => {
    for (const key of Object.keys(KO) as TranslationKey[]) {
      expect(typeof KO[key], key).toBe('string');
      expect(KO[key].trim().length, key).toBeGreaterThan(0);
      expect(typeof EN[key], key).toBe('string');
      expect(EN[key].trim().length, key).toBeGreaterThan(0);
      if (key !== 'language.ko') {
        expect(/[가-힣]/.test(EN[key]), `en value has Hangul: ${key}`).toBe(false);
      }
    }
  });

  it('모든 키의 {placeholder} 집합이 ko 와 en 에서 동일하다', () => {
    const placeholders = (s: string) => new Set(Array.from(s.matchAll(/\{(\w+)\}/g), (m) => m[1]));
    for (const key of Object.keys(KO) as TranslationKey[]) {
      expect([...placeholders(EN[key])].sort(), `placeholder mismatch: ${key}`).toEqual(
        [...placeholders(KO[key])].sort(),
      );
    }
  });

  it('브랜드명이 로케일에 따라 원투레이너 / OneTwoTrainer 로 갈린다', () => {
    expect(translate('ko', 'brand.name')).toBe('원투레이너');
    expect(translate('en', 'brand.name')).toBe('OneTwoTrainer');
    expect(translate('ko', 'brand.pro')).toBe('원투레이너 Pro');
    expect(translate('en', 'brand.pro')).toBe('OneTwoTrainer Pro');
  });

  it('코치 4인의 영어 이름은 중립 가상 인물이고 한국어 원본과 다르다', () => {
    expect(translate('en', 'coach.gwanjang.name')).toBe('Coach Doyeon Kwon');
    expect(translate('en', 'coach.sangmyung.name')).toBe('Coach Yuchan Nam');
    expect(translate('en', 'coach.wonhyung.name')).toBe('Coach Taeo Cha');
    expect(translate('en', 'coach.jinwoo.name')).toBe('Coach Jaeha Ryu');
    for (const key of ['coach.gwanjang.name', 'coach.sangmyung.name', 'coach.wonhyung.name', 'coach.jinwoo.name'] as TranslationKey[]) {
      expect(EN[key]).not.toBe(KO[key]);
      expect(EN[key]).not.toMatch(/OK|복싱/i);
    }
    for (const value of Object.values(EN)) {
      expect(value).not.toContain('OK복싱');
    }
  });

  it('translate 는 {param} 보간과 로케일 폴백을 처리한다', () => {
    expect(translate('ko', 'common.seconds', { sec: 30 })).toBe('30초');
    expect(translate('en', 'common.seconds', { sec: 30 })).toBe('30s');
    expect(translate('en', 'combo.error.maxTokens', { max: 8 })).toBe('You can add up to 8 punches.');
    expect(translate('ko', 'combo.error.maxTokens', { max: 8 })).toBe('펀치는 최대 8개까지 넣을 수 있어요.');
    expect(tKey('no.such.key')).toBe('no.such.key');
    expect(hasTranslationKey('brand.name')).toBe(true);
    expect(hasTranslationKey('nope')).toBe(false);
  });
});

describe('i18n — 로케일 감지·오버라이드', () => {
  it('resolveLocaleFromTag: ko* → ko, 그 외 모든 언어 → en', () => {
    expect(resolveLocaleFromTag('ko-KR')).toBe('ko');
    expect(resolveLocaleFromTag('ko')).toBe('ko');
    expect(resolveLocaleFromTag('ko_KR')).toBe('ko');
    expect(resolveLocaleFromTag('KO-kr')).toBe('ko');
    expect(resolveLocaleFromTag('en-US')).toBe('en');
    expect(resolveLocaleFromTag('ja-JP')).toBe('en');
    expect(resolveLocaleFromTag('de')).toBe('en');
    expect(resolveLocaleFromTag('')).toBe('en');
    expect(resolveLocaleFromTag(null)).toBe('en');
    expect(resolveLocaleFromTag(undefined)).toBe('en');
  });

  it('getDeviceLocale 은 Node/Vitest 에서도 절대 던지지 않고 ko|en 중 하나를 돌려준다', () => {
    resetDeviceLocaleCache();
    expect(() => getDeviceLocale()).not.toThrow();
    expect(['ko', 'en']).toContain(getDeviceLocale());
    resetDeviceLocaleCache();
  });

  it('normalizeLanguageOverride 는 auto/ko/en 외 값을 auto 로 정규화한다', () => {
    expect(normalizeLanguageOverride('ko')).toBe('ko');
    expect(normalizeLanguageOverride('en')).toBe('en');
    expect(normalizeLanguageOverride('auto')).toBe('auto');
    expect(normalizeLanguageOverride(null)).toBe('auto');
    expect(normalizeLanguageOverride('fr')).toBe('auto');
  });

  it('setLanguageOverride + subscribeLocale + getActiveLocale 가 동기화된다', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLocale(listener);
    setLanguageOverride('en');
    expect(getLanguageOverride()).toBe('en');
    expect(getActiveLocale()).toBe('en');
    expect(listener).toHaveBeenCalledTimes(1);
    // 같은 값으로 다시 바꾸면 알리지 않는다
    setLanguageOverride('en');
    expect(listener).toHaveBeenCalledTimes(1);
    setLanguageOverride('ko');
    expect(getActiveLocale()).toBe('ko');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    setLanguageOverride('en');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('t() 는 활성 로케일을 따른다', () => {
    setLanguageOverride('ko');
    expect(t('tab.home')).toBe('홈');
    setLanguageOverride('en');
    expect(t('tab.home')).toBe('Home');
    expect(t('tab.timer')).toBe('Timer');
    expect(t('tab.coach')).toBe('Coaches');
    expect(t('tab.history')).toBe('History');
    // 명시적 로케일 인자가 활성 로케일보다 우선
    expect(t('tab.home', undefined, 'ko')).toBe('홈');
  });
});

describe('i18n — 동적 키(템플릿 키)가 ko·en 양쪽에서 실제 문구로 해석된다', () => {
  it('코치·콤보·드릴·암기·루틴·토큰·난이도·권한·게이트 동적 키가 빠짐없이 존재한다', () => {
    const dynamicKeys = new Set<string>();
    for (const coach of COACH_IDS) {
      for (const field of ['name', 'role', 'style', 'tagline', 'description']) dynamicKeys.add(`coach.${coach}.${field}`);
      for (let i = 0; i < 3; i += 1) dynamicKeys.add(`coach.${coach}.roundCallout.${i}`);
      for (let i = 0; i < 2; i += 1) dynamicKeys.add(`coach.${coach}.restTip.${i}`);
    }
    for (const combo of BASE_COMBOS) {
      dynamicKeys.add(`combo.${combo.id}.name`);
      dynamicKeys.add(`combo.${combo.id}.hint`);
    }
    for (const drill of DRILLS) {
      for (const field of ['name', 'subtitle', 'compositionBadge']) dynamicKeys.add(`drill.${drill.id}.${field}`);
      drill.roundTitles.forEach((_, i) => dynamicKeys.add(`drill.${drill.id}.roundTitle.${i}`));
    }
    for (const cue of DRILL_CUE_KEYS) dynamicKeys.add(`drillCue.${cue}`);
    for (const d of ['slip', 'duck', 'roll'] as const) dynamicKeys.add(`drill.defense.${d}`);
    for (const m of MEMORY_DRILLS) {
      for (const field of ['name', 'subtitle']) dynamicKeys.add(`memory.drill.${m.id}.${field}`);
      for (const step of m.sequence) dynamicKeys.add(`memory.step.${STEP_KEY[step.label]}.label`);
      for (const step of m.sequence) dynamicKeys.add(`memory.step.${STEP_KEY[step.label]}.tip`);
    }
    for (let i = 0; i < 3; i += 1) dynamicKeys.add(`memory.roundTitle.${i}`);
    for (const diff of ['easy', 'normal', 'hard'] as const) {
      dynamicKeys.add(`memory.difficulty.${diff}.label`);
      dynamicKeys.add(`memory.difficulty.${diff}.chipLabel`);
    }
    for (const cue of MEMORY_CUE_KEYS) dynamicKeys.add(`memory.cue.${cue}`);
    for (const kind of ['guide', 'signal'] as const) dynamicKeys.add(`memory.roundKind.${kind}`);
    for (const r of QUICK_ROUTINES) {
      dynamicKeys.add(`routine.${r.id}.name`);
      dynamicKeys.add(`routine.${r.id}.subtitle`);
      dynamicKeys.add(`routine.${r.id}.tag`);
    }
    for (const token of PUNCH_TOKEN_ORDER) {
      dynamicKeys.add(`punch.${token}.label`);
      dynamicKeys.add(`punch.${token}.callout`);
    }
    for (const lv of ['beginner', 'intermediate', 'advanced'] as const) {
      dynamicKeys.add(`level.${lv}`);
      dynamicKeys.add(`tempo.${lv}`);
    }
    for (const phase of ['idle', 'ready', 'round', 'rest', 'finished', 'paused']) dynamicKeys.add(`phase.${phase}`);
    for (let w = 0; w < 7; w += 1) dynamicKeys.add(`weekday.${w}`);
    for (let m = 1; m <= 12; m += 1) dynamicKeys.add(`month.${m}`);
    for (const tier of ['free', 'member_receipt', 'pro_lifetime'] as const) dynamicKeys.add(`entitlement.tier.${tier}`);
    for (const mode of ['login', 'pro', 'receipt']) dynamicKeys.add(`gate.sheetTitle.${mode}`);
    for (const mode of ['auto', 'ko', 'en']) dynamicKeys.add(`language.${mode}`);
    for (const code of ['guide', 'signal'] as const) dynamicKeys.add(`memoryUi.roundBase.${code === 'guide' ? 0 : 1}`);

    for (const key of dynamicKeys) {
      expect(hasTranslationKey(key), `missing key: ${key}`).toBe(true);
      expect(tKey(key), `unresolved key: ${key}`).not.toBe(key);
      expect(translate('en', key as TranslationKey) === key, `en unresolved: ${key}`).toBe(false);
    }
    // receiptError / purchaseError 코드 키
    for (const code of ['duplicate', 'notReady', 'mismatch', 'generic']) {
      expect(hasTranslationKey(`gate.receiptError.${code}`), `gate.receiptError.${code}`).toBe(true);
    }
  });
});

const STEP_KEY: Record<string, string> = {
  잽: 'jab',
  투: 'straight',
  훅: 'hook',
  '바디 훅': 'body_hook',
  원투: 'one_two',
  슬립: 'slip',
  덕킹: 'duck',
  롤링: 'roll',
  위빙: 'weave',
  스텝백: 'step_back',
  가드: 'guard',
};

describe('i18n — 코어 데이터·문구가 로케일에 따라 전환된다', () => {
  it('한국어(기본)에서는 기존 문구 그대로다', () => {
    expect(getCoach('gwanjang').name).toBe('권도건 관장님');
    expect(getPunchTokenInfo('jab')).toMatchObject({ label: '쨉', callout: '원' });
    expect(LEVEL_LABELS.beginner).toBe('입문');
    expect(getLevelLabel('beginner')).toBe('입문');
    expect(getComboById('b-1-2')?.name).toBe('원 · 투');
    expect(getDrill('jab_step')?.name).toBe('잽·스텝 기본기');
    expect(getDrillCueText('slip')).toBe('슬립!');
    expect(getMemoryRoundKindLabel('signal')).toBe('신호만');
    expect(phaseLabel('round')).toBe('라운드');
    expect(greetingForHour(9)).toBe('좋은 아침이에요');
    expect(formatDuration(60)).toBe('1분');
    expect(getFreeShadowRoutineName()).toBe('자율 쉐도우');
    expect(getProLifetimePriceLine()).toBe('1회 결제 · 평생 소장');
    expect(PRO_GATE_COPY.title).toBe('원투레이너 Pro');
  });

  it('영어(en)에서는 코치·콤보·드릴·암기 드릴·루틴·타이머·권한 문구가 모두 영어로 바뀐다', () => {
    setLanguageOverride('en');

    // 코치
    expect(getCoaches().map((c) => c.name)).toEqual([
      'Coach Doyeon Kwon',
      'Coach Yuchan Nam',
      'Coach Taeo Cha',
      'Coach Jaeha Ryu',
    ]);
    expect(getCoach('wonhyung').tagline).toBe('Tired? Do it anyway.');
    expect(getCoach('gwanjang').roundCallouts).toHaveLength(3);
    expect(getCoach('gwanjang').restTips).toHaveLength(2);

    // 콤보·펀치
    expect(getPunchTokenInfo('jab')).toMatchObject({ label: 'Jab', callout: 'Jab' });
    expect(getPunchTokenInfo('straight')).toMatchObject({ label: 'Cross', callout: 'Cross' });
    expect(getLevelLabel('advanced')).toBe('Advanced');
    expect(LEVEL_LABELS.advanced).toBe('고급'); // 한국어 원본 상수는 그대로
    expect(getComboById('b-1-2')?.name).toBe('Jab · Cross');
    expect(getCombosForLevel('beginner').every((c) => /[가-힣]/.test(c.name) === false)).toBe(true);
    expect(comboCalloutText({ tokens: ['jab', 'straight', 'hook'] })).toBe('Jab · Cross · Hook!');
    expect(comboSpeechText({ tokens: ['jab', 'straight', 'hook'] })).toBe('Jab, cross, hook!');
    expect(validateCustomComboDraft({ level: 'beginner', tokens: ['jab'] })).toEqual({
      ok: false,
      error: 'Add at least 2 punches.',
    });

    // 가이드 드릴
    expect(DRILLS.length).toBe(4); // 원본 데이터는 한국어 유지
    expect(getDrill('jab_step')?.name).toBe('Jab & Step Basics');
    expect(getDrill('finish_burst')?.roundTitles[0]).toBe('20s burst / 10s recover × 6');
    expect(getDrillCueText('slip')).toBe('Slip!');
    expect(DRILL_CUE_TEXT.slip).toBe('슬립!');
    expect(getDrill('jab_step')?.difficultyLabel).toBe('Beginner');

    // 암기 드릴
    expect(getMemoryDrill('memory_basic')?.name).toBe('Basic One-Two & Evasion Memory');
    expect(getMemoryDrill('memory_basic')?.sequence.map((s) => s.label)).toEqual([
      'Jab',
      'Cross',
      'Slip',
      'Cross',
      'Hook',
      'Guard',
    ]);
    expect(getMemoryRoundKindLabel('guide')).toBe('Guide');
    expect(MEMORY_CUE_TEXT.straight).toBe('투!');
    expect(MEMORY_SIGNAL_ACTION_TEXT).toBe('외운 시퀀스 실행!');
    const daily = generateDailyMemoryDrill('2026-12-31', 'normal', 0);
    expect(daily.chipLabel).toBe('Intermediate · 7 moves');
    expect(daily.drill.name).toBe("Today's Memory Drill");
    expect(memorySequenceText(daily.sequence)).not.toMatch(/[가-힣]/);
    expect(getDailyMemoryDifficultySpec('easy').chipLabel).toBe('Beginner · 6 moves');

    // 루틴·타이머·지표
    expect(getQuickRoutines().map((r) => r.name)).toEqual([
      'Beginner Shadow',
      'Standard Boxing',
      'HIIT Storm',
      'Sparring Prep',
    ]);
    expect(routineDurationLabel(getQuickRoutines()[1].config)).toBe('3m × 3R');
    expect(phaseLabel('round')).toBe('Round');
    expect(phaseLabel('rest')).toBe('Rest');
    expect(phaseLabel('round', true)).toBe('Paused');
    expect(formatDuration(5040)).toBe('1h 24m');
    expect(formatSessionDate(new Date(2026, 11, 22, 7, 5).toISOString())).toBe('Dec 22 (Tue) 07:05');
    expect(greetingForHour(9)).toBe('Good morning');

    // 날짜 라벨 (요일·월)
    const days = getWeekDays([], '2026-12-31');
    expect(days.map((d) => d.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(getLast7Days([], '2026-12-31').at(-1)?.label).toBe('Thu');
    void toDateKey;

    // 자율 쉐도우
    expect(getFreeShadowRoutineName()).toBe('Free Shadow');
    expect(getFreeShadowBadgeText()).toBe('Free Shadow · No coach');
    expect(getFreeShadowPhaseCues().finished).toBe('Workout complete! Great work today.');
    expect(isFreeShadowRoutineName('Free Shadow')).toBe(true);
    expect(isFreeShadowRoutineName('자율 쉐도우')).toBe(true);

    // 권한·오류 문구
    expect(getProLifetimePriceLine()).toBe('One-time purchase · yours forever');
    expect(getEntitlementTierLabel('pro_lifetime')).toBe('Lifetime access');
    expect(PRO_GATE_COPY.title).toBe('OneTwoTrainer Pro');
    expect(PRO_GATE_COPY.benefits).toHaveLength(3);
    expect(PRO_GATE_COPY.benefits[0]).toContain('memory drills');
    expect(LOGIN_PROMPT_COPY.title).toBe('Sign in and keep your records going');
    expect(RECEIPT_VERIFY_COPY.title).toBe('Partner gym receipt verification');
    expect(receiptErrorMessage('DUPLICATE_RECEIPT')).toBe('This receipt was already used. The same receipt can only be verified once.');
    expect(receiptErrorMessage('SOMETHING_ELSE')).toBe('We could not verify the receipt. Please try again in a moment.');
    expect(purchaseErrorMessage('PURCHASE_CANCELED')).toBe('Purchase canceled. Please try again.');
    expect(purchaseErrorMessage('NOPE')).toBe('We could not confirm the purchase. Please try again in a moment.');

    // 보이스 이름·길이(영어 팩)
    expect(getCoachVoiceName('gwanjang')).toBe(COACH_VOICE_NAMES_EN.gwanjang);
    expect(getComboVoiceDurationMs('b-1-2', 'gwanjang')).toBe(COACH_COMBO_VOICE_DURATION_MS_EN.gwanjang['b-1-2']);
    expect(getComboVoiceDurationMs('b-1-2', 'gwanjang')).not.toBe(470);
  });
});
