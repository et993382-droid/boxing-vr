/**
 * expo-gl + Three.js 링 뷰. 부모가 stateRef.current 를 갱신하면 매 프레임 그린다.
 * VR 전환은 GL 컨텍스트를 다시 만들지 않고 renderer.setStereo() 로 즉시 전환한다.
 * WebGL 초기화·프레임 루프(endFrameEXP/RAF)에서 예외가 나면 밖으로 던지지 않고
 * 루프를 안전하게 멈춘 뒤 오류 문구를 표시하며, HUD(children)는 그대로 그린다.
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

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function RingGLView({ stateRef, vrMode, style, onError, children }: RingGLViewProps) {
  const rendererRef = useRef<RingRenderer | null>(null);
  const vrRef = useRef(vrMode);
  const rafRef = useRef<number | null>(null);
  const aliveRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    vrRef.current = vrMode;
    try {
      rendererRef.current?.setStereo(vrMode);
    } catch (err) {
      // 컨텍스트 파괴/언마운트 경합 시에도 앱이 죽지 않게 한다
      console.warn('[RingGLView] setStereo failed', err);
    }
  }, [vrMode]);

  useEffect(() => {
    return () => {
      aliveRef.current = false;
      const raf = rafRef.current;
      rafRef.current = null;
      if (raf !== null && typeof cancelAnimationFrame === 'function') {
        try {
          cancelAnimationFrame(raf);
        } catch {
          // ignore
        }
      }
      try {
        rendererRef.current?.dispose();
      } catch (err) {
        console.warn('[RingGLView] dispose failed', err);
      }
      rendererRef.current = null;
    };
  }, []);

  const onContextCreate = useCallback(
    (gl: ExpoWebGLRenderingContext) => {
      let renderer: RingRenderer;
      try {
        renderer = new RingRenderer(gl);
        renderer.setStereo(vrRef.current);
      } catch (err) {
        console.warn('[RingGLView] GL init failed', err);
        const message = errorMessage(err);
        aliveRef.current = false;
        setError(message);
        onError?.(message);
        return;
      }

      rendererRef.current = renderer;
      aliveRef.current = true;
      setError(null);

      const stopLoop = () => {
        aliveRef.current = false;
        const raf = rafRef.current;
        rafRef.current = null;
        if (raf !== null && typeof cancelAnimationFrame === 'function') {
          try {
            cancelAnimationFrame(raf);
          } catch {
            // ignore
          }
        }
      };

      const failLoop = (err: unknown) => {
        const message = errorMessage(err);
        console.warn('[RingGLView] GL loop stopped', err);
        stopLoop();
        try {
          renderer.dispose();
        } catch {
          // ignore
        }
        if (rendererRef.current === renderer) rendererRef.current = null;
        setError(message);
        onError?.(message);
      };

      const loop = () => {
        if (!aliveRef.current) return;
        try {
          renderer.render(stateRef.current);
          gl.endFrameEXP();
        } catch (err) {
          // 컨텍스트 파괴·언마운트 경합 등으로 프레임을 그릴 수 없으면
          // 예외를 RAF 밖으로 던지지 않고 루프를 멈춘 뒤 폴백 UI 로 전환한다.
          failLoop(err);
          return;
        }
        try {
          rafRef.current = requestAnimationFrame(loop);
        } catch (err) {
          failLoop(err);
        }
      };

      loop();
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
