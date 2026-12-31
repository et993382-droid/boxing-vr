/**
 * 코치·콤보 화면 — 원투레이너 코치 4인 선택 + 레벨별 콤보 사전 + 내 콤보 추가/삭제.
 */

import React, { useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { getCoaches, getCoach } from '../core/coaches';
import {
  LEVEL_ORDER,
  MAX_COMBO_HINT_LENGTH,
  MAX_COMBO_NAME_LENGTH,
  MAX_COMBO_TOKENS,
  MIN_COMBO_TOKENS,
  PUNCH_TOKEN_ORDER,
  buildCustomCombo,
  getCombosForLevel,
  getLevelLabel,
  getPunchTokenInfo,
  isCoachRecommended,
  tokensToCallout,
  validateCustomComboDraft,
} from '../core/combos';
import { t } from '../i18n';
import { LanguageSwitcher } from './LanguageSwitcher';
import { createId } from '../core/ids';
import { trackCoachSelect, trackComboCustomAdd } from '../analytics/ga4';
import type { CoachId, Combo, Level, PunchTokenId } from '../core/types';
import { AppButton, Card, Chip, CoachAvatar } from './components';

export interface CoachScreenProps {
  selectedCoachId: CoachId;
  customCombos: Combo[];
  onSelectCoach: (id: CoachId) => void;
  onAddCustomCombo: (combo: Combo) => void;
  onDeleteCustomCombo: (id: string) => void;
}

type TabValue = Level | 'custom';

function PunchBadge({ token }: { token: PunchTokenId }) {
  const info = getPunchTokenInfo(token);
  const defense = info.kind === 'defense';
  return (
    <View style={[styles.punchBadge, defense && styles.punchBadgeDefense]}>
      <View style={[styles.punchNum, defense && styles.punchNumDefense]}>
        <Text style={[styles.punchNumText, defense && { color: colors.accent }]}>{info.badge}</Text>
      </View>
      <Text style={[styles.punchLabel, defense && { color: colors.accent }]}>{info.label}</Text>
    </View>
  );
}

export function CoachScreen({
  selectedCoachId,
  customCombos,
  onSelectCoach,
  onAddCustomCombo,
  onDeleteCustomCombo,
}: CoachScreenProps) {
  const { width } = useWindowDimensions();
  const coach = getCoach(selectedCoachId);
  const [tab, setTab] = useState<TabValue>('beginner');
  const lastLevelRef = useRef<Level>('beginner');

  const [modalVisible, setModalVisible] = useState(false);
  const [draftLevel, setDraftLevel] = useState<Level>('beginner');
  const [draftTokens, setDraftTokens] = useState<PunchTokenId[]>([]);
  const [draftName, setDraftName] = useState('');
  const [draftHint, setDraftHint] = useState('');
  const [draftError, setDraftError] = useState('');

  const cardWidth = Math.floor((width - spacing.xl * 2 - spacing.md) / 2);

  const changeTab = (next: TabValue) => {
    setTab(next);
    if (next !== 'custom') lastLevelRef.current = next;
  };

  const openAddModal = () => {
    const startLevel: Level = tab === 'custom' ? lastLevelRef.current : tab;
    setDraftLevel(startLevel);
    setDraftTokens([]);
    setDraftName('');
    setDraftHint('');
    setDraftError('');
    setModalVisible(true);
  };

  const addToken = (token: PunchTokenId) => {
    if (draftTokens.length >= MAX_COMBO_TOKENS) {
      setDraftError(t('combo.error.maxTokens', { max: MAX_COMBO_TOKENS }));
      return;
    }
    setDraftError('');
    setDraftTokens((prev) => [...prev, token]);
  };

  const removeLastToken = () => {
    setDraftError('');
    setDraftTokens((prev) => prev.slice(0, -1));
  };

  const clearTokens = () => {
    setDraftError('');
    setDraftTokens([]);
  };

  const saveCombo = () => {
    const draft = {
      level: draftLevel,
      tokens: draftTokens,
      name: draftName,
      hint: draftHint,
    };
    const check = validateCustomComboDraft(draft);
    if (!check.ok) {
      setDraftError(check.error);
      return;
    }
    const combo = buildCustomCombo(draft, { id: createId('custom', Date.now()) });
    onAddCustomCombo(combo);
    void trackComboCustomAdd(combo.name.length);
    setModalVisible(false);
    changeTab('custom');
  };

  const confirmDelete = (combo: Combo) => {
    Alert.alert(t('coachTab.deleteTitle'), t('coachTab.deleteMessage', { name: combo.name }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => onDeleteCustomCombo(combo.id),
      },
    ]);
  };

  const renderCombo = (combo: Combo) => {
    const recommended = isCoachRecommended(combo, selectedCoachId);
    return (
      <View key={combo.id} style={styles.comboCard}>
        <View style={styles.comboHead}>
          <View style={styles.comboTitleRow}>
            <Text style={styles.comboName} numberOfLines={1}>
              {combo.name}
            </Text>
            {combo.custom ? (
              <Chip label={t('combo.custom.badge')} tone="accentSoft" style={styles.comboChip} />
            ) : recommended ? (
              <Chip label={t('combo.recommendedBy', { coach: coach.name })} tone="accentSoft" icon="star" style={styles.comboChip} />
            ) : null}
            {tab === 'custom' ? (
              <Chip label={getLevelLabel(combo.level)} tone="neutral" style={styles.comboChip} />
            ) : null}
          </View>
          {combo.custom ? (
            <Pressable
              onPress={() => confirmDelete(combo)}
              accessibilityRole="button"
              accessibilityLabel={t('coachTab.deleteA11y', { name: combo.name })}
              style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.6 }]}
            >
              <Ionicons name="trash-outline" size={16} color={colors.textDim} />
            </Pressable>
          ) : null}
        </View>
        <View style={styles.tokenRow}>
          {combo.tokens.map((token, idx) => (
            <PunchBadge key={`${combo.id}-${idx}`} token={token} />
          ))}
        </View>
        <Text style={styles.comboHint}>{combo.hint}</Text>
      </View>
    );
  };

  const listCombos = tab === 'custom' ? customCombos : getCombosForLevel(tab, customCombos);

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.kicker}>{t('coachTab.kicker')}</Text>
        <Text style={styles.title}>{t('coachTab.title')}</Text>
        <Text style={styles.subtitle}>{t('coachTab.subtitle')}</Text>

        {/* 코치 4인 */}
        <View style={styles.coachGrid}>
          {getCoaches().map((c) => {
            const selected = c.id === selectedCoachId;
            return (
              <Pressable
                key={c.id}
                onPress={() => {
                  onSelectCoach(c.id);
                  void trackCoachSelect(c.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={t('coachTab.selectA11y', { name: c.name })}
                accessibilityState={{ selected }}
                style={({ pressed }) => [
                  styles.coachCard,
                  { width: cardWidth },
                  selected && styles.coachCardSelected,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <View style={styles.coachTop}>
                  <CoachAvatar coachId={c.id} size={54} />
                  {selected ? (
                    <Ionicons name="checkmark-circle" size={20} color={colors.accent} />
                  ) : (
                    <View style={styles.coachEmptyCheck} />
                  )}
                </View>
                <Text style={styles.coachName}>{c.name}</Text>
                <Chip
                  label={c.style}
                  tone={c.id === 'gwanjang' ? 'danger' : 'accentSoft'}
                  style={{ alignSelf: 'flex-start', marginTop: 6 }}
                />
                <Text style={styles.coachDesc} numberOfLines={2}>
                  {c.description}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.quoteBar}>
          <CoachAvatar coachId={coach.id} size={26} />
          <Text style={styles.quoteText} numberOfLines={1}>
            “{coach.tagline}”
          </Text>
        </View>

        {/* 레벨 탭 */}
        <View style={styles.tabBar} accessibilityRole="tablist">
          {LEVEL_ORDER.map((lv) => {
            const active = tab === lv;
            return (
              <Pressable
                key={lv}
                onPress={() => changeTab(lv)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.tabBtn, active && styles.tabBtnActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{getLevelLabel(lv)}</Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => changeTab('custom')}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'custom' }}
            style={[styles.tabBtn, tab === 'custom' && styles.tabBtnActive]}
          >
            <Text
              style={[styles.tabText, tab === 'custom' && styles.tabTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {t('coachTab.myCombos')}{customCombos.length > 0 ? ` ${customCombos.length}` : ''}
            </Text>
          </Pressable>
        </View>

        {/* 내 콤보 추가 버튼 */}
        {tab === 'custom' ? (
          <AppButton
            label={t('coachTab.addMyCombo')}
            variant="primary"
            icon="add"
            onPress={openAddModal}
            style={{ marginBottom: spacing.md }}
          />
        ) : null}

        {/* 콤보 리스트 / 빈 상태 */}
        {tab === 'custom' && customCombos.length === 0 ? (
          <Card style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="list-outline" size={26} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>{t('coachTab.emptyTitle')}</Text>
            <Text style={styles.emptyDesc}>{t('coachTab.emptyDesc')}</Text>
            <AppButton
              label={t('coachTab.firstCombo')}
              variant="secondary"
              icon="add"
              onPress={openAddModal}
              style={{ marginTop: spacing.lg, alignSelf: 'stretch' }}
            />
          </Card>
        ) : tab !== 'custom' ? (
          <Text style={styles.listCaption}>
            {t('coachTab.listCaptionLevel', { level: getLevelLabel(tab), count: listCombos.length })}
          </Text>
        ) : (
          <Text style={styles.listCaption}>{t('coachTab.listCaptionCustom', { count: customCombos.length })}</Text>
        )}

        {listCombos.map((combo) => renderCombo(combo))}

        {/* 언어 설정 — 자동(기기 언어) / 한국어 / English */}
        <LanguageSwitcher />
      </ScrollView>

      {/* 내 콤보 추가 모달 */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setModalVisible(false)} />
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalKicker}>{t('coachTab.modalKicker')}</Text>
                <Text style={styles.modalTitle}>{t('coachTab.modalTitle')}</Text>
              </View>
              <Pressable
                onPress={() => setModalVisible(false)}
                accessibilityRole="button"
                accessibilityLabel={t('common.close')}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              bounces={false}
            >
              {/* 난이도 */}
              <Text style={styles.fieldLabel}>{t('coachTab.fieldLevel')}</Text>
              <View style={styles.levelRow}>
                {LEVEL_ORDER.map((lv) => {
                  const active = draftLevel === lv;
                  return (
                    <Pressable
                      key={lv}
                      onPress={() => setDraftLevel(lv)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[styles.levelBtn, active && styles.levelBtnActive]}
                    >
                      <Text style={[styles.levelBtnText, active && { color: colors.accentText }]}>
                        {getLevelLabel(lv)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* 펀치 순서 */}
              <View style={styles.sequenceHead}>
                <Text style={styles.fieldLabel}>{t('coachTab.fieldSequence')}</Text>
                <Text style={styles.tokenCount}>
                  {draftTokens.length}/{MAX_COMBO_TOKENS}
                </Text>
              </View>
              <View style={styles.previewBox}>
                {draftTokens.length === 0 ? (
                  <Text style={styles.previewPlaceholder}>
                    {t('coachTab.previewPlaceholder', { min: MIN_COMBO_TOKENS })}
                  </Text>
                ) : (
                  <>
                    <View style={styles.tokenRow}>
                      {draftTokens.map((t, i) => (
                        <PunchBadge key={`draft-${i}`} token={t} />
                      ))}
                    </View>
                    <Text style={styles.previewCallout}>{tokensToCallout(draftTokens)}!</Text>
                  </>
                )}
              </View>

              <View style={styles.palette}>
                {PUNCH_TOKEN_ORDER.map((token) => {
                  const info = getPunchTokenInfo(token);
                  const defense = info.kind === 'defense';
                  const full = draftTokens.length >= MAX_COMBO_TOKENS;
                  return (
                    <Pressable
                      key={token}
                      onPress={() => addToken(token)}
                      disabled={full}
                      accessibilityRole="button"
                      accessibilityLabel={t('coachTab.paletteAddA11y', { badge: info.badge, label: info.label })}
                      style={({ pressed }) => [
                        styles.paletteBtn,
                        defense && styles.paletteBtnDefense,
                        full && { opacity: 0.35 },
                        pressed && { opacity: 0.7 },
                      ]}
                    >
                      <View style={[styles.punchNum, defense && styles.punchNumDefense]}>
                        <Text style={[styles.punchNumText, defense && { color: colors.accent }]}>
                          {info.badge}
                        </Text>
                      </View>
                      <Text style={styles.paletteLabel}>{info.label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.editRow}>
                <AppButton
                  label={t('coachTab.removeOne')}
                  variant="ghost"
                  icon="remove"
                  small
                  disabled={draftTokens.length === 0}
                  onPress={removeLastToken}
                  style={{ flex: 1 }}
                />
                <AppButton
                  label={t('coachTab.clearAll')}
                  variant="ghost"
                  icon="trash-outline"
                  small
                  disabled={draftTokens.length === 0}
                  onPress={clearTokens}
                  style={{ flex: 1 }}
                />
              </View>

              {/* 이름 / 팁 */}
              <Text style={styles.fieldLabel}>{t('coachTab.fieldName')}</Text>
              <TextInput
                value={draftName}
                onChangeText={setDraftName}
                placeholder={
                  draftTokens.length > 0
                    ? t('coachTab.namePlaceholderAuto', { callout: tokensToCallout(draftTokens) })
                    : t('coachTab.namePlaceholderEmpty')
                }
                placeholderTextColor={colors.textFaint}
                selectionColor={colors.accent}
                maxLength={MAX_COMBO_NAME_LENGTH}
                style={styles.input}
              />

              <Text style={styles.fieldLabel}>{t('coachTab.fieldHint')}</Text>
              <TextInput
                value={draftHint}
                onChangeText={setDraftHint}
                placeholder={t('coachTab.hintPlaceholder')}
                placeholderTextColor={colors.textFaint}
                selectionColor={colors.accent}
                maxLength={MAX_COMBO_HINT_LENGTH}
                style={styles.input}
              />

              {draftError ? <Text style={styles.errorText}>{draftError}</Text> : null}
            </ScrollView>

            <AppButton
              label={t('coachTab.saveCombo')}
              variant="primary"
              icon="checkmark"
              onPress={saveCombo}
              style={{ marginTop: spacing.md }}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.xxxl },
  kicker: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 1.4 },
  title: { color: colors.text, fontSize: 24, fontWeight: '900', letterSpacing: -0.7, marginTop: spacing.xl },
  subtitle: { color: colors.textDim, fontSize: 12.5, fontWeight: '500', marginTop: 6 },
  coachGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginTop: spacing.xl,
  },
  coachCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.border,
    padding: spacing.md + 2,
  },
  coachCardSelected: {
    borderColor: colors.accent,
    backgroundColor: '#191D16',
  },
  coachTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  coachEmptyCheck: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  coachName: { color: colors.text, fontSize: 16, fontWeight: '800', marginTop: spacing.sm, letterSpacing: -0.3 },
  coachDesc: { color: colors.textDim, fontSize: 11, lineHeight: 16, marginTop: spacing.sm, fontWeight: '500' },
  quoteBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 8,
    paddingHorizontal: spacing.md,
    marginTop: spacing.md,
  },
  quoteText: { color: colors.textDim, fontSize: 12.5, fontWeight: '600', marginLeft: spacing.sm, flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    padding: 4,
    marginTop: spacing.xl,
    marginBottom: spacing.lg,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: colors.accent },
  tabText: { color: colors.textDim, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: colors.accentText, fontWeight: '900' },
  listCaption: { color: colors.textFaint, fontSize: 11.5, fontWeight: '500', marginBottom: spacing.md },
  emptyCard: { alignItems: 'center', paddingVertical: spacing.xxl },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: spacing.lg },
  emptyDesc: { color: colors.textDim, fontSize: 12.5, lineHeight: 19, textAlign: 'center', marginTop: spacing.sm },
  comboCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  comboHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  comboTitleRow: { flexDirection: 'row', alignItems: 'center', flex: 1, flexWrap: 'wrap' },
  comboName: { color: colors.text, fontSize: 16, fontWeight: '800', letterSpacing: -0.3 },
  comboChip: { marginLeft: 6 },
  deleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.sm,
  },
  tokenRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.md },
  comboHint: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: spacing.md, fontWeight: '500' },
  punchBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingRight: 9,
    paddingLeft: 3,
    paddingVertical: 3,
  },
  punchBadgeDefense: { backgroundColor: colors.accentMuted, borderColor: 'rgba(198,255,0,0.35)' },
  punchNum: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  punchNumDefense: { backgroundColor: 'transparent' },
  punchNumText: { color: colors.accentText, fontSize: 11, fontWeight: '900' },
  punchLabel: { color: colors.text, fontSize: 11.5, fontWeight: '700', marginLeft: 6 },
  modalBackdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl + 4,
    borderTopRightRadius: radius.xl + 4,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxl,
    maxHeight: '90%',
  },
  modalHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
  modalKicker: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  modalTitle: { color: colors.text, fontSize: 21, fontWeight: '900', marginTop: 2, letterSpacing: -0.5 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldLabel: { color: colors.textDim, fontSize: 12, fontWeight: '700', marginTop: spacing.md, marginBottom: spacing.sm },
  levelRow: { flexDirection: 'row', gap: spacing.sm },
  levelBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  levelBtnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  levelBtnText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  sequenceHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tokenCount: { color: colors.textFaint, fontSize: 11.5, fontWeight: '700', marginTop: spacing.md },
  previewBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    minHeight: 74,
    justifyContent: 'center',
  },
  previewPlaceholder: { color: colors.textFaint, fontSize: 12, textAlign: 'center', fontWeight: '500' },
  previewCallout: {
    color: colors.accent,
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: -0.4,
    marginTop: spacing.sm,
  },
  palette: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  paletteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 7,
    paddingLeft: 5,
    paddingRight: 11,
  },
  paletteBtnDefense: { backgroundColor: colors.accentMuted, borderColor: 'rgba(198,255,0,0.35)' },
  paletteLabel: { color: colors.text, fontSize: 12.5, fontWeight: '700', marginLeft: 6 },
  editRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  errorText: { color: colors.danger, fontSize: 12, fontWeight: '700', marginTop: spacing.md },
});
