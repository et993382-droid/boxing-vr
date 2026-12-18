/**
 * 공용 UI 컴포넌트: 버튼·카드·게이지·탑뷰 링·타임라인 슬라이더·VR 스테레오 오버레이.
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { colors, radius, spacing } from '../theme';
import type { RingPos } from '../game/ring';
import { indexToRatio, ratioToIndex } from '../replay/ReplayTimeline';

// ---------------------------------------------------------------------------
// 버튼
// ---------------------------------------------------------------------------
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold' | 'blue';

export interface AppButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  active?: boolean;
}

export function AppButton({ label, onPress, variant = 'secondary', disabled, small, style, textStyle, active }: AppButtonProps) {
  const bg =
    variant === 'primary'
      ? colors.red
      : variant === 'gold'
        ? colors.gold
        : variant === 'blue'
          ? colors.blue
          : variant === 'danger'
            ? colors.redDark
            : variant === 'ghost'
              ? 'transparent'
              : colors.cardAlt;
  const fg = variant === 'gold' ? colors.bg : colors.text;
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
        variant === 'ghost' && { borderWidth: 1, borderColor: colors.border },
        active && { borderWidth: 2, borderColor: colors.gold },
        style,
      ]}
    >
      <Text style={[styles.buttonText, small && styles.buttonTextSmall, { color: fg }, textStyle]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// 카드 / 필 / 게이지
// ---------------------------------------------------------------------------
export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Pill({ text, color = colors.blue, textColor }: { text: string; color?: string; textColor?: string }) {
  return (
    <View style={[styles.pill, { backgroundColor: color + '33', borderColor: color }]}>
      <Text style={[styles.pillText, { color: textColor ?? color }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

export function SectionTitle({ text, right }: { text: string; right?: string }) {
  return (
    <View style={styles.sectionTitleRow}>
      <Text style={styles.sectionTitle}>{text}</Text>
      {right ? <Text style={styles.sectionRight}>{right}</Text> : null}
    </View>
  );
}

export function HpBar({
  label,
  value,
  max,
  color,
  align = 'left',
  rightText,
}: {
  label: string;
  value: number;
  max: number;
  color: string;
  align?: 'left' | 'right';
  rightText?: string;
}) {
  const ratio = Math.max(0, Math.min(1, value / Math.max(1, max)));
  return (
    <View style={styles.hpWrap}>
      <View style={[styles.hpLabelRow, align === 'right' && { flexDirection: 'row-reverse' }]}>
        <Text style={styles.hpLabel}>{label}</Text>
        <Text style={styles.hpValue}>{rightText ?? `${Math.round(value)}`}</Text>
      </View>
      <View style={[styles.hpTrack, align === 'right' && { transform: [{ scaleX: -1 }] }]}>
        <View style={[styles.hpFill, { width: `${ratio * 100}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 탑뷰 링 (복기 화면)
// ---------------------------------------------------------------------------
export interface RingTopViewProps {
  playerPos: RingPos;
  aiPos: RingPos;
  playerColor?: string;
  aiColor?: string;
  playerLabel?: string;
  aiLabel?: string;
  distanceText?: string;
  size?: number;
  playerGuard?: string;
  aiGuard?: string;
}

export function RingTopView({
  playerPos,
  aiPos,
  playerColor = colors.red,
  aiColor = colors.blue,
  playerLabel = '나',
  aiLabel = '상대',
  distanceText,
  size = 170,
  playerGuard,
  aiGuard,
}: RingTopViewProps) {
  const pad = 18;
  const [box, setBox] = useState(size);
  const inner = Math.max(10, box - pad * 2);
  const dot = 20;

  const toPx = (p: RingPos) => {
    const left = pad + ((p.x + 1) / 2) * inner - dot / 2;
    const top = pad + (1 - p.z) * inner - dot / 2;
    return { left, top };
  };
  const pp = toPx(playerPos);
  const ap = toPx(aiPos);

  // 두 점을 잇는 거리 선
  const dx = ap.left - pp.left;
  const dy = ap.top - pp.top;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const angle = Math.atan2(dy, dx);

  return (
    <View
      style={[styles.ringTop, { width: size, height: size }]}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (Math.abs(w - box) > 0.5) setBox(w);
      }}
    >
      {/* 로프 힌트 */}
      <View style={[styles.ringRope, { top: pad - 6, left: pad - 6, right: pad - 6 }]} />
      <View style={[styles.ringRope, { bottom: pad - 6, left: pad - 6, right: pad - 6 }]} />
      <View style={[styles.ringRope, { left: pad - 6, top: pad - 6, bottom: pad - 6 }]} />
      <View style={[styles.ringRope, { right: pad - 6, top: pad - 6, bottom: pad - 6 }]} />
      <View style={styles.ringCenter} />
      {/* 거리 선 */}
      {dist > 2 ? (
        <View
          style={{
            position: 'absolute',
            left: pp.left + dot / 2,
            top: pp.top + dot / 2 - 1,
            width: dist,
            height: 2,
            backgroundColor: colors.textFaint,
            transform: [{ rotate: `${angle}rad` }],
            transformOrigin: 'left center',
          }}
        />
      ) : null}
      <View style={[styles.ringDot, { left: pp.left, top: pp.top, backgroundColor: playerColor }]}>
        <Text style={styles.ringDotText}>{playerLabel}</Text>
      </View>
      <View style={[styles.ringDot, { left: ap.left, top: ap.top, backgroundColor: aiColor }]}>
        <Text style={styles.ringDotText}>{aiLabel}</Text>
      </View>
      {distanceText ? (
        <View style={styles.ringDistanceBox}>
          <Text style={styles.ringDistanceText}>{distanceText}</Text>
        </View>
      ) : null}
      {playerGuard || aiGuard ? (
        <View style={styles.ringGuardRow}>
          <Text style={styles.ringGuardText}>나: {playerGuard ?? '-'}</Text>
          <Text style={styles.ringGuardText}>상대: {aiGuard ?? '-'}</Text>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 바둑 복기 타임라인 슬라이더
// ---------------------------------------------------------------------------
export interface TimelineSliderProps {
  total: number;
  index: number;
  onSeek: (index: number) => void;
  /** 각 수의 마커 색 (선택) */
  markers?: string[];
  height?: number;
}

export function TimelineSlider({ total, index, onSeek, markers, height = 40 }: TimelineSliderProps) {
  const [width, setWidth] = useState(0);
  const widthRef = useRef(0);
  const totalRef = useRef(total);
  const onSeekRef = useRef(onSeek);
  widthRef.current = width;
  totalRef.current = total;
  onSeekRef.current = onSeek;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const x = evt.nativeEvent.locationX;
          if (widthRef.current > 0) onSeekRef.current(ratioToIndex(x / widthRef.current, totalRef.current));
        },
        onPanResponderMove: (evt) => {
          const x = evt.nativeEvent.locationX;
          if (widthRef.current > 0) onSeekRef.current(ratioToIndex(x / widthRef.current, totalRef.current));
        },
      }),
    [],
  );

  const ratio = indexToRatio(index, total);
  const thumbLeft = ratio * width - 11;

  return (
    <View
      style={[styles.sliderWrap, { height }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      {...panResponder.panHandlers}
    >
      <View style={styles.sliderTrack} />
      {/* 진행 채움 */}
      <View style={[styles.sliderFill, { width: Math.max(0, ratio * width) }]} />
      {/* 수 마커 */}
      {markers && total > 0
        ? markers.map((c, i) => (
            <View
              key={i}
              style={[
                styles.sliderMarker,
                { left: indexToRatio(i, total) * width - 2, backgroundColor: c, opacity: i === index ? 1 : 0.7 },
              ]}
            />
          ))
        : null}
      <View style={[styles.sliderThumb, { left: Math.max(-2, Math.min(width - 20, thumbLeft)) }]} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// VR 스테레오 HUD (좌/우 눈에 같은 내용을 반씩)
// ---------------------------------------------------------------------------
export function StereoHUD({
  topText,
  mainText,
  subText,
  color = colors.text,
}: {
  topText?: string;
  mainText: string;
  subText?: string;
  color?: string;
}) {
  return (
    <View style={styles.stereoRow} pointerEvents="none">
      {[0, 1].map((eye) => (
        <View key={eye} style={styles.stereoEye}>
          {topText ? <Text style={styles.stereoTop}>{topText}</Text> : null}
          <Text style={[styles.stereoMain, { color }]} numberOfLines={2}>
            {mainText}
          </Text>
          {subText ? <Text style={styles.stereoSub}>{subText}</Text> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSmall: {
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
  },
  buttonText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  buttonTextSmall: {
    fontSize: 13,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    marginRight: 6,
    marginBottom: 4,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sectionTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  sectionRight: {
    color: colors.textDim,
    fontSize: 12,
  },
  hpWrap: {
    flex: 1,
    marginHorizontal: 4,
  },
  hpLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 3,
  },
  hpLabel: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '700',
  },
  hpValue: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '800',
  },
  hpTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: '#0B1220',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  hpFill: {
    height: '100%',
    borderRadius: 4,
  },
  ringTop: {
    backgroundColor: '#0E1B36',
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: '#1E3A8A',
    overflow: 'hidden',
  },
  ringRope: {
    position: 'absolute',
    borderColor: 'rgba(248,250,252,0.35)',
    borderWidth: 1,
  },
  ringCenter: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 26,
    height: 26,
    marginLeft: -13,
    marginTop: -13,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: 'rgba(250,204,21,0.5)',
  },
  ringDot: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#fff',
  },
  ringDotText: {
    color: '#fff',
    fontSize: 8,
    fontWeight: '900',
  },
  ringDistanceBox: {
    position: 'absolute',
    right: 6,
    top: 4,
    backgroundColor: 'rgba(5,8,16,0.7)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  ringDistanceText: {
    color: colors.text,
    fontSize: 10,
    fontWeight: '700',
  },
  ringGuardRow: {
    position: 'absolute',
    left: 4,
    right: 4,
    bottom: 2,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  ringGuardText: {
    color: colors.textDim,
    fontSize: 9,
    fontWeight: '600',
  },
  sliderWrap: {
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  sliderTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#1E2B48',
  },
  sliderFill: {
    position: 'absolute',
    left: 12,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.gold,
    maxWidth: '100%',
  },
  sliderMarker: {
    position: 'absolute',
    top: 12,
    width: 4,
    height: 16,
    borderRadius: 2,
  },
  sliderThumb: {
    position: 'absolute',
    top: 9,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.gold,
    borderWidth: 3,
    borderColor: colors.bg,
  },
  stereoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stereoEye: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  stereoTop: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '700',
  },
  stereoMain: {
    fontSize: 20,
    fontWeight: '900',
    textAlign: 'center',
  },
  stereoSub: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: '600',
  },
});
