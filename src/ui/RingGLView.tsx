/**
 * expo-gl + Three.js 링 뷰. 부모가 stateRef.current 를 갱신하면 매 프레임 그린다.
 * VR 전환은 GL 컨텍스트를 다시 만들지 않고 renderer.setStereo() 로 즉시 전환한다.
 * WebGL 초기화에 실패하면 오류 문구를 표시하고, HUD(children)는 그대로 그린다.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import { colors } from '../theme';
import { RingRenderer } from '../render/RingRenderer';
import type { RingRenderState } from '../render/ringState';

export interface RingGLViewProps {
  stateRef: React.MutableRefObject<RingRenderState>;
  vrMode: boolean;
  style?: StyleProp<ViewStyle>;
  onError?: (message: string) => void;
  children?: React.ReactNode;
}

export function RingGLView({ stateRef, vrMode, style, onError, children }: RingGLViewProps) {
  const rendererRef = useRef<RingRenderer | null>(null);
  const vrRef = useRef(vrMode);
  const rafRef = useRef<number | null>(null);
  const aliveRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    vrRef.current = vrMode;
    rendererRef.current?.setStereo(vrMode);
  }, [vrMode]);

  useEffect(() => {
    return () => {
      aliveRef.current = false;
      if (rafRef.current !== null) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafRef.current);
      }
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

  const onContextCreate = useCallback(
    (gl: ExpoWebGLRenderingContext) => {
      try {
        const renderer = new RingRenderer(gl);
        renderer.setStereo(vrRef.current);
        rendererRef.current = renderer;
        aliveRef.current = true;
        setError(null);
        const loop = () => {
          if (!aliveRef.current) return;
          try {
            renderer.render(stateRef.current);
          } catch (err) {
            console.warn('[RingGLView] render error', err);
          }
          gl.endFrameEXP();
          rafRef.current = requestAnimationFrame(loop);
        };
        loop();
      } catch (err) {
        console.warn('[RingGLView] GL init failed', err);
        setError(String(err));
        onError?.(String(err));
      }
    },
    [stateRef, onError],
  );

  return (
    <View style={[styles.wrap, style]}>
      {error ? (
        <View style={styles.fallback}>
          <Text style={styles.fallbackTitle}>3D 링을 표시할 수 없습니다</Text>
          <Text style={styles.fallbackText} numberOfLines={4}>
            {error}
          </Text>
          <Text style={styles.fallbackHint}>HUD와 버튼으로 게임은 계속 진행할 수 있습니다.</Text>
        </View>
      ) : (
        <GLView style={StyleSheet.absoluteFill} onContextCreate={onContextCreate} msaaSamples={0} />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
    backgroundColor: '#05070D',
  },
  fallback: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  fallbackTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  fallbackText: { color: colors.textDim, fontSize: 11, marginTop: 6, textAlign: 'center' },
  fallbackHint: { color: colors.textFaint, fontSize: 11, marginTop: 8 },
});
