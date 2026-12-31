import { describe, expect, it } from 'vitest';
import {
  ENTITLEMENT_TIERS,
  ENTITLEMENT_TIER_LABELS,
  FREE_TRIAL_DRILL_ID,
  FREE_TRIAL_ROUNDS,
  FREE_TRIAL_ROUTINE_ID,
  LOGIN_PROMPT_COPY,
  MAX_RECEIPT_BASE64_CHARS,
  PRO_DRILL_IDS,
  PRO_GATE_COPY,
  PRO_LIFETIME_PRICE_KRW,
  PRO_LIFETIME_PRICE_LABEL,
  RECEIPT_VERIFY_COPY,
  SESSION_SAVE_BANNER_COPY,
  applyTrialConfig,
  checkReceiptBase64Size,
  createDefaultEntitlementStatus,
  describePurchaseAttempt,
  formatKrw,
  hasProAccess,
  isProDrillId,
  normalizeEntitlementStatus,
  receiptErrorMessage,
  resolveDrillAccess,
  resolveFreeShadowAccess,
  resolveProMenuAccess,
  resolveRoutineAccess,
  type EntitlementContext,
} from '../src/core/entitlement';
import { createStorePurchaseAdapter, isStoreBillingEnabled } from '../src/entitlement/purchaseAdapter';
import { QUICK_ROUTINES } from '../src/core/routines';
import { DRILLS } from '../src/core/drills';
import { MEMORY_DRILLS } from '../src/core/memoryDrills';

const LOCAL_MODE: EntitlementContext = { cloudConfigured: false, signedIn: false, tier: 'free' };
const TRIAL: EntitlementContext = { cloudConfigured: true, signedIn: false, tier: 'free' };
const FREE_SIGNED_IN: EntitlementContext = { cloudConfigured: true, signedIn: true, tier: 'free' };
const MEMBER: EntitlementContext = { cloudConfigured: true, signedIn: true, tier: 'member_receipt' };
const PRO: EntitlementContext = { cloudConfigured: true, signedIn: true, tier: 'pro_lifetime' };

describe('entitlement 정책 — 클라우드 미설정(로컬 저장 모드)은 기존과 100% 동일', () => {
  it('.env 미설정이면 모든 루틴 · 드릴 · 자율 쉐도우 · Pro 메뉴가 open (잠금 0건)', () => {
    for (const routine of QUICK_ROUTINES) {
      expect(resolveRoutineAccess(routine.id, LOCAL_MODE), routine.id).toBe('open');
    }
    for (const drill of [...DRILLS, ...MEMORY_DRILLS]) {
      expect(resolveDrillAccess(drill.id, LOCAL_MODE), drill.id).toBe('open');
    }
    expect(resolveFreeShadowAccess(LOCAL_MODE)).toBe('open');
    expect(resolveProMenuAccess(LOCAL_MODE)).toBe('open');
  });

  it('클라우드 미설정이면 등급이 free 여도 로그인/Pro 잠금이 생기지 않는다', () => {
    expect(resolveDrillAccess('memory_finish8', LOCAL_MODE)).toBe('open');
    expect(resolveRoutineAccess('sparring-prep', LOCAL_MODE)).toBe('open');
  });
});

describe('entitlement 정책 — 비로그인 맛보기(클라우드 설정 시)', () => {
  it('기본 체험 루틴 1종(shadow-beginner)과 기본 드릴 1종(jab_step)만 로그인 없이 open', () => {
    expect(FREE_TRIAL_ROUTINE_ID).toBe('shadow-beginner');
    expect(FREE_TRIAL_DRILL_ID).toBe('jab_step');
    expect(resolveRoutineAccess('shadow-beginner', TRIAL)).toBe('open');
    expect(resolveDrillAccess('jab_step', TRIAL)).toBe('open');
  });

  it('나머지 빠른 시작 루틴은 소셜 로그인 유도(login_required)', () => {
    for (const routine of QUICK_ROUTINES.filter((r) => r.id !== FREE_TRIAL_ROUTINE_ID)) {
      expect(resolveRoutineAccess(routine.id, TRIAL), routine.id).toBe('login_required');
    }
  });

  it('나머지 가이드 드릴과 암기 드릴 4종, 자율 쉐도우, Pro 메뉴는 로그인 먼저', () => {
    for (const drill of DRILLS.filter((d) => d.id !== FREE_TRIAL_DRILL_ID)) {
      expect(resolveDrillAccess(drill.id, TRIAL), drill.id).toBe('login_required');
    }
    for (const drill of MEMORY_DRILLS) {
      expect(resolveDrillAccess(drill.id, TRIAL), drill.id).toBe('login_required');
    }
    expect(resolveFreeShadowAccess(TRIAL)).toBe('login_required');
    expect(resolveProMenuAccess(TRIAL)).toBe('login_required');
  });

  it('체험 설정은 라운드 수를 1라운드로 제한한다 (원본 설정 불변)', () => {
    expect(FREE_TRIAL_ROUNDS).toBe(1);
    const routine = QUICK_ROUTINES[0];
    expect(routine.config.rounds).toBeGreaterThan(1);
    const trialConfig = applyTrialConfig(routine.config);
    expect(trialConfig.rounds).toBe(1);
    expect(trialConfig.roundSec).toBe(routine.config.roundSec);
    expect(routine.config.rounds).toBe(3); // 원본은 그대로
    const alreadyOne = { ...routine.config, rounds: 1 };
    expect(applyTrialConfig(alreadyOne)).toBe(alreadyOne);
  });
});

describe('entitlement 정책 — 로그인(free)과 회원 인증 · 평생 소장', () => {
  it('로그인 free: 일반 루틴·가이드 드릴·자율 쉐도우는 open, 암기 드릴은 pro_required', () => {
    expect(resolveRoutineAccess('standard-boxing', FREE_SIGNED_IN)).toBe('open');
    expect(resolveRoutineAccess('hiit-storm', FREE_SIGNED_IN)).toBe('open');
    expect(resolveDrillAccess('defense_counter', FREE_SIGNED_IN)).toBe('open');
    expect(resolveDrillAccess('finish_burst', FREE_SIGNED_IN)).toBe('open');
    expect(resolveFreeShadowAccess(FREE_SIGNED_IN)).toBe('open');
    for (const id of PRO_DRILL_IDS) {
      expect(resolveDrillAccess(id, FREE_SIGNED_IN), id).toBe('pro_required');
    }
    expect(resolveProMenuAccess(FREE_SIGNED_IN)).toBe('pro_required');
  });

  it('Pro 드릴 목록은 암기 드릴 4종과 정확히 일치한다', () => {
    expect([...PRO_DRILL_IDS].sort()).toEqual(MEMORY_DRILLS.map((d) => d.id).sort());
    expect(isProDrillId('memory_basic')).toBe(true);
    expect(isProDrillId('jab_step')).toBe(false);
    expect(isProDrillId(null)).toBe(false);
  });

  it('member_receipt · pro_lifetime 은 암기 드릴과 Pro 메뉴까지 모두 open', () => {
    for (const ctx of [MEMBER, PRO]) {
      for (const id of PRO_DRILL_IDS) {
        expect(resolveDrillAccess(id, ctx), `${ctx.tier}:${id}`).toBe('open');
      }
      expect(resolveProMenuAccess(ctx)).toBe('open');
      expect(resolveRoutineAccess('standard-boxing', ctx)).toBe('open');
    }
    expect(hasProAccess('free')).toBe(false);
    expect(hasProAccess('member_receipt')).toBe(true);
    expect(hasProAccess('pro_lifetime')).toBe(true);
  });

  it('등급 목록과 가격 상수', () => {
    expect(ENTITLEMENT_TIERS).toEqual(['free', 'member_receipt', 'pro_lifetime']);
    expect(PRO_LIFETIME_PRICE_KRW).toBe(4900);
    expect(PRO_LIFETIME_PRICE_LABEL).toBe('₩4,900');
    expect(formatKrw(4900)).toBe('₩4,900');
    expect(formatKrw(0)).toBe('₩0');
    expect(formatKrw(Number.NaN)).toBe('₩4,900');
  });
});

describe('entitlement 상태 파싱 · 기본값', () => {
  it('기본값은 free · source none · verifiedAt 0 · priceKrw 4900', () => {
    expect(createDefaultEntitlementStatus()).toEqual({ tier: 'free', source: 'none', verifiedAt: 0, priceKrw: 4900 });
    expect(normalizeEntitlementStatus(null)).toEqual({ tier: 'free', source: 'none', verifiedAt: 0, priceKrw: 4900 });
    expect(normalizeEntitlementStatus('garbage')).toEqual({ tier: 'free', source: 'none', verifiedAt: 0, priceKrw: 4900 });
  });

  it('서버 응답을 그대로 보존하고, 깨진 값은 안전한 기본값으로 대체한다', () => {
    expect(
      normalizeEntitlementStatus({ tier: 'member_receipt', source: 'receipt', verifiedAt: 1700000000000, priceKrw: 4900 }),
    ).toEqual({ tier: 'member_receipt', source: 'receipt', verifiedAt: 1700000000000, priceKrw: 4900 });
    expect(normalizeEntitlementStatus({ tier: 'pro_lifetime', source: 'purchase', verifiedAt: -5, priceKrw: 5900 })).toEqual({
      tier: 'pro_lifetime',
      source: 'purchase',
      verifiedAt: 0,
      priceKrw: 5900,
    });
    // tier 는 있는데 source/가격이 깨짐 → tier 에 맞는 source · 기본 가격으로 보정
    expect(normalizeEntitlementStatus({ tier: 'member_receipt', source: 'hack', verifiedAt: 'x', priceKrw: -1 })).toEqual({
      tier: 'member_receipt',
      source: 'receipt',
      verifiedAt: 0,
      priceKrw: 4900,
    });
    expect(normalizeEntitlementStatus({ tier: 'god_mode' })).toEqual({ tier: 'free', source: 'none', verifiedAt: 0, priceKrw: 4900 });
  });
});

describe('영수증 인증 문구 · 오류 안내', () => {
  it('제휴 체육관 중립 문구 — 특정 상호/실명이 노출되지 않는다', () => {
    expect(RECEIPT_VERIFY_COPY.title).toBe('제휴 체육관 결제 영수증 인증');
    expect(PRO_GATE_COPY.title).toBe('원투레이너 Pro');
    expect(PRO_GATE_COPY.receiptTitle).toBe('제휴 체육관 회원이신가요?');
    expect(ENTITLEMENT_TIER_LABELS.member_receipt).toBe('제휴 체육관 회원');
    const all = JSON.stringify([LOGIN_PROMPT_COPY, PRO_GATE_COPY, RECEIPT_VERIFY_COPY]);
    expect(all).not.toContain('OK복싱');
    expect(all).not.toContain('오케이복싱');
    expect(all).not.toContain('상도');
  });
  it('개인정보 안내 · 리뷰 작성 조건 없음 · 즉시 폐기 문구가 그대로 들어 있다', () => {
    expect(RECEIPT_VERIFY_COPY.privacyNote).toBe('카드번호·개인정보는 가리고 찍어도 됩니다');
    expect(RECEIPT_VERIFY_COPY.purposeNote).toBe('리뷰 작성 조건 없음 · 제휴 체육관 회원 자격 확인용');
    expect(RECEIPT_VERIFY_COPY.discardNote).toContain('확인 즉시 폐기');
    expect(RECEIPT_VERIFY_COPY.discardNote).toContain('저장되지 않아요');
  });

  it('"리뷰"는 오직 "리뷰 작성 조건 없음" 문구에서만 나온다 (리뷰를 조건으로 제공하는 문구 0건)', () => {
    const allCopy = JSON.stringify([
      LOGIN_PROMPT_COPY,
      SESSION_SAVE_BANNER_COPY,
      PRO_GATE_COPY,
      RECEIPT_VERIFY_COPY,
      Object.fromEntries(
        [
          'PROVIDER_NOT_CONFIGURED',
          'DUPLICATE_RECEIPT',
          'RECEIPT_MERCHANT_MISMATCH',
          'RECEIPT_DATE_OUT_OF_RANGE',
          'RECEIPT_AMOUNT_INVALID',
          'RECEIPT_UNREADABLE',
          'UNSUPPORTED_IMAGE',
          'IMAGE_TOO_LARGE',
          'INVALID_BODY',
          'UNAUTHORIZED',
          'NETWORK_ERROR',
          'PROVIDER_ERROR',
          'UNKNOWN',
        ].map((code) => [code, receiptErrorMessage(code)]),
      ),
    ]);
    const matches = allCopy.match(/.{0,12}리뷰.{0,12}/g) ?? [];
    expect(matches.length).toBeGreaterThan(0);
    for (const m of matches) {
      expect(m, m).toContain('리뷰 작성 조건 없음');
    }
    expect(allCopy).not.toMatch(/리뷰(를|만|쓰면|작성하면|남기면)/);
  });

  it('Pro 가격은 ₩4,900 · 1회 결제 평생 소장으로 명시한다', () => {
    expect(PRO_GATE_COPY.priceLine).toBe('1회 결제 · 평생 소장');
    expect(PRO_GATE_COPY.purchaseActionLabel).toBe('₩4,900 · 1회 결제 평생 소장');
    expect(PRO_GATE_COPY.receiptDesc).toContain('무료');
    expect(PRO_GATE_COPY.purchasePendingNote).toContain('다음 업데이트');
  });

  it('실패 코드별로 서로 다른 친절한 한국어 안내를 돌려준다 (중복 · 불일치 · 미연결 등)', () => {
    const codes = [
      'PROVIDER_NOT_CONFIGURED',
      'DUPLICATE_RECEIPT',
      'RECEIPT_MERCHANT_MISMATCH',
      'RECEIPT_DATE_OUT_OF_RANGE',
      'RECEIPT_AMOUNT_INVALID',
      'RECEIPT_UNREADABLE',
      'UNSUPPORTED_IMAGE',
      'IMAGE_TOO_LARGE',
      'UNAUTHORIZED',
      'NETWORK_ERROR',
      'PROVIDER_ERROR',
    ];
    const messages = codes.map((c) => receiptErrorMessage(c));
    for (const m of messages) {
      expect(m.length).toBeGreaterThan(10);
      expect(m).toMatch(/[가-힣]/);
    }
    expect(new Set(messages).size).toBe(codes.length);
    expect(receiptErrorMessage('PROVIDER_NOT_CONFIGURED')).toContain('아직 연결되지 않았어요');
    expect(receiptErrorMessage('DUPLICATE_RECEIPT')).toContain('이미 인증에 사용한 영수증');
    expect(receiptErrorMessage('RECEIPT_MERCHANT_MISMATCH')).toContain('제휴 체육관 가맹점 영수증이 아니에요');
    expect(receiptErrorMessage('RECEIPT_MERCHANT_MISMATCH')).not.toContain('OK복싱');
    expect(receiptErrorMessage('RECEIPT_DATE_OUT_OF_RANGE')).toContain('결제일');
    expect(receiptErrorMessage('RECEIPT_AMOUNT_INVALID')).toContain('승인 금액');
    expect(receiptErrorMessage('RECEIPT_UNREADABLE')).toContain('읽지 못했어요');
    expect(receiptErrorMessage('SOMETHING_ELSE')).toBe(receiptErrorMessage(null));
  });
});

describe('영수증 이미지 용량 사전 검사', () => {
  it('빈 값 · 너무 큰 base64 를 서버 호출 전에 걸러 낸다', () => {
    expect(checkReceiptBase64Size('')).toEqual({ ok: false, code: 'INVALID_BODY' });
    expect(checkReceiptBase64Size('   ')).toEqual({ ok: false, code: 'INVALID_BODY' });
    expect(checkReceiptBase64Size('abc')).toEqual({ ok: true });
    expect(checkReceiptBase64Size(`data:image/jpeg;base64,${'A'.repeat(100)}`)).toEqual({ ok: true });
    expect(checkReceiptBase64Size('A'.repeat(MAX_RECEIPT_BASE64_CHARS + 4))).toEqual({ ok: false, code: 'IMAGE_TOO_LARGE' });
  });
});

describe('스토어 결제 어댑터 — 실연동 전 가짜 승인 금지', () => {
  it('플래그가 꺼져 있으면 disabled 이고 결제를 진행할 수 없다', () => {
    const a = describePurchaseAttempt({ billingEnabled: false, storeConnected: false });
    expect(a.canPurchase).toBe(false);
    expect(a.status).toBe('disabled');
    expect(a.message).toContain('스토어 결제는 다음 업데이트');
  });

  it('플래그만 켜져 있고 스토어 연동이 없으면 not_connected — 승인 없음', () => {
    const a = describePurchaseAttempt({ billingEnabled: true, storeConnected: false });
    expect(a.canPurchase).toBe(false);
    expect(a.status).toBe('not_connected');
    expect(a.message).toContain('Google Play 결제 연동을 준비 중');
  });

  it('기본 어댑터(환경변수 미설정)는 available=false 이며 attempt() 가 승인을 만들지 않는다', () => {
    expect(isStoreBillingEnabled(undefined)).toBe(false);
    expect(isStoreBillingEnabled('false')).toBe(false);
    expect(isStoreBillingEnabled('true')).toBe(true);
    const adapter = createStorePurchaseAdapter({ billingEnabled: false });
    expect(adapter.available).toBe(false);
    expect(adapter.priceLabel).toBe('₩4,900');
    expect(adapter.attempt().canPurchase).toBe(false);
  });

  it('ready 상태는 플래그일 뿐 — 등급을 바꾸는 함수가 아니다', () => {
    const a = describePurchaseAttempt({ billingEnabled: true, storeConnected: true });
    expect(a.status).toBe('ready');
    expect(a.canPurchase).toBe(true);
    expect(a.message).toContain('서버 확인');
  });
});
