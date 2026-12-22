/**
 * 코치 아바타 이미지 매핑 (Metro 가 에셋으로 수집하도록 정적 require).
 *
 * 원본: work/okboxing4/chat/av_A~D.png (216×216) → 512×512 LANCZOS PNG 최적화.
 * 매핑은 chat_render.py SPK + 이미지 육안 확인으로 검증:
 *   av_A → 상명코치 / av_B → 원형코치 / av_C → 진우코치 / av_D → 관장님
 * (AI 생성 변형 없이 원본 일러스트 크롭본만 사용)
 */

import type { ImageSourcePropType } from 'react-native';
import type { CoachId } from '../core/types';

export const COACH_AVATARS: Record<CoachId, ImageSourcePropType> = {
  gwanjang: require('../../assets/coaches/coach_gwanjang.png'),
  sangmyung: require('../../assets/coaches/coach_sangmyung.png'),
  wonhyung: require('../../assets/coaches/coach_wonhyung.png'),
  jinwoo: require('../../assets/coaches/coach_jinwoo.png'),
};
