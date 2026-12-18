/**
 * 설정 화면: 사운드·진동, 카메라 추적 엔진, 카메라 권한/프리뷰 점검, 동작 인식 모드 설명.
 */

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { colors, radius, spacing } from '../theme';
import type { AppSettings, CameraEngineSetting } from '../storage/replayStorage';
import { AppButton, Card, SectionTitle } from './components';
import { INPUT_MODE_INFO, INPUT_MODES } from './format';

export interface SettingsScreenProps {
  settings: AppSettings;
  onChangeSettings: (patch: Partial<AppSettings>) => void;
  onBack: () => void;
}

function SwitchRow({
  label,
  description,
  value,
  onValueChange,
}: {
  label: string;
  description: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={styles.switchLabel}>{label}</Text>
        <Text style={styles.switchDesc}>{description}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: colors.border, true: colors.red }}
        thumbColor={value ? colors.gold : '#CBD5E1'}
      />
    </View>
  );
}

function CameraCheck() {
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'back' | 'front'>('front');
  const [showPreview, setShowPreview] = useState(false);

  return (
    <Card style={{ marginTop: spacing.md }}>
      <Text style={styles.cardTitle}>카메라 점검 (expo-camera)</Text>
      <Text style={styles.helpText}>
        카메라 손 추적은 WebView 안에서 카메라를 직접 엽니다. 아래에서 권한을 미리 허용하고 프리뷰로 화면 방향을
        확인하세요. 권한이 없거나 실패하면 터치·센서 폴백으로 플레이할 수 있습니다.
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm, flexWrap: 'wrap' }}>
        <Text style={styles.statusText}>
          권한: {permission?.granted ? '허용됨' : permission?.canAskAgain === false ? '차단됨(설정에서 허용)' : '미허용'}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.sm }}>
        <AppButton
          label={permission?.granted ? '권한 허용됨' : '카메라 권한 요청'}
          small
          variant="blue"
          disabled={Boolean(permission?.granted)}
          onPress={() => void requestPermission()}
          style={{ marginRight: 8, marginBottom: 8 }}
        />
        <AppButton
          label={showPreview ? '프리뷰 끄기' : '프리뷰 켜기'}
          small
          onPress={() => setShowPreview((v) => !v)}
          style={{ marginRight: 8, marginBottom: 8 }}
        />
        <AppButton
          label={facing === 'front' ? '전면 카메라' : '후면 카메라'}
          small
          onPress={() => setFacing((f) => (f === 'front' ? 'back' : 'front'))}
          style={{ marginBottom: 8 }}
        />
      </View>
      {showPreview && permission?.granted ? (
        <View style={styles.previewRow}>
          <CameraView style={styles.preview} facing={facing} />
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={styles.helpText}>
              {facing === 'front'
                ? '전면 카메라 = 거치 모드. 폰을 세워 두고 사용자를 비춥니다.'
                : '후면 카메라 = 카드보드 VR. 헤드셋에 끼우면 정면으로 뻗는 주먹이 화면에 들어옵니다.'}
            </Text>
          </View>
        </View>
      ) : null}
    </Card>
  );
}

export function SettingsScreen({ settings, onChangeSettings, onBack }: SettingsScreenProps) {
  const engineBtn = (engine: CameraEngineSetting, label: string, desc: string) => (
    <View style={{ flex: 1, marginRight: 8 }}>
      <AppButton
        label={label}
        small
        variant={settings.cameraEngine === engine ? 'blue' : 'secondary'}
        active={settings.cameraEngine === engine}
        onPress={() => onChangeSettings({ cameraEngine: engine })}
      />
      <Text style={styles.engineDesc}>{desc}</Text>
    </View>
  );

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <AppButton label="‹ 홈" small variant="ghost" onPress={onBack} />
        <Text style={styles.headerTitle}>설정</Text>
        <View style={{ width: 56 }} />
      </View>

      <Card>
        <SwitchRow
          label="Cardboard VR (스테레오 SBS)"
          description="화면을 좌/우 두 눈으로 나눠 렌더링합니다. 카드보드에 끼우면 입체로 보입니다. 원터치로 일반 화면과 전환됩니다."
          value={settings.vrMode}
          onValueChange={(v) => onChangeSettings({ vrMode: v })}
        />
        <View style={styles.divider} />
        <SwitchRow
          label="사운드"
          description="미트 타격음·클린 히트·가드·피격·링잉·벨 사운드를 재생합니다."
          value={!settings.muted}
          onValueChange={(v) => onChangeSettings({ muted: !v })}
        />
        <View style={styles.divider} />
        <SwitchRow
          label="진동 (expo-haptics)"
          description="잽은 가볍게, 파워 펀치는 중간, 피격은 무겁게 진동합니다."
          value={settings.haptics}
          onValueChange={(v) => onChangeSettings({ haptics: v })}
        />
      </Card>

      <SectionTitle text="동작 인식 모드" />
      {INPUT_MODES.map((mode) => {
        const active = settings.inputMode === mode;
        return (
          <Card key={mode} style={{ marginBottom: spacing.sm, borderColor: active ? colors.gold : colors.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.modeLabel}>{INPUT_MODE_INFO[mode].label}</Text>
                <Text style={styles.helpText}>{INPUT_MODE_INFO[mode].description}</Text>
              </View>
              <AppButton
                label={active ? '사용 중' : '선택'}
                small
                variant={active ? 'primary' : 'secondary'}
                onPress={() => onChangeSettings({ inputMode: mode })}
              />
            </View>
          </Card>
        );
      })}

      <SectionTitle text="카메라 추적 엔진" />
      <Card>
        <View style={{ flexDirection: 'row' }}>
          {engineBtn('diff', '프레임 차분', '완전 오프라인. 3x3 모션 존으로 주먹 움직임을 감지.')}
          {engineBtn('mediapipe', 'MediaPipe Hands', '손 랜드마크 추적(CDN 로드 필요, 실패 시 프레임 차분으로 자동 폴백).')}
        </View>
      </Card>

      <CameraCheck />

      <Text style={styles.footerNote}>
        복싱 VR v1.0.0 · Expo SDK 58 + expo-gl + three · 완전 온디바이스(서버 없음)
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  headerTitle: { color: colors.text, fontSize: 20, fontWeight: '900' },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
  switchRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  switchLabel: { color: colors.text, fontSize: 15, fontWeight: '700' },
  switchDesc: { color: colors.textDim, fontSize: 12, lineHeight: 17, marginTop: 2 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 10 },
  helpText: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 4 },
  modeLabel: { color: colors.text, fontSize: 15, fontWeight: '800', marginBottom: 2 },
  statusText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  engineDesc: { color: colors.textDim, fontSize: 11, lineHeight: 15, marginTop: 6 },
  previewRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md },
  preview: { width: 120, height: 150, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#000' },
  footerNote: { color: colors.textFaint, fontSize: 11, marginTop: spacing.xl, textAlign: 'center' },
});
