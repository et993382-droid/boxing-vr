/**
 * 홈 화면 — 인사 + 오늘의 코치 + 스트릭/이번 주 차트 + 원클릭 빠른 시작 루틴 4종.
 */

import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { colors, radius, spacing } from '../theme';
import { getCoach } from '../core/coaches';
import { greetingForHour } from '../core/metrics';
import { getQuickRoutines, routineDurationLabel, type Routine } from '../core/routines';
import type { DrillDefinition } from '../core/drills';
import {
  generateDailyMemoryDrill,
  toKstDateKey,
  type DailyMemoryDifficulty,
  type DailyMemoryDrill,
  type MemoryDrillDefinition,
} from '../core/memoryDrills';
import { computeCurrentStreak, getWeekDays, toDateKey } from '../core/streak';
import type { CoachId, DrillId, Session } from '../core/types';
import {
  formatKrw,
  getEntitlementTierLabel,
  getProLifetimePriceLine,
  hasProAccess,
  type AccessLevel,
  type EntitlementStatus,
} from '../core/entitlement';
import { t, tKey } from '../i18n';
import { AccessLockBadge, Card, Chip, CoachAvatar, SectionHeader, type IconName } from './components';
import { DrillCards } from './DrillCards';
import { DrillKindTabs, DailyMemoryDrillCard, MemoryDrillCards, type DrillKindTab } from './MemoryDrillCards';

export interface HomeScreenProps {
  selectedCoachId: CoachId;
  sessions: Session[];
  onStartRoutine: (routine: Routine) => void;
  /** 복싱 가이드 드릴 4종 카드에서 바로 시작 */
  onStartDrill: (drill: DrillDefinition) => void;
  /** 암기 드릴 4종 카드에서 브리핑을 보고 시작 */
  onStartMemoryDrill: (drill: MemoryDrillDefinition) => void;
  /** '📅 오늘의 암기 드릴' 카드에서 브리핑을 보고 시작 (날짜 시드 시퀀스) */
  onStartDailyMemoryDrill?: (daily: DailyMemoryDrill) => void;
  onOpenCoach: () => void;
  /** 자율 쉐도우(코치 없음) 타이머를 설정 가능한 대기 상태로 열기 */
  onOpenFreeShadow: () => void;
  /** 클라우드(.env) 설정 완료 여부 — false 면 엔타이틀먼트 UI 숨김(로컬 저장 모드 그대로) */
  cloudConfigured?: boolean;
  /** 현재 엔타이틀먼트 등급 */
  entitlement?: EntitlementStatus;
  /** 루틴 카드 잠금 배지용 접근 등급 */
  getRoutineAccess?: (routineId: string) => AccessLevel;
  /** 드릴 카드 잠금 배지용 접근 등급 */
  getDrillAccess?: (drillId: DrillId) => AccessLevel;
  /** Pro / 회원 영수증 인증 모달 열기 */
  onOpenEntitlement?: () => void;
}

const ROUTINE_ICONS: Record<string, IconName> = {
  'shadow-beginner': 'body-outline',
  'standard-boxing': 'flame-outline',
  'hiit-storm': 'flash-outline',
  'sparring-prep': 'shield-checkmark-outline',
};

export function HomeScreen({
  selectedCoachId,
  sessions,
  onStartRoutine,
  onStartDrill,
  onStartMemoryDrill,
  onStartDailyMemoryDrill,
  onOpenCoach,
  onOpenFreeShadow,
  cloudConfigured = false,
  entitlement,
  getRoutineAccess,
  getDrillAccess,
  onOpenEntitlement,
}: HomeScreenProps) {
  const { width } = useWindowDimensions();
  const [drillTab, setDrillTab] = useState<DrillKindTab>('memory');
  // 오늘의 암기 드릴 — KST 날짜 + 난이도 + 리롤 횟수로 결정론적 시퀀스를 만든다
  const [dailyDifficulty, setDailyDifficulty] = useState<DailyMemoryDifficulty>('normal');
  const [dailyReroll, setDailyReroll] = useState(0);
  const coach = getCoach(selectedCoachId);
  const today = new Date();
  const todayKey = toDateKey(today);
  const dailyDateKey = toKstDateKey(today);
  const dailyDrill = useMemo(
    () => generateDailyMemoryDrill(dailyDateKey, dailyDifficulty, dailyReroll),
    [dailyDateKey, dailyDifficulty, dailyReroll],
  );
  const handleChangeDailyDifficulty = (next: DailyMemoryDifficulty) => {
    setDailyDifficulty(next);
    // 난이도를 바꾸면 그 난이도의 오늘 기본 시퀀스(reroll 0)부터 보여 준다
    setDailyReroll(0);
  };
  const week = getWeekDays(sessions, todayKey);
  const streak = computeCurrentStreak(sessions, todayKey);
  const weekRounds = week.reduce((sum, d) => sum + d.rounds, 0);
  const maxRounds = Math.max(1, ...week.map((d) => d.rounds));

  const contentWidth = width - spacing.xl * 2;
  const cardWidth = Math.floor((contentWidth - spacing.md) / 2);
  const chartWidth = Math.max(140, Math.min(205, width - 196));
  const chartHeight = 84;
  const chartBaseline = 58;
  const groupW = chartWidth / 7;
  const barW = Math.min(14, groupW * 0.5);

  const dateLabel = t('date.monthDay', { month: tKey(`month.${today.getMonth() + 1}`), day: today.getDate() });

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* 헤더 */}
      <View style={styles.topRow}>
        <Text style={styles.eyebrow}>{t('brand.name')}</Text>
        <Text style={styles.date}>{dateLabel}</Text>
      </View>
      <Text style={styles.greeting}>{greetingForHour(today.getHours())},</Text>
      <Text style={styles.title}>
        {t('home.titlePrefix')}
        <Text style={styles.titleAccent}>{t('home.titleAccent')}</Text>
        {t('home.titleSuffix')}
      </Text>

      {/* 오늘의 코치 */}
      <Card onPress={onOpenCoach} accessibilityLabel={t('home.changeCoachA11y')} style={styles.coachCard}>
        <View style={styles.coachRow}>
          <CoachAvatar coachId={coach.id} size={68} />
          <View style={styles.coachInfo}>
            <Text style={styles.coachCaption}>{t('home.coachCaption')}</Text>
            <View style={styles.coachNameRow}>
              <Text style={styles.coachName}>{coach.name}</Text>
              <Chip
                label={coach.style}
                tone={coach.id === 'gwanjang' ? 'danger' : 'accentSoft'}
                style={{ marginLeft: 8 }}
              />
            </View>
            <Text style={styles.coachTagline} numberOfLines={2}>
              “{coach.tagline}”
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.textFaint} />
        </View>
      </Card>

      {/* 스트릭 + 이번 주 */}
      <Card style={styles.streakCard}>
        <View style={styles.streakRow}>
          <View style={styles.streakLeft}>
            <View style={styles.streakNumberRow}>
              <Text style={styles.streakFlame}>🔥</Text>
              <Text style={styles.streakNumber}>{streak}</Text>
              <Text style={styles.streakUnit}>{t('home.streakUnit')}</Text>
            </View>
            <Text style={styles.streakLabel}>{t('home.streakLabel')}</Text>
            <Text style={styles.weekTotal}>{t('home.weekTotal', { rounds: weekRounds })}</Text>
          </View>

          <View style={{ width: chartWidth, height: chartHeight }}>
            <Svg width={chartWidth} height={chartHeight}>
              {week.map((day, i) => {
                const barH = day.rounds > 0 ? Math.max(6, (day.rounds / maxRounds) * 46) : 4;
                const x = i * groupW + (groupW - barW) / 2;
                const y = chartBaseline - barH;
                const fill = day.isToday ? colors.accent : day.rounds > 0 ? '#6F7F1F' : colors.track;
                return (
                  <React.Fragment key={day.dateKey}>
                    {day.rounds > 0 ? (
                      <SvgText
                        x={x + barW / 2}
                        y={y - 5}
                        fontSize="9"
                        fontWeight="700"
                        fill={day.isToday ? colors.accent : colors.textDim}
                        textAnchor="middle"
                      >
                        {day.rounds}
                      </SvgText>
                    ) : null}
                    <Rect x={x} y={y} width={barW} height={barH} rx={5} fill={fill} />
                    <SvgText
                      x={i * groupW + groupW / 2}
                      y={chartBaseline + 18}
                      fontSize="10"
                      fontWeight={day.isToday ? '800' : '600'}
                      fill={day.isToday ? colors.accent : colors.textDim}
                      textAnchor="middle"
                    >
                      {day.label}
                    </SvgText>
                  </React.Fragment>
                );
              })}
            </Svg>
          </View>
        </View>
      </Card>

      {/* 원투레이너 Pro / 회원 영수증 인증 진입 (클라우드 설정 시에만) */}
      {cloudConfigured && onOpenEntitlement ? (
        <Card
          onPress={onOpenEntitlement}
          accessibilityLabel={t('home.proA11y')}
          style={styles.proCard}
        >
          <View style={styles.proRow}>
            <View style={[styles.proIcon, hasProAccess(entitlement?.tier ?? 'free') && styles.proIconActive]}>
              <Ionicons
                name={hasProAccess(entitlement?.tier ?? 'free') ? 'shield-checkmark' : 'lock-closed-outline'}
                size={18}
                color={colors.accent}
              />
            </View>
            <View style={styles.proInfo}>
              <View style={styles.proTitleRow}>
                <Text style={styles.proTitle}>{t('brand.pro')}</Text>
                <Chip
                  label={getEntitlementTierLabel(entitlement?.tier ?? 'free')}
                  tone={hasProAccess(entitlement?.tier ?? 'free') ? 'accentSoft' : 'outline'}
                  style={{ marginLeft: 8 }}
                />
              </View>
              <Text style={styles.proSub} numberOfLines={2}>
                {hasProAccess(entitlement?.tier ?? 'free')
                  ? t('home.proUnlocked')
                  : t('home.proLocked', {
                      price: formatKrw(entitlement?.priceKrw ?? 4900),
                      priceLine: getProLifetimePriceLine(),
                    })}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textFaint} />
          </View>
        </Card>
      ) : null}

      {/* 빠른 시작 */}
      <SectionHeader
        title={t('home.quickStart')}
        subtitle={t('home.quickStartSub')}
        style={{ marginTop: spacing.xxl }}
      />
      <View style={styles.grid}>
        {getQuickRoutines().map((routine) => {
          const isHiit = routine.id === 'hiit-storm';
          const tint = isHiit ? colors.danger : colors.accent;
          const tintBg = isHiit ? colors.dangerMuted : colors.accentMuted;
          const access = getRoutineAccess?.(routine.id) ?? 'open';
          return (
            <Card
              key={routine.id}
              onPress={() => onStartRoutine(routine)}
              accessibilityLabel={t('home.routineStartA11y', { name: routine.name })}
              style={[styles.routineCard, { width: cardWidth }]}
            >
              <View style={styles.routineTop}>
                <View style={[styles.routineIcon, { backgroundColor: tintBg }]}>
                  <Ionicons name={ROUTINE_ICONS[routine.id] ?? 'flame-outline'} size={19} color={tint} />
                </View>
                <View style={styles.routineBadges}>
                  <AccessLockBadge access={access} small />
                  <Chip label={routine.tag} tone={isHiit ? 'danger' : 'accentSoft'} />
                </View>
              </View>
              <View>
                <Text style={styles.routineName}>{routine.name}</Text>
                <Text style={styles.routineSub} numberOfLines={1}>
                  {routine.subtitle}
                </Text>
                <View style={styles.routineMetaRow}>
                  <Text style={styles.routineMeta}>{routineDurationLabel(routine.config)}</Text>
                  <View style={[styles.routineStart, { backgroundColor: tintBg }]}>
                    <Ionicons name={access === 'open' ? 'play' : 'lock-closed'} size={12} color={tint} />
                  </View>
                </View>
                <Text style={styles.routineRest}>
                  {routine.config.restSec > 0 ? t('home.restSeconds', { sec: routine.config.restSec }) : t('home.noRest')}
                </Text>
              </View>
            </Card>
          );
        })}
      </View>

      {/* 복싱 드릴 — 암기 드릴(시퀀스 먼저 · 신호만) ↔ 가이드 드릴(실시간 콜아웃) 탭으로 구분 */}
      <SectionHeader
        title={t('home.drillsTitle')}
        subtitle={t('home.drillsSub')}
        style={{ marginTop: spacing.xxl }}
      />
      <DrillKindTabs value={drillTab} onChange={setDrillTab} />
      {drillTab === 'memory' ? (
        <>
          {onStartDailyMemoryDrill ? (
            <DailyMemoryDrillCard
              daily={dailyDrill}
              difficulty={dailyDifficulty}
              onChangeDifficulty={handleChangeDailyDifficulty}
              onReroll={() => setDailyReroll((n) => n + 1)}
              onStart={onStartDailyMemoryDrill}
              getAccess={getDrillAccess}
            />
          ) : null}
          <MemoryDrillCards variant="full" onSelect={onStartMemoryDrill} getAccess={getDrillAccess} />
        </>
      ) : (
        <DrillCards variant="full" onSelect={onStartDrill} getAccess={getDrillAccess} />
      )}

      {/* 자율 쉐도우 — 코치 개입 없이 벨 소리만으로 내 페이스 타이머 */}
      <Card
        onPress={onOpenFreeShadow}
        accessibilityLabel={t('home.freeShadowA11y')}
        style={styles.freeCard}
      >
        <View style={styles.freeRow}>
          <View style={styles.freeIcon}>
            <Ionicons name="mic-off-outline" size={19} color={colors.accent} />
          </View>
          <View style={styles.freeInfo}>
            <View style={styles.freeTitleRow}>
              <Text style={styles.freeTitle}>{t('home.freeShadowTitle')}</Text>
              <Chip label={t('home.freeShadowChip')} tone="accentSoft" style={{ marginLeft: 8 }} />
            </View>
            <Text style={styles.freeSub} numberOfLines={2}>
              {t('home.freeShadowSub')}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.textFaint} />
        </View>
      </Card>

      <Text style={styles.footer}>{t('home.footer')}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.xxxl },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  date: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  greeting: {
    color: colors.textDim,
    fontSize: 15,
    fontWeight: '600',
    marginTop: spacing.xl,
  },
  title: {
    color: colors.text,
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: -0.8,
    marginTop: 4,
  },
  titleAccent: { color: colors.accent },
  coachCard: { marginTop: spacing.xl, padding: spacing.lg },
  coachRow: { flexDirection: 'row', alignItems: 'center' },
  coachInfo: { flex: 1, marginLeft: spacing.md + 2 },
  coachCaption: { color: colors.textDim, fontSize: 11, fontWeight: '700', letterSpacing: 0.4 },
  coachNameRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3, flexWrap: 'wrap' },
  coachName: { color: colors.text, fontSize: 19, fontWeight: '900', letterSpacing: -0.4 },
  coachTagline: { color: colors.textDim, fontSize: 12, marginTop: 6, lineHeight: 17, fontWeight: '500' },
  streakCard: { marginTop: spacing.md, padding: spacing.lg },
  streakRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  streakLeft: { width: 100 },
  streakNumberRow: { flexDirection: 'row', alignItems: 'flex-end' },
  streakFlame: { fontSize: 20, marginBottom: 4 },
  streakNumber: {
    color: colors.text,
    fontSize: 32,
    fontWeight: '900',
    marginLeft: 4,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  streakUnit: { color: colors.textDim, fontSize: 14, fontWeight: '700', marginLeft: 3, marginBottom: 5 },
  streakLabel: { color: colors.text, fontSize: 13, fontWeight: '700', marginTop: 2 },
  weekTotal: { color: colors.textDim, fontSize: 11, marginTop: 4, fontWeight: '500' },
  routineBadges: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  proCard: { marginTop: spacing.md, padding: spacing.md + 2 },
  proRow: { flexDirection: 'row', alignItems: 'center' },
  proIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  proIconActive: { backgroundColor: colors.accentMuted },
  proInfo: { flex: 1, marginLeft: spacing.md },
  proTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  proTitle: { color: colors.text, fontSize: 15, fontWeight: '900', letterSpacing: -0.3 },
  proSub: { color: colors.textDim, fontSize: 11.5, marginTop: 4, fontWeight: '500', lineHeight: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  routineCard: { minHeight: 168, padding: spacing.lg - 2, justifyContent: 'space-between' },
  routineTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  routineIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routineName: { color: colors.text, fontSize: 17, fontWeight: '800', letterSpacing: -0.4 },
  routineSub: { color: colors.textDim, fontSize: 11, marginTop: 4, fontWeight: '500' },
  routineMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  routineMeta: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  routineStart: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routineRest: { color: colors.textDim, fontSize: 11, marginTop: 3, fontWeight: '500' },
  freeCard: { marginTop: spacing.md, padding: spacing.lg - 2 },
  freeRow: { flexDirection: 'row', alignItems: 'center' },
  freeIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  freeInfo: { flex: 1, marginLeft: spacing.md },
  freeTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  freeTitle: { color: colors.text, fontSize: 16, fontWeight: '800', letterSpacing: -0.4 },
  freeSub: { color: colors.textDim, fontSize: 11.5, marginTop: 4, fontWeight: '500', lineHeight: 16 },
  footer: {
    color: colors.textFaint,
    fontSize: 11,
    textAlign: 'center',
    marginTop: spacing.xxl,
    lineHeight: 17,
  },
});
