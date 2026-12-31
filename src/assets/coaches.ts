/**
 * 코치 아바타 이미지 매핑 (Metro 가 에셋으로 수집하도록 정적 require).
 *
 * 원본: attachments/2026-12-31/46948-b38a064154b04971b9424516f803ba7d.jpg (2×2 일러스트)에서
 * 텍스트를 제외하고 캐릭터별로 크롭 → 512×512 원형 알파 PNG 로 정규화.
 *   coach_dogeon.png → 권도건 관장님 (gwanjang)
 *   coach_yuchan.png → 남유찬 코치님 (sangmyung)
 *   coach_taeo.png   → 차태오 코치님 (wonhyung)
 *   coach_jaeha.png  → 류재하 코치님 (jinwoo)
 * (AI 생성 변형 없이 원본 일러스트 크롭본만 사용)
 */

import type { ImageSourcePropType } from 'react-native';
import type { CoachId } from '../core/types';

export const COACH_AVATARS: Record<CoachId, ImageSourcePropType> = {
  gwanjang: require('../../assets/coaches/coach_dogeon.png'),
  sangmyung: require('../../assets/coaches/coach_yuchan.png'),
  wonhyung: require('../../assets/coaches/coach_taeo.png'),
  jinwoo: require('../../assets/coaches/coach_jaeha.png'),
};
