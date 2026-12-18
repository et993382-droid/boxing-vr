/**
 * 카메라 손 추적 WebView 브리지 컴포넌트.
 * - 후면 카메라(카드보드 VR): facing="environment"
 * - 전면 카메라(거치 모드): facing="user"
 * WebView 안에서 getUserMedia 로 카메라를 열고 프레임 차분/MediaPipe 로 펀치·회피를 감지한다.
 */

import React, { useMemo, useRef } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  buildCameraTrackerHtml,
  parseCameraMessage,
  type CameraFacing,
  type CameraTrackerEngine,
  type CameraTrackerMessage,
} from '../motion/CameraTracker';

export interface CameraTrackerViewProps {
  facing: CameraFacing;
  engine?: CameraTrackerEngine;
  onMessage: (msg: CameraTrackerMessage) => void;
  style?: StyleProp<ViewStyle>;
  label?: string;
}

export function CameraTrackerView({ facing, engine = 'diff', onMessage, style, label }: CameraTrackerViewProps) {
  const html = useMemo(() => buildCameraTrackerHtml(facing, engine), [facing, engine]);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const statusRef = useRef<string>(`${facing === 'environment' ? '후면' : '전면'} 카메라 · ${engine === 'mediapipe' ? 'MediaPipe' : '프레임 차분'}`);

  const handleMessage = (e: WebViewMessageEvent) => {
    const msg = parseCameraMessage(e.nativeEvent.data);
    if (!msg) return;
    if (msg.type === 'status' && !msg.ok) {
      statusRef.current = '카메라 권한/연결 실패';
    }
    onMessageRef.current(msg);
  };

  return (
    <View style={[styles.wrap, style]} pointerEvents="none">
      <WebView
        source={{ html }}
        originWhitelist={['*']}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled={false}
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        onMessage={handleMessage}
        mediaCapturePermissionGrantType="grant"
        androidLayerType="hardware"
        setSupportMultipleWindows={false}
        scrollEnabled={false}
      />
      {label ? (
        <View style={styles.labelBox}>
          <Text style={styles.labelText} numberOfLines={1}>
            {label}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** 카메라 추적 미리보기의 기본 크기 (게임 화면 모서리용) */
export const CAMERA_PREVIEW_STYLE: ViewStyle = {
  position: 'absolute',
  top: 64,
  right: 10,
  width: 104,
  height: 78,
  borderRadius: 10,
  borderWidth: 1,
  borderColor: '#3B82F6',
  backgroundColor: '#000',
};

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  webview: {
    flex: 1,
    backgroundColor: '#000',
  },
  labelBox: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingVertical: 1,
    paddingHorizontal: 4,
  },
  labelText: {
    color: '#E2E8F0',
    fontSize: 8,
    textAlign: 'center',
  },
});
