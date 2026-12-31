/** 언어 설정 — 자동(기기 언어) / 한국어 / English 작은 세그먼트 스위처 (코치 탭 하단) */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { t } from '../i18n';
import { useLanguageOverride } from '../i18n/useI18n';
import type { LanguageOverride } from '../i18n/locale';

const OPTIONS: { key: LanguageOverride; labelKey: 'language.auto' | 'language.ko' | 'language.en' }[] = [
  { key: 'auto', labelKey: 'language.auto' },
  { key: 'ko', labelKey: 'language.ko' },
  { key: 'en', labelKey: 'language.en' },
];

export function LanguageSwitcher() {
  const [value, setValue] = useLanguageOverride();
  return (
    <View style={styles.card}>
      <View style={styles.headRow}>
        <Ionicons name="language-outline" size={16} color={colors.accent} />
        <Text style={styles.title}>{t('language.title')}</Text>
      </View>
      <View style={styles.segment} accessibilityRole="tablist">
        {OPTIONS.map((opt) => {
          const active = value === opt.key;
          return (
            <Pressable
              key={opt.key}
              onPress={() => setValue(opt.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={t(opt.labelKey)}
              style={[styles.option, active && styles.optionActive]}
            >
              <Text style={[styles.optionText, active && styles.optionTextActive]} numberOfLines={1}>
                {t(opt.labelKey)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.xl,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: spacing.sm },
  title: { color: colors.text, fontSize: 13.5, fontWeight: '800', letterSpacing: -0.2 },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    gap: 3,
  },
  option: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionActive: { backgroundColor: colors.accent },
  optionText: { color: colors.textDim, fontSize: 12.5, fontWeight: '700' },
  optionTextActive: { color: colors.accentText, fontWeight: '900' },
});
