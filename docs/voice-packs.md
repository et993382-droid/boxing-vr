# 4인 코치 보이스 팩 & 복싱 드릴 4종

## 1. 코치별 보이스 배정

기존 `Charon` 37종(콤보 36 + 10초 콜아웃)은 **관장님(gwanjang)** 보이스 팩으로 그대로 두고,
나머지 3인 코치는 서로 다른 한국어 보이스(`ko-kr-*`)로 콤보 36 + 10초 콜아웃 + 드릴 큐 13종을 추가 생성했다.

| 코치 | 보이스 (`speech --voice`) | 톤 | 콤보 36 | 10초 콜아웃 | 드릴 큐 13 | 파일 수 | 용량 |
|---|---|---|---:|---:|---:|---:|---:|
| 관장님 `gwanjang` | `Charon` (기존 37종 유지) | 낮고 묵직·시크 | 36 | 1 | 13 | 50 | 384,472B (375.5KB) |
| 상명코치 `sangmyung` | `ko-kr-assistant-5` | 따뜻하고 훈훈 | 36 | 1 | 13 | 50 | 360,664B (352.2KB) |
| 원형코치 `wonhyung` | `ko-kr-storyteller-1` | 중후하고 여유 | 36 | 1 | 13 | 50 | 371,416B (362.7KB) |
| 진우코치 `jinwoo` | `ko-kr-podcaster-9` | 친근하고 경쾌 | 36 | 1 | 13 | 50 | 378,712B (369.8KB) |
| **합계** | | | **144** | **4** | **52** | **200** | **1,495,264B (1.43MB)** |

- 신규 추가분: **163개 · 1,186,244B (1.13MB)** (관장님 드릴 큐 13 + 나머지 3인 팩 50×3 = 150)
- 기존 `Charon` 37종(309,020B)은 파일·경로를 그대로 유지했다.
- 포맷: 전부 **MP3 · 24kHz · mono · 64kbps**, 앞뒤 무음 트리밍 (기존 37종과 동일 스펙)

### 파일 경로

```
assets/voices/
  combos/<comboId>.mp3              # 관장님(Charon) 기존 콤보 36종 (경로 유지)
  clapper_10s.mp3                   # 관장님(Charon) 기존 10초 콜아웃
  drills/<cue>.mp3                  # 관장님(Charon) 드릴 큐 13종 (신규)
  packs/<coachId>/
    combos/<comboId>.mp3            # 상명·원형·진우 콤보 36종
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
  - `coachId` 를 생략하면 기본(관장님 · Charon) 값 — 기존 호출부·테스트와 호환
- `src/audio/voiceManifest.ts` — 코치별 키 → 레포 기준 상대 경로 (순수 데이터, 테스트에서 파일 존재·용량 검증)
- `src/audio/voiceAssets.ts` — Metro 정적 `require` 매핑 · `voicePackByCoach[coachId]` · `resolveCoachCueAudio(coachId, cueKey)`
  - cueKey: `'combo:<id>'` · `'clapper_10s'` · `'drill:<key>'` (접두사 없는 맨몸 키도 허용)
  - 해당 코치 팩에 큐가 없거나 `coachId` 가 잘못되면 기본(관장님 · Charon) 팩으로 안전하게 폴백(`fallback: true`)
- `src/audio/voiceCueResolver.ts` — 팩 조회·폴백 순수 로직 (에셋 require 없이 테스트 가능)
- `src/audio/voicePlayer.ts` — `announceComboCallout(combo, coachId)` · `announceClapperCallout(coachId)` · `announceDrillCue(cueKey, coachId)`
- `src/core/comboCallout.ts` — `estimateComboWindowMs` / `ComboCalloutController` 가 `coachId` 별 실측 음성 길이로 템포 계산
- `src/core/drills.ts` — 드릴 4종 타임라인 엔진 (`DrillEngine`, `buildDrillRoundTimeline`, `getDrillSnapshot`)

## 3. 생성·측정 방식

- 음성 합성: `speech` CLI (Google TTS 계열, `--voice <보이스명>`). `Charon` 은 기존 37종과 동일하게 `--voice Charon` 으로 드릴 큐만 추가 합성.
- 배치 합성(10개 단위, `<long pause><long pause>` 구분) 후 `ffmpeg silencedetect` 로 항목 경계를 분리하고, 항목 길이 검증(문자 수 대비 비정상 길이면 그 배치를 자동 재합성)을 거쳐 앞뒤 무음만 트리밍 → `-ac 1 -ar 24000 -c:a libmp3lame -b:a 64k`.
- 각 파일 길이는 `ffprobe` 로 실측해 `src/audio/voiceDurations.ts` 에 기록.
- `scripts/generate_sounds.py` · `scripts/validate_sounds.py` 는 피니시 버스트 전환용 `bell_transition.wav`(0.85s)를 포함하도록 5종으로 확장.

## 4. 복싱 드릴 4종 요약

| id | 이름 | 난이도 | 추천 코치 | 기본 구성 | 내용 |
|---|---|---|---|---|---|
| `jab_step` | 잽·스텝 기본기 | 입문 | 상명코치 | 3R × 2분 · 45초 휴식 | 1R 잽 집중(잽·잽·가드) → 2R 잽+전진/후진 스텝 → 3R 원투(`b-1-2`)+가드 복귀 |
| `defense_counter` | 디펜스·카운터 | 중급 | 원형코치 | 3R × 2분 · 60초 휴식 | 슬립/덕킹/롤링 → 짧은 회피 대기 → 즉시 카운터 (1R 원투·바디 훅·훅 크로스, 2R/3R 콤보 확장) |
| `combo_ladder` | 콤보 사다리 | 중급 | 관장님 | 7단계 × 30초 · 3분 30초 | 1→2→3→4→3→2→1타 피라미드, `b-1-2`·`b-1-2-3`·`ladder_four`·`jab` 음성 재사용, 단계 전환 `다음 단계!` |
| `finish_burst` | 피니시 버스트 | 고급 | 진우코치 | 20초×6 버스트 · 3분 | 20초 전력 연타(BURST) / 10초 가드 회복(RECOVER) × 6세트, 전환 벨·3·2·1 카운트다운·진행바·햅틱 |
