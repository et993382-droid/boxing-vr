/**
 * 홈 화면: 게임 모드 진입 + VR·입력 모드 빠른 전환 + 최근 복기 목록.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { colors, radius, spacing } from '../theme';
import type { AppSettings } from '../storage/replayStorage';
import { replayStore } from '../storage/replayStorage';
import type { ReplayMeta } from '../storage/ReplayStore';
import { AppButton, Card, Pill, SectionTitle } from './components';
import { formatDateTime, INPUT_MODE_INFO, INPUT_MODES, resultInfo } from './format';

export interface HomeScreenProps {
  settings: AppSettings;
  onChangeSettings: (patch: Partial<AppSettings>) => void;
  onStartMitt: () => void;
  onStartSparring: () => void;
  onOpenReplays: () => void;
  onOpenSettings: () => void;
  onOpenReplay: (id: string) => void;
}

export function HomeScreen({
  settings,
  onChangeSettings,
  onStartMitt,
  onStartSparring,
  onOpenReplays,
  onOpenSettings,
  onOpenReplay,
}: HomeScreenProps) {
  const [recent, setRecent] = useState<ReplayMeta[]>([]);

  const loadRecent = useCallback(async () => {
    try {
      const list = await replayStore.list();
      setRecent(list.slice(0, 3));
    } catch {
      setRecent([]);
    }
  }, []);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.heroRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>🥊 복싱 VR</Text>
          <Text style={styles.subtitle}>온디바이스 복싱 트레이닝 · 서버 비용 0원</Text>
        </View>
        <View style={styles.vrToggle}>
          <Text style={styles.vrToggleLabel}>Cardboard VR</Text>
          <Switch
            value={settings.vrMode}
            onValueChange={(v) => onChangeSettings({ vrMode: v })}
            trackColor={{ false: colors.border, true: colors.red }}
            thumbColor={settings.vrMode ? colors.gold : '#CBD5E1'}
          />
        </View>
      </View>

      {/* 입력 모드 선택 */}
      <Card style={{ marginTop: spacing.lg }}>
        <Text style={styles.cardTitle}>동작 인식 모드</Text>
        <View style={styles.modeRow}>
          {INPUT_MODES.map((mode) => (
            <AppButton
              key={mode}
              label={INPUT_MODE_INFO[mode].short}
              small
              active={settings.inputMode === mode}
              variant={settings.inputMode === mode ? 'primary' : 'secondary'}
              onPress={() => onChangeSettings({ inputMode: mode })}
              style={styles.modeBtn}
            />
          ))}
        </View>
        <Text style={styles.modeDesc}>{INPUT_MODE_INFO[settings.inputMode].description}</Text>
      </Card>

      {/* 게임 모드 */}
      <Pressable onPress={onStartMitt} style={({ pressed }) => [styles.menuCard, { opacity: pressed ? 0.8 : 1 }]}>
        <View style={[styles.menuIcon, { backgroundColor: colors.gold + '22', borderColor: colors.gold }]}>
          <Text style={styles.menuEmoji}>🥊</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.menuTitle}>미트 트레이닝</Text>
          <Text style={styles.menuDesc}>
            코치 콜에 맞춘 콤보 미트 — 잽·스트레이트·훅·어퍼컷을 정확도·반응속도·리듬으로 채점합니다.
          </Text>
        </View>
        <Text style={styles.menuArrow}>›</Text>
      </Pressable>

      <Pressable onPress={onStartSparring} style={({ pressed }) => [styles.menuCard, { opacity: pressed ? 0.8 : 1 }]}>
        <View style={[styles.menuIcon, { backgroundColor: colors.red + '22', borderColor: colors.red }]}>
          <Text style={styles.menuEmoji}>🤜</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.menuTitle}>스파링 + 바둑식 복기</Text>
          <Text style={styles.menuDesc}>
            인파이터·아웃복서·카운터 AI와 3라운드. 매 공방(수)을 기보처럼 앞뒤로 넘기며 가드 빈틈·피격 원인을
            코칭 코멘트로 다시 봅니다.
          </Text>
        </View>
        <Text style={styles.menuArrow}>›</Text>
      </Pressable>

      <Pressable onPress={onOpenSettings} style={({ pressed }) => [styles.menuCard, { opacity: pressed ? 0.8 : 1 }]}>
        <View style={[styles.menuIcon, { backgroundColor: colors.blue + '22', borderColor: colors.blue }]}>
          <Text style={styles.menuEmoji}>⚙️</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.menuTitle}>설정 · 카메라 점검</Text>
          <Text style={styles.menuDesc}>사운드·진동, 카메라 추적 엔진(프레임 차분/MediaPipe), 카메라 권한 점검.</Text>
        </View>
        <Text style={styles.menuArrow}>›</Text>
      </Pressable>

      {/* 최근 복기 */}
      <SectionTitle text="최근 복기" right={recent.length > 0 ? '전체 보기 ›' : undefined} />
      {recent.length === 0 ? (
        <Card>
          <Text style={styles.emptyText}>아직 저장된 스파링 복기가 없습니다. 스파링을 마치면 자동으로 기보가 저장됩니다.</Text>
        </Card>
      ) : (
        recent.map((meta) => {
          const info = resultInfo(meta.result);
          return (
            <Pressable
              key={meta.id}
              onPress={() => onOpenReplay(meta.id)}
              style={({ pressed }) => [styles.recentRow, { opacity: pressed ? 0.75 : 1 }]}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Pill text={info.label} color={info.color} />
                  <Text style={styles.recentTitle}>vs {meta.styleName}</Text>
                </View>
                <Text style={styles.recentSub}>
                  {formatDateTime(meta.createdAt)} · {meta.rounds}라운드 · 수 {meta.exchangeCount}개 · 판정 {meta.judgeScore.player}:
                  {meta.judgeScore.ai}
                </Text>
              </View>
              <Text style={styles.menuArrow}>›</Text>
            </Pressable>
          );
        })
      )}

      <AppButton label="복기 보관함 전체 보기" variant="ghost" onPress={onOpenReplays} style={{ marginTop: spacing.md }} />

      <Text style={styles.footerNote}>
        모든 데이터는 기기에만 저장됩니다(AsyncStorage). 네트워크·서버 없이 동작합니다.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  heroRow: { flexDirection: 'row', alignItems: 'center' },
  title: { color: colors.text, fontSize: 28, fontWeight: '900' },
  subtitle: { color: colors.textDim, fontSize: 13, marginTop: 4 },
  vrToggle: { alignItems: 'center' },
  vrToggleLabel: { color: colors.textDim, fontSize: 11, fontWeight: '700', marginBottom: 4 },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '800', marginBottom: spacing.sm },
  modeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  modeBtn: { marginRight: 6, marginBottom: 6 },
  modeDesc: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 4 },
  menuCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginTop: spacing.md,
  },
  menuIcon: {
    width: 46,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  menuEmoji: { fontSize: 22 },
  menuTitle: { color: colors.text, fontSize: 17, fontWeight: '800' },
  menuDesc: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 3 },
  menuArrow: { color: colors.textFaint, fontSize: 26, fontWeight: '300', marginLeft: 8 },
  emptyText: { color: colors.textDim, fontSize: 13, lineHeight: 19 },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bgElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  recentTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
  recentSub: { color: colors.textDim, fontSize: 11, marginTop: 4 },
  footerNote: { color: colors.textFaint, fontSize: 11, marginTop: spacing.xl, textAlign: 'center', lineHeight: 16 },
});
