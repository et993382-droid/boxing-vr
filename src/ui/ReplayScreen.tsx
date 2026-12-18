/**
 * 바둑 기보 복기 화면.
 *
 * 타임라인을 [◀ 이전 수] [▶ 다음 수] [자동 재생] [0.5x / 1x] 로 넘기며
 * 매 공방(수)의 3D 자세 재현 · 탑뷰 링 포지션 · 가드 상태 · AI 코칭 분석을 다시 본다.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../theme';
import { GUARD_LABELS, HAND_LABELS, PUNCH_LABELS } from '../types';
import { replayStore } from '../storage/replayStorage';
import type { SparringRecord } from '../game/SparringEngine';
import {
  analyzeAll,
  analyzeExchange,
  exchangeSummary,
  formatTimeMs,
  resultLabel,
  severityColor,
  summarizeReplay,
} from '../replay/ReplayAnalyzer';
import { buildReplayFrame } from '../replay/ReplayPose';
import {
  advanceAuto,
  autoPlayIntervalMs,
  createCursor,
  cycleSpeed,
  seekCursor,
  stepCursor,
  togglePlay,
  type ReplayCursorState,
} from '../replay/ReplayTimeline';
import { createDefaultRenderState, type RingRenderState } from '../render/ringState';
import { AppButton, Card, Pill, RingTopView, SectionTitle, StereoHUD, TimelineSlider } from './components';
import { RingGLView } from './RingGLView';
import { formatDateTime, resultInfo } from './format';

export interface ReplayScreenProps {
  recordId: string;
  vrMode: boolean;
  onToggleVr: () => void;
  onBack: () => void;
}

export function ReplayScreen({ recordId, vrMode, onToggleVr, onBack }: ReplayScreenProps) {
  const [record, setRecord] = useState<SparringRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [cursor, setCursor] = useState<ReplayCursorState>({ index: 0, speed: 1, playing: false });
  const renderStateRef = useRef<RingRenderState>(createDefaultRenderState());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    replayStore
      .get(recordId)
      .then((rec) => {
        if (cancelled) return;
        setRecord(rec);
        if (rec) {
          const total = rec.exchanges.length;
          setCursor(seekCursor(createCursor(total), 0, total));
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setRecord(null);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [recordId]);

  const total = record?.exchanges.length ?? 0;

  const insights = useMemo(() => (record ? analyzeAll(record) : []), [record]);
  const summary = useMemo(() => (record ? summarizeReplay(record) : null), [record]);
  const frame = useMemo(() => (record ? buildReplayFrame(record, cursor.index) : null), [record, cursor.index]);
  const insight = useMemo(() => (record ? analyzeExchange(record, cursor.index) : null), [record, cursor.index]);
  const markers = useMemo(() => insights.map((i) => severityColor(i.severity)), [insights]);

  // 자동 재생
  useEffect(() => {
    if (!cursor.playing || total === 0) return;
    const id = setInterval(() => {
      setCursor((c) => advanceAuto(c, total));
    }, autoPlayIntervalMs(cursor.speed));
    return () => clearInterval(id);
  }, [cursor.playing, cursor.speed, total]);

  // 3D 렌더 상태 동기화
  useEffect(() => {
    if (!frame || !record) return;
    const ex = frame.exchange;
    const rs = renderStateRef.current;
    rs.mode = 'replay';
    rs.cameraMode = 'replay';
    rs.playerPos = frame.playerPos;
    rs.aiPos = frame.aiPos;
    rs.distanceCm = ex?.distanceCm ?? 95;
    rs.playerPose = frame.playerPose;
    rs.aiPose = frame.aiPose;
    rs.headYaw = 0;
    rs.headPitch = 0;
    rs.showPlayerFigure = true;
    rs.showAI = true;
    rs.mitt = { ...rs.mitt, visible: false, flash: 0 };
  }, [frame, record]);

  if (loading) {
    return (
      <View style={[styles.root, { padding: spacing.lg }]}>
        <Text style={styles.loadingText}>복기 불러오는 중…</Text>
      </View>
    );
  }

  if (!record || !frame || !insight || !summary) {
    return (
      <View style={[styles.root, { padding: spacing.lg }]}>
        <AppButton label="‹ 뒤로" small variant="ghost" onPress={onBack} />
        <Card style={{ marginTop: spacing.lg }}>
          <Text style={styles.loadingText}>저장된 복기를 찾을 수 없습니다.</Text>
        </Card>
      </View>
    );
  }

  const info = resultInfo(record.result);
  const ex = frame.exchange;
  const sevColor = severityColor(insight.severity);

  const onSeek = (idx: number) => setCursor((c) => seekCursor({ ...c, playing: false }, idx, total));
  const goPrev = () => setCursor((c) => stepCursor(c, -1, total));
  const goNext = () => setCursor((c) => stepCursor(c, 1, total));
  const onTogglePlay = () => {
    if (!cursor.playing && cursor.index >= total - 1) {
      setCursor((c) => ({ ...seekCursor(c, 0, total), playing: true }));
    } else {
      setCursor((c) => togglePlay(c));
    }
  };
  const onCycleSpeed = () => setCursor((c) => cycleSpeed(c));

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <AppButton label="‹ 뒤로" small variant="ghost" onPress={onBack} />
        <View style={{ flex: 1, marginHorizontal: 8 }}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            복기 · vs {record.styleName}
          </Text>
          <Text style={styles.headerSub}>
            {formatDateTime(record.createdAt)} · {record.rounds}라운드 × {record.roundSeconds}초 · 수 {total}개
          </Text>
        </View>
        <AppButton label={`VR ${vrMode ? 'ON' : 'OFF'}`} small variant={vrMode ? 'primary' : 'secondary'} onPress={onToggleVr} />
      </View>

      {/* 3D 자세 재현 */}
      <RingGLView stateRef={renderStateRef} vrMode={vrMode} style={styles.glView}>
        {vrMode ? (
          <View style={styles.vrOverlay} pointerEvents="none">
            <StereoHUD
              topText={`수 ${cursor.index + 1}/${total} · ${formatTimeMs(ex?.tMs ?? 0)}`}
              mainText={insight.title}
              subText={insight.detail}
              color={sevColor}
            />
          </View>
        ) : (
          <>
            <View style={styles.glBadge} pointerEvents="none">
              <Text style={styles.glBadgeText}>
                수 {cursor.index + 1} / {total}
              </Text>
              <Text style={styles.glBadgeSub}>
                {formatTimeMs(ex?.tMs ?? 0)} · {ex ? resultLabel(ex.result) : ''}
              </Text>
            </View>
            <View style={styles.glResultPill} pointerEvents="none">
              <Pill text={info.label} color={info.color} />
            </View>
          </>
        )}
      </RingGLView>

      {/* 탑뷰 + 현재 수 정보 */}
      <View style={styles.topRow}>
        <RingTopView
          playerPos={frame.playerPos}
          aiPos={frame.aiPos}
          size={164}
          distanceText={ex ? `${ex.distanceCm}cm` : undefined}
          playerGuard={GUARD_LABELS[frame.playerGuard]}
          aiGuard={GUARD_LABELS[frame.aiGuard]}
        />
        <View style={{ flex: 1, marginLeft: spacing.md }}>
          <Text style={styles.moveTitle}>{frame.title}</Text>
          {ex ? (
            <>
              <Text style={styles.moveMeta}>
                라운드 {ex.round} · {formatTimeMs(ex.tMs)} · {ex.actor === 'player' ? '플레이어' : record.styleName}
              </Text>
              {ex.action !== 'feint' ? (
                <Text style={styles.moveMeta}>
                  {PUNCH_LABELS[ex.action]}
                  {ex.side ? ` (${HAND_LABELS[ex.side]})` : ''} · 피해 {ex.damage} · 거리 {ex.distanceCm}cm
                </Text>
              ) : (
                <Text style={styles.moveMeta}>페인트 · 피해 없음</Text>
              )}
              <Text style={styles.moveMeta}>
                내 가드 {GUARD_LABELS[ex.playerGuard]} · 상대 가드 {GUARD_LABELS[ex.aiGuard]}
              </Text>
              {ex.result === 'guardBlock' && ex.actor === 'player' ? <Text style={styles.moveMeta}>가드에 차단됨</Text> : null}
              {ex.result === 'dodged' && ex.dodgeDirection ? (
                <Text style={styles.moveMeta}>회피 방향: {ex.dodgeDirection}</Text>
              ) : null}
              {ex.actor === 'ai' && ex.msSincePlayerPunch !== null && ex.result !== 'feint' ? (
                <Text style={styles.moveMeta}>직전 내 펀치 후 {(ex.msSincePlayerPunch / 1000).toFixed(2)}초</Text>
              ) : null}
              <Text style={styles.moveMeta}>
                체력: 나 {ex.playerStamina} · 상대 {ex.aiStamina} | HP 나 {ex.playerHpAfter} · 상대 {ex.aiHpAfter}
              </Text>
            </>
          ) : null}
        </View>
      </View>

      {/* 타임라인 + 컨트롤 */}
      <Card style={{ marginTop: spacing.md, paddingVertical: spacing.md }}>
        <View style={styles.timelineLabelRow}>
          <Text style={styles.timelineLabel}>수 1</Text>
          <Text style={styles.timelineCenter}>
            수 {total === 0 ? 0 : cursor.index + 1} / {total}
          </Text>
          <Text style={styles.timelineLabel}>수 {total}</Text>
        </View>
        <TimelineSlider total={total} index={cursor.index} onSeek={onSeek} markers={markers} />
        <View style={styles.transportRow}>
          <AppButton label="◀ 이전 수" small onPress={goPrev} disabled={cursor.index <= 0} style={styles.transportBtn} textStyle={{ fontSize: 12 }} />
          <AppButton
            label="▶ 다음 수"
            small
            variant="blue"
            onPress={goNext}
            disabled={cursor.index >= total - 1}
            style={styles.transportBtn}
            textStyle={{ fontSize: 12 }}
          />
          <AppButton
            label={cursor.playing ? '⏸ 정지' : '▶ 자동 재생'}
            small
            variant={cursor.playing ? 'danger' : 'gold'}
            onPress={onTogglePlay}
            style={styles.transportBtn}
            textStyle={{ fontSize: 12 }}
          />
          <AppButton
            label={cursor.speed === 1 ? '1x' : '0.5x'}
            small
            variant="secondary"
            onPress={onCycleSpeed}
            style={styles.transportBtn}
            textStyle={{ fontSize: 12 }}
          />
        </View>
        <View style={styles.transportRow}>
          <AppButton
            label="⏮ 처음"
            small
            variant="ghost"
            onPress={() => setCursor((c) => seekCursor({ ...c, playing: false }, 0, total))}
            style={styles.transportBtn}
            textStyle={{ fontSize: 12 }}
          />
          <AppButton
            label="끝 ⏭"
            small
            variant="ghost"
            onPress={() => setCursor((c) => seekCursor({ ...c, playing: false }, total - 1, total))}
            style={styles.transportBtn}
            textStyle={{ fontSize: 12 }}
          />
          <Text style={styles.transportHint}>
            배속 {cursor.speed}x · 자동 재생 간격 {autoPlayIntervalMs(cursor.speed)}ms
          </Text>
        </View>
      </Card>

      {/* AI 코칭 분석 */}
      <View style={[styles.coachCard, { borderLeftColor: sevColor }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
          <Text style={[styles.coachSeverity, { color: sevColor }]}>
            {insight.severity === 'good' ? '👍 좋아요' : insight.severity === 'info' ? 'ℹ️ 참고' : insight.severity === 'warn' ? '⚠️ 주의' : '🚨 위험'}
          </Text>
          <Text style={styles.coachTitle}>{insight.title}</Text>
        </View>
        <Text style={styles.coachDetail}>{insight.detail}</Text>
        {insight.advice ? (
          <View style={styles.adviceBox}>
            <Text style={styles.adviceLabel}>다음엔 이렇게</Text>
            <Text style={styles.adviceText}>{insight.advice}</Text>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
          {insight.tags.map((t) => (
            <Pill key={t} text={`#${t}`} color={sevColor} />
          ))}
        </View>
      </View>

      {/* 기보 목록 */}
      <SectionTitle text="기보 목록" right="눌러서 해당 수로 이동" />
      <View style={styles.moveList}>
        <ScrollView nestedScrollEnabled style={{ maxHeight: 190 }}>
          {record.exchanges.map((e, i) => {
            const active = i === cursor.index;
            const c = markers[i] ?? colors.textDim;
            return (
              <Pressable
                key={e.index}
                onPress={() => onSeek(i)}
                style={[styles.moveRow, active && { backgroundColor: colors.cardAlt, borderColor: colors.gold }]}
              >
                <View style={[styles.moveDot, { backgroundColor: c }]} />
                <Text style={[styles.moveRowText, active && { color: colors.text }]} numberOfLines={1}>
                  {exchangeSummary(e)}
                </Text>
                <Text style={styles.moveRowTime}>{formatTimeMs(e.tMs)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* 전체 요약 */}
      <SectionTitle text="매치 복기 요약" right={`${summary.totalExchanges}수`} />
      <Card>
        <View style={styles.statGrid}>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{Math.round(summary.playerAccuracy * 100)}%</Text>
            <Text style={styles.statLabel}>명중률</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.playerCleanHits}</Text>
            <Text style={styles.statLabel}>클린 히트</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.playerCounters}</Text>
            <Text style={styles.statLabel}>카운터</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.dodges}</Text>
            <Text style={styles.statLabel}>회피 성공</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.lateRecoveryCount}</Text>
            <Text style={styles.statLabel}>회수 지연 피격</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.guardBlocks}</Text>
            <Text style={styles.statLabel}>가드 블록</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.playerMissed}</Text>
            <Text style={styles.statLabel}>헛스윙</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.damageDealt}</Text>
            <Text style={styles.statLabel}>입힌 피해</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{summary.damageTaken}</Text>
            <Text style={styles.statLabel}>받은 피해</Text>
          </View>
        </View>
        {summary.maxRecoveryLagMs !== null ? (
          <Text style={styles.summaryNote}>최대 회수 지연: {(summary.maxRecoveryLagMs / 1000).toFixed(2)}초</Text>
        ) : null}
        {summary.topWeakness ? (
          <View style={styles.weaknessBox}>
            <Text style={styles.weaknessLabel}>가장 큰 약점</Text>
            <Text style={styles.weaknessText}>
              {summary.topWeakness.label} ({summary.topWeakness.count}회)
            </Text>
          </View>
        ) : null}
        {summary.coachingSummary.map((line, i) => (
          <Text key={i} style={styles.coachLine}>
            · {line}
          </Text>
        ))}
      </Card>

      <View style={{ marginTop: spacing.lg }}>
        <AppButton label="‹ 복기 보관함으로" variant="secondary" onPress={onBack} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  loadingText: { color: colors.textDim, fontSize: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  headerTitle: { color: colors.text, fontSize: 18, fontWeight: '900' },
  headerSub: { color: colors.textDim, fontSize: 11, marginTop: 2 },
  glView: { height: 270, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
  glBadge: {
    position: 'absolute',
    left: 10,
    top: 10,
    backgroundColor: colors.overlay,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  glBadgeText: { color: colors.text, fontSize: 15, fontWeight: '900' },
  glBadgeSub: { color: colors.textDim, fontSize: 11, marginTop: 1 },
  glResultPill: { position: 'absolute', right: 10, top: 10 },
  vrOverlay: { position: 'absolute', left: 0, right: 0, top: '20%' },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: spacing.md },
  moveTitle: { color: colors.text, fontSize: 16, fontWeight: '900' },
  moveMeta: { color: colors.textDim, fontSize: 12, marginTop: 3, lineHeight: 17 },
  timelineLabelRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4, paddingHorizontal: 4 },
  timelineLabel: { color: colors.textFaint, fontSize: 11, fontWeight: '700' },
  timelineCenter: { color: colors.gold, fontSize: 13, fontWeight: '900' },
  transportRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 8 },
  transportBtn: { marginRight: 6, marginBottom: 6, paddingHorizontal: 8 },
  transportHint: { color: colors.textFaint, fontSize: 10, marginLeft: 4, marginBottom: 6 },
  coachCard: {
    marginTop: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderLeftWidth: 5,
    padding: spacing.lg,
  },
  coachSeverity: { fontSize: 12, fontWeight: '800', marginRight: 8 },
  coachTitle: { color: colors.text, fontSize: 17, fontWeight: '900', flexShrink: 1 },
  coachDetail: { color: colors.text, fontSize: 14, lineHeight: 21, marginTop: 8 },
  adviceBox: { marginTop: 10, backgroundColor: colors.bgElevated, borderRadius: radius.md, padding: spacing.md },
  adviceLabel: { color: colors.gold, fontSize: 11, fontWeight: '800', marginBottom: 3 },
  adviceText: { color: colors.textDim, fontSize: 13, lineHeight: 19 },
  moveList: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 6,
  },
  moveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  moveDot: { width: 8, height: 8, borderRadius: 4, marginRight: 8 },
  moveRowText: { color: colors.textDim, fontSize: 12, flex: 1 },
  moveRowTime: { color: colors.textFaint, fontSize: 10, marginLeft: 8 },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  statCell: { width: '33.33%', alignItems: 'center', marginBottom: spacing.md },
  statValue: { color: colors.text, fontSize: 20, fontWeight: '900' },
  statLabel: { color: colors.textDim, fontSize: 11, marginTop: 2 },
  summaryNote: { color: colors.textDim, fontSize: 12, marginBottom: 6 },
  weaknessBox: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.red,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  weaknessLabel: { color: colors.red, fontSize: 11, fontWeight: '800' },
  weaknessText: { color: colors.text, fontSize: 14, fontWeight: '800', marginTop: 2 },
  coachLine: { color: colors.textDim, fontSize: 12, lineHeight: 19, marginTop: 2 },
});
