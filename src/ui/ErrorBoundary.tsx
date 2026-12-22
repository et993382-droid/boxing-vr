/**
 * 화면 렌더 오류 경계.
 *
 * 릴리스 빌드에서 렌더·라이프사이클 중 처리되지 않은 JS 오류가 나면
 * 앱이 통째로 종료될 수 있으므로, 화면 영역을 감싸 오류 문구와
 * "다시 시도"(하위 트리 재마운트) · "홈으로"(홈 탭 복귀) 버튼을 보여 준다.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../theme';
import { AppButton } from './components';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** "홈으로" 버튼을 눌렀을 때 홈으로 돌려보내는 콜백 */
  onGoHome?: () => void;
  /** 탭/라우트가 바뀌면 오류 상태를 자동으로 해제하기 위한 키 */
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  error: Error | null;
  retryCount: number;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, retryCount: 0 };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.warn('[ErrorBoundary] caught render error', error, info?.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState((prev) => ({ error: null, retryCount: prev.retryCount + 1 }));
    }
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({ error: null, retryCount: prev.retryCount + 1 }));
  };

  private handleGoHome = (): void => {
    this.setState((prev) => ({ error: null, retryCount: prev.retryCount + 1 }));
    this.props.onGoHome?.();
  };

  render(): React.ReactNode {
    const { error, retryCount } = this.state;
    if (error) {
      return (
        <View style={styles.wrap}>
          <View style={styles.card}>
            <View style={styles.iconWrap}>
              <Ionicons name="warning-outline" size={24} color={colors.danger} />
            </View>
            <Text style={styles.title}>화면을 표시하는 중 문제가 생겼어요</Text>
            <Text style={styles.message} numberOfLines={6}>
              {errorMessage(error)}
            </Text>
            <Text style={styles.hint}>
              다시 시도하거나 홈으로 돌아가세요. 저장된 운동 기록과 내 콤보는 그대로 남아 있어요.
            </Text>
            <View style={styles.actions}>
              <AppButton label="다시 시도" variant="primary" onPress={this.handleRetry} style={styles.button} />
              <AppButton label="홈으로" variant="secondary" onPress={this.handleGoHome} style={styles.button} />
            </View>
          </View>
        </View>
      );
    }
    return <React.Fragment key={retryCount}>{this.props.children}</React.Fragment>;
  }
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.bg,
  },
  card: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.dangerMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  message: { color: colors.textDim, fontSize: 12, marginTop: spacing.sm, lineHeight: 18 },
  hint: { color: colors.textFaint, fontSize: 12, marginTop: spacing.md, lineHeight: 18 },
  actions: { flexDirection: 'row', marginTop: spacing.xl, gap: spacing.sm },
  button: { flex: 1 },
});
