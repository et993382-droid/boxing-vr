# 한국어/영어 자동 전환 i18n (2026-12-31)

## 동작
- **기기 로케일 자동 감지**: `src/i18n/locale.ts` 의 `getDeviceLocale()` — `Intl.DateTimeFormat().resolvedOptions().locale` → (RN 이면) `NativeModules.SettingsManager` / `I18nManager` → `navigator.language` → `'en'`. Node/Vitest/Expo Go/web 어디서도 **절대 던지지 않는다**. `ko*` → `'ko'`, 그 외 모든 언어 → `'en'`.
- **수동 오버라이드**: `auto`(기본) / `ko` / `en` — 코치 탭 하단 **언어 설정** 세그먼트(`src/ui/LanguageSwitcher.tsx`)에서 바꾸면 `AsyncStorage`(`@okboxing-trainer/language:v1`, `src/storage/languageStorage.ts`)에 저장되고 앱을 다시 켜도 유지된다. 한국 기기에서도 바로 English 로 테스트 가능.
- **사전**: `src/i18n/ko.ts`(원문 그대로) · `src/i18n/en.ts` — 같은 타입 `TranslationKey` 로 컴파일 타임에 키 누락을 막고, `tests/i18n.test.ts` 가 키 집합 일치·빈 값 없음·영어 값에 한글 없음(`language.ko` 만 예외)을 검사한다.
- **브랜드명**: 한국어 `원투레이너` / 영어 `OneTwoTrainer` (`brand.name`, `brand.pro`). 코치 4인은 중립 가상 인물명(Coach Doyeon Kwon · Yuchan Nam · Taeo Cha · Jaeha Ryu).

## 범위
- `src/ui/` 14개 파일 + `App.tsx` + `src/core/*` 사용자 노출 문구(코치·콤보·드릴·암기 드릴·루틴·타이머 라벨·지표/날짜·권한/Pro 모달·복원·오류·알림·하단 탭·기록 화면)
- 코어 모듈은 **한국어 원본 상수(`COACHES`, `BASE_COMBOS`, `DRILLS`, `QUICK_ROUTINES`, `LEVEL_LABELS`, `PRO_GATE_COPY` …)를 그대로 두고**, 현재 로케일로 번역한 값을 돌려주는 게터/조회 함수(`getCoaches()`, `getComboById()`, `getDrill()`, `getQuickRoutines()`, …)를 추가했다. 그래서 기존 테스트·동작은 한국어에서 100% 동일하다.
- 테스트 셋업(`tests/setup.ts`)은 활성 로케일을 `'ko'` 로 고정하고, i18n 테스트만 `translate('en', …)` / `setLanguageOverride('en')` 로 영어를 검증한다.

## 지역별 차이 (한국 vs 글로벌)
- **한국어(ko)**: 제휴 체육관 회원 영수증 인증 진입(PRO 모달의 "영수증으로 무료 해금" 카드 · 계정 카드의 "영수증 인증" 버튼)이 **기존과 동일하게** 노출된다.
- **영어(en)**: 제휴 체육관 영수증 인증 UI는 숨긴다(한국 제휴 체육관 전용). 대신 스토어 1회 결제 `pro_lifetime` 의 **현지 통화 표시 가격**(`productDetails.displayPrice`, 없으면 ₩4,900 포맷 폴백)으로 바로 결제한다. 영어 Pro 문구·이점 설명에서도 제휴 체육관 언급을 뺐다.
