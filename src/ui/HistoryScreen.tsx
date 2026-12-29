/**
 * 기록 화면 — 2×2 요약 지표, 최근 7일 라운드/시간 차트, 세션 히스토리, 기록 초기화.
 */

import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';
import { colors, radius, spacing } from '../theme';
import {
  formatClockShort,
  formatDuration,
  formatSessionDate,
  summarizeSessions,
} from '../core/metrics';
import { getLast7Days, toDateKey, type RecentDay } from '../core/streak';
import { isFreeShadowRoutineName } from '../core/freeShadow';
import { isMemoryDrillId } from '../core/drillIds';
import type { CoachId, Combo, Session } from '../core/types';
import type { SyncedDataPatch } from '../core/storage';
import type { EntitlementStatus } from '../core/entitlement';
import type { CloudSyncController } from '../sync/useCloudSync';
import { AppButton, Card, Chip, CoachAvatar, MetricCard, SectionHeader } from './components';
import { AccountSyncCard } from './AccountSyncCard';

export interface HistoryScreenProps {
  sessions: Session[];
  customCombos: Combo[];
  selectedCoachId: CoachId;
  onApplySyncedData: (patch: SyncedDataPatch) => void;
  onResetHistory: () => void;
  onGoHome: () => void;
  /** App 이 소유한 클라우드 로그인·동기화 컨트롤러 */
  cloud: CloudSyncController;
  /** 엔타이틀먼트 상태 */
  entitlementStatus?: EntitlementStatus;
  /** 'pro' = Pro/해금 안내 · 'receipt' = 영수증 인증 모달 열기 */
  onOpenEntitlement?: (mode: 'pro' | 'receipt') => void;
}

type ChartMode = 'rounds' | 'time';

function WeekBarChart({ days, mode, width }: { days: RecentDay[]; mode: ChartMode; width: number }) {
  const height = 168;
  const baseline = 118;
  const values = days.map((d) => (mode === 'rounds' ? d.rounds : d.durationSec));
  const maxVal = Math.max(1, ...values);
  const groupW = width / 7;
  const barW = Math.min(26, groupW * 0.46);

  return (
    <Svg width={width} height={height}>
      <Line x1={0} y1={baseline} x2={width} y2={baseline} stroke={colors.border} strokeWidth={1} />
      {days.map((day, i) => {
        const val = values[i];
        const active = val > 0;
        const h = active ? Math.max(8, (val / maxVal) * 86) : 4;
        const x = i * groupW + (groupW - barW) / 2;
        const y = baseline - h;
        const fill = day.isToday ? colors.accent : active ? 'rgba(198, 255, 0, 0.42)' : colors.track;
        const valueLabel = !active
          ? ''
          : mode === 'rounds'
            ? `${val}R`
            : val < 60
              ? `${val}초`
              : `${Math.round(val / 60)}분`;
        return (
          <React.Fragment key={day.dateKey}>
            {active ? (
              <SvgText
                x={x + barW / 2}
                y={y - 6}
                fontSize="10"
                fontWeight="700"
                fill={day.isToday ? colors.accent : colors.textDim}
                textAnchor="middle"
              >
                {valueLabel}
              </SvgText>
            ) : null}
            <Rect x={x} y={y} width={barW} height={h} rx={7} fill={fill} />
            <SvgText
              x={i * groupW + groupW / 2}
              y={baseline + 20}
              fontSize="10"
              fontWeight={day.isToday ? '800' : '600'}
              fill={day.isToday ? colors.accent : colors.textDim}
              textAnchor="middle"
            >
              {day.label}
            </SvgText>
            <SvgText
              x={i * groupW + groupW / 2}
              y={baseline + 34}
              fontSize="9"
              fontWeight="500"
              fill={colors.textFaint}
              textAnchor="middle"
            >
              {day.dayOfMonth}일
            </SvgText>
          </React.Fragment>
        );
      })}
    </Svg>
  );
}

export function HistoryScreen({
  sessions,
  customCombos,
  selectedCoachId,
  onApplySyncedData,
  onResetHistory,
  onGoHome,
  cloud,
  entitlementStatus,
  onOpenEntitlement,
}: HistoryScreenProps) {
  const { width } = useWindowDimensions();
  const [mode, setMode] = useState<ChartMode>('rounds');

  const todayKey = toDateKey(new Date());
  const summary = summarizeSessions(sessions);
  const last7 = getLast7Days(sessions, todayKey);
  const chartWidth = Math.max(200, Math.min(460, width - spacing.xl * 2 - spacing.lg * 2));
  const hasSessions = sessions.length > 0;

  const confirmReset = () => {
    Alert.alert('기록 초기화', '모든 운동 기록을 삭제할까요?\n삭제한 기록은 되돌릴 수 없어요.', [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: onResetHistory },
    ]);
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Text style={styles.kicker}>기록</Text>
      <Text style={styles.title}>쌓여가는 라운드</Text>
      <Text style={styles.subtitle}>운동을 마칠 때마다 자동으로 저장돼요.</Text>

      {/* 클라우드 로그인 · 동기화 (미설정이면 로컬 저장 모드 안내) */}
      <AccountSyncCard
        data={{ sessions, customCombos, selectedCoachId }}
        onApplySyncedData={onApplySyncedData}
        controller={cloud}
        entitlementStatus={entitlementStatus}
        onOpenEntitlement={onOpenEntitlement}
      />

      {/* 2×2 요약 지표 */}
      <View style={styles.metricRow}>
        <MetricCard label="누적 라운드" value={`${summary.totalRounds}`} unit="R" icon="podium-outline" />
        <MetricCard
          label="총 운동 시간"
          value={formatDuration(summary.totalDurationSec)}
          icon="time-outline"
        />
      </View>
      <View style={[styles.metricRow, { marginTop: spacing.sm }]}>
        <MetricCard
          label="추정 소모 칼로리"
          value={`${summary.totalCalories}`}
          unit="kcal"
          icon="flame-outline"
        />
        <MetricCard
          label="최장 스트릭"
          value={`${summary.longestStreak}`}
          unit="일"
          icon="trophy-outline"
          accent={colors.accent}
        />
      </View>

      {hasSessions ? (
        <>
          {/* 최근 7일 차트 */}
          <Card style={styles.chartCard}>
            <View style={styles.chartHead}>
              <View>
                <Text style={styles.chartTitle}>최근 7일</Text>
                <Text style={styles.chartSub}>
                  {mode === 'rounds' ? '완료한 라운드 수' : '운동한 시간'}
                </Text>
              </View>
              <View style={styles.modeToggle}>
                <Pressable
                  onPress={() => setMode('rounds')}
                  accessibilityRole="button"
                  accessibilityState={{ selected: mode === 'rounds' }}
                  style={[styles.modeBtn, mode === 'rounds' && styles.modeBtnActive]}
                >
                  <Text style={[styles.modeText, mode === 'rounds' && styles.modeTextActive]}>라운드</Text>
                </Pressable>
                <Pressable
                  onPress={() => setMode('time')}
                  accessibilityRole="button"
                  accessibilityState={{ selected: mode === 'time' }}
                  style={[styles.modeBtn, mode === 'time' && styles.modeBtnActive]}
                >
                  <Text style={[styles.modeText, mode === 'time' && styles.modeTextActive]}>시간</Text>
                </Pressable>
              </View>
            </View>
            <View style={{ alignItems: 'center', marginTop: spacing.sm }}>
              <WeekBarChart days={last7} mode={mode} width={chartWidth} />
            </View>
          </Card>

          {/* 최근 세션 */}
          <SectionHeader
            title="최근 세션"
            subtitle={`총 ${sessions.length}개`}
            style={{ marginTop: spacing.xxl }}
          />
          {sessions.slice(0, 30).map((s) => (
            <View key={s.id} style={styles.sessionCard}>
              {isFreeShadowRoutineName(s.routineName) ? (
                <View style={styles.freeAvatar}>
                  <Ionicons name="mic-off-outline" size={18} color={colors.accent} />
                </View>
              ) : (
                <CoachAvatar coachId={s.coachId} size={44} />
              )}
              <View style={styles.sessionInfo}>
                <View style={styles.sessionTop}>
                  <Text style={styles.sessionName} numberOfLines={1}>
                    {s.routineName}
                  </Text>
                  <Chip
                    label={s.completed ? '완주' : '중단'}
                    tone={s.completed ? 'accentSoft' : 'neutral'}
                  />
                </View>
                <Text style={styles.sessionDate}>{formatSessionDate(s.startedAt)}</Text>
                <Text style={styles.sessionMeta} numberOfLines={1}>
                  {s.drillId ? (isMemoryDrillId(s.drillId) ? '암기 드릴 · ' : '드릴 · ') : ''}
                  {s.rounds}/{s.totalPlannedRounds}R · {formatClockShort(s.durationSec)} ·{' '}
                  {s.calories}kcal{s.punches > 0 ? ` · 🥊 ${s.punches}` : ''}
                </Text>
              </View>
            </View>
          ))}
          {sessions.length > 30 ? (
            <Text style={styles.moreText}>최근 30개만 표시하고 있어요 (전체 {sessions.length}개)</Text>
          ) : null}

          <AppButton
            label="기록 초기화"
            variant="danger"
            icon="trash-outline"
            small
            onPress={confirmReset}
            style={styles.resetBtn}
          />
        </>
      ) : (
        /* 빈 상태 */
        <Card style={styles.emptyCard}>
          <View style={styles.emptyIcon}>
            <Ionicons name="stats-chart-outline" size={30} color={colors.accent} />
          </View>
          <Text style={styles.emptyTitle}>아직 기록이 없어요</Text>
          <Text style={styles.emptyDesc}>
            첫 라운드를 완주하면 여기에 기록이 쌓여요.{'\n'}오늘 한 라운드부터 가볍게 시작해 보세요.
          </Text>
          <AppButton
            label="빠른 시작 하러 가기"
            variant="primary"
            icon="flame-outline"
            onPress={onGoHome}
            style={{ marginTop: spacing.xl, alignSelf: 'stretch' }}
          />
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.xxxl },
  kicker: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 1.4 },
  title: { color: colors.text, fontSize: 24, fontWeight: '900', letterSpacing: -0.7, marginTop: spacing.xl },
  subtitle: { color: colors.textDim, fontSize: 12.5, fontWeight: '500', marginTop: 6, marginBottom: spacing.xl },
  metricRow: { flexDirection: 'row', gap: spacing.sm },
  chartCard: { marginTop: spacing.xl, padding: spacing.lg },
  chartHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chartTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  chartSub: { color: colors.textDim, fontSize: 11, marginTop: 2, fontWeight: '500' },
  modeToggle: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    padding: 3,
  },
  modeBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: radius.pill },
  modeBtnActive: { backgroundColor: colors.accent },
  modeText: { color: colors.textDim, fontSize: 11, fontWeight: '700' },
  modeTextActive: { color: colors.accentText, fontWeight: '900' },
  sessionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md + 2,
    marginBottom: spacing.sm + 2,
  },
  freeAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionInfo: { flex: 1, marginLeft: spacing.md },
  sessionTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sessionName: { color: colors.text, fontSize: 14.5, fontWeight: '800', flex: 1, marginRight: spacing.sm },
  sessionDate: { color: colors.textDim, fontSize: 11.5, fontWeight: '500', marginTop: 3 },
  sessionMeta: {
    color: colors.textDim,
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  moreText: { color: colors.textFaint, fontSize: 11, textAlign: 'center', marginTop: spacing.sm },
  resetBtn: { alignSelf: 'center', marginTop: spacing.xl },
  emptyCard: { alignItems: 'center', paddingVertical: spacing.xxl, marginTop: spacing.lg },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '800', marginTop: spacing.lg },
  emptyDesc: {
    color: colors.textDim,
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
});
