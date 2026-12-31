/**
 * 로그인 유도 · Pro(₩4,900 평생 소장) · 제휴 체육관 회원 영수증 인증 모달.
 *
 * - 'login'  : 비로그인 사용자가 기록 저장 배너나 잠긴 기능을 눌렀을 때 소셜 로그인(Google·카카오·네이버) 유도
 * - 'pro'    : 로그인(free) 사용자가 암기 드릴/Pro 메뉴에 닿았을 때 — ₩4,900 · 1회 결제 평생 소장
 *              + "제휴 체육관 회원이신가요? 영수증으로 무료 해금" 경로
 * - 'receipt': 제휴 체육관 결제 영수증 AI 인증 — 리뷰 작성 조건 없음 · 회원 자격 확인용
 *              카드번호·개인정보는 가리고 찍어도 되고, 사진은 확인 즉시 폐기(저장 없음)
 *
 * 스토어 결제(Google Play · App Store ₩4,900 평생 소장)는 EXPO_PUBLIC_ENABLE_STORE_BILLING 이 켜져 있고
 * 네이티브 스토어 결제 모듈이 있을 때만 시작한다. 결제 콜백만으로는 어떤 경우에도 pro_lifetime 을
 * 만들지 않는다 — 반드시 entitlement.verifyPurchase()(서버 스토어 검증)가 성공한 뒤에만
 * finishTransaction 으로 거래를 완료한다.
 *
 * 중복 결제 방지
 *   - 결제·검증·복원이 진행 중이면(busyRef + 버튼 disabled) 다시 시작하지 않는다.
 *   - 이미 pro_lifetime 이면 결제창을 열지 않는다.
 *   - 결제 버튼을 누르면 먼저 스토어 계정의 기존 소유 구매(getAvailablePurchases)를 확인해,
 *     이미 있으면 새 결제 대신 서버 복원 검증으로 보낸다.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { isNaverEnabled } from '../auth/config';
import {
  LOGIN_PROMPT_COPY,
  PRO_GATE_COPY,
  RECEIPT_VERIFY_COPY,
  checkReceiptBase64Size,
  formatKrw,
  getEntitlementTierLabel,
  hasProAccess,
  purchaseErrorMessage,
  receiptErrorMessage,
} from '../core/entitlement';
import { t, tKey } from '../i18n';
import { useLocale } from '../i18n/useI18n';
import type { CloudSyncController } from '../sync/useCloudSync';
import type { EntitlementController } from '../entitlement/useEntitlement';
import type { ReceiptVerificationSummary } from '../entitlement/entitlementApi';
import { pickReceiptImage, type ReceiptPickResult } from '../entitlement/receiptPicker';
import {
  createStorePurchaseAdapter,
  decideStorePurchaseStep,
  toPurchaseVerifyPayload,
  type StorePlatform,
  type StoreProductDetails,
  type StorePurchaseAdapter,
  type StorePurchaseHandle,
} from '../entitlement/purchaseAdapter';
import { AppButton, type IconName } from './components';
import { SocialSignInRow } from './SocialSignInRow';

export type GateMode = 'login' | 'pro' | 'receipt';

export interface EntitlementGateModalProps {
  visible: boolean;
  mode: GateMode;
  /** 잠금 때문에 열린 경우 기능 이름 (예: '암기 드릴') */
  featureLabel?: string | null;
  onClose: () => void;
  onChangeMode: (mode: GateMode) => void;
  cloud: CloudSyncController;
  entitlement: EntitlementController;
  /** 영수증 인증 성공 후 '확인'을 누르면 호출 (대기 중이던 기능 이어서 실행 등) */
  onVerified?: () => void;
  /** 사진 선택기 주입 (기본 expo-image-picker) */
  pickImage?: (source: 'camera' | 'library') => Promise<ReceiptPickResult>;
}

type ReceiptUiState =
  | { phase: 'idle' }
  | { phase: 'verifying' }
  | { phase: 'success'; verification?: ReceiptVerificationSummary }
  | { phase: 'error'; code: string; message: string };

type PurchaseUiState =
  | { phase: 'idle' }
  | { phase: 'processing'; label: string }
  | { phase: 'success'; message: string }
  | { phase: 'info'; message: string }
  | { phase: 'error'; code: string; message: string };

function platformOf(): StorePlatform {
  if (Platform.OS === 'android') return 'android';
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'web') return 'web';
  return 'other';
}

function formatVerifiedDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}

function NoticeRow({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.noticeRow}>
      <Ionicons name={icon} size={13} color={colors.accent} style={{ marginTop: 1 }} />
      <Text style={styles.noticeText}>{text}</Text>
    </View>
  );
}

export function EntitlementGateModal({
  visible,
  mode,
  featureLabel,
  onClose,
  onChangeMode,
  cloud,
  entitlement,
  onVerified,
  pickImage,
}: EntitlementGateModalProps) {
  const [receiptState, setReceiptState] = useState<ReceiptUiState>({ phase: 'idle' });
  const [purchaseMessage, setPurchaseMessage] = useState<string | null>(null);
  const [purchaseState, setPurchaseState] = useState<PurchaseUiState>({ phase: 'idle' });
  const [productDetails, setProductDetails] = useState<StoreProductDetails | null>(null);
  const locale = useLocale();
  const naverEnabled = isNaverEnabled();
  const status = entitlement.status;
  const purchaseBusy = purchaseState.phase === 'processing';
  /** 연타 방지 — state 반영 전에 들어온 두 번째 탭을 즉시 막는다 */
  const busyRef = useRef(false);

  // 모달을 닫거나 모드를 바꾸면 영수증 화면 상태 초기화
  useEffect(() => {
    if (!visible || mode !== 'receipt') {
      setReceiptState({ phase: 'idle' });
    }
    if (!visible || mode !== 'pro') {
      setPurchaseState({ phase: 'idle' });
    }
    if (!visible) {
      setPurchaseMessage(null);
      setProductDetails(null);
    }
  }, [visible, mode]);

  // Pro 모달을 열면 스토어 상품 가격/정보를 조회한다 (플래그 꺼짐 · 미연결 · 지원하지 않는 플랫폼이면 결과 null)
  useEffect(() => {
    if (!visible || mode !== 'pro' || hasProAccess(status.tier)) return;
    let alive = true;
    (async () => {
      try {
        const adapter = createStorePurchaseAdapter({ platform: platformOf() });
        if (!adapter.attempt().canPurchase) return;
        const details = await adapter.fetchDetails();
        if (alive && details) setProductDetails(details);
      } catch {
        // 상품 조회 실패는 무시 — 기본 가격 표시 유지
      }
    })();
    return () => {
      alive = false;
    };
  }, [visible, mode, status.tier]);

  /**
   * 서버(스토어 검증)가 성공한 뒤에만 거래를 완료(finishTransaction)한다.
   * 성공 여부를 돌려주고 UI 상태는 호출한 쪽에서 정한다.
   */
  const verifyHandle = async (
    adapter: StorePurchaseAdapter,
    handle: StorePurchaseHandle,
  ): Promise<{ ok: true } | { ok: false; code: string; message: string }> => {
    const payload = toPurchaseVerifyPayload(handle);
    if (!payload) {
      return { ok: false, code: 'PURCHASE_INVALID', message: purchaseErrorMessage('PURCHASE_INVALID') };
    }
    setPurchaseState({ phase: 'processing', label: PRO_GATE_COPY.purchaseVerifyingLabel });
    const verify = await entitlement.verifyPurchase(payload);
    if (!verify.ok) {
      // 서버 확인 실패 → 거래를 완료하지 않는다(가짜 승인 금지). 같은 구매는 구매 복원으로 다시 확인할 수 있다
      return { ok: false, code: verify.code, message: verify.message };
    }
    const finished = await adapter.finish(handle);
    if (!finished) console.warn('[purchase] finishTransaction failed — restore will retry');
    return { ok: true };
  };

  /** 이미 소유 중인 구매(복원 목록)를 서버에서 검증 → 성공 시 거래를 완료한다 */
  const verifyRestoredPurchases = async (
    adapter: StorePurchaseAdapter,
    purchases: StorePurchaseHandle[],
  ): Promise<void> => {
    let lastFailure: { code: string; message: string } | null = null;
    for (const handle of purchases) {
      const result = await verifyHandle(adapter, handle);
      if (result.ok) {
        setPurchaseState({ phase: 'success', message: PRO_GATE_COPY.restoreSuccessNote });
        return;
      }
      lastFailure = result;
    }
    setPurchaseState({
      phase: 'error',
      code: lastFailure?.code ?? 'PLAY_API_ERROR',
      message: lastFailure?.message ?? purchaseErrorMessage('PLAY_API_ERROR'),
    });
  };

  /** 구매 복원 — 스토어가 보고한 소유 구매를 서버에서 다시 검증하고, 성공 후에만 거래를 완료한다 */
  const runRestore = async (adapter: StorePurchaseAdapter): Promise<void> => {
    setPurchaseState({ phase: 'processing', label: PRO_GATE_COPY.restoreProcessingLabel });
    const restored = await adapter.restore();
    if (restored.status === 'unavailable' || restored.status === 'error') {
      setPurchaseState({ phase: 'error', code: restored.code, message: restored.message });
      return;
    }
    if (restored.status === 'none') {
      await entitlement.refresh();
      setPurchaseState({ phase: 'info', message: PRO_GATE_COPY.restoreEmptyNote });
      return;
    }
    await verifyRestoredPurchases(adapter, restored.purchases);
  };

  const handleAttemptPurchase = async () => {
    if (busyRef.current || purchaseBusy) return;
    if (decideStorePurchaseStep({ tier: entitlement.status.tier, ownedOnStore: false }) === 'already_owned') {
      // 이미 평생 소장 — 스토어 결제창을 다시 열지 않는다 (중복 결제 방지)
      setPurchaseState({ phase: 'info', message: PRO_GATE_COPY.alreadyOwnedNote });
      return;
    }
    const adapter = createStorePurchaseAdapter({ platform: platformOf() });
    const attempt = adapter.attempt();
    if (!attempt.canPurchase) {
      // 기본값(EXPO_PUBLIC_ENABLE_STORE_BILLING=false) · 스토어 미연결 → "스토어 결제 준비 중" 안내만 (승인 없음)
      setPurchaseMessage(attempt.message);
      Alert.alert(t('gate.storePreparingTitle'), attempt.message, [{ text: t('common.confirm') }]);
      return;
    }
    busyRef.current = true;
    try {
      setPurchaseMessage(null);
      // 1) 결제 전 사전 확인 — 스토어 계정이 이미 이 상품을 소유 중이면 새로 결제하지 않고 복원 검증으로 보낸다.
      //    (확인 실패는 무시 — 스토어가 이미 소유 시 already-owned 로 막아 주고, 그때도 복원으로 전환한다)
      let preOwned: StorePurchaseHandle[] = [];
      try {
        setPurchaseState({ phase: 'processing', label: PRO_GATE_COPY.restoreProcessingLabel });
        const pre = await adapter.restore();
        if (pre.status === 'restored') preOwned = pre.purchases;
      } catch {
        preOwned = [];
      }
      if (
        decideStorePurchaseStep({ tier: entitlement.status.tier, ownedOnStore: preOwned.length > 0 }) === 'restore_owned'
      ) {
        await verifyRestoredPurchases(adapter, preOwned);
        return;
      }

      // 2) 스토어 결제창 열기
      setPurchaseState({ phase: 'processing', label: PRO_GATE_COPY.purchaseProcessingLabel });
      const outcome = await adapter.purchase();
      if (outcome.status === 'cancelled') {
        setPurchaseState({ phase: 'idle' });
        return;
      }
      if (outcome.status === 'pending') {
        setPurchaseState({ phase: 'info', message: PRO_GATE_COPY.purchasePendingApprovalNote });
        return;
      }
      if (outcome.status === 'unavailable' || outcome.status === 'error') {
        if (outcome.code === 'PURCHASE_ALREADY_OWNED') {
          // 이미 산 적이 있으면 바로 구매 복원(서버 재검증)으로 확인한다
          await runRestore(adapter);
          return;
        }
        setPurchaseState({ phase: 'error', code: outcome.code, message: outcome.message });
        return;
      }
      const result = await verifyHandle(adapter, outcome.handle);
      if (!result.ok) {
        setPurchaseState({ phase: 'error', code: result.code, message: result.message });
        return;
      }
      setPurchaseState({ phase: 'success', message: PRO_GATE_COPY.purchaseSuccessNote });
    } finally {
      busyRef.current = false;
    }
  };

  /** 구매 복원 — 스토어가 보고한 소유 구매를 서버에서 다시 검증하고, 성공 후에만 거래를 완료한다 */
  const handleRestorePurchases = async () => {
    if (busyRef.current || purchaseBusy) return;
    const adapter = createStorePurchaseAdapter({ platform: platformOf() });
    const attempt = adapter.attempt();
    if (!attempt.canPurchase) {
      setPurchaseMessage(attempt.message);
      Alert.alert(t('gate.storePreparingTitle'), attempt.message, [{ text: t('common.confirm') }]);
      return;
    }
    busyRef.current = true;
    try {
      setPurchaseMessage(null);
      await runRestore(adapter);
    } finally {
      busyRef.current = false;
    }
  };

  const handlePickReceipt = async (source: 'camera' | 'library') => {
    setReceiptState({ phase: 'verifying' });
    const picker = pickImage ?? pickReceiptImage;
    const picked = await picker(source);
    if (picked.status === 'cancelled') {
      setReceiptState({ phase: 'idle' });
      return;
    }
    if (picked.status === 'permission_denied') {
      setReceiptState({
        phase: 'error',
        code: 'PERMISSION_DENIED',
        message: t('gate.permissionDenied'),
      });
      return;
    }
    if (picked.status === 'failed') {
      setReceiptState({ phase: 'error', code: 'PICK_FAILED', message: picked.message });
      return;
    }
    const sizeCheck = checkReceiptBase64Size(picked.image.imageBase64);
    if (!sizeCheck.ok) {
      setReceiptState({ phase: 'error', code: sizeCheck.code, message: receiptErrorMessage(sizeCheck.code) });
      return;
    }
    const outcome = await entitlement.verifyReceipt(picked.image);
    if (outcome.ok) {
      setReceiptState({ phase: 'success', verification: outcome.verification });
    } else {
      setReceiptState({ phase: 'error', code: outcome.code, message: outcome.message });
    }
  };

  const finishSuccess = () => {
    setReceiptState({ phase: 'idle' });
    setPurchaseState({ phase: 'idle' });
    if (onVerified) onVerified();
    else onClose();
  };

  const renderLogin = () => (
    <>
      <Text style={styles.title}>{featureLabel ? LOGIN_PROMPT_COPY.lockedTitle : LOGIN_PROMPT_COPY.title}</Text>
      {featureLabel ? (
        <Text style={styles.desc}>
          {t('gate.lockedFeature', { feature: featureLabel, body: LOGIN_PROMPT_COPY.lockedBody })}
        </Text>
      ) : (
        <Text style={styles.desc}>{LOGIN_PROMPT_COPY.body}</Text>
      )}

      {cloud.configured ? (
        <>
          <SocialSignInRow syncing={cloud.syncing} onSignIn={(provider) => void cloud.signIn(provider)} naverEnabled={naverEnabled} />
          {cloud.syncing ? <Text style={styles.statusText}>{t('account.openingLogin')}</Text> : null}
          {cloud.error ? <Text style={styles.errorText}>{cloud.error}</Text> : null}
          <Text style={styles.hintText}>{LOGIN_PROMPT_COPY.tierHint}</Text>
        </>
      ) : (
        <View style={styles.noticeBox}>
          <NoticeRow icon="cloud-offline-outline" text={t('gate.localNotice')} />
        </View>
      )}

      <AppButton label={LOGIN_PROMPT_COPY.skipLabel} variant="ghost" onPress={onClose} style={styles.closeAction} />
    </>
  );

  const renderPro = () => {
    if (hasProAccess(status.tier)) {
      if (purchaseState.phase === 'success') {
        return (
          <>
            <View style={styles.activeIcon}>
              <Ionicons name="checkmark-circle" size={26} color={colors.accent} />
            </View>
            <Text style={styles.successTitle}>{purchaseState.message}</Text>
            <Text style={styles.desc}>
              {getEntitlementTierLabel(status.tier)} · {formatKrw(status.priceKrw)} {PRO_GATE_COPY.priceLine}
              {status.verifiedAt > 0 ? t('gate.verifiedOn', { date: formatVerifiedDate(status.verifiedAt) }) : ''}
            </Text>
            <AppButton label={PRO_GATE_COPY.confirmLabel} onPress={finishSuccess} style={styles.closeAction} />
          </>
        );
      }
      return (
        <>
          <View style={styles.activeIcon}>
            <Ionicons name="shield-checkmark" size={26} color={colors.accent} />
          </View>
          <Text style={styles.title}>{PRO_GATE_COPY.activeTitle}</Text>
          <Text style={styles.desc}>
            {getEntitlementTierLabel(status.tier)} · {formatKrw(status.priceKrw)} {PRO_GATE_COPY.priceLine}
            {status.verifiedAt > 0 ? t('gate.verifiedOn', { date: formatVerifiedDate(status.verifiedAt) }) : ''}
          </Text>
          <AppButton label={PRO_GATE_COPY.closeLabel} variant="secondary" onPress={onClose} style={styles.closeAction} />
        </>
      );
    }
    return (
      <>
        <Text style={styles.kicker}>{t('brand.proUpper')}</Text>
        <Text style={styles.title}>{PRO_GATE_COPY.title}</Text>
        <View style={styles.priceRow}>
          <Text style={styles.price}>{productDetails?.displayPrice ?? formatKrw(status.priceKrw)}</Text>
          <Text style={styles.priceLine}>{PRO_GATE_COPY.priceLine}</Text>
        </View>
        <View style={styles.benefitList}>
          {PRO_GATE_COPY.benefits.map((b) => (
            <NoticeRow key={b} icon="checkmark-circle" text={b} />
          ))}
        </View>

        {/* 한국 제휴 체육관 회원 영수증 인증 진입 — 한국어 로케일에서만 노출 (해외 사용자는 스토어 1회 결제만) */}
        {locale === 'ko' ? (
          <>
            <View style={styles.divider} />

            <Pressable
              onPress={() => onChangeMode('receipt')}
              accessibilityRole="button"
              accessibilityLabel={PRO_GATE_COPY.receiptActionLabel}
              style={({ pressed }) => [styles.receiptEntry, pressed && { opacity: 0.85 }]}
            >
              <View style={styles.receiptEntryHead}>
                <Ionicons name="receipt-outline" size={18} color={colors.accent} />
                <Text style={styles.receiptEntryTitle}>{PRO_GATE_COPY.receiptTitle}</Text>
              </View>
              <Text style={styles.receiptEntryDesc}>{PRO_GATE_COPY.receiptDesc}</Text>
              <View style={styles.receiptEntryBtn}>
                <Text style={styles.receiptEntryBtnText}>{PRO_GATE_COPY.receiptActionLabel}</Text>
                <Ionicons name="chevron-forward" size={14} color={colors.accentText} />
              </View>
            </Pressable>
          </>
        ) : null}

        <AppButton
          label={PRO_GATE_COPY.purchaseActionLabel}
          icon="card-outline"
          variant="secondary"
          disabled={purchaseBusy}
          onPress={() => void handleAttemptPurchase()}
          style={styles.purchaseBtn}
        />

        {purchaseBusy ? (
          <View style={styles.processingRow}>
            <ActivityIndicator color={colors.accent} size="small" />
            <Text style={styles.statusText}>{purchaseState.label}</Text>
          </View>
        ) : null}
        {purchaseState.phase === 'info' ? <Text style={styles.hintText}>{purchaseState.message}</Text> : null}
        {purchaseState.phase === 'error' ? (
          <View style={styles.errorBox}>
            <View style={styles.errorHead}>
              <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
              <Text style={styles.errorTitle}>{t('gate.purchaseErrorTitle')}</Text>
            </View>
            <Text style={styles.errorBody}>{purchaseState.message}</Text>
          </View>
        ) : null}
        {purchaseMessage ? <Text style={styles.hintText}>{purchaseMessage}</Text> : null}

        <Pressable
          onPress={() => void handleRestorePurchases()}
          disabled={purchaseBusy}
          accessibilityRole="button"
          accessibilityLabel={PRO_GATE_COPY.restoreActionLabel}
          accessibilityHint={PRO_GATE_COPY.restoreHint}
          hitSlop={8}
          style={({ pressed }) => [styles.restoreAction, pressed && { opacity: 0.7 }]}
        >
          <Ionicons name="refresh" size={13} color={colors.textDim} />
          <Text style={styles.restoreActionText}>{PRO_GATE_COPY.restoreActionLabel}</Text>
        </Pressable>
        <AppButton label={PRO_GATE_COPY.closeLabel} variant="ghost" onPress={onClose} style={styles.closeAction} />
      </>
    );
  };

  const renderReceipt = () => {
    if (!cloud.session) {
      return (
        <>
          <Text style={styles.title}>{RECEIPT_VERIFY_COPY.title}</Text>
          <Text style={styles.desc}>{RECEIPT_VERIFY_COPY.loginFirstNote}</Text>
          <AppButton
            label={RECEIPT_VERIFY_COPY.loginFirstAction}
            icon="log-in-outline"
            onPress={() => onChangeMode('login')}
            style={styles.closeAction}
          />
          <AppButton label={RECEIPT_VERIFY_COPY.closeLabel} variant="ghost" onPress={onClose} />
        </>
      );
    }

    return (
      <>
        <Text style={styles.kicker}>{t('gate.memberKicker')}</Text>
        <Text style={styles.title}>{RECEIPT_VERIFY_COPY.title}</Text>
        <Text style={styles.desc}>{RECEIPT_VERIFY_COPY.subtitle}</Text>

        <View style={styles.noticeBox}>
          <NoticeRow icon="eye-off-outline" text={RECEIPT_VERIFY_COPY.privacyNote} />
          <NoticeRow icon="shield-checkmark-outline" text={RECEIPT_VERIFY_COPY.purposeNote} />
          <NoticeRow icon="trash-outline" text={RECEIPT_VERIFY_COPY.discardNote} />
        </View>

        {receiptState.phase === 'idle' ? (
          <View style={styles.pickRow}>
            <AppButton
              label={RECEIPT_VERIFY_COPY.cameraLabel}
              icon="camera-outline"
              onPress={() => void handlePickReceipt('camera')}
              style={styles.pickBtn}
            />
            <AppButton
              label={RECEIPT_VERIFY_COPY.libraryLabel}
              icon="images-outline"
              variant="secondary"
              onPress={() => void handlePickReceipt('library')}
              style={styles.pickBtn}
            />
          </View>
        ) : null}

        {receiptState.phase === 'verifying' ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={colors.accent} size="small" />
            <Text style={styles.statusText}>{RECEIPT_VERIFY_COPY.verifyingLabel}</Text>
          </View>
        ) : null}

        {receiptState.phase === 'success' ? (
          <View style={styles.successBox}>
            <View style={styles.activeIcon}>
              <Ionicons name="checkmark-circle" size={26} color={colors.accent} />
            </View>
            <Text style={styles.successTitle}>{RECEIPT_VERIFY_COPY.successMessage}</Text>
            {receiptState.verification ? (
              <Text style={styles.verificationText}>
                {[
                  receiptState.verification.merchant,
                  receiptState.verification.approvedAt,
                  receiptState.verification.amountKrw !== null
                    ? t('gate.amountWon', { amount: receiptState.verification.amountKrw.toLocaleString('en-US') })
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            ) : null}
            <AppButton label={t('common.confirm')} onPress={finishSuccess} style={styles.closeAction} />
          </View>
        ) : null}

        {receiptState.phase === 'error' ? (
          <View style={styles.errorBox}>
            <View style={styles.errorHead}>
              <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
              <Text style={styles.errorTitle}>
                {receiptState.code === 'DUPLICATE_RECEIPT'
                  ? tKey('gate.receiptError.duplicate')
                  : receiptState.code === 'PROVIDER_NOT_CONFIGURED'
                    ? tKey('gate.receiptError.notReady')
                    : receiptState.code === 'RECEIPT_MERCHANT_MISMATCH'
                      ? tKey('gate.receiptError.mismatch')
                      : tKey('gate.receiptError.generic')}
              </Text>
            </View>
            <Text style={styles.errorBody}>{receiptState.message}</Text>
            <View style={styles.pickRow}>
              <AppButton
                label={RECEIPT_VERIFY_COPY.retryLabel}
                icon="camera-outline"
                variant="secondary"
                small
                onPress={() => void handlePickReceipt('camera')}
                style={styles.pickBtn}
              />
              <AppButton
                label={RECEIPT_VERIFY_COPY.libraryLabel}
                icon="images-outline"
                variant="secondary"
                small
                onPress={() => void handlePickReceipt('library')}
                style={styles.pickBtn}
              />
            </View>
          </View>
        ) : null}

        <AppButton label={RECEIPT_VERIFY_COPY.closeLabel} variant="ghost" onPress={onClose} style={styles.closeAction} />
      </>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('gate.modalCloseA11y')} />
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetHeadText}>
              {tKey(`gate.sheetTitle.${mode}`)}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={10}
              style={styles.sheetClose}
            >
              <Ionicons name="close" size={20} color={colors.textDim} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {mode === 'login' ? renderLogin() : mode === 'pro' ? renderPro() : renderReceipt()}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xxl,
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '90%',
    alignSelf: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sheetHeadText: { color: colors.textDim, fontSize: 12, fontWeight: '800', letterSpacing: 0.6 },
  sheetClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  body: { flexGrow: 0 },
  bodyContent: { padding: spacing.lg, paddingBottom: spacing.xl },
  kicker: { color: colors.accent, fontSize: 11.5, fontWeight: '800', letterSpacing: 1.2, marginBottom: 4 },
  title: { color: colors.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.5 },
  desc: { color: colors.textDim, fontSize: 12.5, lineHeight: 19, marginTop: 8, fontWeight: '500' },
  statusText: { color: colors.textDim, fontSize: 11.5, fontWeight: '600', marginTop: spacing.sm },
  hintText: { color: colors.textFaint, fontSize: 11, lineHeight: 16, marginTop: spacing.sm, fontWeight: '500' },
  errorText: { color: colors.danger, fontSize: 11.5, fontWeight: '600', marginTop: spacing.sm, lineHeight: 16 },
  noticeBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginTop: spacing.md,
    gap: 7,
  },
  noticeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  noticeText: { color: colors.text, fontSize: 12, lineHeight: 17.5, fontWeight: '600', flex: 1 },
  hintBox: { marginTop: spacing.md },
  priceRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: spacing.sm, flexWrap: 'wrap', gap: 8 },
  price: { color: colors.accent, fontSize: 32, fontWeight: '900', letterSpacing: -1, fontVariant: ['tabular-nums'] },
  priceLine: { color: colors.text, fontSize: 13, fontWeight: '700', marginBottom: 5 },
  benefitList: { marginTop: spacing.md, gap: 8 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.lg },
  receiptEntry: {
    backgroundColor: colors.accentMuted,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: 'rgba(198, 255, 0, 0.35)',
    padding: spacing.md + 2,
  },
  receiptEntryHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  receiptEntryTitle: { color: colors.text, fontSize: 15, fontWeight: '900', letterSpacing: -0.3 },
  receiptEntryDesc: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 5, fontWeight: '500' },
  receiptEntryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 13,
    paddingVertical: 7,
    marginTop: spacing.sm + 2,
  },
  receiptEntryBtnText: { color: colors.accentText, fontSize: 12, fontWeight: '900' },
  purchaseBtn: { marginTop: spacing.md },
  processingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: spacing.md,
  },
  restoreAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    gap: 5,
    marginTop: spacing.lg,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  restoreActionText: {
    color: colors.textDim,
    fontSize: 12,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  closeAction: { marginTop: spacing.lg },
  centerBox: { alignItems: 'center', paddingVertical: spacing.xl, gap: 8 },
  activeIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  successBox: { alignItems: 'center', marginTop: spacing.lg },
  successTitle: { color: colors.text, fontSize: 15, fontWeight: '800', textAlign: 'center', lineHeight: 22 },
  verificationText: { color: colors.textDim, fontSize: 12, fontWeight: '600', marginTop: 6, textAlign: 'center' },
  errorBox: {
    marginTop: spacing.lg,
    backgroundColor: colors.dangerMuted,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 77, 0.35)',
    padding: spacing.md,
  },
  errorHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  errorTitle: { color: colors.text, fontSize: 13.5, fontWeight: '800' },
  errorBody: { color: colors.text, fontSize: 12, lineHeight: 18, marginTop: 6, fontWeight: '500' },
  pickRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  pickBtn: { flex: 1 },
});
