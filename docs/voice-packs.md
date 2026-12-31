# 4인 코치 보이스 팩 & 복싱 드릴 4종

## 1. 코치별 보이스 배정

기존 `Charon` 37종(콤보 36 + 10초 콜아웃)은 **권도건 관장님(gwanjang)** 보이스 팩으로 그대로 두고,
나머지 3인 코치는 서로 다른 보이스(한국어 `ko-kr-*` 2종 + 다국어 `Sadachbia` 1종)로 콤보 36 + 10초 콜아웃 + 드릴 큐 13종을 추가 생성했다.
(2026-12-29 남유찬 코치님 보이스를 `ko-kr-assistant-5` → `Sadachbia` 로 교체 — `packs/sangmyung/` 53파일만 재합성)

| 코치 | 보이스 (`speech --voice`) | 톤 | 콤보 36 | 10초 콜아웃 | 드릴 큐 13 | 파일 수 | 용량 |
|---|---|---|---:|---:|---:|---:|---:|
| 권도건 관장님 `gwanjang` | `Charon` (기존 37종 유지) | 낮고 묵직·시크 | 36 | 1 | 13 | 50 | 384,472B (375.5KB) |
| 남유찬 코치님 `sangmyung` | `Sadachbia` | 생기발랄·또렷 | 36 | 1 | 13 | 50 | 551,320B (538.4KB) |
| 차태오 코치님 `wonhyung` | `ko-kr-storyteller-1` | 중후하고 여유 | 36 | 1 | 13 | 50 | 371,416B (362.7KB) |
| 류재하 코치님 `jinwoo` | `ko-kr-podcaster-9` | 친근하고 경쾌 | 36 | 1 | 13 | 50 | 378,712B (369.8KB) |
| **합계** | | | **144** | **4** | **52** | **200** | **1,685,920B (1.61MB)** |

- 신규 추가분(PR #13): **163개 · 1,186,244B (1.13MB)** (권도건 관장님 드릴 큐 13 + 나머지 3인 팩 50×3 = 150)
- 기존 `Charon` 37종(309,020B)은 파일·경로를 그대로 유지했다.
- 포맷: 전부 **MP3 · 24kHz · mono · 64kbps**, 앞뒤 무음 트리밍 (기존 37종과 동일 스펙)
- 2026-12-29 남유찬 코치님 `Sadachbia` 교체분: `packs/sangmyung/` **53파일 · 567,388B (554.1KB)** (콤보 36 포함 50종 551,320B + memory 3종 16,068B). 다른 코치 3명 150파일은 변경 없음.

### 파일 경로

```
assets/voices/
  combos/<comboId>.mp3              # 권도건 관장님(Charon) 기존 콤보 36종 (경로 유지)
  clapper_10s.mp3                   # 권도건 관장님(Charon) 기존 10초 콜아웃
  drills/<cue>.mp3                  # 권도건 관장님(Charon) 드릴 큐 13종 (신규)
  packs/<coachId>/
    combos/<comboId>.mp3            # 남유찬·차태오·류재하 콤보 36종
    clapper_10s.mp3                 # 10초 콜아웃
    drills/<cue>.mp3                # 드릴 큐 13종
```

### 드릴 큐 13종 (`DrillCueKey`)

| key | 문구 |
|---|---|
| `jab` | 잽! |
| `step_forward` | 앞으로 스텝! |
| `step_back` | 뒤로 스텝! |
| `guard_up` | 가드 올려! |
| `slip` | 슬립! |
| `duck` | 덕킹! |
| `roll` | 롤링! |
| `body_hook` | 바디 훅! |
| `hook_cross` | 훅 크로스! |
| `burst` | 버스트! 전력 연타! |
| `recover` | 가드 회복! |
| `next_stage` | 다음 단계! |
| `ladder_four` | 원투훅 바디! |

## 2. 코드 구조

- `src/audio/voiceDurations.ts` — 코치별 실측 길이(ms) · 보이스 이름/라벨 · 조회 함수
  - `getComboVoiceDurationMs(comboId, coachId?)` · `getClapperVoiceDurationMs(coachId?)` · `getDrillCueDurationMs(coachId, cueKey)`
  - `coachId` 를 생략하면 기본(권도건 관장님 · Charon) 값 — 기존 호출부·테스트와 호환
- `src/audio/voiceManifest.ts` — 코치별 키 → 레포 기준 상대 경로 (순수 데이터, 테스트에서 파일 존재·용량 검증)
- `src/audio/voiceAssets.ts` — Metro 정적 `require` 매핑 · `voicePackByCoach[coachId]` · `resolveCoachCueAudio(coachId, cueKey)`
  - cueKey: `'combo:<id>'` · `'clapper_10s'` · `'drill:<key>'` (접두사 없는 맨몸 키도 허용)
  - 해당 코치 팩에 큐가 없거나 `coachId` 가 잘못되면 기본(권도건 관장님 · Charon) 팩으로 안전하게 폴백(`fallback: true`)
- `src/audio/voiceCueResolver.ts` — 팩 조회·폴백 순수 로직 (에셋 require 없이 테스트 가능)
- `src/audio/voicePlayer.ts` — `announceComboCallout(combo, coachId)` · `announceClapperCallout(coachId)` · `announceDrillCue(cueKey, coachId)`
- `src/core/comboCallout.ts` — `estimateComboWindowMs` / `ComboCalloutController` 가 `coachId` 별 실측 음성 길이로 템포 계산
- `src/core/drills.ts` — 드릴 4종 타임라인 엔진 (`DrillEngine`, `buildDrillRoundTimeline`, `getDrillSnapshot`)

## 3. 생성·측정 방식

- 음성 합성: `speech` CLI (Google TTS 계열, `--voice <보이스명>`). `Charon` 은 기존 37종과 동일하게 `--voice Charon` 으로 드릴 큐만 추가 합성.
- 배치 합성(10개 단위, `<long pause><long pause>` 구분) 후 `ffmpeg silencedetect` 로 항목 경계를 분리하고, 항목 길이 검증(문자 수 대비 비정상 길이면 그 배치를 자동 재합성)을 거쳐 앞뒤 무음만 트리밍 → `-ac 1 -ar 24000 -c:a libmp3lame -b:a 64k`.
- 2026-12-29 남유찬 코치님 `Sadachbia` 교체분은 항목별 개별 합성 → `silencedetect`(-42dB, 0.03s) 로 앞뒤 무음 20ms 여백만 남기고 트림 → 볼륨 균일화(스피치 구간 평균 RMS ≈ −16.5 dBFS, 다른 3인 코치 팩 −16.4~−17.3 LUFS 대역과 맞춤, true peak ≤ −1.5 dBFS 보장) → 같은 MP3 스펙으로 인코딩.
- 각 파일 길이는 `ffprobe` 로 실측해 `src/audio/voiceDurations.ts` 에 기록.
- `scripts/generate_sounds.py` · `scripts/validate_sounds.py` 는 피니시 버스트 전환용 `bell_transition.wav`(0.85s)를 포함하도록 5종으로 확장.

## 4. 복싱 드릴 4종 요약

| id | 이름 | 난이도 | 추천 코치 | 기본 구성 | 내용 |
|---|---|---|---|---|---|
| `jab_step` | 잽·스텝 기본기 | 입문 | 남유찬 코치님 | 3R × 2분 · 45초 휴식 | 1R 잽 집중(잽·잽·가드) → 2R 잽+전진/후진 스텝 → 3R 원투(`b-1-2`)+가드 복귀 |
| `defense_counter` | 디펜스·카운터 | 중급 | 차태오 코치님 | 3R × 2분 · 60초 휴식 | 슬립/덕킹/롤링 → 짧은 회피 대기 → 즉시 카운터 (1R 원투·바디 훅·훅 크로스, 2R/3R 콤보 확장) |
| `combo_ladder` | 콤보 사다리 | 중급 | 권도건 관장님 | 7단계 × 30초 · 3분 30초 | 1→2→3→4→3→2→1타 피라미드, `b-1-2`·`b-1-2-3`·`ladder_four`·`jab` 음성 재사용, 단계 전환 `다음 단계!` |
| `finish_burst` | 피니시 버스트 | 고급 | 류재하 코치님 | 20초×6 버스트 · 3분 | 20초 전력 연타(BURST) / 10초 가드 회복(RECOVER) × 6세트, 전환 벨·3·2·1 카운트다운·진행바·햅틱 |

## 5. 암기 드릴 모드 (PR #14) — 단어 큐 3종 × 4인 = 12파일

기존 4종(실시간 콜아웃 `가이드 드릴`)과 보이스 팩 200파일은 **그대로 두고**, 암기 드릴의 시퀀스 호출에 필요한 단어 3개만 같은 4인 코치 톤으로 추가 합성했다.

| key (`memory:<key>`) | 문구 | 권도건 관장님 `Charon` | 남유찬 `Sadachbia` | 차태오 `ko-kr-storyteller-1` | 류재하 `ko-kr-podcaster-9` |
|---|---|---:|---:|---:|---:|
| `straight` | 투! | 250ms · 2,732B | 279ms · 2,924B | 267ms · 2,924B | 332ms · 3,308B |
| `hook` | 훅! | 190ms · 2,156B | 460ms · 4,460B | 240ms · 2,540B | 270ms · 2,924B |
| `weave` | 위빙! | 590ms · 5,420B | 390ms · 3,884B | 400ms · 3,884B | 490ms · 4,652B |

- 경로: 권도건 관장님 `assets/voices/memory/<key>.mp3` · 나머지 `assets/voices/packs/<coach>/memory/<key>.mp3`
- 포맷: MP3 · 24kHz · mono · 64kbps, 앞뒤 무음 트리밍 (기존 드릴 큐와 동일) · **합계 12파일 · 41,808B (약 40.8KB)**
- 2026-12-29 표기 통일: `스트레이트` → `투` — `memory:straight` 4파일을 각 코치 보이스로 **`"투!"`** 재합성(앞뒤 무음 20ms 여백 트림 → 각 코치 팩 볼륨 기준(권도건 관장님 −17.1 · 남유찬 −16.9 · 차태오 −16.4 · 류재하 −16.3 dB mean)으로 균일화, true peak ≤ −1.5 dBFS). 다른 208파일은 변경 없음.
- 메타: `voiceDurations.ts` 의 `MEMORY_CUE_DURATION_MS` · `getMemoryCueDurationMs(coachId, key)` / `voiceManifest.ts` 의 `memoryCues` / `voiceAssets.ts` 의 `VOICE_PACKS[coach].memoryCues`
- 큐 해석: `voiceCueResolver.ts` 의 `parseVoiceCueKey('memory:straight')` → `{ kind: 'memory', id: 'straight' }` (기존 코치 팩에 없으면 기본 권도건 관장님 팩으로 폴백)
- 재생: `announceMemoryCue(key, coachId)` · `announceMemoryStep(step, coachId)` (`voicePlayer.ts`)
- **나머지 동작 음성은 기존 팩을 그대로 재사용**: 잽(`drill:jab`) · 슬립(`drill:slip`) · 덕킹(`drill:duck`) · 롤링(`drill:roll`) · 바디 훅(`drill:body_hook`) · 가드(`drill:guard_up`) · 스텝백(`drill:step_back`) · 원투(`combo:b-1-2`) — 새로 생성한 음성은 위 3종뿐이다.

### 암기 드릴 4종 요약 (`src/core/memoryDrills.ts`)

| id | 이름 | 난이도 | 추천 코치 | 외울 시퀀스 | 기본 구성 |
|---|---|---|---|---|---|
| `memory_basic` | 기본 원투·회피 암기 | 입문 | 남유찬 코치님 | 잽 → 투 → 슬립 → 투 → 훅 → 가드 (6수) | 3R × 2분 · 45초 휴식 |
| `memory_counter` | 카운터 체인 암기 | 중급 | 차태오 코치님 | 슬립 → 투 → 훅 → 롤링 → 바디 훅 → 투 (6수) | 3R × 2분 · 60초 휴식 |
| `memory_combo7` | 풀 콤보 7수 암기 | 중급 | 권도건 관장님 | 잽 → 잽 → 투 → 훅 → 덕킹 → 투 → 훅 (7수) | 3R × 2분 · 60초 휴식 |
| `memory_finish8` | 시합용 8수 피니시 | 고급 | 류재하 코치님 | 원투 → 바디 훅 → 훅 → 위빙 → 투 → 훅 → 스텝백 → 가드 (8수) | 3R × 2분 · 60초 휴식 |

- **1R 익히기 (가이드 ON)**: 시퀀스 칩 + 코치가 천천히 동작을 하나씩 호출 (음성 길이 + 동작 시간 + 1R 가이드 간격, 기본 = 난이도 휴식)
- **2R 암기 테스트 (신호만!)**: 동작 자막·음성 OFF. 라운드 시작 후 3초 떠올리기(`MEMORY_SIGNAL_LEAD_MS`) 뒤 첫 전환 벨, 이후 기본 6초 간격 비프(`combo_tick`)만 — 화면에는 `외운 시퀀스 실행!` + `신호 N/M` + 진행바 + `[힌트 보기]`(3초 잠깐 표시)만
- **3R 실전 속도 (신호만 + 빠른 템포)**: 기본 4초 간격으로 더 타이트하게
- 대기 화면에서 라운드별 `가이드 ↔ 신호만` 전환 · 신호 간격 3~10초 조절 가능 (`TimerConfig.memoryRoundKinds` · `memorySignalSec` · `memorySpeedSignalSec`)
- 완료 세션은 기존 `drillId`/`drillName` 옵셔널 필드로 기록·동기화 (`aws/src/sync.mjs` `DRILL_IDS` 에 `memory_*` 4종 추가, 기존 스키마 호환)

---

## 영어 보이스 팩 (`assets/voices_en/`, 2026-12-31)

한국어 UI·보이스 팩은 그대로 두고, 기기 언어가 한국어(`ko*`)가 아닐 때를 위한 **영어 UI + 4인 코치 영어 보이스 팩 208파일**을 추가했다.

- **레이아웃은 `assets/voices/` 와 1:1 미러링** — 기본 코치 `gwanjang`(Coach Doyeon Kwon)은 `assets/voices_en/{combos,drills,memory}/`, 나머지 3인은 `assets/voices_en/packs/<coach>/...`
- **10초 클래퍼(`clapper_10s.mp3`)는 언어 공용** — 한국어 팩 파일을 그대로 재사용(재생성 안 함)
- 4코치 × (콤보 36 + 드릴 13 + 암기 3) = **208파일 · 2,593,088B (약 2.47MB)** · MP3 24kHz mono 64kbps
- 전처리: 앞뒤 무음 20ms 여백 트림(−42dB) · 평균 RMS −16.5dB 기준 게인 · 리미터(−0.60) → 실측 mean −19.5~−16.9dB, peak −7.3~−2.0dBFS (0 clips over −1.5dBFS)

| 코치 | 한국어 보이스 | 영어 보이스 | 톤 | 문구 예시 |
|---|---|---|---|---|
| `gwanjang` 권도건 관장님 | Charon | **Puck** | 밝고 에너지 넘치는 멘토 | "One more round with a smile!" |
| `sangmyung` 남유찬 코치님 | Sadachbia | **Aoede** | 신나는 하이템포 | "Ready to sprint today?" |
| `wonhyung` 차태오 코치님 | ko-kr-storyteller-1 | **Charon** | 담백·무심한 독설 | "Tired? Do it anyway." |
| `jinwoo` 류재하 코치님 | ko-kr-podcaster-9 | **Achird** | 차분한 격려 | "Great work. Just a bit more!" |

- 영어 문구: 펀치 1·2·3·4 = **Jab / Cross / Hook / Upper**, 방어 **Slip / Weave** — 콤보는 `"Jab, cross, hook!"` 처럼 쉼표로 또박또박(예: `a-1-2-3-4-3-2` → `"One-two-three-four-three-two!"`), 드릴 큐는 `"Jab!"`, `"Guard up!"`, `"Burst! All out!"` 등
- 메타: `voiceManifestEn.ts` · `voiceDurationsEn.ts` (`COACH_*_DURATION_MS_EN`) · `voiceAssetsEn.ts` (`VOICE_PACKS_EN`)
- 해석: `voiceAssets.ts` 의 `resolveCoachCueAudio(coachId, cueKey)` 가 활성 로케일을 보고 `'en'` 이면 영어 팩 → 없으면 한국어 팩으로 폴백, `'ko'` 는 기존과 100% 동일
- 길이 조회(`getComboVoiceDurationMs` · `getClapperVoiceDurationMs` · `getDrillCueDurationMs` · `getMemoryCueDurationMs`)도 로케일을 따라 영어 실측값을 돌려준다 (템포 스케줄러가 자동 반영)
- 검증: `tests/voiceEn.test.ts` (208파일 존재·헤더·용량·미러·길이 메타·해석/폴백) + `scripts/validate_sounds.py` 의 `voices_en` 체크
- 참고: 영어 클립은 한국어보다 길어(평균 ~2.5초 vs ~0.7초) 라운드당 소화 가능한 콤보 수가 적다 — 실측 길이 기반 스케줄러가 자동으로 간격을 조정한다
