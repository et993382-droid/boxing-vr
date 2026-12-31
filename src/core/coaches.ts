/**
 * 원투레이너 코치진 4인 데이터.
 *
 * 아바타는 attachments/2026-12-31/46948-b38a064154b04971b9424516f803ba7d.jpg (2×2 일러스트)에서
 * 캐릭터별로 깔끔하게 크롭·정규화한 512×512 PNG다. (AI 생성 변형 없음)
 *   - coach_dogeon.png → 권도건 관장님 (gwanjang · 좌상, 빨간 트레이닝복·호루라기·엄지척)
 *   - coach_yuchan.png → 남유찬 코치님 (sangmyung · 좌하, 노란 티·헤어밴드·줄넘기)
 *   - coach_taeo.png   → 차태오 코치님 (wonhyung · 우상, 연보라 후드·스크래치 머리·머리 위 병아리)
 *   - coach_jaeha.png  → 류재하 코치님 (jinwoo · 우하, 민트 티·둥근 안경·물통+수건)
 *
 * 내부 CoachId(gwanjang/sangmyung/wonhyung/jinwoo)는 기존 저장 데이터·동기화·보이스 팩 경로와의
 * 호환을 위해 그대로 유지한다 (화면에는 노출되지 않는다).
 */

import type { CoachId } from './types';
import { tKey } from '../i18n';

export interface Coach {
  id: CoachId;
  /** 화면에 표시되는 호칭 (권도건 관장님 / 남유찬 코치님 ...) */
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
    name: '권도건 관장님',
    role: '원투레이너 관장',
    style: '에너지 · 텐션',
    tagline: '웃으면서 한 라운드 더!',
    description: '웃으면서도 끝까지 끌어 주는 하이텐션 관장님. 어퍼·훅 파워 콤보를 콕 집어 줍니다.',
    accent: '#FF4D4D',
    roundCallouts: ['웃으면서 한 라운드 더!', '가자, 텐션 올려!', '한 방 꽂아 버려!'],
    restTips: ['숨 고르고 어깨 내려!', '물 한 모금, 다음 라운드 준비!'],
  },
  {
    id: 'sangmyung',
    name: '남유찬 코치님',
    role: '기본기 담당',
    style: '기본기 · 리듬',
    tagline: '오늘 나랑 신나게 달려볼까?',
    description: '잽-투 리듬을 몸에 새기는 기본기 담당. 밝고 신나는 텐션으로 템포를 끌어올려 줍니다.',
    accent: '#C6FF00',
    roundCallouts: ['오늘 나랑 신나게 달려볼까?', '잽 가볍게, 투는 정확하게!', '리듬부터 잡자!'],
    restTips: ['가드 올리고 리듬 체크!', '잽 스냅 다시 생각해 봐!'],
  },
  {
    id: 'wonhyung',
    name: '차태오 코치님',
    role: '스텝·카운터 담당',
    style: '스텝 · 카운터',
    tagline: '힘들어? 그래도 해.',
    description: '빈틈을 놓치지 않는 냉정한 스텝·카운터 담당. 힘들어도 끝까지 하게 밀어붙입니다.',
    accent: '#C6FF00',
    roundCallouts: ['힘들어? 그래도 해.', '빈틈을 노려!', '발부터 움직여!'],
    restTips: ['발 위치 확인! 앞발 가볍게!', '머리 움직이며 각을 봐!'],
  },
  {
    id: 'jinwoo',
    name: '류재하 코치님',
    role: '체력·연타 담당',
    style: '체력 · 연타',
    tagline: '잘하고 있어요. 조금만 더!',
    description: '물통과 수건을 챙겨 주는 다정한 체력·연타 담당. 지칠 때마다 조금만 더 갈 힘을 줍니다.',
    accent: '#C6FF00',
    roundCallouts: ['잘하고 있어요. 조금만 더!', '숨은 코로!', '여기서 한 세트 더!'],
    restTips: ['숨 길게 내쉬어!', '다음 라운드 페이스 아껴!'],
  },
];

export function isCoachId(value: unknown): value is CoachId {
  return typeof value === 'string' && (COACH_IDS as string[]).includes(value);
}

/** 기본 데이터(한국어)를 현재 활성 로케일 문구로 바꿔 돌려준다. */
function localizeCoach(base: Coach): Coach {
  const id = base.id;
  return {
    ...base,
    name: tKey(`coach.${id}.name`),
    role: tKey(`coach.${id}.role`),
    style: tKey(`coach.${id}.style`),
    tagline: tKey(`coach.${id}.tagline`),
    description: tKey(`coach.${id}.description`),
    roundCallouts: base.roundCallouts.map((_, i) => tKey(`coach.${id}.roundCallout.${i}`)),
    restTips: base.restTips.map((_, i) => tKey(`coach.${id}.restTip.${i}`)),
  };
}

/** 현재 로케일로 번역된 코치 4인 목록 */
export function getCoaches(): Coach[] {
  return COACHES.map(localizeCoach);
}

export function getCoach(id: CoachId | string | null | undefined): Coach {
  const found = COACHES.find((c) => c.id === id);
  return localizeCoach(found ?? COACHES.find((c) => c.id === DEFAULT_COACH_ID)!);
}

/** 현재 로케일의 코치 표시 이름 */
export function getCoachName(id: CoachId | string | null | undefined): string {
  return getCoach(id).name;
}

/** 결정적 순환으로 코치 한마디를 고른다 (roundIndex·seed 기반, 음수도 순환) */
export function pickCoachLine(lines: string[], seed: number): string {
  if (lines.length === 0) return '';
  const n = Math.trunc(Number.isFinite(seed) ? seed : 0);
  const idx = ((n % lines.length) + lines.length) % lines.length;
  return lines[idx];
}
