/**
 * 타이머 커스텀 설정 모달 — 라운드/휴식/준비/세트를 원탭(+/-)으로 조정.
 */

import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import {
  COMBO_RECOVERY_PRESETS,
  TIMER_RANGES,
  formatClock,
  normalizeConfig,
  totalPlannedMs,
} from '../core/timerMachine';
import { LEVEL_LABELS, LEVEL_ORDER } from '../core/combos';
import { LEVEL_TEMPO_PROFILE, resolveTempoLevel } from '../core/comboCallout';
import { isMemoryDrillId } from '../core/drillIds';
import type { Level, TimerConfig } from '../core/types';
import { AppButton } from './components';

export interface TimerConfigModalProps {
  visible: boolean;
  config: TimerConfig;
  /** 현재 훈련 난이도 — '콤보 간 휴식'의 난이도별 기본값 안내에 쓴다 */
  level?: Level;
  onClose: () => void;
  onApply: (config: TimerConfig) => void;
}

function secLabel(sec: number): string {
  if (sec <= 0) return '없음';
  if (sec < 60) return `${sec}초`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}분 ${s}초` : `${m}분`;
}

/** 콤보 간 휴식 라벨: 0.6초 · 0.7초 · 1.2초 · 2초 · 3.5초 */
function recoveryLabel(sec: number): string {
  return Number.isInteger(sec) ? `${sec}초` : `${sec.toFixed(1)}초`;
}

/** 난이도별 기본 휴식 안내: '입문 2.0초 · 중급 1.2초 · 고급 0.7초' */
const LEVEL_DEFAULT_GAP_TEXT = LEVEL_ORDER.map(
  (lv) => `${LEVEL_LABELS[lv]} ${LEVEL_TEMPO_PROFILE[lv].defaultGapSec.toFixed(1)}초`,
).join(' · ');

const MIN_RECOVERY = COMBO_RECOVERY_PRESETS[0];
const MAX_RECOVERY = COMBO_RECOVERY_PRESETS[COMBO_RECOVERY_PRESETS.length - 1];

function StepperRow({
  label,
  valueLabel,
  onMinus,
  onPlus,
  minusDisabled,
  plusDisabled,
}: {
  label: string;
  valueLabel: string;
  onMinus: () => void;
  onPlus: () => void;
  minusDisabled: boolean;
  plusDisabled: boolean;
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable
          onPress={minusDisabled ? undefined : onMinus}
          accessibilityRole="button"
          accessibilityLabel={`${label} 줄이기`}
          style={({ pressed }) => [
            styles.stepBtn,
            minusDisabled && { opacity: 0.3 },
            pressed && { backgroundColor: colors.border },
          ]}
        >
          <Ionicons name="remove" size={18} color={colors.text} />
        </Pressable>
        <Text style={styles.stepValue} numberOfLines={1}>
          {valueLabel}
        </Text>
        <Pressable
          onPress={plusDisabled ? undefined : onPlus}
          accessibilityRole="button"
          accessibilityLabel={`${label} 늘리기`}
          style={({ pressed }) => [
            styles.stepBtn,
            plusDisabled && { opacity: 0.3 },
            pressed && { backgroundColor: colors.border },
          ]}
        >
          <Ionicons name="add" size={18} color={colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

export function TimerConfigModal({ visible, config, level, onClose, onApply }: TimerConfigModalProps) {
  const [draft, setDraft] = useState<TimerConfig>(() => normalizeConfig(config));
  const tempoLevel = resolveTempoLevel(level);
  const levelProfile = LEVEL_TEMPO_PROFILE[tempoLevel];
  const isAutoGap = Math.abs(draft.comboIntervalSec - levelProfile.defaultGapSec) < 0.001;
  const isMemoryDrill = draft.mode === 'drill' && isMemoryDrillId(draft.drillId);

  useEffect(() => {
    if (visible) setDraft(normalizeConfig(config));
  }, [visible, config]);

  const adjust = (key: 'rounds' | 'roundSec' | 'restSec' | 'readySec' | 'sets', direction: 1 | -1) => {
    setDraft((prev) => {
      const range = TIMER_RANGES[key];
      const nextValue = Math.max(range.min, Math.min(range.max, prev[key] + range.step * direction));
      return { ...prev, [key]: nextValue };
    });
  };

  // 콤보 간 휴식은 0.6 / 0.7 / 1.2 / 2 / 3.5초 프리셋을 오간다. 난이도 기본값(0.7·1.2·2.0)이 모두 포함된다.
  const adjustRecovery = (direction: 1 | -1) => {
    setDraft((prev) => {
      const cur = prev.comboIntervalSec;
      const presets = COMBO_RECOVERY_PRESETS;
      const next =
        direction > 0
          ? (presets.find((v) => v > cur + 0.001) ?? MAX_RECOVERY)
          : ([...presets].reverse().find((v) => v < cur - 0.001) ?? MIN_RECOVERY);
      return { ...prev, comboIntervalSec: next };
    });
  };

  const plannedSec = Math.round(totalPlannedMs(draft) / 1000);
  const totalRounds = draft.rounds * draft.sets;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="설정 닫기" />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.kicker}>라운드 세팅</Text>
              <Text style={styles.title}>타이머 설정</Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="닫기"
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name="close" size={20} color={colors.text} />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} bounces={false}>
            {/* 훈련 모드: 코치 콤보(기본) ↔ 드릴 ↔ 자율(코치 없음) */}
            <View style={styles.modeRow}>
              <Text style={styles.rowLabel}>훈련 모드</Text>
              <View style={styles.modeSegment}>
                <Pressable
                  onPress={() => setDraft((prev) => ({ ...prev, mode: 'coach' }))}
                  accessibilityRole="button"
                  accessibilityLabel="코치 콤보 모드"
                  accessibilityState={{ selected: draft.mode === 'coach' }}
                  style={[styles.modeOption, draft.mode === 'coach' && styles.modeOptionActive]}
                >
                  <Ionicons
                    name="people-outline"
                    size={12}
                    color={draft.mode === 'coach' ? colors.accentText : colors.textDim}
                  />
                  <Text style={[styles.modeOptionText, draft.mode === 'coach' && styles.modeOptionTextActive]}>
                    코치
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setDraft((prev) => ({ ...prev, mode: 'drill' }))}
                  accessibilityRole="button"
                  accessibilityLabel="복싱 드릴 모드"
                  accessibilityState={{ selected: draft.mode === 'drill' }}
                  style={[styles.modeOption, draft.mode === 'drill' && styles.modeOptionActive]}
                >
                  <Ionicons
                    name="barbell-outline"
                    size={12}
                    color={draft.mode === 'drill' ? colors.accentText : colors.textDim}
                  />
                  <Text style={[styles.modeOptionText, draft.mode === 'drill' && styles.modeOptionTextActive]}>
                    드릴
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setDraft((prev) => ({ ...prev, mode: 'free' }))}
                  accessibilityRole="button"
                  accessibilityLabel="자율 쉐도우 — 코치 없음"
                  accessibilityState={{ selected: draft.mode === 'free' }}
                  style={[styles.modeOption, draft.mode === 'free' && styles.modeOptionActive]}
                >
                  <Ionicons
                    name="mic-off-outline"
                    size={12}
                    color={draft.mode === 'free' ? colors.accentText : colors.textDim}
                  />
                  <Text style={[styles.modeOptionText, draft.mode === 'free' && styles.modeOptionTextActive]}>
                    자율
                  </Text>
                </Pressable>
              </View>
            </View>
            {draft.mode === 'free' ? (
              <View style={styles.freeNote}>
                <Ionicons name="mic-off-outline" size={15} color={colors.accent} />
                <Text style={styles.freeNoteText}>
                  자율 쉐도우 — 코치 음성·콤보 콜아웃·자막 없이 라운드 시작 벨과 10초 전 알림·휴식 신호만 울려요.
                </Text>
              </View>
            ) : null}
            {draft.mode === 'drill' ? (
              <View style={styles.freeNote}>
                <Ionicons name="barbell-outline" size={15} color={colors.accent} />
                <Text style={styles.freeNoteText}>
                  {isMemoryDrill
                    ? '암기 드릴 — 대기 화면의 [암기 드릴] 탭에서 시퀀스를 고르세요. 1R 가이드 → 2R·3R 신호만(간격은 대기 화면에서 3~10초로 조절)으로 진행돼요.'
                    : '복싱 드릴 — 대기 화면의 [가이드 드릴] 탭에서 드릴 카드 4장 중 골라 주세요. 난이도별 템포와 추천 코치 음성이 적용돼요.'}
                </Text>
              </View>
            ) : null}
            <StepperRow
              label="라운드 수"
              valueLabel={`${draft.rounds}라운드`}
              onMinus={() => adjust('rounds', -1)}
              onPlus={() => adjust('rounds', 1)}
              minusDisabled={draft.rounds <= TIMER_RANGES.rounds.min}
              plusDisabled={draft.rounds >= TIMER_RANGES.rounds.max}
            />
            <StepperRow
              label="라운드 시간"
              valueLabel={formatClock(draft.roundSec * 1000)}
              onMinus={() => adjust('roundSec', -1)}
              onPlus={() => adjust('roundSec', 1)}
              minusDisabled={draft.roundSec <= TIMER_RANGES.roundSec.min}
              plusDisabled={draft.roundSec >= TIMER_RANGES.roundSec.max}
            />
            <StepperRow
              label="휴식 시간"
              valueLabel={secLabel(draft.restSec)}
              onMinus={() => adjust('restSec', -1)}
              onPlus={() => adjust('restSec', 1)}
              minusDisabled={draft.restSec <= TIMER_RANGES.restSec.min}
              plusDisabled={draft.restSec >= TIMER_RANGES.restSec.max}
            />
            <StepperRow
              label="준비 시간"
              valueLabel={secLabel(draft.readySec)}
              onMinus={() => adjust('readySec', -1)}
              onPlus={() => adjust('readySec', 1)}
              minusDisabled={draft.readySec <= TIMER_RANGES.readySec.min}
              plusDisabled={draft.readySec >= TIMER_RANGES.readySec.max}
            />
            <StepperRow
              label="세트 수"
              valueLabel={`${draft.sets}세트`}
              onMinus={() => adjust('sets', -1)}
              onPlus={() => adjust('sets', 1)}
              minusDisabled={draft.sets <= TIMER_RANGES.sets.min}
              plusDisabled={draft.sets >= TIMER_RANGES.sets.max}
            />
            {draft.mode !== 'free' ? (
              <>
                <StepperRow
                  label={isMemoryDrill ? '1R 가이드 간격' : '콤보 간 휴식'}
                  valueLabel={recoveryLabel(draft.comboIntervalSec)}
                  onMinus={() => adjustRecovery(-1)}
                  onPlus={() => adjustRecovery(1)}
                  minusDisabled={draft.comboIntervalSec <= MIN_RECOVERY + 0.001}
                  plusDisabled={draft.comboIntervalSec >= MAX_RECOVERY - 0.001}
                />
                <Text style={[styles.recoveryHint, isAutoGap && styles.recoveryHintAuto]}>
                  {`난이도별 자동 — ${LEVEL_DEFAULT_GAP_TEXT}\n현재 ${LEVEL_LABELS[tempoLevel]}: ${recoveryLabel(draft.comboIntervalSec)}${
                    isAutoGap
                      ? ' (기본값 자동)'
                      : ` (수동 설정 · ${LEVEL_LABELS[tempoLevel]} 기본 ${levelProfile.defaultGapSec.toFixed(1)}초)`
                  }`}
                </Text>
              </>
            ) : null}

            <View style={styles.summaryBox}>
              <Ionicons name="timer-outline" size={16} color={colors.accent} />
              <Text style={styles.summaryText}>
                총 {totalRounds}라운드 · 예상 {secLabel(plannedSec)}
                {draft.sets > 1 ? ` (${draft.sets}세트 × ${draft.rounds}라운드)` : ''}
              </Text>
            </View>
          </ScrollView>

          <View style={styles.actions}>
            <AppButton label="취소" variant="ghost" onPress={onClose} style={styles.actionBtn} />
            <AppButton
              label="적용하기"
              variant="primary"
              icon="checkmark"
              onPress={() => onApply(normalizeConfig(draft))}
              style={styles.actionBtn}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl + 4,
    borderTopRightRadius: radius.xl + 4,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxl,
    maxHeight: '86%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  kicker: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 21, fontWeight: '900', marginTop: 2, letterSpacing: -0.5 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  rowLabel: { color: colors.text, fontSize: 15, fontWeight: '700' },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    marginBottom: spacing.xs,
  },
  modeSegment: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    gap: 3,
  },
  modeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
  },
  modeOptionActive: { backgroundColor: colors.accent },
  modeOptionText: { color: colors.textDim, fontSize: 12, fontWeight: '700', marginLeft: 4 },
  modeOptionTextActive: { color: colors.accentText, fontWeight: '900' },
  freeNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.accentMuted,
    borderRadius: radius.md,
    paddingVertical: 9,
    paddingHorizontal: spacing.md,
    marginTop: spacing.md,
  },
  freeNoteText: {
    color: colors.accent,
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 17,
    marginLeft: 6,
    flex: 1,
  },
  recoveryHint: {
    color: colors.textDim,
    fontSize: 11.5,
    fontWeight: '500',
    lineHeight: 17,
    paddingTop: 6,
  },
  recoveryHintAuto: { color: colors.accent },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  stepBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '800',
    minWidth: 86,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  summaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentMuted,
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    marginTop: spacing.lg,
  },
  summaryText: { color: colors.accent, fontSize: 12, fontWeight: '700', marginLeft: 6, flex: 1 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  actionBtn: { flex: 1 },
});
