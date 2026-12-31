/**
 * Vitest 공통 셋업 — 기존 테스트는 모두 한국어 기본 문구를 검증하므로
 * 활성 로케일을 'ko'(한국 기기와 동일)로 고정한다.
 * i18n 테스트는 translate('en', …) 또는 setLanguageOverride('en') 로 영어를 직접 검증한다.
 */

import { beforeEach } from 'vitest';
import { setLanguageOverride } from '../src/i18n/store';

setLanguageOverride('ko');

beforeEach(() => {
  setLanguageOverride('ko');
});
