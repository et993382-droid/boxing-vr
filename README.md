# 🥊 OK복싱 트레이너 (boxing-vr v2)

> 기존 3D 복싱 VR 앱(`expo-gl` + `three`)에서 **다크 스튜디오 감성의 실사용 복싱 트레이닝 앱**으로 전면 피벗한 v2입니다.
> Nike Training Club / 요즘 복싱 스튜디오 앱 같은 톤의 **라운드 타이머 · 코치 콤보 콜아웃 · 기록** 앱이며, 3D/GL 의존성을 완전히 제거해 크래시·발열·용량 부담을 없앴습니다. 모든 기능이 온디바이스(오프라인)로 동작합니다.

- 앱 표시 이름: **OK복싱 트레이너** (프로젝트 slug `boxing-vr`, Android package `com.eunseon.boxingvr` 는 설치 호환성을 위해 유지)
- 버전: `2.0.0` (Expo SDK 58 · React Native 0.88 · TypeScript)
- 저장: `AsyncStorage` (`@okboxing-trainer/app-data:v2`) — 선택 코치, 토글 3종, 내 콤보, 세션 기록

---

## 1. OK복싱 코치진 & 에셋 매핑

코치 아바타는 `work/okboxing4/chat/av_A~D.png` 원본 일러스트 크롭본을 512×512 PNG로 최적화해 `assets/coaches/`에 넣었습니다. **이미지를 새로 생성/변형하지 않았습니다** (기존 홍보영상에서 AI가 수염을 그려 넣은 이슈 재발 방지).

매핑은 `work/okboxing4/chat/chat_render.py` 의 `SPK` 정의와 실제 이미지 확인으로 검증했습니다.

| 원본 | 저장 파일 | 코치 | 스타일 | 추천 콤보 성향 |
|---|---|---|---|---|
| `av_D.png` (안경, 빨간 글러브) | `assets/coaches/coach_gwanjang.png` | **관장님** | 에너지 · 텐션 | 어퍼·훅 파워 콤보 |
| `av_A.png` (호피 무늬, 금발) | `assets/coaches/coach_sangmyung.png` | **상명코치** | 기본기 · 리듬 | 잽-투 기본기 콤보 |
| `av_B.png` (블랙 글러브, 검은 머리) | `assets/coaches/coach_wonhyung.png` | **원형코치** | 스텝 · 카운터 | 슬립·위빙 카운터 콤보 |
| `av_C.png` (올림머리) | `assets/coaches/coach_jinwoo.png` | **진우코치** | 체력 · 연타 | 긴 연타·체력 콤보 |

> `chat_render.py` 기준: `A=상명코치, B=원형코치, C=진우코치, D=관장님`

### 다크 스튜디오 컬러 팔레트

| 역할 | 색상 |
|---|---|
| 배경 | `#0E0F12` |
| 카드 서피스 | `#17191E` |
| 보조 서피스 | `#1E2128` |
| 테두리 | `#2A2E38` |
| 주 포인트 (액티브 / CTA / 타이머 링) | `#C6FF00` (위 텍스트 `#0E0F12`) |
| 보조 포인트 (휴식 / HIIT / 경고) | `#FF4D4D` |
| 텍스트 / 보조 텍스트 | `#FFFFFF` / `#8B92A2` |

---

## 2. 화면 구성 (하단 탭 4개)

하단 탭은 `@expo/vector-icons`(Ionicons)로 구성한 자체 탭바이며, 탭을 오가도 **타이머가 끊기지 않도록 4개 화면을 모두 마운트한 채 전환**합니다.

### 1) 홈 (`HomeScreen`)
- 시간대별 인사 + **오늘의 코치 카드**(실제 일러스트 · 스타일 한마디 · 탭해서 코치 교체)
- **연속 운동 스트릭(🔥 일수)** 과 **이번 주(월~일) 라운드 미니 바 차트**(`react-native-svg`)
- **원클릭 빠른 시작 루틴 4종** — 탭하면 준비 카운트다운 후 타이머가 바로 시작
  - 입문 쉐도우 · `1분 × 3R` · 휴식 `30초` · 입문
  - 스탠다드 복싱 · `3분 × 3R` · 휴식 `60초` · 중급
  - HIIT 폭풍 연타 · `30초 × 6R` · 휴식 `20초` · 고강도
  - 스파링 대비 · `2분 × 5R` · 휴식 `45초` · 고급

### 2) 타이머 (`TimerScreen` — 실전 훈련)
- `react-native-svg` 원형 진행 링 + 굵은 tabular 숫자(`03:00`) + 페이즈 배지(`준비` / `라운드` / `휴식` / `완료` / `일시정지`)
- **실시간 콤보 콜아웃 배너**: 라운드 중 일정 간격(기본 15~20초, 라운드 길이에 따라 자동)으로 `원 · 투 · 훅!` 이 크게 번쩍 등장 — 선택 코치 미니 아바타 + 한 줄 힌트 + `combo_tick.wav` + 햅틱(`expo-haptics`) + 선택형 한국어 TTS(`expo-speech`, `ko-KR`)
- **토글 3종** (전역 저장)
  - 소리 ON/OFF (`expo-audio`)
  - 음성 콜아웃 ON/OFF (`expo-speech`)
  - 펀치 카운터 ON/OFF (`expo-sensors` 가속도계 스파이크 감지 + 쿨다운/재무장, 폰 없이 할 때는 꺼 두면 타이머만 깔끔하게 동작)
- **라운드/휴식/준비/세트 커스텀 설정 모달** — +/- 원탭 조정(라운드 1~12, 라운드 시간 15초~10분, 휴식 0~5분, 준비 0~15초, 세트 1~5)
- `expo-keep-awake` 로 훈련 중 화면 꺼짐 방지
- **라운드 완주/종료 시 자동 기록 저장** + 완료 요약 카드(완료 라운드, 총 시간, 추정 칼로리, 펀치 수) · `한 번 더` / `홈으로`
- 사운드 큐: 라운드 시작 `bell_start.wav` · 10초 전 딱딱이 `clapper_10s.wav` · 콤보 전환 `combo_tick.wav` · 전체 종료 `bell_end.wav`(3연타)

### 3) 코치·콤보 (`CoachScreen`)
- OK복싱 코치 4인 선택 카드(실제 일러스트 + 스타일/특징) — 선택 시 전역 저장(`AsyncStorage`)
- 레벨 탭 `입문` / `중급` / `고급` / `내 콤보`
- 펀치 번호 배지(`1 쨉`, `2 스트레이트`, `3 훅`, `4 어퍼`, `SL 슬립`, `WV 위빙`)가 포함된 **한국어 복싱 콤보 사전 36종**(레벨별 12종) + 코치 추천 표시
- **`+ 내 콤보 추가` / 삭제** — 난이도·펀치 순서(2~8개)·이름·한 줄 팁을 입력해 저장. 내 콤보는 해당 레벨 풀과 타이머 콜아웃에 즉시 반영

### 4) 기록 (`HistoryScreen`)
- 상단 **2×2 요약 지표**: 누적 라운드 / 총 운동 시간 / 추정 소모 칼로리 / 최장 스트릭
- **최근 7일 바 차트**(`react-native-svg`) — `라운드` ↔ `시간` 토글
- 최근 세션 히스토리(날짜, 루틴명, 완주/중단, 라운드, 시간, 칼로리, 코치 아바타, 펀치 수)
- 깔끔한 빈 상태 화면 + `기록 초기화`(확인 다이얼로그)

---

## 3. 오프라인 사운드 4종 (직접 합성)

Python 표준 라이브러리(`wave`, `math`, `struct`)만으로 48kHz · 16bit · mono WAV를 생성해 `assets/sounds/`에 번들합니다.

| 파일 | 길이 | 내용 |
|---|---|---|
| `bell_start.wav` | 2.60s | 클래식 복싱 벨 1타 + 긴 울림 (비조화 배음 + 스트라이크 트랜지언트) |
| `bell_end.wav` | 3.55s | 복싱 벨 3연타 — 딩! 딩! 딩! |
| `clapper_10s.wav` | 0.66s | 라운드 종료 10초 전 딱딱이 3타 |
| `combo_tick.wav` | 0.19s | 콤보 전환 시 가볍고 찰진 팝/우드 틱 |

```bash
npm run sounds        # python3 scripts/generate_sounds.py — 4종 재생성
npm run sounds:check  # python3 scripts/validate_sounds.py — 형식/길이/피크 검증
```

---

## 4. 기술 스택 & 의존성

### 제거한 것 (3D/GL 및 v1 전용)
- `expo-gl`, `three`, `@types/three` — 3D 링 렌더러/스테레오 VR 완전 제거
- `expo-camera`, `react-native-webview` — 카메라/WebView 모션 트래킹 제거(펀치 카운터는 가속도계만 사용)
- `expo-build-properties` — `expo-gl` R8 ProGuard 우회 규칙이 더 이상 필요 없어 제거
- `expo-constants`, 구 사운드 9종, `src/game` · `src/motion` · `src/render` · `src/replay` · 구 복기/스파링 화면

### 사용하는 것
- Expo SDK 58 (`~58.1.3`) · React 19.3 · React Native 0.88.2 · TypeScript 6
- `react-native-svg` — 원형 진행 링, 주간/7일 바 차트
- `@expo/vector-icons` (Ionicons) — 탭바·버튼·카드 아이콘
- `expo-audio` — WAV 효과음(지연 생성 + `seekTo(0)` 재사용)
- `expo-speech` — 한국어 콤보 TTS
- `expo-sensors` — 가속도계 펀치 카운터
- `expo-haptics` — 진동 피드백
- `expo-keep-awake` — 훈련 중 화면 꺼짐 방지
- `@react-native-async-storage/async-storage` — 로컬 저장
- `expo-splash-screen` — 스플래시 (`#0E0F12` 다크)
- 개발: `vitest` (단위 테스트 143개), `typescript`, `babel-preset-expo`

### Android 권한
- `android.permission.VIBRATE` 만 선언합니다. 카메라 권한/3D 관련 네이티브 모듈이 없습니다.

---

## 5. 프로젝트 구조

```
App.tsx                      # 하단 탭 4개 + 전역 데이터 훅 + 사운드 초기화 + ErrorBoundary
index.ts                     # Expo 진입점
app.json                     # 표시 이름 "OK복싱 트레이너", splash/adaptive icon #0E0F12
assets/
  coaches/                   # 코치 4인 512×512 PNG (coach_gwanjang/sangmyung/wonhyung/jinwoo)
  sounds/                    # bell_start · bell_end · clapper_10s · combo_tick (48kHz WAV)
  icon.png · adaptive-icon.png · splash.png   # 다크 스튜디오 톤으로 갱신
scripts/
  generate_sounds.py         # 사운드 4종 합성 (표준 라이브러리)
  validate_sounds.py         # WAV 형식/길이/피크 검증
  generate_icons.py          # 아이콘·스플래시 생성 (Pillow, 개발용)
src/
  theme.ts                   # 다크 스튜디오 컬러/간격/라운드 토큰
  core/                      # ★ 순수 TypeScript 로직 (RN 의존 없음 — Vitest 대상)
    types.ts                 # Level · CoachId · PunchTokenId · Combo · TimerConfig · Session
    coaches.ts               # 코치 4인 데이터/한마디
    combos.ts                # 펀치 토큰 · 콤보 사전 36종 · 내 콤보 검증/생성
    comboPicker.ts           # 코치·레벨별 콤보 선택기 (coachBias, 직전 콤보 회피, 시드 RNG)
    comboCallout.ts          # 라운드 콤보 콜아웃 스케줄러
    timerMachine.ts          # 타이머 상태 머신 (ready→round→rest→finished, clapper, sets, skip)
    punchDetector.ts         # 가속도계 펀치 스파이크 감지기 (저역통과 중력 추정 + 쿨다운 + 재무장)
    streak.ts                # 날짜 키 · 스트릭 · 이번 주(월~일) · 최근 7일 집계
    metrics.ts               # 칼로리(MET) 추정 · 세션 빌더 · 요약 · 포맷
    routines.ts              # 빠른 시작 루틴 4종
    storage.ts               # AppData 스키마/파싱/직렬화/불변 업데이트 (버전 2)
    ids.ts                   # 로컬 id 생성
  assets/coaches.ts          # 코치 아바타 require 매핑
  audio/
    soundAssets.ts · soundEngine.ts · tts.ts
  storage/appStorage.ts      # AsyncStorage 입출력 래퍼
  hooks/useAppData.ts        # 전역 데이터 로드/저장/액션
  ui/
    BottomTabBar.tsx · HomeScreen.tsx · TimerScreen.tsx · TimerConfigModal.tsx
    CoachScreen.tsx · HistoryScreen.tsx · ErrorBoundary.tsx · components.tsx
tests/                       # Vitest 9파일 143테스트
  timerMachine · streak · combos · comboPicker · comboCallout
  punchDetector · storage · metrics · assets
```

---

## 6. 실행 · 검증

```bash
npm install
npx expo start            # 개발 서버 (Expo Go / development build)

npm run type-check        # npx tsc --noEmit — 0 errors
npm test                  # vitest run — 9 files / 143 tests passed
npm run bundle            # npx expo export --platform android --output-dir dist
npm run sounds:check      # WAV 4종 48kHz/16bit/mono 검증
```

최근 검증 결과 (2026-12-22):
- `npx tsc --noEmit`: **0 errors**
- `npm test`: **9 files / 143 tests passed**
- `npx expo export --platform android`: **성공** — 873 modules, 에셋 27개에 코치 PNG 4종 · WAV 4종 포함
- `npm run sounds:check`: **PASS** (4종 48kHz · 16bit · mono)

> 참고: 샌드박스 환경에서는 Node 22 + `--max-workers 1` 로 export 했습니다. 일반 PC에서는 기본 Node LTS 와 기본 옵션으로 동작합니다.

---

## 7. EAS preview 빌드 (실기기 APK)

이 PR은 PR 생성까지만 하며 **EAS 빌드·배포는 실행하지 않았습니다.** `eas.json` 의 `preview` 프로필(`distribution: internal`, `android.buildType: apk`)을 그대로 사용합니다.

PC에서 머지 후:

```bash
git pull
npm install
npx eas-cli build -p android --profile preview
```

- 새 APK를 기존 설치본 위에 덮어 설치합니다.
- v1의 `expo-gl` R8 크래시는 `expo-gl` 의존성 자체를 제거했으므로 더 이상 발생하지 않으며, 별도 ProGuard 규칙도 필요 없습니다.
- `app.json` 에서 카메라 권한과 `expo-camera` 플러그인을 제거했으니, 이전 설치본에 남아 있던 권한은 새 APK 설치 시 정리됩니다.

---

## 8. v1 → v2 변경 요약

| 항목 | v1 (복싱 VR 3D) | v2 (OK복싱 트레이너) |
|---|---|---|
| 핵심 | `expo-gl` + `three` 3D 링, 미트/스파링/바둑식 복기 | 다크 스튜디오 라운드 타이머 + 코치 콤보 콜아웃 + 기록 |
| 화면 | 홈 / 미트 / 스파링 / 복기 / 설정 | 홈 / 타이머 / 코치·콤보 / 기록 (하단 탭) |
| 사운드 | 합성 타격음 9종 + 보이스 풀 | 오프라인 WAV 4종 (벨·딱딱이·틱) + 한국어 TTS |
| 펀치 인식 | 카메라 WebView + 자이로 머리 회피 | 가속도계 스파이크 감지(선택형, 기본 OFF) |
| 저장 데이터 | 복기 기보 · v1 설정 | 선택 코치 · 토글 · 내 콤보 · 세션 기록 (v2 스키마) |
| 3D 의존성 | `expo-gl`, `three`, `expo-camera`, `expo-webview` | **없음** |
| 테스트 | 107 | **143** |
