/**
 * 암기 드릴 모드 UI — 시퀀스 칩 · 브리핑(프리뷰) 모달 · 라운드 배너 · 대기 화면 세팅 패널.
 *
 * - SequenceChips       : 외울 시퀀스를 큰 칩/흐름도로 한눈에 (동작 종류별 색 구분)
 * - MemoryBriefingModal : 드릴 시작 전 프리뷰 — [미리 듣기](순서대로 코치 목소리) + [외웠어요, 시작!]
 * - MemoryRoundBanner   : 1R 가이드(칩 + 현재 동작) / 2R·3R 신호만('외운 시퀀스 실행!' + 신호 배지 +
 *                         진행바 + [힌트 보기] 토글 — 탭하면 3초 잠깐 보여 주고 다시 숨김)
 * - MemoryDrillSettingsPanel : 라운드별 가이드/신호만 전환 · 신호 간격(3~10초) 조절
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { CoachAvatar } from './components';
import { AppButton } from './components';
import {
  MEMORY_DEFAULT_SIGNAL_SEC,
  MEMORY_DEFAULT_SPEED_SIGNAL_SEC,
  MEMORY_SIGNAL_MAX_SEC,
  MEMORY_SIGNAL_MIN_SEC,
  buildMemoryPreviewSchedule,
  getMemoryPreviewTotalMs,
  getMemoryRoundKindLabel,
  getMemorySignalActionText,
  getMemoryStepVoiceDurationMs,
  normalizeMemoryRoundKinds,
  type MemoryDrillDefinition,
  type MemoryDrillSnapshot,
  type MemoryDrillStep,
  type MemoryStepKind,
} from '../core/memoryDrills';
import { t, tKey } from '../i18n';
import type { CoachId, MemoryRoundKind, TimerConfig } from '../core/types';
import { announceMemoryStep, stopVoiceCallout } from '../audio/voicePlayer';

const KIND_COLOR: Record<MemoryStepKind, string> = {
  punch: colors.accent,
  defense: '#5CC8FF',
  move: '#FFB454',
  guard: '#B5BCCB',
};

/** 1R·2R·3R 기본 라벨 — 현재 로케일 (없으면 '4R' 등으로 폴백) */
function roundBaseLabel(slot: number): string {
  return slot < 3 ? tKey(`memoryUi.roundBase.${slot}`) : `${slot + 1}R`;
}

// ---------------------------------------------------------------------------
// 시퀀스 칩 (흐름도)
// ---------------------------------------------------------------------------
export interface SequenceChipsProps {
  steps: MemoryDrillStep[];
  /** 현재 강조할 동작 인덱스 (가이드 라운드 / 미리 듣기 중) */
  activeIndex?: number | null;
  size?: 'large' | 'small';
  /** 칩을 눌렀을 때 (미리 듣기 모달에서 단일 동작 듣기) */
  onPressStep?: (index: number) => void;
}

export function SequenceChips({ steps, activeIndex = null, size = 'large', onPressStep }: SequenceChipsProps) {
  const large = size === 'large';
  return (
    <View style={styles.chipsFlow}>
      {steps.map((step, index) => {
        const active = activeIndex === index;
        const tint = KIND_COLOR[step.kind];
        const chipContent = (
          <>
            <View
              style={[
                styles.chipIndex,
                large ? styles.chipIndexLarge : styles.chipIndexSmall,
                { backgroundColor: active ? colors.accentText : tint },
              ]}
            >
              <Text style={[styles.chipIndexText, large && { fontSize: 11 }, { color: active ? tint : colors.accentText }]}>
                {index + 1}
              </Text>
            </View>
            <Text
              style={[
                styles.chipLabel,
                large ? styles.chipLabelLarge : styles.chipLabelSmall,
                { color: active ? colors.accentText : colors.text },
              ]}
              numberOfLines={1}
            >
              {step.label}
            </Text>
          </>
        );
        const chipStyle = [
          styles.seqChip,
          large ? styles.seqChipLarge : styles.seqChipSmall,
          { borderColor: tint },
          active ? { backgroundColor: tint } : { backgroundColor: colors.surfaceAlt },
        ];
        return (
          <View key={`${step.label}-${index}`} style={styles.chipWithArrow}>
            {onPressStep ? (
              <Pressable
                onPress={() => onPressStep(index)}
                accessibilityRole="button"
                accessibilityLabel={t('memoryUi.chipListenA11y', { index: index + 1, label: step.label })}
                style={({ pressed }) => [chipStyle, pressed && { opacity: 0.75 }]}
              >
                {chipContent}
              </Pressable>
            ) : (
              <View style={chipStyle}>{chipContent}</View>
            )}
            {index < steps.length - 1 ? (
              <Ionicons
                name="arrow-forward"
                size={large ? 15 : 11}
                color={colors.textFaint}
                style={{ marginHorizontal: 3 }}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 브리핑(프리뷰) 모달
// ---------------------------------------------------------------------------
export interface MemoryBriefingModalProps {
  visible: boolean;
  drill: MemoryDrillDefinition | null;
  config: TimerConfig | null;
  coachId: CoachId;
  onClose: () => void;
  onStart: () => void;
}

function roundPlanText(slot: number, kind: MemoryRoundKind, config: TimerConfig): string {
  const base = roundBaseLabel(slot);
  if (kind === 'guide') return t('memoryUi.roundPlanGuide', { base });
  const sec =
    slot === 2
      ? config.memorySpeedSignalSec ?? MEMORY_DEFAULT_SPEED_SIGNAL_SEC
      : config.memorySignalSec ?? MEMORY_DEFAULT_SIGNAL_SEC;
  return t('memoryUi.roundPlanSignal', { base, sec });
}

export function MemoryBriefingModal({
  visible,
  drill,
  config,
  coachId,
  onClose,
  onStart,
}: MemoryBriefingModalProps) {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  const stopPreview = useCallback(() => {
    clearTimers();
    stopVoiceCallout();
    setPreviewing(false);
    setPreviewIndex(null);
  }, [clearTimers]);

  useEffect(() => {
    if (!visible) stopPreview();
  }, [visible, stopPreview]);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  const handlePreview = () => {
    if (!drill) return;
    if (previewing) {
      stopPreview();
      return;
    }
    clearTimers();
    stopVoiceCallout();
    const schedule = buildMemoryPreviewSchedule(drill.sequence, coachId);
    const total = getMemoryPreviewTotalMs(schedule);
    setPreviewing(true);
    for (const cue of schedule) {
      const t = setTimeout(() => {
        setPreviewIndex(cue.index);
        announceMemoryStep(drill.sequence[cue.index], coachId);
      }, cue.atMs);
      timersRef.current.push(t);
    }
    const endTimer = setTimeout(() => {
      setPreviewIndex(null);
      setPreviewing(false);
      timersRef.current = [];
    }, total);
    timersRef.current.push(endTimer);
  };

  const handleStepPress = (index: number) => {
    if (!drill) return;
    clearTimers();
    stopVoiceCallout();
    setPreviewing(false);
    const step = drill.sequence[index];
    setPreviewIndex(index);
    announceMemoryStep(step, coachId);
    const t = setTimeout(() => {
      setPreviewIndex((prev) => (prev === index ? null : prev));
      timersRef.current = [];
    }, getMemoryStepVoiceDurationMs(step, coachId) + 350);
    timersRef.current.push(t);
  };

  const handleClose = () => {
    stopPreview();
    onClose();
  };

  const handleStart = () => {
    stopPreview();
    onStart();
  };

  const planConfig: TimerConfig = config ?? drill?.defaultConfig ?? {
    rounds: 3,
    roundSec: 120,
    restSec: 60,
    readySec: 5,
    sets: 1,
    comboIntervalSec: 1.2,
    mode: 'drill',
  };
  const kinds = normalizeMemoryRoundKinds(planConfig.memoryRoundKinds);
  const slotCount = Math.min(3, Math.max(1, planConfig.rounds));

  return (
    <Modal visible={visible && !!drill} transparent animationType="slide" onRequestClose={handleClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} accessibilityLabel={t('memoryUi.closeBriefing')} />
        {drill ? (
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetKicker}>
                  {t('memoryUi.briefingKicker', { difficulty: drill.difficultyLabel, count: drill.sequence.length })}
                </Text>
                <Text style={styles.sheetTitle}>{drill.name}</Text>
              </View>
              <Pressable
                onPress={handleClose}
                accessibilityRole="button"
                accessibilityLabel={t('memoryUi.closeBriefing')}
                style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.7 }]}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} bounces={false}>
              <Text style={styles.sectionLabel}>{t('memoryUi.briefingSectionSequence')}</Text>
              <SequenceChips
                steps={drill.sequence}
                activeIndex={previewIndex}
                size="large"
                onPressStep={handleStepPress}
              />
              <Text style={styles.chipHint}>{t('memoryUi.briefingChipHint')}</Text>

              <Text style={[styles.sectionLabel, { marginTop: spacing.lg }]}>{t('memoryUi.briefingSectionRounds')}</Text>
              <View style={styles.planRow}>
                {Array.from({ length: slotCount }).map((_, slot) => {
                  const kind = kinds[slot];
                  const isSignal = kind === 'signal';
                  return (
                    <View
                      key={slot}
                      style={[styles.planPill, isSignal ? styles.planPillSignal : styles.planPillGuide]}
                    >
                      <Ionicons
                        name={isSignal ? 'notifications-outline' : 'ear-outline'}
                        size={12}
                        color={isSignal ? colors.accent : '#5CC8FF'}
                      />
                      <Text
                        style={[
                          styles.planPillText,
                          { color: isSignal ? colors.accent : '#5CC8FF' },
                        ]}
                        numberOfLines={1}
                      >
                        {roundPlanText(slot, kind, planConfig)}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <Text style={styles.planHint}>
                {kinds[0] === 'guide' ? t('memoryUi.briefingPlanHintGuide') : t('memoryUi.briefingPlanHintSignal')}
              </Text>
            </ScrollView>

            <View style={styles.sheetActions}>
              <AppButton
                label={previewing ? t('memoryUi.previewing') : t('memoryUi.preview')}
                variant="secondary"
                icon={previewing ? 'stop' : 'volume-high'}
                onPress={handlePreview}
                style={{ flex: 1 }}
              />
              <AppButton
                label={t('memoryUi.memorizedStart')}
                variant="primary"
                icon="play"
                onPress={handleStart}
                style={{ flex: 1.35 }}
              />
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// 라운드 배너 (가이드 / 신호만)
// ---------------------------------------------------------------------------
export interface MemoryRoundBannerProps {
  drill: MemoryDrillDefinition;
  snap: MemoryDrillSnapshot;
  coachId: CoachId;
  hintVisible: boolean;
  onToggleHint: () => void;
}

export function MemoryRoundBanner({
  drill,
  snap,
  coachId,
  hintVisible,
  onToggleHint,
}: MemoryRoundBannerProps) {
  const isGuide = snap.roundKind === 'guide';
  const nextSignalSec =
    snap.msToNextSignal !== null ? Math.max(0, Math.ceil(snap.msToNextSignal / 1000)) : null;

  return (
    <View style={styles.bannerRoot}>
      <View style={styles.bannerHead}>
        <CoachAvatar coachId={coachId} size={40} />
        <View style={styles.bannerHeadInfo}>
          <View style={styles.bannerKickerRow}>
            <Text style={styles.bannerKicker} numberOfLines={1}>
              {drill.name} · {snap.roundTitle}
            </Text>
            <View
              style={[
                styles.kindBadge,
                isGuide ? styles.kindBadgeGuide : styles.kindBadgeSignal,
              ]}
            >
              <Text
                style={[
                  styles.kindBadgeText,
                  { color: isGuide ? '#5CC8FF' : colors.accent },
                ]}
              >
                {isGuide ? t('memoryUi.guideOn') : t('memoryUi.signalOnly')}
              </Text>
            </View>
          </View>

          {isGuide ? (
            <>
              <View style={styles.actionRow}>
                <Text style={styles.actionText} numberOfLines={1} adjustsFontSizeToFit>
                  {snap.actionText}
                </Text>
                {snap.guideCycle ? (
                  <Text style={styles.cycleText}>
                    {t('memoryUi.guideCycle', { cycle: snap.guideCycle, step: (snap.stepIndex ?? 0) + 1, total: snap.stepTotal })}
                  </Text>
                ) : null}
              </View>
              <Text style={styles.detailText} numberOfLines={1}>
                {snap.detail}
              </Text>
            </>
          ) : (
            <>
              <View style={styles.actionRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                  <Ionicons name="notifications" size={19} color={colors.accent} style={{ marginRight: 6 }} />
                  <Text style={styles.actionText} numberOfLines={1} adjustsFontSizeToFit>
                    {getMemorySignalActionText()}
                  </Text>
                </View>
                <View style={styles.signalCountBadge}>
                  <Text style={styles.signalCountText}>
                    {t('memoryUi.signalCount', { count: snap.signalCount, total: snap.signalTotal })}
                  </Text>
                </View>
              </View>
              <Text style={styles.detailText} numberOfLines={1}>
                {nextSignalSec !== null ? t('memoryUi.nextSignalIn', { sec: nextSignalSec }) : ''}
                {snap.detail}
              </Text>
              {snap.signalProgress !== null ? (
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${Math.round(snap.signalProgress * 100)}%` as `${number}%` },
                    ]}
                  />
                </View>
              ) : null}
            </>
          )}
        </View>
      </View>

      {isGuide ? (
        <View style={styles.bannerChips}>
          <SequenceChips steps={drill.sequence} activeIndex={snap.stepIndex} size="small" />
        </View>
      ) : (
        <>
          <View style={styles.hintRow}>
            <Pressable
              onPress={onToggleHint}
              accessibilityRole="button"
              accessibilityLabel={t('memoryUi.hintShow')}
              style={({ pressed }) => [styles.hintBtn, pressed && { opacity: 0.75 }]}
            >
              <Ionicons
                name={hintVisible ? 'eye-off-outline' : 'eye-outline'}
                size={14}
                color={colors.accent}
              />
              <Text style={styles.hintBtnText}>
                {hintVisible ? t('memoryUi.hintHide') : t('memoryUi.hintShow')}
              </Text>
            </Pressable>
            {hintVisible ? (
              <Text style={styles.hintAutoText}>{t('memoryUi.hintAuto')}</Text>
            ) : null}
          </View>
          {hintVisible ? (
            <View style={styles.bannerChips}>
              <SequenceChips steps={drill.sequence} activeIndex={null} size="small" />
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 대기 화면 세팅 패널
// ---------------------------------------------------------------------------
export interface MemoryDrillSettingsPanelProps {
  drill: MemoryDrillDefinition;
  config: TimerConfig;
  onToggleKind: (slot: number) => void;
  onAdjustSignal: (key: 'memorySignalSec' | 'memorySpeedSignalSec', delta: 1 | -1) => void;
  onOpenBriefing: () => void;
}

function SignalStepper({
  label,
  value,
  onAdjust,
}: {
  label: string;
  value: number;
  onAdjust: (delta: 1 | -1) => void;
}) {
  return (
    <View style={styles.stepperRow}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable
          onPress={value <= MEMORY_SIGNAL_MIN_SEC ? undefined : () => onAdjust(-1)}
          accessibilityRole="button"
          accessibilityLabel={t('memoryUi.decreaseA11y', { label })}
          style={({ pressed }) => [
            styles.stepperBtn,
            value <= MEMORY_SIGNAL_MIN_SEC && { opacity: 0.3 },
            pressed && { backgroundColor: colors.border },
          ]}
        >
          <Ionicons name="remove" size={16} color={colors.text} />
        </Pressable>
        <Text style={styles.stepperValue}>{t('common.seconds', { sec: value })}</Text>
        <Pressable
          onPress={value >= MEMORY_SIGNAL_MAX_SEC ? undefined : () => onAdjust(1)}
          accessibilityRole="button"
          accessibilityLabel={t('memoryUi.increaseA11y', { label })}
          style={({ pressed }) => [
            styles.stepperBtn,
            value >= MEMORY_SIGNAL_MAX_SEC && { opacity: 0.3 },
            pressed && { backgroundColor: colors.border },
          ]}
        >
          <Ionicons name="add" size={16} color={colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

export function MemoryDrillSettingsPanel({
  drill,
  config,
  onToggleKind,
  onAdjustSignal,
  onOpenBriefing,
}: MemoryDrillSettingsPanelProps) {
  const kinds = normalizeMemoryRoundKinds(config.memoryRoundKinds);
  const slotCount = Math.min(3, Math.max(1, config.rounds));
  const signalSec = config.memorySignalSec ?? MEMORY_DEFAULT_SIGNAL_SEC;
  const speedSec = config.memorySpeedSignalSec ?? MEMORY_DEFAULT_SPEED_SIGNAL_SEC;

  return (
    <View style={styles.settingsCard}>
      <View style={styles.settingsHead}>
        <View style={{ flex: 1 }}>
          <Text style={styles.settingsTitle}>{t('memoryUi.settingsTitle')}</Text>
          <Text style={styles.settingsSub} numberOfLines={1}>
            {t('memoryUi.settingsSub', { name: drill.name, count: drill.sequence.length })}
          </Text>
        </View>
        <Pressable
          onPress={onOpenBriefing}
          accessibilityRole="button"
          accessibilityLabel={t('memoryUi.briefingAgainA11y')}
          style={({ pressed }) => [styles.briefingLink, pressed && { opacity: 0.75 }]}
        >
          <Ionicons name="book-outline" size={13} color={colors.accent} />
          <Text style={styles.briefingLinkText}>{t('memoryUi.briefingAgain')}</Text>
        </Pressable>
      </View>

      <Text style={styles.settingsLabel}>{t('memoryUi.settingsRoundKindLabel')}</Text>
      <View style={styles.kindRow}>
        {Array.from({ length: slotCount }).map((_, slot) => {
          const kind = kinds[slot];
          const isGuide = kind === 'guide';
          const base = roundBaseLabel(slot);
          return (
            <Pressable
              key={slot}
              onPress={() => onToggleKind(slot)}
              accessibilityRole="button"
              accessibilityLabel={t('memoryUi.settingsKindA11y', { base })}
              accessibilityState={{ selected: isGuide }}
              style={({ pressed }) => [
                styles.kindChip,
                isGuide ? styles.kindChipGuide : styles.kindChipSignal,
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={styles.kindChipRound} numberOfLines={1}>
                {base}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
                <Ionicons
                  name={isGuide ? 'ear-outline' : 'notifications-outline'}
                  size={11}
                  color={isGuide ? '#5CC8FF' : colors.accent}
                />
                <Text
                  style={[
                    styles.kindChipKind,
                    { color: isGuide ? '#5CC8FF' : colors.accent },
                  ]}
                >
                  {getMemoryRoundKindLabel(kind)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {config.rounds > 3 ? (
        <Text style={styles.settingsNote}>{t('memoryUi.settingsNoteRepeat')}</Text>
      ) : null}

      <SignalStepper
        label={t('memoryUi.signalGap2', { guideNote: kinds[1] === 'guide' && slotCount > 1 ? t('memoryUi.guideNote') : '' })}
        value={signalSec}
        onAdjust={(delta) => onAdjustSignal('memorySignalSec', delta)}
      />
      <SignalStepper
        label={t('memoryUi.signalGap3', { guideNote: kinds[2] === 'guide' && slotCount > 2 ? t('memoryUi.guideNote') : '' })}
        value={speedSec}
        onAdjust={(delta) => onAdjustSignal('memorySpeedSignalSec', delta)}
      />
      <Text style={styles.settingsNote}>
        {t('memoryUi.settingsNoteSignal', { min: MEMORY_SIGNAL_MIN_SEC, max: MEMORY_SIGNAL_MAX_SEC })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // 칩 흐름도
  chipsFlow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  chipWithArrow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  seqChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1.5,
  },
  seqChipLarge: { paddingVertical: 8, paddingHorizontal: 10, minHeight: 42 },
  seqChipSmall: { paddingVertical: 4, paddingHorizontal: 7, minHeight: 28 },
  chipIndex: {
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 5,
  },
  chipIndexLarge: { width: 18, height: 18, borderRadius: 9 },
  chipIndexSmall: { width: 14, height: 14, borderRadius: 7 },
  chipIndexText: { fontSize: 9.5, fontWeight: '900' },
  chipLabel: { fontWeight: '800', letterSpacing: -0.2 },
  chipLabelLarge: { fontSize: 15 },
  chipLabelSmall: { fontSize: 11.5 },

  // 브리핑 모달
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl + 4,
    borderTopRightRadius: radius.xl + 4,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxl,
    maxHeight: '88%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  sheetKicker: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  sheetTitle: { color: colors.text, fontSize: 22, fontWeight: '900', marginTop: 3, letterSpacing: -0.6 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.md,
  },
  sectionLabel: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  chipHint: { color: colors.textFaint, fontSize: 11.5, fontWeight: '500', marginTop: 8, lineHeight: 16 },
  planRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  planPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  planPillGuide: { borderColor: 'rgba(92, 200, 255, 0.45)', backgroundColor: 'rgba(92, 200, 255, 0.1)' },
  planPillSignal: { borderColor: colors.accent, backgroundColor: colors.accentMuted },
  planPillText: { fontSize: 11, fontWeight: '800', marginLeft: 4 },
  planHint: { color: colors.textDim, fontSize: 11.5, fontWeight: '500', lineHeight: 17, marginTop: 8 },
  sheetActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },

  // 라운드 배너
  bannerRoot: { flex: 1 },
  bannerHead: { flexDirection: 'row', alignItems: 'center' },
  bannerHeadInfo: { flex: 1, marginLeft: spacing.md },
  bannerKickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bannerKicker: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 0.4, flex: 1 },
  kindBadge: { borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2, marginLeft: spacing.sm },
  kindBadgeGuide: { backgroundColor: 'rgba(92, 200, 255, 0.14)' },
  kindBadgeSignal: { backgroundColor: colors.accentMuted },
  kindBadgeText: { fontSize: 10, fontWeight: '900', letterSpacing: 0.4 },
  actionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  actionText: { color: colors.text, fontSize: 22, fontWeight: '900', letterSpacing: -0.7, flexShrink: 1 },
  cycleText: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '700',
    marginLeft: spacing.sm,
    fontVariant: ['tabular-nums'],
  },
  detailText: { color: colors.textDim, fontSize: 11.5, fontWeight: '500', marginTop: 2 },
  signalCountBadge: {
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.accent,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginLeft: spacing.sm,
  },
  signalCountText: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.track,
    overflow: 'hidden',
    marginTop: 7,
  },
  progressFill: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
  bannerChips: { marginTop: spacing.sm },
  hintRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm },
  hintBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentMuted,
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  hintBtnText: { color: colors.accent, fontSize: 11.5, fontWeight: '800', marginLeft: 5 },
  hintAutoText: { color: colors.textFaint, fontSize: 10.5, fontWeight: '500', marginLeft: 8 },

  // 세팅 패널
  settingsCard: {
    marginTop: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  settingsHead: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  settingsTitle: { color: colors.text, fontSize: 14, fontWeight: '800' },
  settingsSub: { color: colors.textDim, fontSize: 11, fontWeight: '500', marginTop: 2 },
  briefingLink: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentMuted,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginLeft: spacing.sm,
  },
  briefingLinkText: { color: colors.accent, fontSize: 11, fontWeight: '800', marginLeft: 4 },
  settingsLabel: {
    color: colors.textDim,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  kindRow: { flexDirection: 'row', gap: 6 },
  kindChip: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  kindChipGuide: { borderColor: 'rgba(92, 200, 255, 0.5)', backgroundColor: 'rgba(92, 200, 255, 0.08)' },
  kindChipSignal: { borderColor: colors.accent, backgroundColor: colors.accentMuted },
  kindChipRound: { color: colors.text, fontSize: 11.5, fontWeight: '800' },
  kindChipKind: { fontSize: 11, fontWeight: '900', marginLeft: 3 },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  stepperLabel: { color: colors.text, fontSize: 12.5, fontWeight: '700', flex: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  stepperBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    color: colors.text,
    fontSize: 13.5,
    fontWeight: '800',
    minWidth: 52,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  settingsNote: { color: colors.textFaint, fontSize: 10.5, fontWeight: '500', lineHeight: 15, marginTop: 8 },
});
