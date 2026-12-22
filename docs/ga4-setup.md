# GA4 Measurement Protocol 설정 가이드

OK복싱 트레이너는 **네이티브 분석 SDK 없이**(`@react-native-async-storage/async-storage` + 표준 `fetch`) GA4 Measurement Protocol 로 이벤트를 보낸다.
환경변수가 하나라도 비어 있으면 분석 모듈은 아무 요청도 보내지 않고 조용히 동작한다(no-op).

- 코드: `src/analytics/ga4.ts`
- 예시 환경변수: `.env.ga4.example`

---

## 1. GA4 속성(Property) 만들기

1. [Google Analytics](https://analytics.google.com) 접속 → **관리(Admin)** → **속성(Property) 만들기**
2. 속성 이름 예: `OK복싱 트레이너`
3. 시간대: `대한민국 (GMT+9)` · 통화: `대한민국 원(KRW)`
4. 비즈니스 정보(업종·규모)는 아무거나 선택해도 무방하다.

## 2. 데이터 스트림(앱) 추가 → 측정 ID 확인

1. **관리 → 데이터 수집 및 수정 → 데이터 스트림** → **데이터 스트림 만들기 → Android 앱**
2. 입력값
   - 앱 이름: `OK복싱 트레이너`
   - 패키지 이름: `com.eunseon.boxingvr` (`app.json` 의 `android.package` 와 동일)
3. 스트림 상세 화면 상단에 표시되는 **측정 ID(`G-XXXXXXXXXX`)** 를 복사한다.

> Measurement Protocol 은 iOS/Android 어느 스트림이든 측정 ID만 있으면 이벤트를 받는다. 앱 스트림 하나만 있으면 충분하다.

## 3. Measurement Protocol API 시크릿(Secret) 발급

1. **관리 → 데이터 수집 및 수정 → 데이터 스트림** → 위에서 만든 스트림 클릭
2. **Measurement Protocol API secrets** → **만들기(Create)**
3. 별명(예: `okboxing-trainer-app`) 입력 → **만들기**
4. 표시되는 **secret 값**을 복사한다.
   - 보안상 **생성 직후 한 번만 전체 값이 표시**된다. 놓쳤으면 삭제 후 새로 만든다.
   - 이 시크릿은 앱 번들에 내장되는 클라이언트 키다(`EXPO_PUBLIC_*` 값은 번들에 포함됨). 유출이 우려되면 GA4 콘솔에서 해당 시크릿을 삭제/재발급하고 앱을 새로 빌드하면 된다. 재발급 전에 보낸 이벤트는 그대로 남는다.

## 4. `.env` 설정

프로젝트 루트에 `.env.ga4.example` 을 복사해 **`.env.local`** 파일을 만들고 값을 채운다.
(`.env.local` 은 `.gitignore` 에 들어 있어 커밋되지 않는다. `.env` 는 추후 다른 설정과 함께 쓰기 위해 비워 둔다.)

```bash
cp .env.ga4.example .env.local
```

```dotenv
# .env.local
EXPO_PUBLIC_GA4_MEASUREMENT_ID=G-XXXXXXXXXX
EXPO_PUBLIC_GA4_API_SECRET=발급받은_시크릿_값
```

- Expo 는 `.env`, `.env.local` 등을 자동으로 읽고 `EXPO_PUBLIC_*` 변수를 **번들 시점에 정적 치환**한다.
  → **값을 바꾼 뒤에는 개발 서버 재시작(`npx expo start -c`) 또는 새 빌드가 필요하다.**
- `process.env.EXPO_PUBLIC_GA4_*` 는 반드시 직접 멤버 접근으로만 읽는다(구조분해하면 인라인 치환이 안 된다). 현재 `src/analytics/ga4.ts` 가 그렇게 되어 있다.
- **EAS 빌드**(클라우드 빌드)에서는 `.env.local` 이 올라가지 않으므로 EAS 환경변수로 등록한다.

  ```bash
  eas env:create --name EXPO_PUBLIC_GA4_MEASUREMENT_ID --value "G-XXXXXXXXXX" --environment production --visibility plaintext
  eas env:create --name EXPO_PUBLIC_GA4_API_SECRET --value "발급받은_시크릿_값" --environment production --visibility sensitive
  ```

## 5. 동작 확인 (실시간 보고서)

1. 앱을 실행하고 탭 이동(홈 → 타이머 → 코치·콤보 → 기록), 코치 선택, 라운드 시작/완료 등을 해 본다.
2. GA4 콘솔 → **보고서 → 실시간(Realtime)** 에서 아래 이벤트가 30~60초 안에 뜨는지 확인한다.
   - 실시간 보고서는 이벤트 발생 후 **최대 30분까지** 표시되고, 몇 초~수십 초 지연될 수 있다.
   - 표준 보고서(탐색 등)는 데이터가 집계되기까지 **24~48시간** 걸린다. 실시간으로 먼저 확인할 것.
3. 실시간 보고서는 이벤트 이름별 카운트를 보여 준다. 이벤트 파라미터(코치 id, 레벨 등)는 실시간에서는 보이지 않고 **탐색(Explore) 맞춤 보고서 / BigQuery 내보내기**에서 확인한다.

### curl 로 직접 확인

`.env.local` 의 값으로 같은 요청을 보내 응답이 `204` 로 오는지 본다.

```bash
curl -i -X POST "https://www.google-analytics.com/mp/collect?measurement_id=G-XXXXXXXXXX&api_secret=발급받은_시크릿_값" \
  -H "Content-Type: application/json" \
  -d '{
    "client_id": "11111111-2222-4333-8444-555555555555",
    "events": [{
      "name": "workout_start",
      "params": { "level": "beginner", "coach_id": "gwanjang", "round_sec": 180, "total_rounds": 3, "engagement_time_msec": 100, "session_id": 1766440000 }
    }]
  }'
```

### 페이로드 검증 (debug 엔드포인트)

본 모듈은 실제 수집 주소(`/mp/collect`)로만 보낸다. 보내는 JSON 이 형식에 맞는지 검증하려면 같은 본문을 디버그 주소로 보낸다.

```bash
curl -s -X POST "https://www.google-analytics.com/debug/mp/collect?measurement_id=G-XXXXXXXXXX&api_secret=발급받은_시크릿_값" \
  -H "Content-Type: application/json" \
  -d @payload.json
```

응답의 `validationMessages` 가 비어 있으면 형식은 정상이다(이 주소로 보낸 이벤트는 보고서에 집계되지 않는다).

## 6. 어떤 이벤트를 보내는가

모든 이벤트에는 `engagement_time_msec`(기본 `100`)과 `session_id`(세션 첫 이벤트 시각의 Unix 초, 마지막 이벤트 후 30분 지나면 새 세션)가 자동으로 붙는다.
`client_id` 는 AsyncStorage(`@okboxing-trainer/ga4-client-id:v1`)에 저장된 익명 UUID v4 이며, 앱을 지우기 전까지 재사용된다.

| 앱 이벤트 | 언제 | 파라미터 |
| --- | --- | --- |
| `screen_view` | 탭 전환(첫 화면 포함) — `App.tsx` | `screen_name`, `firebase_screen`, `firebase_screen_class` (`home` / `timer` / `coach` / `history`) |
| `workout_start` | 훈련 세션의 **첫 라운드**가 시작될 때 — `TimerScreen.tsx` | `level`, `coach_id`, `round_sec`, `total_rounds` |
| `workout_complete` | 훈련 완료·종료로 세션이 기록 저장될 때 — `TimerScreen.tsx` | `level`, `coach_id`, `total_rounds`, `duration_sec`, `punch_count` |
| `coach_select` | 코치 카드 선택 — `CoachScreen.tsx` | `coach_id` |
| `combo_custom_add` | 내 콤보 저장 — `CoachScreen.tsx` | `label_length` (콤보 이름 길이) |
| `login_success` | 추후 로그인 화면 연동용 헬퍼(`trackLoginSuccess(provider)`) — 현재 호출부 없음 | `provider` |

## 7. 문제 해결

- **실시간에 아무것도 안 보임**
  - `.env.local` 이 **프로젝트 루트**에 있는지, 변수 이름이 `EXPO_PUBLIC_GA4_MEASUREMENT_ID` / `EXPO_PUBLIC_GA4_API_SECRET` 인지 확인.
  - 값을 바꾼 뒤 `npx expo start -c` 로 캐시를 비우고 다시 실행(또는 새 빌드). 환경변수는 번들 시점에 박힌다.
  - 시크릿 앞뒤 공백·오타 여부 확인. 시크릿을 삭제/재발급했다면 새 값으로 다시 빌드.
  - 실시간 보고서는 이벤트 후 수십 초 지연될 수 있고, **30분 이상 지난 이벤트는 사라진다**.
- **앱이 느려지거나 에러가 나는 것 같음**: 분석 전송은 모두 `try/catch` 로 감싼 fire-and-forget 이라 실패해도 앱에는 영향이 없다. 확인하려면 `isGa4Enabled()` 로 설정 상태를 볼 수 있다.
- **네트워크를 끊어 테스트**: 비행기 모드에서도 앱은 정상 동작해야 한다(전송 실패는 조용히 무시).
