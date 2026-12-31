/**
 * 기록 탭 상단 — 클라우드 로그인 · 동기화 카드.
 *
 * - 미설정: "클라우드 연결 전 · 로컬 저장 모드" 안내만 보여 준다 (기능은 기존과 100% 동일)
 * - 설정 + 로그아웃: Google로 시작 / 카카오로 시작 (+ EXPO_PUBLIC_ENABLE_NAVER=true 면 네이버로 시작)
 * - 로그인 후: 닉네임(편집) · 이용 등급(읽기 전용) · 마지막 동기화 시각 · 지금 동기화 · 로그아웃
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { isNaverEnabled } from '../auth/config';
import type { SyncedDataPatch } from '../core/storage';
import {
  ENTITLEMENT_LABELS,
  MAX_NICKNAME_LENGTH,
  type SyncableLocalData,
} from '../sync/syncEngine';
import type { CloudSyncController } from '../sync/useCloudSync';
import {
  PRO_GATE_COPY,
  formatKrw,
  getEntitlementTierLabel,
  getProLifetimePriceLine,
  hasProAccess,
  type EntitlementStatus,
} from '../core/entitlement';
import { t } from '../i18n';
import { useLocale } from '../i18n/useI18n';
import { AppButton, Card, Chip } from './components';
import { SocialSignInRow } from './SocialSignInRow';

export interface AccountSyncCardProps {
  data: SyncableLocalData;
  onApplySyncedData: (patch: SyncedDataPatch) => void;
  /** App 이 소유한 클라우드 로그인·동기화 컨트롤러 (로그인 유도 모달과 같은 세션을 공유) */
  controller: CloudSyncController;
  /** 엔타이틀먼트 상태 (로그인 후 회원 인증 · 평생 소장 안내 카드) */
  entitlementStatus?: EntitlementStatus;
  /** 'pro' = Pro/해금 안내 · 'receipt' = 영수증 인증 모달 열기 */
  onOpenEntitlement?: (mode: 'pro' | 'receipt') => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatSyncedAt(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return t('account.never');
  const d = new Date(ts);
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function AccountSyncCard({
  controller,
  entitlementStatus,
  onOpenEntitlement,
}: AccountSyncCardProps) {
  const {
    configured,
    loaded,
    session,
    profile,
    lastSyncedAt,
    syncing,
    error,
    signIn,
    signOut,
    syncNow,
    updateNickname,
  } = controller;

  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // 네이버 로그인 버튼은 EXPO_PUBLIC_ENABLE_NAVER=true 일 때만 표시 (비어 있거나 false 면 기존 화면 그대로)
  const naverEnabled = isNaverEnabled();

  // ── 미설정: 로컬 저장 모드 ────────────────────────────────────
  if (!configured) {
    return (
      <Card style={styles.card}>
        <View style={styles.headRow}>
          <View style={styles.iconWrap}>
            <Ionicons name="cloud-offline-outline" size={18} color={colors.textDim} />
          </View>
          <View style={styles.headText}>
            <Text style={styles.title}>{t('account.localTitle')}</Text>
            <Text style={styles.desc}>{t('account.localDesc')}</Text>
          </View>
        </View>
      </Card>
    );
  }

  if (!loaded) {
    return (
      <Card style={[styles.card, styles.loadingCard]}>
        <ActivityIndicator color={colors.accent} size="small" />
      </Card>
    );
  }

  // ── 설정 + 로그아웃: 소셜 로그인 버튼 ───────────────────────────
  if (!session) {
    return (
      <Card style={styles.card}>
        <View style={styles.headRow}>
          <View style={[styles.iconWrap, styles.iconWrapAccent]}>
            <Ionicons name="cloud-upload-outline" size={18} color={colors.accent} />
          </View>
          <View style={styles.headText}>
            <Text style={styles.title}>{t('account.syncTitle')}</Text>
            <Text style={styles.desc}>{naverEnabled ? t('account.syncDescNaver') : t('account.syncDescBasic')}</Text>
          </View>
        </View>
        <SocialSignInRow syncing={syncing} onSignIn={(provider) => void signIn(provider)} naverEnabled={naverEnabled} />
        {syncing ? <Text style={styles.statusText}>{t('account.openingLogin')}</Text> : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </Card>
    );
  }

  // ── 로그인 후 ────────────────────────────────────────────────
  const displayName = profile.nickname || session.nickname || t('account.defaultNickname');
  const startEdit = () => {
    setDraft(profile.nickname || session.nickname || '');
    setEditing(true);
  };
  const saveNickname = () => {
    const next = draft.trim();
    setEditing(false);
    if (next !== profile.nickname) void updateNickname(next);
  };
  const confirmSignOut = () => {
    Alert.alert(t('account.signOutTitle'), t('account.signOutMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('account.logout'), style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  return (
    <Card style={styles.card}>
      <View style={styles.headRow}>
        <View style={[styles.iconWrap, styles.iconWrapAccent]}>
          <Ionicons name="cloud-done-outline" size={18} color={colors.accent} />
        </View>
        <View style={styles.headText}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>{t('account.signedInTitle')}</Text>
            <Chip
              label={ENTITLEMENT_LABELS[profile.entitlement]}
              tone={profile.entitlement === 'free' ? 'outline' : 'accentSoft'}
            />
          </View>

          {editing ? (
            <View style={styles.editRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                maxLength={MAX_NICKNAME_LENGTH}
                placeholder={t('account.nicknamePlaceholder')}
                placeholderTextColor={colors.textFaint}
                style={styles.input}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={saveNickname}
                accessibilityLabel={t('account.nicknameA11y')}
              />
              <Pressable onPress={saveNickname} accessibilityRole="button" accessibilityLabel={t('account.nicknameSaveA11y')} style={styles.miniBtn}>
                <Text style={styles.miniBtnText}>{t('common.save')}</Text>
              </Pressable>
              <Pressable onPress={() => setEditing(false)} accessibilityRole="button" accessibilityLabel={t('account.nicknameCancelA11y')} style={styles.miniBtn}>
                <Text style={styles.miniBtnText}>{t('common.cancel')}</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={startEdit}
              accessibilityRole="button"
              accessibilityLabel={t('account.nicknameChangeA11y')}
              style={styles.nameRow}
            >
              <Text style={styles.nameText} numberOfLines={1}>
                {displayName}
              </Text>
              <Ionicons name="pencil" size={12} color={colors.textDim} style={{ marginLeft: 6 }} />
            </Pressable>
          )}

          <Text style={styles.statusText}>
            {syncing ? t('account.syncing') : t('account.lastSynced', { at: formatSyncedAt(lastSyncedAt) })}
          </Text>
        </View>
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <View style={styles.actionRow}>
        <AppButton
          label={syncing ? t('account.syncing') : t('account.syncNow')}
          icon="sync-outline"
          small
          disabled={syncing}
          onPress={() => void syncNow()}
          style={styles.syncBtn}
        />
        <AppButton label={t('account.logout')} variant="surface" small onPress={confirmSignOut} style={styles.logoutBtn} />
      </View>

      {entitlementStatus && onOpenEntitlement ? (
        <View style={styles.entitlementBox}>
          <View style={styles.entitlementHead}>
            <Ionicons
              name={hasProAccess(entitlementStatus.tier) ? 'shield-checkmark' : 'lock-closed-outline'}
              size={14}
              color={hasProAccess(entitlementStatus.tier) ? colors.accent : colors.textDim}
            />
            <Text style={styles.entitlementTitle}>
              {hasProAccess(entitlementStatus.tier)
                ? t('account.usingTier', { tier: getEntitlementTierLabel(entitlementStatus.tier) })
                : t('account.partnerOrLifetime')}
            </Text>
          </View>
          {hasProAccess(entitlementStatus.tier) ? (
            <Text style={styles.entitlementDesc}>
              {entitlementStatus.tier === 'member_receipt'
                ? t('account.memberReceiptDesc')
                : t('account.lifetimeDesc', {
                    price: formatKrw(entitlementStatus.priceKrw),
                    priceLine: getProLifetimePriceLine(),
                  })}
            </Text>
          ) : (
            <>
              <Text style={styles.entitlementDesc}>
                {t('account.lockedDesc', {
                  price: formatKrw(entitlementStatus.priceKrw),
                  priceLine: getProLifetimePriceLine(),
                })}
              </Text>
              <View style={styles.actionRow}>
                {locale === 'ko' ? (
                  <AppButton
                    label={t('account.receiptBtn')}
                    icon="receipt-outline"
                    small
                    variant="secondary"
                    onPress={() => onOpenEntitlement('receipt')}
                    style={styles.syncBtn}
                  />
                ) : null}
                <AppButton
                  label={PRO_GATE_COPY.purchaseActionLabel}
                  icon="lock-open-outline"
                  small
                  onPress={() => onOpenEntitlement('pro')}
                  style={styles.logoutBtn}
                />
              </View>
            </>
          )}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: spacing.lg,
    padding: spacing.md + 2,
  },
  loadingCard: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  headText: {
    flex: 1,
    marginLeft: spacing.md,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapAccent: {
    backgroundColor: colors.accentMuted,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  desc: {
    color: colors.textDim,
    fontSize: 11.5,
    lineHeight: 17,
    marginTop: 4,
    fontWeight: '500',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    alignSelf: 'flex-start',
  },
  nameText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: -0.3,
    maxWidth: 200,
  },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    gap: 6,
  },
  input: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    fontSize: 13,
    fontWeight: '600',
  },
  miniBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  miniBtnText: {
    color: colors.text,
    fontSize: 11.5,
    fontWeight: '700',
  },
  statusText: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '500',
    marginTop: 5,
  },
  errorText: {
    color: colors.danger,
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: spacing.sm,
    lineHeight: 16,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  syncBtn: {
    flex: 1,
  },
  logoutBtn: {
    flex: 1,
  },
  entitlementBox: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  entitlementHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  entitlementTitle: {
    color: colors.text,
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  entitlementDesc: {
    color: colors.textDim,
    fontSize: 11.5,
    lineHeight: 17,
    marginTop: 5,
    fontWeight: '500',
  },
});
