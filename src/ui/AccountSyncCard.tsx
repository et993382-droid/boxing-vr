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
import { useCloudSync } from '../sync/useCloudSync';
import { AppButton, Card, Chip } from './components';

export interface AccountSyncCardProps {
  data: SyncableLocalData;
  onApplySyncedData: (patch: SyncedDataPatch) => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatSyncedAt(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '아직 없음';
  const d = new Date(ts);
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function AccountSyncCard({ data, onApplySyncedData }: AccountSyncCardProps) {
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
  } = useCloudSync({ data, onApplySyncedData });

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
            <Text style={styles.title}>클라우드 연결 전 · 로컬 저장 모드</Text>
            <Text style={styles.desc}>
              기록은 이 기기에만 저장돼요. 로그인 없이도 모든 기능을 그대로 쓸 수 있어요.
            </Text>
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
            <Text style={styles.title}>클라우드 동기화</Text>
            <Text style={styles.desc}>
              {naverEnabled ? 'Google · 카카오 · 네이버로 시작하면' : 'Google 또는 카카오로 시작하면'} 운동 기록·스트릭·내 콤보가 기기 간에 이어져요.
            </Text>
          </View>
        </View>
        <View style={styles.providerRow}>
          <Pressable
            onPress={() => void signIn('Google')}
            disabled={syncing}
            accessibilityRole="button"
            accessibilityLabel="Google로 시작"
            accessibilityState={{ disabled: syncing }}
            style={({ pressed }) => [styles.providerBtn, styles.googleBtn, pressed && styles.pressed, syncing && styles.disabled]}
          >
            <Ionicons name="logo-google" size={14} color="#1F1F1F" />
            <Text style={[styles.providerText, { color: '#1F1F1F' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
              Google로 시작
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void signIn('Kakao')}
            disabled={syncing}
            accessibilityRole="button"
            accessibilityLabel="카카오로 시작"
            accessibilityState={{ disabled: syncing }}
            style={({ pressed }) => [styles.providerBtn, styles.kakaoBtn, pressed && styles.pressed, syncing && styles.disabled]}
          >
            <Ionicons name="chatbubble-ellipses" size={14} color="#191600" />
            <Text style={[styles.providerText, { color: '#191600' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
              카카오로 시작
            </Text>
          </Pressable>
          {naverEnabled ? (
            <Pressable
              onPress={() => void signIn('Naver')}
              disabled={syncing}
              accessibilityRole="button"
              accessibilityLabel="네이버로 시작"
              accessibilityState={{ disabled: syncing }}
              style={({ pressed }) => [styles.providerBtn, styles.naverBtn, pressed && styles.pressed, syncing && styles.disabled]}
            >
              <Text style={styles.naverLogo}>N</Text>
              <Text style={[styles.providerText, { color: '#FFFFFF' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                네이버로 시작
              </Text>
            </Pressable>
          ) : null}
        </View>
        {syncing ? <Text style={styles.statusText}>로그인 화면 여는 중…</Text> : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </Card>
    );
  }

  // ── 로그인 후 ────────────────────────────────────────────────
  const displayName = profile.nickname || session.nickname || '복서';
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
    Alert.alert('로그아웃', '로그아웃해도 이 기기에 저장된 기록은 그대로 남아요.', [
      { text: '취소', style: 'cancel' },
      { text: '로그아웃', style: 'destructive', onPress: () => void signOut() },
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
            <Text style={styles.title}>클라우드 동기화 켜짐</Text>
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
                placeholder="닉네임"
                placeholderTextColor={colors.textFaint}
                style={styles.input}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={saveNickname}
                accessibilityLabel="닉네임"
              />
              <Pressable onPress={saveNickname} accessibilityRole="button" accessibilityLabel="닉네임 저장" style={styles.miniBtn}>
                <Text style={styles.miniBtnText}>저장</Text>
              </Pressable>
              <Pressable onPress={() => setEditing(false)} accessibilityRole="button" accessibilityLabel="닉네임 편집 취소" style={styles.miniBtn}>
                <Text style={styles.miniBtnText}>취소</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={startEdit}
              accessibilityRole="button"
              accessibilityLabel="닉네임 변경"
              style={styles.nameRow}
            >
              <Text style={styles.nameText} numberOfLines={1}>
                {displayName}
              </Text>
              <Ionicons name="pencil" size={12} color={colors.textDim} style={{ marginLeft: 6 }} />
            </Pressable>
          )}

          <Text style={styles.statusText}>
            {syncing ? '동기화 중…' : `마지막 동기화 · ${formatSyncedAt(lastSyncedAt)}`}
          </Text>
        </View>
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <View style={styles.actionRow}>
        <AppButton
          label={syncing ? '동기화 중…' : '지금 동기화'}
          icon="sync-outline"
          small
          disabled={syncing}
          onPress={() => void syncNow()}
          style={styles.syncBtn}
        />
        <AppButton label="로그아웃" variant="surface" small onPress={confirmSignOut} style={styles.logoutBtn} />
      </View>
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
  providerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  providerBtn: {
    flexGrow: 1,
    flexBasis: 88,
    minHeight: 44,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  googleBtn: {
    backgroundColor: '#FFFFFF',
  },
  kakaoBtn: {
    backgroundColor: '#FEE500',
  },
  naverBtn: {
    backgroundColor: '#03C75A',
  },
  naverLogo: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
    lineHeight: 16,
    marginRight: 5,
  },
  providerText: {
    fontSize: 12.5,
    fontWeight: '800',
    marginLeft: 4,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  pressed: {
    opacity: 0.82,
  },
  disabled: {
    opacity: 0.5,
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
});
