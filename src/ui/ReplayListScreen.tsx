/**
 * 복기 보관함: 기기에 저장된 스파링 기보 목록.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../theme';
import { replayStore } from '../storage/replayStorage';
import type { ReplayMeta } from '../storage/ReplayStore';
import { AppButton, Card, Pill } from './components';
import { formatDateTime, formatDuration, resultInfo } from './format';

export interface ReplayListScreenProps {
  onBack: () => void;
  onOpenReplay: (id: string) => void;
}

export function ReplayListScreen({ onBack, onOpenReplay }: ReplayListScreenProps) {
  const [metas, setMetas] = useState<ReplayMeta[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const list = await replayStore.list();
      setMetas(list);
    } catch {
      setMetas([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const confirmDelete = (meta: ReplayMeta) => {
    Alert.alert('복기 삭제', `vs ${meta.styleName} · ${formatDateTime(meta.createdAt)} 기보를 삭제할까요?`, [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: () => {
          void replayStore.remove(meta.id).then((list) => setMetas(list));
        },
      },
    ]);
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <AppButton label="‹ 홈" small variant="ghost" onPress={onBack} />
        <Text style={styles.headerTitle}>복기 보관함</Text>
        <View style={{ width: 56 }} />
      </View>
      <Text style={styles.desc}>
        스파링을 마치면 모든 공방(수)이 기보로 자동 저장됩니다(최대 20개). 기보를 열어 바둑 복기처럼 한 수씩 앞뒤로 넘기며
        당시 자세·가드 빈틈·피격 원인을 다시 확인하세요.
      </Text>

      {loading ? (
        <Text style={styles.emptyText}>불러오는 중…</Text>
      ) : metas.length === 0 ? (
        <Card style={{ marginTop: spacing.lg }}>
          <Text style={styles.emptyText}>저장된 복기가 없습니다. 홈에서 스파링을 시작해 보세요.</Text>
        </Card>
      ) : (
        metas.map((meta) => {
          const info = resultInfo(meta.result);
          return (
            <Pressable
              key={meta.id}
              onPress={() => onOpenReplay(meta.id)}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.78 : 1 }]}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
                  <Pill text={info.label} color={info.color} />
                  <Text style={styles.rowTitle}>vs {meta.styleName}</Text>
                </View>
                <Text style={styles.rowSub}>
                  {formatDateTime(meta.createdAt)} · {meta.rounds}라운드 × {meta.roundSeconds}초 · 수 {meta.exchangeCount}개
                </Text>
                <Text style={styles.rowSub}>
                  판정 {meta.judgeScore.player}:{meta.judgeScore.ai} · 내 체력 {Math.round(meta.playerHp)} / 상대{' '}
                  {Math.round(meta.aiHp)} · {formatDuration(meta.durationMs)}
                  {meta.finishReason === 'ko' ? ' · KO' : ''}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.rowArrow}>›</Text>
                <AppButton label="삭제" small variant="ghost" onPress={() => confirmDelete(meta)} style={{ marginTop: 6 }} />
              </View>
            </Pressable>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  headerTitle: { color: colors.text, fontSize: 20, fontWeight: '900' },
  desc: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginBottom: spacing.md },
  emptyText: { color: colors.textDim, fontSize: 13, lineHeight: 19, marginTop: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  rowTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  rowSub: { color: colors.textDim, fontSize: 11, marginTop: 3 },
  rowArrow: { color: colors.textFaint, fontSize: 24, fontWeight: '300' },
});
