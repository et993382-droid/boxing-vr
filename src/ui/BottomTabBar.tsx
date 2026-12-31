/** 하단 탭 네비게이션 — 홈 / 타이머 / 코치·콤보 / 기록 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing } from '../theme';
import type { TabKey } from '../core/types';
import { t } from '../i18n';
import type { IconName } from './components';

interface TabDef {
  key: TabKey;
  labelKey: 'tab.home' | 'tab.timer' | 'tab.coach' | 'tab.history';
  icon: IconName;
  iconActive: IconName;
}

const TABS: TabDef[] = [
  { key: 'home', labelKey: 'tab.home', icon: 'home-outline', iconActive: 'home' },
  { key: 'timer', labelKey: 'tab.timer', icon: 'timer-outline', iconActive: 'timer' },
  { key: 'coach', labelKey: 'tab.coach', icon: 'people-outline', iconActive: 'people' },
  { key: 'history', labelKey: 'tab.history', icon: 'stats-chart-outline', iconActive: 'stats-chart' },
];

export interface BottomTabBarProps {
  active: TabKey;
  onChange: (tab: TabKey) => void;
  /** 타이머가 진행 중이면 타이머 탭에 라임 점 표시 */
  timerRunning?: boolean;
}

export function BottomTabBar({ active, onChange, timerRunning }: BottomTabBarProps) {
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        const color = isActive ? colors.accent : colors.textDim;
        const label = t(tab.labelKey);
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: isActive }}
            style={({ pressed }) => [styles.tab, pressed && { opacity: 0.7 }]}
          >
            <View style={styles.iconWrap}>
              <Ionicons name={isActive ? tab.iconActive : tab.icon} size={23} color={color} />
              {tab.key === 'timer' && timerRunning && !isActive ? <View style={styles.runningDot} /> : null}
            </View>
            <Text style={[styles.label, { color }, isActive && styles.labelActive]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.bg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
    paddingBottom: 6,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    minHeight: 52,
  },
  iconWrap: {
    width: 28,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  runningDot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  label: {
    fontSize: 10.5,
    fontWeight: '600',
    marginTop: 2,
    letterSpacing: -0.1,
  },
  labelActive: {
    fontWeight: '800',
  },
});
