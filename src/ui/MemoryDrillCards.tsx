/**
 * 암기 드릴 4종 선택 카드 + 드릴 종류 탭(암기 드릴 ↔ 가이드 드릴).
 *
 * - full   : 홈 화면 — '암기 드릴' 배지 · 난이도/추천 코치 태그 · 외울 시퀀스 한 줄 · 구성 배지 · '시작'
 * - compact: 타이머 화면(드릴 모드 대기 중) — 4종 중 하나를 골라 선택하는 카드
 *
 * 기존 PR #13 의 실시간 콜아웃 '가이드 드릴'(DrillCards)과 탭/배지로 명확히 구분한다.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { getCoach } from '../core/coaches';
import {
  DAILY_MEMORY_DIFFICULTIES,
  getDailyMemoryDifficultySpec,
  MEMORY_DRILLS,
  memorySequenceText,
  type DailyMemoryDifficulty,
  type DailyMemoryDrill,
  type MemoryDrillDefinition,
} from '../core/memoryDrills';
import { t, tKey } from '../i18n';
import type { DrillId, Level } from '../core/types';
import { AccessLockBadge, AppButton, Chip, CoachAvatar, type IconName } from './components';
import { SequenceChips } from './MemoryDrillUI';
import type { AccessLevel } from '../core/entitlement';

export type DrillKindTab = 'memory' | 'guide';

export interface DrillKindTabsProps {
  value: DrillKindTab;
  onChange: (value: DrillKindTab) => void;
  style?: object;
}

/** 암기 드릴(신호만) ↔ 가이드 드릴(실시간 콜아웃) 구분 탭 */
export function DrillKindTabs({ value, onChange, style }: DrillKindTabsProps) {
  const options: { key: DrillKindTab; label: string; icon: IconName }[] = [
    { key: 'memory', label: t('memoryCards.tab.memory'), icon: 'layers-outline' },
    { key: 'guide', label: t('memoryCards.tab.guide'), icon: 'barbell-outline' },
  ];
  return (
    <View style={[styles.tabs, style]}>
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <Pressable
            key={opt.key}
            onPress={() => onChange(opt.key)}
            accessibilityRole="button"
            accessibilityLabel={opt.key === 'memory' ? t('memoryCards.tab.memoryA11y') : t('memoryCards.tab.guideA11y')}
            accessibilityState={{ selected: active }}
            style={[styles.tabOption, active && styles.tabOptionActive]}
          >
            <Ionicons
              name={opt.icon}
              size={13}
              color={active ? colors.accentText : colors.textDim}
            />
            <Text style={[styles.tabText, active && styles.tabTextActive]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface DailyMemoryDrillCardProps {
  /** 오늘의 날짜 시드로 생성된 암기 드릴 */
  daily: DailyMemoryDrill;
  /** 지금 고른 난이도 칩 */
  difficulty: DailyMemoryDifficulty;
  onChangeDifficulty: (difficulty: DailyMemoryDifficulty) => void;
  /** '새 시퀀스 뽑기' — 같은 날에도 리롤 */
  onReroll: () => void;
  /** 브리핑(미리 듣기 → 시작)으로 오늘의 드릴 시작 */
  onStart: (daily: DailyMemoryDrill) => void;
  /** 잠금 배지·버튼 문구용 접근 등급 (기본 암기 드릴 잠금 정책과 동일) */
  getAccess?: (drillId: DrillId) => AccessLevel;
}

/** 'YYYY-MM-DD' → '12월 30일 (수)' (en: 'Wed, Dec 30') */
export function dailyDateLabel(dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const weekdayIndex = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return t('memoryCards.dailyDateLabel', {
    month: tKey(`month.${mo}`),
    day: d,
    weekday: tKey(`weekday.${weekdayIndex}`),
  });
}

/**
 * '📅 오늘의 암기 드릴' — 암기 드릴 탭 맨 위 카드.
 * 날짜(KST)+난이도+리롤로 결정론적 시퀀스를 만들고, 기존 브리핑 프리뷰 모달로 바로 훈련을 시작한다.
 */
export function DailyMemoryDrillCard({
  daily,
  difficulty,
  onChangeDifficulty,
  onReroll,
  onStart,
  getAccess,
}: DailyMemoryDrillCardProps) {
  const access = getAccess?.(daily.drill.id) ?? 'open';
  const locked = access !== 'open';
  return (
    <View style={styles.dailyCard} accessibilityLabel={t('memoryCards.dailyCardA11y', { title: t('memory.daily.title') })}>
      <View style={styles.dailyHead}>
        <View style={styles.dailyIcon}>
          <Text style={styles.dailyIconEmoji}>📅</Text>
        </View>
        <View style={styles.dailyHeadInfo}>
          <View style={styles.dailyTitleRow}>
            <Text style={styles.dailyTitle}>{t('memoryCards.dailyTitle')}</Text>
            <Chip label={daily.difficultyLabel} tone={difficultyTone(daily.drill.difficulty)} />
            <AccessLockBadge access={access} />
          </View>
          <Text style={styles.dailySub} numberOfLines={1}>
            {dailyDateLabel(daily.dateKey)} · {daily.rerollIndex > 0 ? t('memoryCards.rerolled', { n: daily.rerollIndex }) : t('memoryCards.defaultSequence')}
          </Text>
        </View>
      </View>

      <View style={styles.dailyDiffRow}>
        {DAILY_MEMORY_DIFFICULTIES.map((key) => {
          const spec = getDailyMemoryDifficultySpec(key);
          const active = key === difficulty;
          return (
            <Pressable
              key={key}
              onPress={() => onChangeDifficulty(key)}
              accessibilityRole="button"
              accessibilityLabel={t('memoryCards.difficultyA11y', { label: spec.chipLabel })}
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.dailyDiffChip,
                active && styles.dailyDiffChipActive,
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.dailyDiffChipText, active && styles.dailyDiffChipTextActive]}>
                {spec.chipLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.dailySeqBox}>
        <SequenceChips steps={daily.sequence} size="large" />
      </View>
      <Text style={styles.dailyHint}>{t('memoryCards.dailyHint', { length: daily.length })}</Text>

      <View style={styles.dailyActions}>
        <AppButton
          label={t('memoryCards.reroll')}
          variant="secondary"
          icon="shuffle-outline"
          onPress={onReroll}
          style={{ flex: 1 }}
        />
        <AppButton
          label={locked ? (access === 'pro_required' ? t('memoryCards.startPro') : t('memoryCards.startLogin')) : t('memoryCards.previewAndStart')}
          variant="primary"
          icon={locked ? 'lock-closed' : 'play'}
          onPress={() => onStart(daily)}
          style={{ flex: 1.25 }}
        />
      </View>
    </View>
  );
}

export interface MemoryDrillCardsProps {
  variant?: 'full' | 'compact';
  selectedDrillId?: DrillId | null;
  onSelect: (drill: MemoryDrillDefinition) => void;
  /** 드릴별 접근 등급 (로그인 전 / Pro 잠금 배지 표시용 · 없으면 모두 open) */
  getAccess?: (drillId: DrillId) => AccessLevel;
}

function difficultyTone(level: Level): 'accentSoft' | 'danger' | 'neutral' {
  if (level === 'advanced') return 'danger';
  if (level === 'intermediate') return 'accentSoft';
  return 'neutral';
}

function MemoryBadge({ small }: { small?: boolean }) {
  return (
    <View style={[styles.memoryBadge, small && styles.memoryBadgeSmall]}>
      <Ionicons name="layers-outline" size={small ? 9 : 10} color={colors.accent} />
      <Text style={[styles.memoryBadgeText, small && { fontSize: 9.5 }]}>{t('memoryCards.badge')}</Text>
    </View>
  );
}

export function MemoryDrillCards({ variant = 'full', selectedDrillId, onSelect, getAccess }: MemoryDrillCardsProps) {
  if (variant === 'compact') {
    return (
      <View style={styles.compactList}>
        {MEMORY_DRILLS.map((drill) => {
          const selected = selectedDrillId === drill.id;
          const coach = getCoach(drill.recommendedCoachId);
          return (
            <Pressable
              key={drill.id}
              onPress={() => onSelect(drill)}
              accessibilityRole="button"
              accessibilityLabel={t('memoryCards.selectA11y', { name: drill.name })}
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
                  <MemoryBadge small />
                  <AccessLockBadge access={getAccess?.(drill.id) ?? 'open'} small />
                </View>
                <Text style={styles.compactSequence} numberOfLines={1}>
                  {memorySequenceText(drill.sequence)}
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
      {MEMORY_DRILLS.map((drill) => {
        const coach = getCoach(drill.recommendedCoachId);
        const access = getAccess?.(drill.id) ?? 'open';
        return (
          <Pressable
            key={drill.id}
            onPress={() => onSelect(drill)}
            accessibilityRole="button"
            accessibilityLabel={t('memoryCards.startA11y', { name: drill.name })}
            style={({ pressed }) => [styles.fullCard, pressed && { opacity: 0.85 }]}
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
                  <MemoryBadge />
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
            <View style={styles.sequenceBox}>
              <Ionicons name="list-outline" size={12} color={colors.accent} style={{ marginRight: 5 }} />
              <Text style={styles.sequenceText}>{memorySequenceText(drill.sequence)}</Text>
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
                  {access === 'open' ? t('memoryCards.briefingAction') : access === 'pro_required' ? t('common.pro') : t('common.login')}
                </Text>
              </View>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // 오늘의 암기 드릴 카드
  dailyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.accent,
    padding: spacing.lg - 2,
    marginBottom: spacing.sm,
  },
  dailyHead: { flexDirection: 'row', alignItems: 'center' },
  dailyIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dailyIconEmoji: { fontSize: 18 },
  dailyHeadInfo: { flex: 1, marginLeft: spacing.md },
  dailyTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  dailyTitle: { color: colors.text, fontSize: 17.5, fontWeight: '900', letterSpacing: -0.4 },
  dailySub: { color: colors.textDim, fontSize: 11.5, fontWeight: '600', marginTop: 4 },
  dailyDiffRow: { flexDirection: 'row', gap: 6, marginTop: spacing.md },
  dailyDiffChip: {
    flex: 1,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    paddingVertical: 7,
    alignItems: 'center',
  },
  dailyDiffChipActive: { borderColor: colors.accent, backgroundColor: colors.accentMuted },
  dailyDiffChipText: { color: colors.textDim, fontSize: 12, fontWeight: '800' },
  dailyDiffChipTextActive: { color: colors.accent, fontWeight: '900' },
  dailySeqBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.sm + 2,
    marginTop: spacing.sm + 2,
  },
  dailyHint: { color: colors.textDim, fontSize: 11.5, lineHeight: 17, fontWeight: '500', marginTop: spacing.sm },
  dailyActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },

  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    gap: 3,
    marginBottom: spacing.md,
  },
  tabOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
  },
  tabOptionActive: { backgroundColor: colors.accent },
  tabText: { color: colors.textDim, fontSize: 12.5, fontWeight: '700', marginLeft: 5 },
  tabTextActive: { color: colors.accentText, fontWeight: '900' },
  memoryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentMuted,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  memoryBadgeSmall: { paddingHorizontal: 6, paddingVertical: 2 },
  memoryBadgeText: {
    color: colors.accent,
    fontSize: 10,
    fontWeight: '900',
    marginLeft: 3,
    letterSpacing: -0.1,
  },
  fullList: { gap: spacing.sm },
  fullCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg - 2,
  },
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
  sequenceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginTop: spacing.sm,
  },
  sequenceText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
    lineHeight: 17,
  },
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
  compactTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  compactName: { color: colors.text, fontSize: 14.5, fontWeight: '800', letterSpacing: -0.3 },
  compactSequence: { color: colors.text, fontSize: 11, marginTop: 4, fontWeight: '600' },
  compactMetaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 5 },
  compactMeta: { color: colors.textFaint, fontSize: 10.5, fontWeight: '600', marginLeft: 4, flexShrink: 1 },
});
