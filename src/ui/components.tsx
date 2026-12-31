/**
 * 공용 UI 컴포넌트 — 다크 스튜디오 톤(라운드 카드·칩·토글·코치 아바타).
 */

import React from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { COACH_AVATARS } from '../assets/coaches';
import type { CoachId } from '../core/types';
import type { AccessLevel } from '../core/entitlement';
import { t } from '../i18n';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

// ---------------------------------------------------------------------------
// 버튼
// ---------------------------------------------------------------------------
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'surface';

export interface AppButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
}

export function AppButton({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled,
  small,
  style,
  textStyle,
  accessibilityLabel,
}: AppButtonProps) {
  const bg =
    variant === 'primary'
      ? colors.accent
      : variant === 'danger'
        ? colors.dangerMuted
        : variant === 'ghost'
          ? 'transparent'
          : variant === 'surface'
            ? colors.surface
            : colors.surfaceAlt;
  const fg =
    variant === 'primary'
      ? colors.accentText
      : variant === 'danger'
        ? colors.danger
        : variant === 'ghost'
          ? colors.textDim
          : colors.text;

  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: bg, opacity: disabled ? 0.35 : pressed ? 0.8 : 1 },
        (variant === 'ghost' || variant === 'danger' || variant === 'surface') && {
          borderWidth: 1,
          borderColor: variant === 'danger' ? colors.danger : colors.border,
        },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={small ? 15 : 18} color={fg} style={styles.buttonIcon} /> : null}
      <Text
        style={[styles.buttonText, small && styles.buttonTextSmall, { color: fg }, textStyle]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// 카드
// ---------------------------------------------------------------------------
export interface CardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export function Card({ children, style, onPress, accessibilityLabel }: CardProps) {
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed, style]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

// ---------------------------------------------------------------------------
// 칩
// ---------------------------------------------------------------------------
export type ChipTone = 'accent' | 'accentSoft' | 'danger' | 'neutral' | 'outline';

export function Chip({
  label,
  tone = 'neutral',
  icon,
  style,
  textStyle,
}: {
  label: string;
  tone?: ChipTone;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}) {
  const bg =
    tone === 'accent'
      ? colors.accent
      : tone === 'accentSoft'
        ? colors.accentMuted
        : tone === 'danger'
          ? colors.dangerMuted
          : tone === 'outline'
            ? 'transparent'
            : colors.surfaceAlt;
  const fg =
    tone === 'accent'
      ? colors.accentText
      : tone === 'accentSoft'
        ? colors.accent
        : tone === 'danger'
          ? colors.danger
          : tone === 'outline'
            ? colors.textDim
            : colors.textDim;
  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: bg },
        tone === 'outline' && { borderWidth: 1, borderColor: colors.border },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={12} color={fg} style={{ marginRight: 3 }} /> : null}
      <Text style={[styles.chipText, { color: fg }, textStyle]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 잠금 배지 (로그인 / Pro)
// ---------------------------------------------------------------------------
/** access 가 'open' 이 아니면 로그인 · Pro 잠금 배지를 보여 준다 */
export function AccessLockBadge({ access, small }: { access: AccessLevel; small?: boolean }) {
  if (access === 'open') return null;
  const pro = access === 'pro_required';
  return (
    <View style={[styles.lockBadge, pro && styles.lockBadgePro, small && styles.lockBadgeSmall]}>
      <Ionicons name="lock-closed" size={small ? 9 : 10} color={pro ? colors.accent : colors.textDim} />
      <Text style={[styles.lockBadgeText, pro && styles.lockBadgeTextPro, small && { fontSize: 9.5 }]}>
        {pro ? t('common.pro') : t('common.login')}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 섹션 헤더
// ---------------------------------------------------------------------------
export function SectionHeader({
  title,
  subtitle,
  right,
  style,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.sectionHeader, style]}>
      <View style={{ flex: 1 }}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 토글 버튼 (사운드 / 음성 / 펀치 카운터)
// ---------------------------------------------------------------------------
export function ToggleButton({
  label,
  icon,
  active,
  onPress,
  activeColor = colors.accent,
  style,
}: {
  label: string;
  icon: IconName;
  active: boolean;
  onPress: () => void;
  activeColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const fg = active ? colors.accentText : colors.textDim;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: active }}
      style={({ pressed }) => [
        styles.toggle,
        active ? { backgroundColor: activeColor, borderColor: activeColor } : null,
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      <Ionicons name={icon} size={15} color={fg} />
      <Text style={[styles.toggleText, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
      <View style={[styles.toggleDot, { backgroundColor: active ? colors.accentText : colors.border }]} />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// 코치 아바타
// ---------------------------------------------------------------------------
export function CoachAvatar({
  coachId,
  size = 48,
  style,
}: {
  coachId: CoachId;
  size?: number;
  style?: StyleProp<ImageStyle>;
}) {
  return (
    <Image
      source={COACH_AVATARS[coachId]}
      accessibilityIgnoresInvertColors
      style={[
        { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.surfaceAlt },
        style,
      ]}
      resizeMode="cover"
    />
  );
}

// ---------------------------------------------------------------------------
// 메트릭 카드 (기록 화면 2×2)
// ---------------------------------------------------------------------------
export function MetricCard({
  label,
  value,
  unit,
  icon,
  accent = colors.text,
}: {
  label: string;
  value: string;
  unit?: string;
  icon?: IconName;
  accent?: string;
}) {
  return (
    <View style={styles.metricCard}>
      <View style={styles.metricTop}>
        <Text style={styles.metricLabel} numberOfLines={1}>
          {label}
        </Text>
        {icon ? <Ionicons name={icon} size={15} color={colors.textFaint} /> : null}
      </View>
      <View style={styles.metricValueRow}>
        <Text style={[styles.metricValue, { color: accent }]} numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </Text>
        {unit ? <Text style={styles.metricUnit}>{unit}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  buttonSmall: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
  },
  buttonIcon: {
    marginRight: 6,
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  buttonTextSmall: {
    fontSize: 13,
    fontWeight: '700',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  cardPressed: {
    opacity: 0.85,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  chipText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginBottom: spacing.md,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  sectionSubtitle: {
    color: colors.textDim,
    fontSize: 12,
    marginTop: 3,
    fontWeight: '500',
  },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 40,
  },
  toggleText: {
    fontSize: 12,
    fontWeight: '700',
    marginLeft: 5,
    marginRight: 6,
    letterSpacing: -0.2,
  },
  toggleDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  metricCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    minHeight: 104,
    justifyContent: 'space-between',
  },
  metricTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricLabel: {
    color: colors.textDim,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: spacing.sm,
  },
  metricValue: {
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  metricUnit: {
    color: colors.textDim,
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 5,
    marginBottom: 4,
  },
  lockBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 3,
    gap: 3,
  },
  lockBadgePro: {
    backgroundColor: colors.accentMuted,
  },
  lockBadgeSmall: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  lockBadgeText: {
    color: colors.textDim,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: -0.1,
  },
  lockBadgeTextPro: {
    color: colors.accent,
  },
});
