/**
 * OK복싱 코치진 4인 데이터.
 *
 * 매핑은 work/okboxing4/chat/chat_render.py 의 SPK 정의와
 * 실제 크롭 이미지(av_A~av_D) 육안 확인으로 검증했다.
 *   - av_A → 상명코치 (호피 무늬 후드/글러브, 금발)
 *   - av_B → 원형코치 (블랙 글러브, 검은 머리)
 *   - av_C → 진우코치 (올림머리)
 *   - av_D → 관장님 (안경, 빨간 글러브)
 */

import type { CoachId } from './types';

export interface Coach {
  id: CoachId;
  /** 화면에 표시되는 호칭 (관장님 / 상명코치 ...) */
  name: string;
  /** 짧은 역할 설명 */
  role: string;
  /** 트레이닝 스타일 키워드 */
  style: string;
  /** 홈 카드에 보여 주는 스타일 한마디 */
  tagline: string;
  /** 코치 선택 카드 설명 */
  description: string;
  /** 강조 색 — 다크 스튜디오 팔레트(라임/레드) 안에서만 사용 */
  accent: string;
  /** 라운드 시작 시 보여 주는 한마디 */
  roundCallouts: string[];
  /** 휴식 중에 보여 주는 팁 */
  restTips: string[];
}

export const COACH_IDS: CoachId[] = ['gwanjang', 'sangmyung', 'wonhyung', 'jinwoo'];

export const DEFAULT_COACH_ID: CoachId = 'gwanjang';

export const COACHES: Coach[] = [
  {
    id: 'gwanjang',
    name: '관장님',
    role: 'OK복싱 관장',
    style: '에너지 · 텐션',
    tagline: '어깨 펴고, 오늘 텐션 끝까지 간다!',
    description: '한 방에 분위기를 바꾸는 하이텐션. 어퍼·훅 파워 콤보를 콕 집어 줍니다.',
    accent: '#FF4D4D',
    roundCallouts: ['가자! 텐션 올려!', '한 방 꽂아 버려!', '오늘도 끝까지 간다!'],
    restTips: ['숨 고르고 어깨 내려!', '물 한 모금, 다음 라운드 준비!'],
  },
  {
    id: 'sangmyung',
    name: '상명코치',
    role: '기본기 담당',
    style: '기본기 · 리듬',
    tagline: '잽 가볍게, 투는 정확하게. 리듬이 이긴다!',
    description: '잽-투 리듬을 몸에 새기는 기본기 담당. 정확한 폼을 잡아 줍니다.',
    accent: '#C6FF00',
    roundCallouts: ['리듬부터 잡자!', '잽 가볍게, 투는 정확하게!', '기본기가 이긴다!'],
    restTips: ['가드 올리고 리듬 체크!', '잽 스냅 다시 생각해 봐!'],
  },
  {
    id: 'wonhyung',
    name: '원형코치',
    role: '스텝·카운터 담당',
    style: '스텝 · 카운터',
    tagline: '발부터 움직여. 빈틈은 내가 알려 줄게.',
    description: '슬립·위빙과 스텝으로 각을 틀어 카운터를 노리는 스타일을 잡아 줍니다.',
    accent: '#C6FF00',
    roundCallouts: ['스텝 살려!', '빈틈을 노려!', '발부터 움직여!'],
    restTips: ['발 위치 확인! 앞발 가볍게!', '머리 움직이며 각을 봐!'],
  },
  {
    id: 'jinwoo',
    name: '진우코치',
    role: '체력·연타 담당',
    style: '체력 · 연타',
    tagline: '숨이 찰 때 진짜가 나온다. 한 세트 더!',
    description: '긴 연타와 라운드 페이스로 체력을 끌어올려 주는 연타 담당입니다.',
    accent: '#C6FF00',
    roundCallouts: ['숨은 코로!', '여기서 한 세트 더!', '페이스 유지!'],
    restTips: ['숨 길게 내쉬어!', '다음 라운드 페이스 아껴!'],
  },
];

export function isCoachId(value: unknown): value is CoachId {
  return typeof value === 'string' && (COACH_IDS as string[]).includes(value);
}

export function getCoach(id: CoachId | string | null | undefined): Coach {
  const found = COACHES.find((c) => c.id === id);
  return found ?? COACHES.find((c) => c.id === DEFAULT_COACH_ID)!;
}

/** 결정적 순환으로 코치 한마디를 고른다 (roundIndex·seed 기반, 음수도 순환) */
export function pickCoachLine(lines: string[], seed: number): string {
  if (lines.length === 0) return '';
  const n = Math.trunc(Number.isFinite(seed) ? seed : 0);
  const idx = ((n % lines.length) + lines.length) % lines.length;
  return lines[idx];
}
