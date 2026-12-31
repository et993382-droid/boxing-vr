# 🥊 원투레이너 (boxing-vr v2)

> 기존 3D 복싱 VR 앱(`expo-gl` + `three`)에서 **다크 스튜디오 감성의 실사용 복싱 트레이닝 앱**으로 전면 피벗한 v2입니다.
> Nike Training Club / 요즘 복싱 스튜디오 앱 같은 톤의 **라운드 타이머 · 코치 콤보 콜아웃 · 기록** 앱이며, 3D/GL 의존성을 완전히 제거해 크래시·발열·용량 부담을 없앴습니다. 모든 기능이 온디바이스(오프라인)로 동작합니다.

- 앱 표시 이름: **원투레이너** (프로젝트 slug `boxing-vr`, Android package `com.eunseon.boxingvr`, 딥링크 scheme `okboxing`, 저장 키 `@okboxing-trainer/*` 는 기존 설치·로그인·데이터 호환성을 위해 유지)
- 버전: `2.0.0` (Expo SDK 58 · React Native 0.88 · TypeScript)
- 저장: `AsyncStorage` (`@okboxing-trainer/app-data:v2`) — 선택 코치, 토글 3종, 내 콤보, 세션 기록

---

## 1. 원투레이너 코치진 & 에셋 매핑

코치 아바타는 `attachments/2026-12-31/46948-b38a064154b04971b9424516f803ba7d.jpg` (2×2 원본 일러스트)에서 텍스트(상단 제목·하단 이름)를 제외하고 캐릭터별로 크롭 → 512×512 원형 알파 PNG로 정규화해 `assets/coaches/`에 넣었습니다. **이미지를 새로 생성/변형하지 않았습니다** (기존 홍보영상에서 AI가 수염을 그려 넣은 이슈 재발 방지).

| 원본 위치 (일러스트) | 저장 파일 | 코치 | 스타일 | 추천 콤보 성향 |
|---|---|---|---|---|
| 좌상 (빨간 트레이닝복·호루라기·엄지척) | `assets/coaches/coach_dogeon.png` | **권도건 관장님** | 에너지 · 텐션 | 어퍼·훅 파워 콤보 |
| 좌하 (노란 티·헤어밴드·줄넘기) | `assets/coaches/coach_yuchan.png` | **남유찬 코치님** | 기본기 · 리듬 | 잽-투 기본기 콤보 |
| 우상 (연보라 후드·스크래치 머리·병아리) | `assets/coaches/coach_taeo.png` | **차태오 코치님** | 스텝 · 카운터 | 슬립·위빙 카운터 콤보 |
| 우하 (민트 티·둥근 안경·물통+수건) | `assets/coaches/coach_jaeha.png` | **류재하 코치님** | 체력 · 연타 | 긴 연타·체력 콤보 |

> 내부 `CoachId`(`gwanjang`/`sangmyung`/`wonhyung`/`jinwoo`)와 보이스 팩 경로(`assets/voices/packs/<id>/`)는 기존 저장 데이터·동기화(`aws/src/sync.mjs` COACH_IDS)·오디오 호환을 위해 그대로 유지합니다(화면에는 노출되지 않음).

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
- **복싱 드릴 — `암기 드릴` ↔ `가이드 드릴` 탭** 으로 구분
  - **암기 드릴 4종** (`암기 드릴` 배지 · 탭하면 프리뷰 브리핑을 먼저 보여 준다): 기본 원투·회피 암기(`memory_basic`, 입문, 남유찬 코치님) · 카운터 체인 암기(`memory_counter`, 중급, 차태오 코치님) · 풀 콤보 7수 암기(`memory_combo7`, 중급, 권도건 관장님) · 시합용 8수 피니시(`memory_finish8`, 고급, 류재하 코치님). 카드에 외울 시퀀스를 한 줄로 보여 주고, 탭하면 **암기 브리핑(프리뷰) 모달**에서 큰 시퀀스 칩 · `미리 듣기`(순서대로 코치 목소리) · `외웠어요, 시작!` 버튼을 제공한다
  - **📅 오늘의 암기 드릴 (날짜별 자동 시드 생성)** — `암기 드릴` 탭 맨 위 카드. KST 날짜(`YYYY-MM-DD`) + 난이도(`입문 6수`·`중급 7수`·`고급 8수`) + 리롤 횟수로 **결정론적 시퀀스**(`generateDailyMemoryDrill`)를 만든다 — 같은 날·같은 난이도면 언제나 같은 시퀀스, 날짜가 바뀌면 새 시퀀스. `새 시퀀스 뽑기` 버튼으로 같은 날에도 리롤 가능. **복싱 현실성 규칙**: 방어/스텝(슬립·덕킹·롤링·위빙·스텝백·가드) 2~3회 포함, 같은 동작 연속 금지(잽만 2회 연속 허용), 공격 최대 3연속, 마지막은 마무리 공격(투·훅·바디 훅·원투) 또는 가드·스텝백, `스트레이트` 표기 없이 `투`만. 기존 11종 동작·보이스 cue 를 그대로 재사용하고(새 오디오 없음), 기존 **브리핑 프리뷰 모달**(`미리 듣기` → `1R 가이드 / 2R 신호만 / 3R 빠른 신호만`)로 바로 훈련을 시작한다. 잠금 정책은 고정 암기 드릴과 동일(기본 id `memory_basic`)
  - **가이드 드릴 4종** — 실시간 콜아웃 루틴(PR #13 그대로) — 난이도/추천 코치 태그 · 한 줄 설명 · 구성 배지 · `시작` 액션
    - 잽·스텝 기본기(`jab_step`, 입문, 남유찬 코치님 추천) · 디펜스·카운터(`defense_counter`, 중급, 차태오 코치님 추천)
    - 콤보 사다리(`combo_ladder`, 중급, 권도건 관장님 추천) · 피니시 버스트(`finish_burst`, 고급, 류재하 코치님 추천)
- **자율 쉐도우** 카드 — 코치 없이 내 페이스로 하는 자유 타이머. 탭하면 자동 시작 없이 자율 모드 대기 화면이 열려 라운드·휴식·라운드 수를 먼저 조정할 수 있다

### 2) 타이머 (`TimerScreen` — 실전 훈련)
- `react-native-svg` 원형 진행 링 + 굵은 tabular 숫자(`03:00`) + 페이즈 배지(`준비` / `라운드` / `휴식` / `완료` / `일시정지`)
- **실시간 콤보 콜아웃 배너**: **난이도에 따라 콤보 템포가 자동으로 조절**된다 — 첫 콤보는 입문 2.2초 · 중급 1.5초 · 고급 1.2초 뒤, 이후 **방금 부른 콤보의 실제 소요 시간(녹음 음성 길이 + 난이도별 동작 시간 + 콤보 간 휴식)만큼만 확보하고 바로 다음 콤보로 넘어간다**(라운드 종료 1.8초 전까지). 음성 재생 속도는 1.0x 그대로 두고 동작·휴식 간격만 조절한다. `원 · 투 · 훅!` 이 크게 번쩍 등장 — 선택 코치 미니 아바타 + 한 줄 힌트 + `combo_tick.wav` + 햅틱(`expo-haptics`) + 선택형 **실제 코치 음성**(4인 코치별 보이스 팩 — 권도건 관장님 `Charon` · 남유찬 `Sadachbia` · 차태오 `ko-kr-storyteller-1` · 류재하 `ko-kr-podcaster-9`)
- **복싱 드릴 모드(가이드 드릴)** — 대기 화면 `모드` 칩의 `드릴`(코치 ↔ 드릴 ↔ 자율)을 고르면 `암기 드릴` ↔ `가이드 드릴` 탭과 4종 드릴 카드가 나온다. 진행 중에는 드릴명·단계/세트(`버스트 3/6`, `사다리 3타 구간`)·현재 동작 자막이 배너로 표시되고, 피니시 버스트는 `BURST` / `RECOVER` 배지 + 진행바 + 3·2·1 카운트다운 + 전환 벨(`bell_transition.wav`) + 햅틱이 함께 나온다. 완료 세션은 옵셔널 `drillId` 로 기록·동기화된다 (기존 스키마 호환)
- **암기 드릴 모드(Memory Drill, PR #14)** — 진짜 체육관식 "외워서 치는" 드릴. 대기 화면의 `암기 드릴` 탭에서 4종 중 고르면 **암기 브리핑(프리뷰) 모달**이 먼저 뜬다 — 오늘 외울 전체 시퀀스를 큰 칩/흐름도로 보여 주고, `미리 듣기`(코치 목소리로 순서대로 읽기 · 칩 강조)와 `외웠어요, 시작!` 버튼을 제공한다. 라운드는 기본 3R: **1R 익히기(가이드 ON — 시퀀스 칩 + 코치가 천천히 하나씩 호출) → 2R 암기 테스트(자막·음성 OFF, 시작 후 3초 떠올리기 뒤 신호만 — 기본 6초 간격) → 3R 실전 속도(신호만 + 기본 4초 빠른 신호)**. 신호만 라운드 배너에는 `외운 시퀀스 실행!` + `신호 N/M` 배지 + 다음 신호 진행바 + `힌트 보기` 토글(탭하면 3초 잠깐 보여 주고 다시 숨김)만 뜨고 동작 자막은 절대 노출하지 않는다. 대기 화면에서 라운드별 `가이드 ↔ 신호만` 전환과 신호 간격(3~10초)을 직접 바꿀 수 있다. 완료 세션은 기존 `drillId` (`memory_*`) · `drillName` 으로 기록·동기화된다
- **자율 쉐도우(Free Shadow) 모드** — 대기 화면의 `모드` 칩(`코치` ↔ `드릴` ↔ `자율`)이나 설정 모달의 `훈련 모드`에서 전환. 자율 모드에서는 **코치 음성·콤보 콜아웃·콤보 자막 배너·코치 한마디가 완전히 꺼지고** 라운드 시작 벨 · 10초 전 딱딱이 · 휴식/종료 신호만 울린다(음성 토글도 숨김). 화면에는 `자율 쉐도우 · 코치 없음` 배지가 표시되고, `음성 안내 없이` 라운드·휴식·라운드 수만 직접 정해 쓸 수 있다. 기록은 기존 스키마 그대로 `자율 쉐도우` 루틴명으로 저장·동기화된다
- **토글 3종** (전역 저장 · 자율 모드에서는 음성 토글 숨김)
  - 소리 ON/OFF (`expo-audio`)
  - 음성 콜아웃 ON/OFF (사전 녹음 코치 음성 MP3 우선, 내 콤보만 `expo-speech` TTS 폴백)
  - 펀치 카운터 ON/OFF (`expo-sensors` 가속도계 스파이크 감지 + 쿨다운/재무장, 폰 없이 할 때는 꺼 두면 타이머만 깔끔하게 동작)
- **라운드/휴식/준비/세트/콤보 간 휴식 커스텀 설정 모달** — +/- 원탭 조정(라운드 1~12, 라운드 시간 15초~10분, 휴식 0~5분, 준비 0~15초, 세트 1~5, 콤보 간 휴식 0.6 / 0.7 / 1.2 / 2 / 3.5초). 콤보 간 휴식은 **난이도별 자동 기본값**(입문 2.0초 · 중급 1.2초 · 고급 0.7초)을 안내하고, 스테퍼로 바꾸면 수동 설정으로 유지된다
- `expo-keep-awake` 로 훈련 중 화면 꺼짐 방지
- **라운드 완주/종료 시 자동 기록 저장** + 완료 요약 카드(완료 라운드, 총 시간, 추정 칼로리, 펀치 수) · `한 번 더` / `홈으로`
- 사운드 큐: 라운드 시작 `bell_start.wav` · 10초 전 딱딱이 `clapper_10s.wav` · 콤보 전환 `combo_tick.wav` · 전체 종료 `bell_end.wav`(3연타) · 드릴 전환 벨 `bell_transition.wav`

### 3) 코치·콤보 (`CoachScreen`)
- 원투레이너 코치 4인 선택 카드(실제 일러스트 + 스타일/특징) — 선택 시 전역 저장(`AsyncStorage`)
- 레벨 탭 `입문` / `중급` / `고급` / `내 콤보`
- 펀치 번호 배지(`1 쨉`, `2 투`, `3 훅`, `4 어퍼`, `SL 슬립`, `WV 위빙`)가 포함된 **한국어 복싱 콤보 사전 36종**(레벨별 12종) + 코치 추천 표시
- **`+ 내 콤보 추가` / 삭제** — 난이도·펀치 순서(2~8개)·이름·한 줄 팁을 입력해 저장. 내 콤보는 해당 레벨 풀과 타이머 콜아웃에 즉시 반영

### 4) 기록 (`HistoryScreen`)
- 상단 **클라우드 로그인 · 동기화 카드** (`AccountSyncCard`) — 미설정이면 "클라우드 연결 전 · 로컬 저장 모드", 설정 시 Google · 카카오(+네이버) 로그인, 로그인 후에는 등급 Chip · 닉네임 편집 · 동기화 · 로그아웃 + **이용 등급 안내**(무료 이용 / 제휴 체육관 회원 / 평생 소장 · `영수증 인증` · `₩4,900 · 1회 결제 평생 소장` 진입)
- 상단 **2×2 요약 지표**: 누적 라운드 / 총 운동 시간 / 추정 소모 칼로리 / 최장 스트릭
- **최근 7일 바 차트**(`react-native-svg`) — `라운드` ↔ `시간` 토글
- 최근 세션 히스토리(날짜, 루틴명, 완주/중단, 라운드, 시간, 칼로리, 코치 아바타, 펀치 수)
- 깔끔한 빈 상태 화면 + `기록 초기화`(확인 다이얼로그)

---

## 3. 오프라인 사운드 5종 (직접 합성)

Python 표준 라이브러리(`wave`, `math`, `struct`)만으로 48kHz · 16bit · mono WAV를 생성해 `assets/sounds/`에 번들합니다.

| 파일 | 길이 | 내용 |
|---|---|---|
| `bell_start.wav` | 2.60s | 클래식 복싱 벨 1타 + 긴 울림 (비조화 배음 + 스트라이크 트랜지언트) |
| `bell_end.wav` | 3.55s | 복싱 벨 3연타 — 딩! 딩! 딩! |
| `clapper_10s.wav` | 0.66s | 라운드 종료 10초 전 딱딱이 3타 |
| `combo_tick.wav` | 0.19s | 콤보 전환 시 가볍고 찰진 팝/우드 틱 |
| `bell_transition.wav` | 0.85s | 피니시 버스트 BURST↔RECOVER 전환 벨 (짧은 복싱 벨 1타) |

```bash
npm run sounds        # python3 scripts/generate_sounds.py — 5종 재생성
npm run sounds:check  # python3 scripts/validate_sounds.py — 형식/길이/피크 검증
```

---

## 3-1. 실제 코치 음성 — 4인 코치별 보이스 팩 200종 + 암기 드릴 단어 큐 12종 (사전 녹음 MP3)

`expo-speech` 기계음 대신 실제 코치처럼 말하는 한국어 음성을 앱에 내장합니다. **4인 코치마다 보이스 팩이 다릅니다** — 권도건 관장님은 기존 `Charon` 37종을 그대로 쓰고, 남유찬(`Sadachbia`) · 차태오(`ko-kr-storyteller-1`) · 류재하(`ko-kr-podcaster-9`)는 각 코치의 콤보 36 + 10초 콜아웃 + 드릴 큐 13종을 새로 합성했습니다. (2026-12-29 남유찬 코치님 보이스를 `ko-kr-assistant-5` → `Sadachbia` 로 교체 — `packs/sangmyung/` 53파일 재합성) 여기에 PR #14 암기 드릴이 쓰는 **단어 큐 3종(투! · 훅! · 위빙!) × 4인 = 12파일**을 같은 4인 톤으로 추가했습니다(기존 200파일은 경로·내용 그대로, 별도 `memory:` 네임스페이스). 2026-12-29 체육관 표기에 맞춰 `스트레이트` → `투` 로 통일(`memory:straight` 4파일을 각 코치 보이스로 `투!` 재합성). 자세한 표·경로·용량은 [`docs/voice-packs.md`](docs/voice-packs.md) 참조.
- `src/audio/voiceAssets.ts` : `voicePackByCoach[coachId]` · `resolveCoachCueAudio(coachId, cueKey)` (없는 코치 팩은 기본 `Charon`으로 안전 폴백)
- `src/audio/voiceDurations.ts` : 코치별 실측 길이 — 콤보 템포·드릴 타임라인이 선택 코치의 음성 길이에 맞춰진다

- `assets/voices/combos/<combo.id>.mp3` — 기본 콤보 36종, 문구는 `comboSpeechText(combo)` 그대로 (`원투!`, `원투훅!`, `원투 위빙 훅!` …)
- `assets/voices/clapper_10s.mp3` — `"10초 남았어요! 마무리!"`
- 형식: MP3 · 24kHz · mono · 64kbps, 앞뒤 무음 트리밍, **총 37개 · 309,020B(약 301.8KB)**
- 대표 길이: `b-1-2` 원투 0.47s · `b-1-2-3` 원투훅 0.55s · `i-1-2-3-2` 원투훅투 0.84s · `a-1-2-3-4-3-2`(6연타) 1.28s · 최장 `a-1-2-3-2-slip-weave-4-3` 1.91s · `clapper_10s` 1.26s (실측값은 `src/audio/voiceDurations.ts`)
- 재생: `src/audio/voicePlayer.ts` — `expo-audio`로 지연 생성·LRU 6개 캐시, 새 콤보가 오면 직전 재생을 멈추고 즉시 재생. 내 콤보(매핑 없는 id)나 재생 실패 시에만 `expo-speech`(`speakKo`)로 폴백
- 생성 방식: `speech` CLI(`--voice Charon`)로 10개 단위 4개 배치(10+10+10+7)를 `<long pause><long pause>` 구분으로 뽑고, `ffmpeg silencedetect`로 자동 슬라이싱 → 앞뒤 무음 트리밍 → 64kbps MP3
- **콤보 템포(난이도별 자동 조절)**: `src/core/comboCallout.ts` — `음성 길이 + 난이도별 동작 시간 + 콤보 간 휴식`(최소 시간 보장)을 동적으로 계산. 음성 재생 속도는 건드리지 않고 동작·휴식 간격만 난이도에 맞춘다

  | 난이도 | 라벨 | 펀치 | 방어(슬립·위빙) | 기본 휴식 | 최소 시간 | 첫 콜아웃 |
  |---|---|---|---|---|---|---|
  | 입문 `beginner` | 여유 템포 | 550ms | 720ms | 2.0초 | 3.2초 | 2.2초 |
  | 중급 `intermediate` | 보통 템포 | 390ms | 520ms | 1.2초 | 2.2초 | 1.5초 |
  | 고급 `advanced` | 빠른 템포 | 300ms | 420ms | 0.7초 | 1.8초 | 1.2초 |

  예) `원투!`(0.470s) → 입문 **3.57초** · 중급 **2.45초** · 고급 **1.80초**(최소 시간 클램프) / `원투훅!`(0.551s) → 입문 **4.20초** · 중급 **2.92초** · 고급 **2.15초** / 6연타 `원투훅어퍼훅투!`(1.277s) → 입문 **6.58초** · 중급 **4.82초** · 고급 **3.78초**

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
- `expo-audio` — WAV 효과음 + 코치별 사전 녹음 음성 MP3 200종(지연 생성 + `seekTo(0)` 재사용, LRU 6개 캐시)
- `expo-speech` — 내 콤보·재생 실패 시 한국어 TTS 폴백
- `expo-sensors` — 가속도계 펀치 카운터
- `expo-haptics` — 진동 피드백
- `expo-keep-awake` — 훈련 중 화면 꺼짐 방지
- `@react-native-async-storage/async-storage` — 로컬 저장
- `expo-web-browser` · `expo-crypto` — (선택) Cognito Hosted UI 소셜 로그인(Authorization Code + PKCE)
- `expo-splash-screen` — 스플래시 (`#0E0F12` 다크)
- 개발: `vitest` (단위 테스트 223개), `typescript`, `babel-preset-expo`

### Android 권한
- `android.permission.VIBRATE` 만 선언합니다. 카메라 권한/3D 관련 네이티브 모듈이 없습니다.

---

## 5. 프로젝트 구조

```
App.tsx                      # 하단 탭 4개 + 전역 데이터 훅 + 사운드 초기화 + ErrorBoundary
index.ts                     # Expo 진입점
app.json                     # 표시 이름 "원투레이너", splash/adaptive icon #0E0F12
assets/
  coaches/                   # 코치 4인 512×512 PNG (coach_dogeon/taeo/yuchan/jaeha)
  sounds/                    # bell_start · bell_end · clapper_10s · combo_tick (48kHz WAV)
  voices/                    # 코치별 보이스 팩 200종 (combos/*.mp3 · drills/*.mp3 · clapper_10s.mp3 · packs/<coach>/…) + 암기 드릴 단어 큐 12종 (memory/*.mp3 · packs/<coach>/memory/*.mp3, 24kHz mono 64kbps)
  icon.png · adaptive-icon.png · splash.png   # 다크 스튜디오 톤으로 갱신
scripts/
  generate_sounds.py         # 사운드 5종 합성 (표준 라이브러리)
  validate_sounds.py         # WAV 형식/길이/피크 검증
  generate_icons.py          # 아이콘·스플래시 생성 (Pillow, 개발용)
src/
  theme.ts                   # 다크 스튜디오 컬러/간격/라운드 토큰
  core/                      # ★ 순수 TypeScript 로직 (RN 의존 없음 — Vitest 대상)
    types.ts                 # Level · CoachId · PunchTokenId · Combo · TimerConfig · Session
    coaches.ts               # 코치 4인 데이터/한마디
    combos.ts                # 펀치 토큰 · 콤보 사전 36종 · 내 콤보 검증/생성
    comboPicker.ts           # 코치·레벨별 콤보 선택기 (coachBias, 직전 콤보 회피, 시드 RNG)
    comboCallout.ts          # 난이도별 콤보 콜아웃 스케줄러 (음성 길이+동작+휴식, LEVEL_TEMPO_PROFILE)
    drillIds.ts              # 드릴 id 8종 판별 (가이드 4 + 암기 4)
    drills.ts                # 가이드 드릴 4종 타임라인 엔진 (실시간 콜아웃)
    memoryDrills.ts          # 암기 드릴 4종 시퀀스·1R 가이드/2R·3R 신호만 타임라인·스냅샷·미리 듣기 순서표 + 오늘의 암기 드릴 날짜 시드 생성기
    freeShadow.ts            # 자율 쉐도우 모드 헬퍼 (코치 개입 차단·콜아웃 게이트·루틴명 규칙)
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
    voiceDurations.ts · voiceAssets.ts · voicePlayer.ts   # 실측 길이 메타 · MP3 매핑 · expo-audio 재생/TTS 폴백
  storage/appStorage.ts      # AsyncStorage 입출력 래퍼
  hooks/useAppData.ts        # 전역 데이터 로드/저장/액션
  auth/                      # (선택) 클라우드 로그인 — config · oauth(PKCE) · authClient · tokenStorage
  sync/                      # (선택) 클라우드 동기화 — syncEngine(LWW) · syncApi · syncStorage · useCloudSync
  ui/
    BottomTabBar.tsx · HomeScreen.tsx · TimerScreen.tsx · TimerConfigModal.tsx
    DrillCards.tsx · MemoryDrillCards.tsx · MemoryDrillUI.tsx
    CoachScreen.tsx · HistoryScreen.tsx · AccountSyncCard.tsx · ErrorBoundary.tsx · components.tsx
aws/                         # (선택) AWS SAM 백엔드 — Cognito(Google·카카오) + 네이버 로그인 어댑터 + DynamoDB 동기화
  template.yaml · src/(handler · auth · sync · db · http).mjs · test/*.test.mjs · samconfig.toml.example
docs/aws-auth-setup.md       # Google·카카오 콘솔 → sam deploy → 앱 .env/EAS 빌드 가이드
.env.example                 # EXPO_PUBLIC_* 클라우드 환경변수 예시
tests/                       # Vitest 20파일 345테스트
  timerMachine · streak · combos · comboPicker · comboCallout · freeShadow · voicePlayer
  drills · memoryDrills · punchDetector · storage · metrics · assets · authConfig · authOauth · authNaver · syncEngine · syncApi · ga4 · tts
```

---

## 6. 실행 · 검증

```bash
npm install
npx expo start            # 개발 서버 (Expo Go / development build)

npm run type-check        # npx tsc --noEmit — 0 errors
npm test                  # vitest run — 11 files / 175 tests passed
npm run bundle            # npx expo export --platform android --output-dir dist
npm run sounds:check      # WAV 5종 48kHz/16bit/mono 검증
```

최근 검증 결과 (2026-12-31 · 스토어 결제 pro_lifetime PR):
- `npx tsc --noEmit`: **0 errors**
- `npm test` (vitest): **25 files / 435 tests passed**
- `cd aws && npm run check && npm test`: **138 tests passed** (node:test)
- `npx expo export --platform android`: **성공** — Android Hermes 번들 + 4인 코치 음성 MP3 200종 · WAV 5종 포함 에셋 생성 확인
- `npm run sounds:check`: **PASS** (5종 48kHz · 16bit · mono)
- `cfn-lint aws/template.yaml`: **0 errors** · `python3 scripts/check_cfn_cycles.py`: **0 circular dependencies**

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
- **이번 PR에서 사전 녹음 코치 음성 37종(`assets/voices/`)이 `Charon` 톤으로 전량 교체됐으므로 APK 재빌드가 필요합니다.** (기존 설치본에는 `ko-kr-podcaster-9` 음성이 들어 있습니다)
- v1의 `expo-gl` R8 크래시는 `expo-gl` 의존성 자체를 제거했으므로 더 이상 발생하지 않으며, 별도 ProGuard 규칙도 필요 없습니다.
- `app.json` 에서 카메라 권한과 `expo-camera` 플러그인을 제거했으니, 이전 설치본에 남아 있던 권한은 새 APK 설치 시 정리됩니다.

---

## 8. v1 → v2 변경 요약

| 항목 | v1 (복싱 VR 3D) | v2 (원투레이너) |
|---|---|---|
| 핵심 | `expo-gl` + `three` 3D 링, 미트/스파링/바둑식 복기 | 다크 스튜디오 라운드 타이머 + 코치 콤보 콜아웃 + 기록 |
| 화면 | 홈 / 미트 / 스파링 / 복기 / 설정 | 홈 / 타이머 / 코치·콤보 / 기록 (하단 탭) |
| 사운드 | 합성 타격음 9종 + 보이스 풀 | 오프라인 WAV 4종 (벨·딱딱이·틱) + 실제 코치 음성 MP3 37종 + 내 콤보 TTS 폴백 |
| 펀치 인식 | 카메라 WebView + 자이로 머리 회피 | 가속도계 스파이크 감지(선택형, 기본 OFF) |
| 저장 데이터 | 복기 기보 · v1 설정 | 선택 코치 · 토글 · 내 콤보 · 세션 기록 (v2 스키마) |
| 3D 의존성 | `expo-gl`, `three`, `expo-camera`, `expo-webview` | **없음** |
| 테스트 | 107 | **223** |

---

## 9. 클라우드 동기화 (선택) — AWS Cognito(Google · 카카오) + 네이버 로그인 + DynamoDB

로그인하지 않아도 앱은 기존과 **100% 동일한 로컬 저장 모드**로 동작합니다. `.env` 에 `EXPO_PUBLIC_*` 네 값을 넣고 배포한 경우에만 기록 탭 상단 카드에 **Google로 시작 / 카카오로 시작** 버튼이 나타납니다. `.env` 에 `EXPO_PUBLIC_ENABLE_NAVER=true` 를 더하면 같은 줄에 **네이버로 시작**(브랜드 컬러 `#03C75A`) 버튼이 추가됩니다.

- 스택: `aws/template.yaml` — 모두모아와 동일한 **AWS SAM `nodejs22.x` arm64 + HTTP API + DynamoDB On-Demand(단일 테이블 `pk`/`sk` + `gsi1`) + Cognito User Pool**
- 로그인(Google·카카오): Cognito Hosted UI **Authorization Code + PKCE** (`okboxing://auth/callback`, 스코프 `openid profile`, `sub` 기반 식별 — 이메일 필수 아님)
- 로그인(네이버): 네이버는 OIDC discovery/JWKS 가 없어 **Lambda OAuth 2.0 어댑터**(`/auth/naver/start` → `/callback` → `/exchange` → `/refresh` → `/logout`)로 처리. Client Secret·`NaverJwtSecret` 은 Lambda 서버에만 있고, 앱 딥링크에는 일회용 code 만 실립니다. 사용자 식별은 `sub = naver:<response.id>` → `pk = USER#naver:<id>`. 콜백 URL 은 템플릿 env 가 아니라 `/auth/naver/start` 가 요청의 `requestContext.domainName`(+ 비-default stage)에서 유도합니다 (`BoxingFunction` 이 `BoxingApi` 를 참조하면 CloudFormation 순환 의존성 — `python3 scripts/check_cfn_cycles.py` 로 검사)
- API: `GET /health` · `GET/PUT /me` · `GET/POST /sync` — 데이터는 토큰 `sub` 기준 `pk = USER#<sub>` 로만 격리. 보호 경로는 Lambda authorizer 가 **Cognito JWT(RS256)** 와 **네이버 HS256 토큰**을 모두 검증
- 병합: `updatedAt` LWW, 동시각은 톰스톤(`deletedAt`) 우선 소프트 삭제(90일 TTL), `since` 증분 조회
- 프로필 확장 슬롯(읽기 전용): `entitlement`(`free | gym_member | lifetime_pro`) · `gymCode` — 클라이언트가 올려도 서버가 무시
- **엔타이틀먼트(맛보기 → 로그인 유도 → 제휴 체육관 회원 영수증 무료 해금 / ₩4,900 평생 소장)** — 무료/유료 경계는 단일 정책 파일 `src/core/entitlement.ts`
  - `.env` 미설정(로컬 저장 모드)이면 모든 기능 open — 기존과 100% 동일. 클라우드 설정 시 비로그인 체험은 **기본 체험 루틴 1라운드(`shadow-beginner` · 1R 제한) + 기본 드릴 1종(`jab_step`)** 뿐이고, 나머지는 라운드 완료 요약 배너·잠긴 카드에서 소셜 로그인(`Google · 카카오 · 네이버`)을 유도합니다
  - 로그인(free) 사용자는 암기 드릴 4종이 **Pro** 잠금 — 모달에서 `₩4,900 · 1회 결제 평생 소장` 안내 + **제휴 체육관 회원은 결제 영수증 인증으로 무료 해금** (화면 문구는 `제휴 체육관 결제 영수증 인증` 등 중립 표현)
  - `GET /entitlement/status` → `{ tier: free | member_receipt | pro_lifetime, source, verifiedAt, priceKrw: 4900 }` · `POST /entitlement/receipt-verify` → 영수증 이미지에서 **가맹점명 · 결제일시 · 승인금액**을 OCR 검증(`RECEIPT_OCR_PROVIDER` 어댑터: `textract`(템플릿 기본 — Amazon Textract **DetectDocumentText**, 한국어 공식 지원) / `http` / `''` → `PROVIDER_NOT_CONFIGURED` · 자동 승인 없음)
  - 백엔드 가맹점 판별(`aws/src/entitlement.mjs`, 리브랜딩 PR #21 에서 **동작·키워드 그대로 유지**)은 OR 조건 — 상호 키워드(`OK복싱`, `오케이복싱`, `OKBOXING`, `OK BOXING`, 열전사 오인식 `오케이복심`) · 전화번호(`02-816-1230`, 하이픈/공백 무시) · 가맹점 번호(`99884271`) · 도로명 주소(`양녕로 257`). `서울`/`동작구` 같은 지역명만으로는 통과하지 않고, 목록은 배포 파라미터로 조절합니다
  - 이미지 원본은 S3 · DynamoDB · 로그 어디에도 저장하지 않고 메모리에서 즉시 폐기(0-필). 저장하는 것은 `SHA-256(normalizedMerchant|approvedAt|amount)` 해시뿐이며 `RECEIPT_HASH#<hash>` 조건부 쓰기(`attribute_not_exists`)로 동일 영수증 중복 인증을 차단합니다
  - `"리뷰"`는 조건이 아닙니다 — **리뷰 작성 조건 없음 · 제휴 체육관 회원 자격 확인용** 문구만 표시
  - 스토어 결제(Google Play · App Store · 상품 ID `pro_lifetime` · ₩4,900 비소모성 평생 이용권): `EXPO_PUBLIC_ENABLE_STORE_BILLING` 기본 `false`(꺼져 있으면 "스토어 결제 준비 중" 안내만 · 승인 없음). 켜면 `react-native-iap` 로 1회 결제(Android `google.skus` · iOS `apple.sku`) → `POST /entitlement/purchase-verify` 서버 검증 성공 후에만 `finishTransaction` + `pro_lifetime` 부여, Pro 모달에 **구매 복원** 버튼
    - Android: `aws/src/playBilling.mjs` — Google Play Android Developer API(서비스 계정 RS256 JWT) 로 구매 토큰 검증 · `app.json` 에 `com.android.vending.BILLING` 권한 명시
    - iOS: `aws/src/appleBilling.mjs` — App Store Server API(ES256 JWT)로 `transactionId` 조회 → `signedTransactionInfo` JWS(ES256 서명 + x5c 체인 → Apple Root CA - G3) 검증 · `bundleId`·`productId`·`revocationDate` 확인 · 미설정이면 503 `BILLING_NOT_CONFIGURED`
    - 중복 결제 방지: 진행 중에는 버튼 비활성화·어댑터 단일 실행(`PURCHASE_IN_FLIGHT`) · 이미 `pro_lifetime` 이면 결제창 안 열림 · 결제 전 `getAvailablePurchases` 사전 확인으로 이미 소유 시 복원 검증 전환 · `already-owned` 자동 복원 · 재사용 차단(Android `PLAY_TOKEN#<sha256>` · iOS `APPLE_TXN#<sha256(originalTransactionId)>`, 다른 계정 409)
    - Android 출시용 AAB: `eas.json` production 프로필(`android.buildType: app-bundle`) → `npm run build:android:aab` (`npx eas-cli build --platform android --profile production`) 또는 `expo prebuild` 후 `./gradlew bundleRelease`
  - 상세: [`docs/entitlement-receipt.md`](docs/entitlement-receipt.md) · 스토어 결제 설정: [`docs/play-billing-setup.md`](docs/play-billing-setup.md)
- 설정 가이드: [`docs/aws-auth-setup.md`](docs/aws-auth-setup.md) · [`docs/entitlement-receipt.md`](docs/entitlement-receipt.md) · [`docs/play-billing-setup.md`](docs/play-billing-setup.md)
- 백엔드 테스트: `cd aws && npm install && node --test test/*.test.mjs`

