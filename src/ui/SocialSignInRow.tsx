/**
 * 소셜 로그인 버튼 줄 — Google · 카카오 (+ EXPO_PUBLIC_ENABLE_NAVER=true 면 네이버).
 * 기록 탭의 AccountSyncCard 와 로그인 유도 모달(EntitlementGateModal)이 함께 쓴다.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { radius, spacing } from '../theme';
import type { SocialProvider } from '../auth/oauth';
import { t } from '../i18n';

export interface SocialSignInRowProps {
  syncing: boolean;
  onSignIn: (provider: SocialProvider) => void;
  naverEnabled: boolean;
}

export function SocialSignInRow({ syncing, onSignIn, naverEnabled }: SocialSignInRowProps) {
  return (
    <View style={styles.providerRow}>
      <Pressable
        onPress={() => onSignIn('Google')}
        disabled={syncing}
        accessibilityRole="button"
        accessibilityLabel={t('auth.startGoogle')}
        accessibilityState={{ disabled: syncing }}
        style={({ pressed }) => [styles.providerBtn, styles.googleBtn, pressed && styles.pressed, syncing && styles.disabled]}
      >
        <Ionicons name="logo-google" size={14} color="#1F1F1F" />
        <Text style={[styles.providerText, { color: '#1F1F1F' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
          {t('auth.startGoogle')}
        </Text>
      </Pressable>
      <Pressable
        onPress={() => onSignIn('Kakao')}
        disabled={syncing}
        accessibilityRole="button"
        accessibilityLabel={t('auth.startKakao')}
        accessibilityState={{ disabled: syncing }}
        style={({ pressed }) => [styles.providerBtn, styles.kakaoBtn, pressed && styles.pressed, syncing && styles.disabled]}
      >
        <Ionicons name="chatbubble-ellipses" size={14} color="#191600" />
        <Text style={[styles.providerText, { color: '#191600' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
          {t('auth.startKakao')}
        </Text>
      </Pressable>
      {naverEnabled ? (
        <Pressable
          onPress={() => onSignIn('Naver')}
          disabled={syncing}
          accessibilityRole="button"
          accessibilityLabel={t('auth.startNaver')}
          accessibilityState={{ disabled: syncing }}
          style={({ pressed }) => [styles.providerBtn, styles.naverBtn, pressed && styles.pressed, syncing && styles.disabled]}
        >
          <Text style={styles.naverLogo}>N</Text>
          <Text style={[styles.providerText, { color: '#FFFFFF' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
            {t('auth.startNaver')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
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
});
