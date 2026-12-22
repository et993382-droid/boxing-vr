# 🥊 복싱 VR (boxing-vr)

**저비용 안드로이드 네이티브 복싱 VR 게임** — Expo + TypeScript + Three.js(expo-gl), **서버 비용 0원(완전 온디바이스)**.

- 🥊 **미트 트레이닝**: 코치 콜에 맞춘 콤보 미트(잽·스트레이트·훅·어퍼컷), 정확도·반응속도·리듬 일관성·콤보 완주 채점
- 🤜 **실전 스파링 + 바둑식 복기(Replay)**: 인파이터 / 아웃복서 / 카운터 AI 복서와 3라운드 스파링 후, 모든 공방(수)을 타임라인으로 앞뒤로 넘기며 당시 자세·가드 빈틈·피격 원인·코칭 코멘트를 다시 확인
- 🔊 **타격음 오디오 엔진**: 미트 `짝!`/`퍽!`, 클린 히트, 가드 막힘, 묵직한 피격 저음 + 이명(링잉), 헛스윙, 라운드 벨 — 직접 합성한 48kHz 스테레오 WAV 9종 번들
- 🕶️ **Cardboard VR 스테레오(SBS) ↔ 일반 화면 원터치 전환**
- 📴 **인터넷·서버·계정 불필요** — 모든 기보·설정은 기기(AsyncStorage)에만 저장

---

## 1. 주요 기능

### 1.1 미트 트레이닝 (게임 모드 1)
- 콤보 번호가 올라갈수록 난이도 1→4 (잽/원투 → 훅 → 어퍼컷 → 5~6연타), 반응 제한 시간이 짧아진다 (1250ms → 820ms).
- 3D 링 위 노란 코치 미트가 콜 위치에 뜨고, 맞히면 플래시 + 글러브가 뻗는 애니메이션.
- 채점: 정확도 50% + 반응속도 30% + 리듬 일관성 12% + 콤보 완주 8% − 오펀치 감점 → 100점 만점 / S·A·B·C·D 등급 / 피드백 문구.
- 한 세션 = 콤보 10개. 세션 종료 후 평균 점수·정확도·평균/최고 반응·콤보별 결과 표시.

### 1.2 스파링 + 바둑식 복기 (게임 모드 2)
- 상대 스타일 3종 (상태머신):

| 스타일 | 성향 | 거리 | 특징 |
|---|---|---|---|
| **인파이터** | 공격적 | 48~68cm | 거리를 좁혀 훅·어퍼컷 근거리 콤보. 펀치를 뻗는 순간 가드가 열린다 |
| **아웃복서** | 견제 | 86~112cm | 원거리 잽·스트레이트 원투 후 뒤로 빠진다 (`stepOut`) |
| **카운터** | 반격 | 68~92cm | 가드 하이 유지, 플레이어의 **회수 지연·헛스윙·회피 순간**을 노려 빠른 카운터 |

- 3라운드(라운드 30초/60초 선택, 라운드 사이 5초 휴식), 10점 만점제 간이 채점, KO(체력 0) 조기 종료.
- **모든 공방(수)을 기보(`SparringRecord`)로 기록**: 타임스탬프·좌표(탑뷰)·가드 상태·결과·피해·직전 내 펀치 후 경과 시간 등.
- 경기 종료 시 AsyncStorage에 자동 저장(최대 20개) → 복기 보관함에서 다시 열기.

#### 복기(Replay) 화면 — 바둑 기보처럼
- **타임라인 슬라이더**: 수마다 마커(좋음=초록, 참고=하늘, 주의=주황, 위험=빨강), 드래그로 해당 수 이동
- **[◀ 이전 수] [▶ 다음 수] [▶ 자동 재생/⏸ 정지] [1x / 0.5x]**, [⏮ 처음] [끝 ⏭]
  - 자동 재생 간격: 1x = 1600ms, 0.5x = 3200ms (배속 시 배수로 재생 간격이 늘어남 — 슬로우 복기)
- **3D 자세 재현**: 그 수의 포지션·가드·펀치 뻗음(왼손/오른손)·슬립/더킹/리닝백 자세·피격 플래시를 Three.js 링에서 재현 (Cardboard VR로도 볼 수 있음)
- **탑뷰 링 포지션**: 두 선수의 링 위 좌표와 거리, 가드 상태
- **AI 코칭 분석**: 수마다 원인·코칭·다음엔 이렇게. 예:
  - `회수 지연 피격 — 펀치 후 왼손잽 회수가 0.30초 늦어 상대의 훅 허용.`
  - `가드 내려감 피격 — 가드가 내려가 있어 상대의 훅 정면 허용.`
  - `카운터 성공! — 상대가 공격 동작 상태일 때 스트레이트가 정확히 들어갔습니다.`
  - `회피 성공! — 더킹으로 상대의 훅을 피했습니다. 바로 카운터 찬스입니다.`
  - `헛스윙 — 사거리 밖 (거리 128cm, 잽 사거리 108cm)`
- **매치 복기 요약**: 명중률·클린 히트·카운터·회피·회수 지연 피격·최대 회수 지연 시간·가장 큰 약점 자동 판별
  - 약점 후보: `회수 지연` / `가드 내려감` / `사거리 밖 헛스윙` / `가드에 막히는 단조로운 공격`

---

## 2. 동작 인식 모드

홈/설정 화면에서 한 번에 전환합니다. 어떤 모드든 **화면의 펀치 버튼·스와이프(회피) 폴백**이 항상 살아 있습니다.

| 모드 | 입력 | 사용 기술 |
|---|---|---|
| **카드보드 VR** | 머리 회피(슬립·더킹·리닝백) + 후면 카메라 손 추적 | `expo-sensors` DeviceMotion 자이로 적분 → `HeadDodgeDetector`, 후면 카메라 WebView(프레임 차분/MediaPipe), 화면 SBS 스테레오 |
| **거치 모드** | 전면 카메라 손 추적 + 터치 스와이프/버튼 | `react-native-webview` getUserMedia, `expo-camera` 권한·프리뷰 점검, 스와이프 회피(`classifySwipe`) |
| **손에 들고** | 폰을 글러브처럼 쥐고 실제 펀치 | Accelerometer + Gyroscope → `PunchClassifier` 피크 분류(잽/스트레이트/훅/어퍼컷) |
| **시뮬레이터** | 터치 버튼 + 스와이프만 (실내·에뮬레이터 테스트용) | 카메라·센서 미사용 |

### 2.1 센서 기반 펀치 분류 (`src/motion/PunchClassifier.ts`)
- 정지 구간에서 중력 기준선을 저역통과로 추정 → 선형 가속도 크기가 임계(12 m/s²)를 넘으면 펀치 윈도우 시작 → 가속도가 잦아들면(70ms) 피크 벡터·자이로 적분으로 분류.
- 분류 규칙: 정면(−z) 가속도 + 피크 ≥ 27 m/s² → **스트레이트**, 그 미만 → **잽**; 측면(x) 가속 비율 + 수직축(yaw) 회전 → **훅**; 상향(y) 가속 + 전후축(pitch) 회전 → **어퍼컷**.

### 2.2 머리 회피 감지 (`src/motion/HeadDodgeDetector.ts`)
- 자이로 적분(좌우 yaw, 끄덕임 pitch). 임계: 좌우 ±0.30rad(≈17°), 더킹 +0.24rad, 리닝백 −0.26rad.
- 임계를 넘는 순간 이벤트를 내고, 머리가 중립(임계의 35% 이내)으로 돌아와야 다시 무장(re-arm). 정지 중 드리프트 보정.

### 2.3 카메라 손 추적 브리지 (`src/motion/CameraTracker.ts`)
- `react-native-webview` 안의 HTML/JS가 `getUserMedia`로 카메라를 열고:
  - **프레임 차분(기본, 완전 오프라인)**: 64×48 그레이스케일로 줄여 3×3 모션 존의 에너지 스파이크를 감지 → 존 위치로 펀치 종류/손 추정 (위쪽=어퍼컷, 좌우=훅, 가운데 강함=스트레이트/약함=잽, 무게중심 이동=회피)
  - **MediaPipe Hands(선택)**: CDN에서 로드 가능할 때만 손 랜드마크 속도로 분류, 실패 시 프레임 차분으로 자동 폴백
- 결과는 `ReactNativeWebView.postMessage(JSON)` → `parseCameraMessage()`로 검증 후 게임 이벤트로 변환.
- 카메라 권한: Android는 WebView의 `getUserMedia`가 시스템 권한을 요청(`app.json`의 `android.permission.CAMERA`), iOS는 `mediaCapturePermissionGrantType="grant"`. 설정 → **카메라 점검**에서 `expo-camera`로 권한 요청·전면/후면 프리뷰를 확인할 수 있습니다.

### 2.4 VR 스테레오(SBS) ↔ 일반 화면
- `RingRenderer`가 `renderer.setViewport/setScissor`로 좌/우 절반에 `camL`/`camR`(IPD ±3.2cm)을 렌더링.
- 상단/홈의 **Cardboard VR 스위치**, 스파링·복기 화면의 **VR ON/OFF** 버튼으로 원터치 전환.
- VR 모드에서는 HUD를 좌/우 눈에 하나씩 복제한 `StereoHUD`로 표시.
- 카드보드에 끼울 때는 폰을 가로로 돌려 사용하는 것을 권장(`orientation: default`).

---

## 3. 타격음 목록 (`assets/sounds/`)

모두 `scripts/generate_sounds.py`(numpy, 외부 라이브러리 없음)로 직접 합성한 **48kHz / 16bit / 스테레오 PCM WAV**입니다. 고정 시드로 재현 가능하며 `scripts/validate_sounds.py`로 헤더·길이·음량을 검증합니다.

| 파일 | 길이 | 설명 (합성 방식) | 사용처 |
|---|---|---|---|
| `mitt_jab.wav` | 0.28s | 날카롭고 찰진 가죽 스냅 `짝!` — 2.2~6.5kHz 노이즈 9ms 감쇠 + 750~2100Hz 슬랩 + 230→150Hz 코어 + 고역 틱 | 미트 잽 |
| `mitt_power.wav` | 0.50s | 두꺼운 미트 펀치감 `퍽!` — 110→52Hz 썸프 + 450~2400Hz 미트 바디 40ms + 2.8~6.2kHz 스냅 + 240Hz 펀치 | 미트 스트레이트·훅·어퍼컷 |
| `hit_clean.wav` | 0.42s | 클린 히트 묵직한 임팩트 — 130→48Hz 썸프 + 1.4~5.2kHz 크랙 + 280~1100Hz 바디 + 62Hz 서브 | 클린 히트·카운터 |
| `hit_guard.wav` | 0.36s | 글러브 가드에 막히는 둔탁한 `둑!` — 105→60Hz + 520Hz 이하 먹먹한 노이즈 + 약한 가죽 스침 | 가드 블록 |
| `hurt_light.wav` | 0.70s | 가볍게 맞음 — 120→46Hz 충격 + 200~1400Hz 타격 + 3.75/3.95kHz 짧은 이명 | 피격(피해 < 9.5) |
| `hurt_heavy.wav` | 1.25s | 세게 맞음 — 135→36Hz + 70→30Hz 이중 썸프 + 크런치 + 3.18/4.12/2.29kHz 긴 이명 + 시간에 따른 먹먹함(로우패스 혼합) | 피격(피해 ≥ 9.5)·카운터 |
| `whoosh.wav` | 0.32s | 헛스윙 `휘익` — 250~3600Hz 3대역 노이즈 스윕 | 헛스윙·회피 |
| `bell_start.wav` | 1.80s | 라운드 시작 벨 `뎅-뎅` (비조화 배음 6개, 660Hz 기준) | 라운드 시작 |
| `bell_end.wav` | 2.20s | 라운드 종료 벨 `뎅-뎅-뎅` | 라운드/경기 종료·세션 종료 |

### 사운드 엔진 (`src/audio/SoundEngine.ts` + `soundPlan.ts`)
- 앱 시작 시에는 오디오 모드 설정과 에셋 `preload()`만 하고(플레이어는 만들지 않음), **플레이어는 지연 생성**: 각 사운드가 처음 재생될 때 또는 화면 진입 시 `soundEngine.warmup([...])` 으로 그 화면에서 쓰는 사운드만 `createAudioPlayer()`로 생성합니다.
- **보이스 풀은 1~2개로 제한**(잽·파워·클린·가드 2, 피격·헛스윙·벨 1) → ExoPlayer/MediaSession 과도 생성 방지. 같은 사운드는 `seekTo(0)` 으로 재사용하며 피치·볼륨을 미세 랜덤화(`soundPlan.ts`의 `SOUND_PROFILES` 범위)해 반복 타격이 기계적으로 들리지 않습니다.
- `preload()` 가 반환하는 Promise 의 rejection 은 `.catch(...)` 로 삼켜 unhandled rejection 을 만들지 않습니다.
- **expo-haptics 진동 연동**: 잽=Light, 파워/클린=Medium, 피격=Heavy, 등급 S/A=Success.
- `soundForMittPunch`, `soundForPlayerPunchResult`, `soundForAiPunchResult` 등 큐잉 규칙은 순수 함수로 분리해 테스트합니다.

> **참고 — `expo-av` → `expo-audio`**: 계획서의 `expo-av`는 Expo SDK 52부터 deprecated, **SDK 54에서 제거**되어 SDK 58에서는 동작하지 않습니다. 공식 후속 모듈인 **`expo-audio`** (`preload` / `createAudioPlayer` / `playbackRate` / `seekTo` / `volume`)를 사용해 동일한 요구사항(프리로드·다중 채널·피치/볼륨 랜덤화)을 구현했습니다.

---

## 4. 앱 구조

```
boxing-vr/
├── App.tsx                      # 라우팅(홈/미트/스파링/복기/설정), 설정·사운드 초기화, ErrorBoundary 래핑
├── index.ts                     # registerRootComponent
├── app.json                     # 앱 설정(이름·패키지·권한·플러그인)
├── eas.json                     # EAS Build 프로파일
├── scripts/
│   ├── generate_sounds.py       # 타격음 WAV 합성 (numpy)
│   ├── validate_sounds.py       # WAV 헤더/길이/음량 검증
│   └── generate_assets.py       # 아이콘·스플래시 (Pillow)
├── assets/
│   ├── icon.png / adaptive-icon.png / splash.png
│   └── sounds/*.wav             # 9종 타격음 (번들)
├── src/
│   ├── types.ts                 # 펀치·회피·가드·스타일 라벨/사거리/데미지/회수 시간
│   ├── theme.ts                 # 색·간격 토큰
│   ├── audio/
│   │   ├── soundPlan.ts         # 큐잉 규칙·프로파일·보이스 할당 (순수)
│   │   ├── soundAssets.ts       # WAV 에셋 require 매핑 (Metro 수집용)
│   │   └── SoundEngine.ts       # expo-audio + expo-haptics 재생 엔진 (지연 생성)
│   ├── motion/
│   │   ├── PunchClassifier.ts   # 가속도 피크 + 자이로 펀치 분류기
│   │   ├── HeadDodgeDetector.ts # 자이로 머리 회피 감지기
│   │   ├── TouchGesture.ts      # 스와이프 → 회피 매핑
│   │   ├── CameraTracker.ts     # WebView 카메라 손 추적 브리지(HTML + 파서)
│   │   └── useMotionInput.ts    # 센서 구독 훅 (DeviceMotion / Accelerometer / Gyroscope)
│   ├── game/
│   │   ├── mitt.ts              # 미트 콤보 생성기·채점기·세션 합산
│   │   ├── BoxingAI.ts          # AI 복서 프로파일 + 상태머신
│   │   ├── SparringEngine.ts    # 라운드 진행·공방 판정·기보(ExchangeRecord) 기록
│   │   └── ring.ts              # 탑뷰/3D 공용 링 좌표
│   ├── replay/
│   │   ├── ReplayAnalyzer.ts    # 수별 코칭 코멘트 + 매치 요약·약점 판별
│   │   ├── ReplayTimeline.ts    # 타임라인 커서·자동 재생·배속·슬라이더 비율
│   │   └── ReplayPose.ts        # 기보 → 3D 자세 프레임 복원
│   ├── render/
│   │   ├── pose.ts              # 복서 자세 모델
│   │   ├── ringState.ts         # 프레임 상태 모델·미트 타깃 위치
│   │   └── RingRenderer.ts      # Three.js(expo-gl) 링·복서·글러브·미트·SBS 스테레오
│   ├── storage/
│   │   ├── ReplayStore.ts       # 기보 영구 저장(키-값 주입식, 순수)
│   │   ├── appSettings.ts       # 설정 모델·파싱 (순수)
│   │   └── replayStorage.ts     # AsyncStorage 어댑터 인스턴스
│   └── ui/
│       ├── HomeScreen.tsx       # 메뉴·모드 빠른 전환·최근 복기
│       ├── MittScreen.tsx       # 미트 트레이닝
│       ├── SparringScreen.tsx   # 스타일 선택·스파링·결과 요약
│       ├── ReplayListScreen.tsx # 복기 보관함
│       ├── ReplayScreen.tsx     # 바둑식 복기 (타임라인·3D·탑뷰·코칭)
│       ├── SettingsScreen.tsx   # 설정·카메라 점검(expo-camera)
│       ├── RingGLView.tsx       # GLView + RingRenderer 래퍼 (RAF/endFrameEXP 예외 안전 처리)
│       ├── ErrorBoundary.tsx    # 화면 렌더 오류 경계 (다시 시도 · 홈으로)
│       ├── CameraTrackerView.tsx# WebView 카메라 추적 오버레이
│       ├── components.tsx       # 버튼·카드·게이지·탑뷰·타임라인 슬라이더·StereoHUD
│       └── format.ts            # 포맷·라벨 헬퍼
├── tests/                       # Vitest 단위 테스트 107개 (8파일)
└── dist/                        # expo export 결과 (git 제외)
```

### 데이터 흐름 요약
```
[센서/카메라/터치] → PunchEvent·DodgeEvent → SparringEngine(박싱AI tick·판정) → ExchangeRecord[]
                                                        │                           │
                                                        ▼                           ▼
                                              SoundEngine(타격음·진동)   SparringRecord → AsyncStorage
                                                                                        │
                                                                         ReplayScreen ← ReplayAnalyzer/ReplayPose/ReplayTimeline
```

---

## 5. 스택

- **Expo SDK 58** (`expo ~58.1.3`, React Native 0.88.2, React 19.3, TypeScript ~6.0.3)
- `expo-gl` + `three` 0.187 (WebGL2 on Android)
- `expo-sensors` (DeviceMotion / Accelerometer / Gyroscope), `expo-camera` (권한·프리뷰)
- `expo-audio` (사운드), `expo-haptics` (진동)
- `react-native-webview` (카메라 손 추적 브리지)
- `@react-native-async-storage/async-storage` (기보·설정 저장)
- `vitest` (단위 테스트)

---

## 6. 실행·검증

```bash
npm install

# 타격음 재생성/검증 (Python 3 + numpy)
npm run sounds
python3 scripts/validate_sounds.py

# 타입 체크
npm run type-check          # npx tsc --noEmit

# 단위 테스트 (107개)
npm test                    # npx vitest run

# 안드로이드 번들 만들기 (Hermes .hbc + 에셋)
npm run bundle              # npx expo export --platform android --output-dir dist

# 개발 서버
npm start                   # Expo Go / 개발 빌드로 실행
```

### 검증 결과 (이 저장소에서 실제 실행)
- `python3 scripts/validate_sounds.py` — 9/9 통과: RIFF/WAVE PCM, 48kHz 16bit 스테레오, 길이 ±20ms, peak ≥ 0.5, 페이드·DC 오프셋 확인
- `npx tsc --noEmit` — 오류 0
- `npx vitest run` — **8개 파일 / 107개 테스트 전부 통과**
  - `sounds.test.ts`(11): WAV 헤더·길이·음량·에너지 특성
  - `soundPlan.test.ts`(7): 큐잉 규칙·피치/볼륨 랜덤 범위·보이스 라운드 로빈(풀 1~2개 제한)
  - `soundEngine.test.ts`(7): 지연 생성(lazy init)·보이스 풀 재사용(`seekTo(0)`)·warmup·muted·preload 거부 처리
  - `motion.test.ts`(21): 잽/스트레이트/훅/어퍼컷/연속 펀치 분류, 좌/우 슬립·더킹·리닝백·재무장·드리프트, 스와이프, 카메라 메시지 파싱, 링 좌표
  - `mitt.test.ts`(15): 콤보 생성 재현성·난이도·손 배정, 채점(만점/느림/오펀치/타임아웃/grace 경계), 세션 합산
  - `ai-sparring.test.ts`(16): AI 3스타일 특성·카운터 트리거·스턴, 스파링 풀 매치·기보 구조·헛스윙·회피·클린 히트·가드 로우 피격·체력 거부
  - `replay.test.ts`(22): 수별 코칭 분석(회수 지연/가드 로우/카운터/헛스윙/페인트/회피 등), 매치 요약·약점, 타임라인 커서·자동 재생·배속, 자세 복원
  - `store.test.ts`(8): 기보 저장·목록·조회·삭제·최대 개수 트림·손상 JSON, 설정 파싱
- `npx expo export --platform android --output-dir dist` — **성공**
  - Android Hermes 번들 `dist/_expo/static/js/android/index-*.hbc` (≈3MB, 708 modules)
  - 에셋 9개(WAV 9종) `dist/assets/`에 포함 확인 (`dist/metadata.json` ext="wav" ×9)

---

## 7. APK 빌드

### 방법 A — EAS Build (클라우드, 계정 로그인 필요)
```bash
npm install -g eas-cli
eas login
eas init                     # 프로젝트에 EAS ID 연결 (app.json extra.eas.projectId 생성)
eas build -p android --profile preview     # 내부 배포용 APK
# 스토어 제출용 AAB: eas build -p android --profile production
```
- **R8(릴리스 코드 축소) 주의**: `preview` APK는 R8이 켜진 릴리스 빌드입니다. `expo-gl@58.0.4`에는 소비자 ProGuard 규칙이 없어 R8이 `GLView` 생성자와 `GLContext.flush()`를 지워 `GLView` 마운트 순간 네이티브 크래시가 납니다(expo/expo #51948, 수정 PR #51951). 이를 막기 위해 `expo-build-properties`의 `android.extraProguardRules`로 두 멤버를 keep 하도록 `app.json`에 넣어 두었습니다(prebuild 시 `android/app/proguard-rules.pro`에 자동 append). **JS 번들만 바꿔서는 반영되지 않으므로 APK를 새로 빌드해야 합니다.**

### 방법 B — 로컬 Gradle 빌드 (Android Studio / JDK 17 필요)
```bash
npx expo prebuild -p android --clean       # android/ 네이티브 프로젝트 생성 (app.json 플러그인 반영)
cd android
./gradlew assembleRelease                  # android/app/build/outputs/apk/release/app-release.apk
# 디버그: ./gradlew assembleDebug
```
- 릴리스 서명은 `android/app/build.gradle`의 signingConfigs 또는 `gradlew assembleDebug`로 테스트용 APK를 만들 수 있습니다.
- `android/` 폴더는 `.gitignore`에 포함되어 있습니다(생성물).
- 요구 권한: `CAMERA`(손 추적), `VIBRATE`(햅틱). 마이크는 사용하지 않습니다.

---

## 8. 설계 메모·알려진 한계
- **오프라인 우선**: 카메라 프레임 차분·센서 분류·게임·복기 모두 외부 서버/CDN 없이 동작. MediaPipe Hands 엔진은 CDN 로드가 가능할 때만 선택적으로 동작하며 실패 시 프레임 차분으로 폴백.
- **실기기 동작 확인 필요 항목**: WebView `getUserMedia` 권한 흐름은 Android WebView 버전에 따라 시스템 권한 프롬프트가 뜨므로, 설정 → 카메라 점검에서 먼저 `expo-camera` 권한을 허용해 두는 것을 권장합니다. Cardboard VR은 가로 회전을 권장합니다.
- 센서 분류 임계값(`DEFAULT_PUNCH_CONFIG`, `DEFAULT_DODGE_CONFIG`)은 일반적인 스마트폰 기준 추정값이며, 실기기에서 손에 쥐는 그립·손목 스냅에 따라 조정이 필요할 수 있습니다.
- Three.js는 WebGL2를 요구하며 `expo-gl` 58의 WebGL2 컨텍스트를 사용합니다. WebGL 초기화 실패 시 링 뷰는 오류 문구를 표시하고 HUD·게임 로직은 계속 동작합니다. 프레임 루프(`renderer.render` / `gl.endFrameEXP()` / `requestAnimationFrame`)의 예외도 `try/catch`로 잡아 루프를 안전하게 멈추고 폴백 UI로 전환합니다.
- 화면 렌더 영역은 `ErrorBoundary`로 감싸, 처리되지 않은 렌더 오류가 나도 앱이 종료되지 않고 오류 문구와 `다시 시도` · `홈으로` 버튼을 보여 줍니다.
- 모든 데이터는 기기에만 저장됩니다(서버·계정·분석 도구 없음).
