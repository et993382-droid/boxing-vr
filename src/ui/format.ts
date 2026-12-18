/** UI 공용 포맷·라벨 헬퍼 */

import type { InputMode } from '../types';
import type { MatchResult } from '../game/SparringEngine';
import { colors } from '../theme';

export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}.${dd} ${hh}:${mi}`;
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}분 ${s}초` : `${s}초`;
}

export function resultInfo(result: MatchResult): { label: string; color: string } {
  switch (result) {
    case 'win':
      return { label: '승리', color: colors.green };
    case 'loss':
      return { label: '패배', color: colors.red };
    case 'draw':
      return { label: '무승부', color: colors.textDim };
  }
}

export const INPUT_MODE_INFO: Record<InputMode, { label: string; short: string; description: string }> = {
  cardboard: {
    label: '카드보드 VR',
    short: 'Cardboard',
    description:
      '폰을 VR 헤드셋에 끼우고 자이로·가속도계로 머리 회피(슬립·더킹·리닝백), 후면 카메라로 손 펀치를 추적합니다. 화면은 좌/우 분할(SBS) 스테레오.',
  },
  stand: {
    label: '거치 모드',
    short: '거치',
    description:
      '폰을 세워 두고 전면 카메라로 손 동작을 추적합니다. 카메라가 어려우면 터치 스와이프(회피)와 펀치 버튼으로 그대로 플레이할 수 있습니다.',
  },
  handheld: {
    label: '손에 들고',
    short: '센서',
    description:
      '폰을 글러브처럼 쥐고 가속도계 피크로 잽·스트레이트·훅·어퍼컷을 분류합니다. 회피는 화면 스와이프/버튼으로 합니다.',
  },
  simulator: {
    label: '시뮬레이터',
    short: '터치',
    description:
      '실내·에뮬레이터 테스트용. 화면의 펀치 버튼과 스와이프 회피만 사용하며 카메라·센서를 쓰지 않습니다.',
  },
};

export const INPUT_MODES: InputMode[] = ['cardboard', 'stand', 'handheld', 'simulator'];
