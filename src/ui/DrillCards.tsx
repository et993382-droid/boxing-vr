/**
 * 복싱 드릴 4종 선택 카드.
 *
 * - full   : 홈 화면 — 난이도/추천 코치 태그 · 한 줄 설명 · 구성 배지 · '시작' 액션을 담은 큰 카드
 * - compact: 타이머 화면(드릴 모드 대기 중) — 4종 중 하나를 골라 선택하는 카드
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { getCoach } from '../core/coaches';
import { DRILLS, type DrillDefinition } from '../core/drills';
import type { DrillId, Level } from '../core/types';
import { AccessLockBadge, Card, Chip, CoachAvatar, type IconName } from './components';
import type { AccessLevel } from '../core/entitlement';
import { t } from '../i18n';

export interface DrillCardsProps {
  variant?: 'full' | 'compact';
  selectedDrillId?: DrillId | null;
  onSelect: (drill: DrillDefinition) => void;
  /** 드릴별 접근 등급 (로그인 전 / Pro 잠금 배지 표시용 · 없으면 모두 open) */
  getAccess?: (drillId: DrillId) => AccessLevel;
}

function difficultyTone(level: Level): 'accentSoft' | 'danger' | 'neutral' {
  if (level === 'advanced') return 'danger';
  if (level === 'intermediate') return 'accentSoft';
  return 'neutral';
}

export function DrillCards({ variant = 'full', selectedDrillId, onSelect, getAccess }: DrillCardsProps) {
  if (variant === 'compact') {
    return (
      <View style={styles.compactList}>
        {DRILLS.map((drill) => {
          const selected = selectedDrillId === drill.id;
          const coach = getCoach(drill.recommendedCoachId);
          return (
            <Pressable
              key={drill.id}
              onPress={() => onSelect(drill)}
              accessibilityRole="button"
              accessibilityLabel={t('drillCards.selectA11y', { name: drill.name })}
              accessibilityState={{ selected }}
              style={({ pressed }) => [
                styles.compactCard,
                selected && styles.compactCardSelected,
                pressed && { opacity: 0.82 },
              ]}
            >
              <View style={[styles.compactIcon, selected && styles.compactIconSelected]}>
                <Ionicons
                  name={drill.icon as IconName}
                  size={17}
                  color={selected ? colors.accentText : colors.accent}
                />
              </View>
              <View style={styles.compactInfo}>
                <View style={styles.compactTitleRow}>
                  <Text style={styles.compactName} numberOfLines={1}>
                    {drill.name}
                  </Text>
                  <Chip label={drill.difficultyLabel} tone={difficultyTone(drill.difficulty)} />
                  <AccessLockBadge access={getAccess?.(drill.id) ?? 'open'} small />
                </View>
                <Text style={styles.compactSub} numberOfLines={1}>
                  {drill.subtitle}
                </Text>
                <View style={styles.compactMetaRow}>
                  <CoachAvatar coachId={coach.id} size={14} />
                  <Text style={styles.compactMeta} numberOfLines={1}>
                    {t('combo.recommendedBy', { coach: coach.name })} · {drill.compositionBadge}
                  </Text>
                </View>
              </View>
              <Ionicons
                name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={selected ? colors.accent : colors.textFaint}
              />
            </Pressable>
          );
        })}
      </View>
    );
  }

  return (
    <View style={styles.fullList}>
      {DRILLS.map((drill) => {
        const coach = getCoach(drill.recommendedCoachId);
        const access = getAccess?.(drill.id) ?? 'open';
        return (
          <Card
            key={drill.id}
            onPress={() => onSelect(drill)}
            accessibilityLabel={t('drillCards.startA11y', { name: drill.name })}
            style={styles.fullCard}
          >
            <View style={styles.fullTop}>
              <View style={styles.fullIcon}>
                <Ionicons name={drill.icon as IconName} size={19} color={colors.accent} />
              </View>
              <View style={styles.fullTitleWrap}>
                <View style={styles.fullTitleRow}>
                  <Text style={styles.fullName} numberOfLines={1}>
                    {drill.name}
                  </Text>
                  <Chip label={drill.difficultyLabel} tone={difficultyTone(drill.difficulty)} />
                  <AccessLockBadge access={access} />
                </View>
                <View style={styles.fullCoachRow}>
                  <CoachAvatar coachId={coach.id} size={18} />
                  <Text style={styles.fullCoachText} numberOfLines={1}>
                    {t('combo.recommendedBy', { coach: coach.name })} · {coach.style}
                  </Text>
                </View>
              </View>
            </View>
            <Text style={styles.fullSub}>{drill.subtitle}</Text>
            <View style={styles.fullFooter}>
              <View style={styles.fullBadge}>
                <Ionicons name="timer-outline" size={12} color={colors.textDim} />
                <Text style={styles.fullBadgeText}>{drill.compositionBadge}</Text>
              </View>
              <View style={styles.fullStart}>
                <Ionicons name={access === 'open' ? 'play' : 'lock-closed'} size={12} color={colors.accentText} />
                <Text style={styles.fullStartText}>
                  {access === 'open' ? t('common.start') : access === 'pro_required' ? t('common.pro') : t('common.login')}
                </Text>
              </View>
            </View>
          </Card>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fullList: { gap: spacing.sm },
  fullCard: { padding: spacing.lg - 2 },
  fullTop: { flexDirection: 'row', alignItems: 'center' },
  fullIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullTitleWrap: { flex: 1, marginLeft: spacing.md },
  fullTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  fullName: { color: colors.text, fontSize: 16.5, fontWeight: '900', letterSpacing: -0.4 },
  fullCoachRow: { flexDirection: 'row', alignItems: 'center', marginTop: 5 },
  fullCoachText: { color: colors.textDim, fontSize: 11.5, fontWeight: '600', marginLeft: 5, flexShrink: 1 },
  fullSub: { color: colors.textDim, fontSize: 12, lineHeight: 17.5, fontWeight: '500', marginTop: spacing.sm },
  fullFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
  },
  fullBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: colors.border,
    flexShrink: 1,
  },
  fullBadgeText: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '700',
    marginLeft: 5,
    fontVariant: ['tabular-nums'],
  },
  fullStart: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 13,
    paddingVertical: 7,
    marginLeft: spacing.sm,
  },
  fullStartText: { color: colors.accentText, fontSize: 12, fontWeight: '900', marginLeft: 4 },
  compactList: { gap: spacing.sm },
  compactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  compactCardSelected: { borderColor: colors.accent, backgroundColor: colors.surfaceAlt },
  compactIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactIconSelected: { backgroundColor: colors.accent },
  compactInfo: { flex: 1, marginLeft: spacing.md, marginRight: spacing.sm },
  compactTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  compactName: { color: colors.text, fontSize: 14.5, fontWeight: '800', letterSpacing: -0.3 },
  compactSub: { color: colors.textDim, fontSize: 11, marginTop: 3, fontWeight: '500' },
  compactMetaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 5 },
  compactMeta: { color: colors.textFaint, fontSize: 10.5, fontWeight: '600', marginLeft: 4, flexShrink: 1 },
});
