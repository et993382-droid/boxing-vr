/**
 * 복싱 드릴 id 목록·판별 헬퍼 (순수 모듈, RN 의존 없음).
 *
 * - 가이드 드릴 4종: PR #13 의 실시간 콜아웃 루틴 (jab_step · defense_counter · combo_ladder · finish_burst)
 * - 암기 드릴 4종  : 시퀀스 먼저 보여 주고 신호만 울리는 암기 드릴 (memory_basic · memory_counter ·
 *                    memory_combo7 · memory_finish8)
 *
 * 기존 `drills.ts` 는 이 모듈의 `DRILL_IDS` · `isDrillId` 를 그대로 재수출하므로
 * 저장소(sanitizeSession) · 세션 기록(buildSession) · 설정 정규화(normalizeConfig) ·
 * AWS 동기화(sync.mjs DRILL_IDS) 가 암기 드릴 id 도 유효한 드릴 id 로 받아들인다.
 */

import type { DrillId, MemoryDrillId } from './types';

/** 가이드 드릴(실시간 콜아웃) 4종 */
export const GUIDE_DRILL_IDS: DrillId[] = ['jab_step', 'defense_counter', 'combo_ladder', 'finish_burst'];

/** 암기 드릴 4종 */
export const MEMORY_DRILL_IDS: MemoryDrillId[] = [
  'memory_basic',
  'memory_counter',
  'memory_combo7',
  'memory_finish8',
];

/** 유효한 전체 드릴 id 8종 (가이드 4 + 암기 4) */
export const DRILL_IDS: DrillId[] = [...GUIDE_DRILL_IDS, ...MEMORY_DRILL_IDS];

export function isGuideDrillId(value: unknown): value is DrillId {
  return typeof value === 'string' && (GUIDE_DRILL_IDS as string[]).includes(value);
}

export function isMemoryDrillId(value: unknown): value is MemoryDrillId {
  return typeof value === 'string' && (MEMORY_DRILL_IDS as string[]).includes(value);
}

export function isDrillId(value: unknown): value is DrillId {
  return typeof value === 'string' && (DRILL_IDS as string[]).includes(value);
}
