# OK복싱 트레이너 — 엔타이틀먼트(맛보기 · 회원 영수증 인증 · ₩4,900 평생 소장) 가이드

이 문서는 ① 비로그인 맛보기 → 클라우드 저장 로그인 유도, ② **OK복싱 결제 영수증 AI 인증(무료 해금)**,
③ **외부 유저 ₩4,900 1회 결제 평생 소장 게이트**의 정책·API·배포 설정을 정리합니다.

> **리뷰 작성 조건 없음.** 영수증 인증은 오직 **OK복싱 체육관 결제 영수증으로 회원 자격을 확인**하는 용도입니다.
> 리뷰를 작성해야 무료가 되는 조건은 코드·문구·정책 어디에도 없습니다.

---

## 1. 등급과 기능 경계 (단일 정책 파일 `src/core/entitlement.ts`)

| tier | 이름 | 해금 방법 | 앱에서 열리는 기능 |
|---|---|---|---|
| `free` | 무료 이용 | 소셜 로그인만 | 기본 루틴·가이드 드릴·자율 쉐도우·기록/클라우드 저장 |
| `member_receipt` | OK복싱 회원 | OK복싱 결제 영수증 AI 인증 (무료) | 위 + **암기 드릴 4종**(Pro) |
| `pro_lifetime` | 평생 소장 | 외부 유저 1회 결제 `₩4,900` (평생) | 위 + 암기 드릴 4종(Pro) |

무료/유료 경계는 `src/core/entitlement.ts` 한 곳에서만 정의합니다.

| 상황 | 기본 체험 루틴 (`shadow-beginner`) | 기본 드릴 1종 (`jab_step`) | 나머지 루틴 · 가이드 드릴 · 자율 쉐도우 | 암기 드릴 4종 (`memory_*`) |
|---|---|---|---|---|
| `.env` 미설정 (로컬 저장 모드) | open | open | **open** (기존과 100% 동일 · 잠금 0건) | **open** |
| 클라우드 설정 + 비로그인 | open (**1라운드 체험**으로 제한) | open | `login_required` → 소셜 로그인 모달 | `login_required` → 로그인 후 Pro 안내 |
| 로그인 (`free`) | open | open | open | `pro_required` → ₩4,900 / 회원 영수증 안내 |
| `member_receipt` · `pro_lifetime` | open | open | open | open |

- **맛보기 → 클라우드 저장 로그인 유도**: 라운드 완료 요약 카드(기록 저장 시점)에
  `이 라운드 기록, 클라우드에 저장할까요?` 배너(Google · 카카오 · 네이버 로그인)가 뜹니다.
  잠긴 루틴/드릴/Pro 메뉴를 누르면 같은 로그인 모달(`EntitlementGateModal`)이 열립니다.
- 로그인 후에는 대기 중이던 기능이 자동으로 이어서 시작됩니다. 암기 드릴이고 아직 free 이면 Pro 모달로 이어집니다.
- **스토어 결제는 실연동 전까지 승인 경로가 없습니다** (`EXPO_PUBLIC_ENABLE_STORE_BILLING=false` 기본).
  `src/entitlement/purchaseAdapter.ts` 는 "준비 중" 안내만 돌려주고 어떤 경우에도 `pro_lifetime` 을 만들지 않습니다.
- 무료 체험 1라운드 제한은 타이머 설정 모달(`TimerScreen.maxRounds`)에서도 라운드 상한으로 막힙니다.

### 앱 쪽 파일

| 파일 | 역할 |
|---|---|
| `src/core/entitlement.ts` | **단일 정책 파일** — 등급·접근 등급·가격(₩4,900)·안내 문구·오류 코드 매핑·스토어 결제 판정 |
| `src/entitlement/entitlementApi.ts` | `GET /entitlement/status` · `POST /entitlement/receipt-verify` fetch 래퍼 |
| `src/entitlement/entitlementStorage.ts` | 마지막으로 확인된 등급 로컬 캐시 (로그아웃 시 삭제) |
| `src/entitlement/useEntitlement.ts` | 등급 훅 — 로그인/토큰 갱신 시 서버 동기화, 영수증 인증 호출 |
| `src/entitlement/receiptPicker.ts` | `expo-image-picker` 사진 촬영/선택 래퍼 (base64, 메모리에서만) |
| `src/entitlement/purchaseAdapter.ts` | Google Play Billing 추후 실연동용 플래그 어댑터 (현재 승인 없음) |
| `src/ui/EntitlementGateModal.tsx` | 로그인 유도 / Pro / 영수증 인증 모달 |
| `src/ui/SocialSignInRow.tsx` | Google · 카카오 · 네이버 로그인 버튼 줄 (기록 탭 카드와 공용) |

---

## 2. 백엔드 API (`aws/`)

보호 경로입니다(HTTP API 기본 authorizer `BoxingAuthorizer` — Cognito JWT + 네이버 HS256 토큰).

### `GET /entitlement/status`

```json
{ "tier": "free | member_receipt | pro_lifetime", "source": "none | receipt | purchase", "verifiedAt": 1798588800000, "priceKrw": 4900 }
```

- `verifiedAt` 은 서버가 인증을 적용한 epoch ms (0 = 기록 없음).
- `priceKrw` 는 배포 파라미터 `ProLifetimePriceKrw`(기본 4900).
- 전용 `ENTITLEMENT` 항목이 없으면 예전 `PROFILE.entitlement` 슬롯(`gym_member` / `lifetime_pro`)을 폴백으로 읽습니다(이전 데이터 호환).

### `POST /entitlement/receipt-verify`

요청:

```json
{ "imageBase64": "<JPG/PNG/WEBP base64, data URL 접두어 허용>", "mimeType": "image/jpeg" }
```

- 이미지 최대 **4MB(원본 바이트)** — base64 로는 약 5.6M자. (HTTP API → Lambda 동기 호출 본문 6MB 한도 안)
- `mimeType` 은 힌트일 뿐 신뢰하지 않고 **매직바이트**(JPEG `FF D8 FF` · PNG · WEBP)로 판별합니다.
- 앱은 `expo-image-picker` 로 `quality: 0.5` 압축해 올립니다.

성공 `200`:

```json
{
  "ok": true,
  "entitlement": { "tier": "member_receipt", "source": "receipt", "verifiedAt": 1798588800000, "priceKrw": 4900 },
  "verification": { "merchant": "OK복싱", "approvedAt": "2026-12-20", "amountKrw": 150000 }
}
```

오류(모두 `{ "error": "<CODE>", "message": "<한국어 안내>" }`):

| HTTP | error 코드 | 의미 |
|---:|---|---|
| 400 | `INVALID_BODY` | 본문/이미지 없음 · base64 형식 오류 |
| 401 | `UNAUTHORIZED` | 로그인 필요 (authorizer) |
| 409 | `DUPLICATE_RECEIPT` | 이미 인증에 사용한 영수증 (다른 계정 포함) |
| 413 | `IMAGE_TOO_LARGE` | 이미지가 4MB 초과 |
| 415 | `UNSUPPORTED_IMAGE` | JPG/PNG/WEBP 가 아님 |
| 422 | `RECEIPT_MERCHANT_MISMATCH` | OK복싱 가맹점 키워드 불일치 |
| 422 | `RECEIPT_DATE_OUT_OF_RANGE` | 결제일이 허용 기간(기본 365일) 밖이거나 미래 |
| 422 | `RECEIPT_AMOUNT_INVALID` | 승인금액을 읽을 수 없음 / 최소 금액 미달 |
| 422 | `RECEIPT_UNREADABLE` | 가맹점명·결제일을 읽지 못함 |
| 502 | `PROVIDER_ERROR` | OCR 공급자 호출 실패 |
| 503 | `PROVIDER_NOT_CONFIGURED` | OCR 공급자 미설정 — **자동 승인하지 않음** |

---

## 3. 개인정보 · 중복 방지 설계

- OCR 에서 뽑는 값은 **가맹점명 · 결제일시 · 승인금액** 세 가지뿐입니다.
- **이미지 원본은 S3 · DynamoDB · CloudWatch 로그 어디에도 저장하지 않습니다.**
  핸들러의 `finally` 에서 디코드한 이미지 버퍼를 0으로 채워 즉시 폐기합니다(`bytes.fill(0)`).
  요청 본문(base64)도 로그로 남기지 않으며, 오류 로그에는 예외 `name` 만 기록합니다.
- 저장하는 것은 `SHA-256(normalizedMerchant|approvedAt|amount)` **해시 하나**입니다.
  - DynamoDB 아이템: `pk = RECEIPT_HASH#<hash>`, `sk = RECEIPT`, `type = receipt_hash`, `createdAt`
  - `attribute_not_exists(pk)` **조건부 쓰기**로 원자적 선점 → 같은 영수증은 같은 사용자든 다른 사용자든 재인증 불가(409).
  - 가맹점명·금액·결제일시 원문은 DynamoDB 에 저장하지 않습니다. (응답의 `verification` 은 그 요청에 대한 안내용)
- 정규화: 가맹점명은 소문자·공백/문장부호 제거·법인 표기 `(주)/㈜/주식회사/유한회사` 제거,
  결제일시는 `YYYY-MM-DD`(한국 달력 날짜 기준)로 통일 — ISO·`YYYY.MM.DD`·`YYYY년 M월 D일`·`YYYYMMDD`·
  Textract `MM/DD/YYYY` 지원, 금액은 `150,000원`/`₩150,000`/`150000.00` → 정수 원.
- 영수증 해시 항목은 TTL 없이 유지됩니다(재사용 차단 목적, 해시+시각만 저장).

---

## 4. OCR 어댑터 (`aws/src/receiptOcr.mjs`)

`RECEIPT_OCR_PROVIDER` 로 선택합니다. **비어 있거나 알 수 없는 값이면 `PROVIDER_NOT_CONFIGURED`** 를 돌려주며
어떤 입력도 승인하지 않습니다. 단위 테스트에서만 추출기를 목 주입합니다.

| 값 | 동작 | 필요한 설정 |
|---|---|---|
| `''` (기본) | PROVIDER_NOT_CONFIGURED (503) | — |
| `textract` | Amazon Textract `AnalyzeExpense` — `VENDOR_NAME` · `INVOICE_RECEIPT_DATE` · `TOTAL` | IAM `textract:AnalyzeExpense` (템플릿이 조건부로 부여) · `@aws-sdk/client-textract` dependency |
| `http` | 외부 AI/비전 OCR HTTP API `POST { imageBase64, mimeType }` → `{ merchant, approvedAt, amount }` | `RECEIPT_OCR_API_URL` · (선택) `RECEIPT_OCR_API_KEY` (Bearer) |

> Textract 모델은 한국어 영수증 정확도가 제한적일 수 있습니다. 실제 운영에서는 `http` 로 국내 영수증 OCR/비전 API 를 붙이거나
> Textract 결과를 확인한 뒤 키워드·금액 기준을 조정하세요.

---

## 5. 배포 · 환경변수 체크리스트

### 백엔드 (`aws/template.yaml` — SAM 파라미터)

| 파라미터 | 기본값 | 설명 |
|---|---|---|
| `ReceiptOcrProvider` | `''` | `''` \| `textract` \| `http`. 비어 있으면 영수증 인증은 503 (앱은 친절히 "준비 중" 안내) |
| `ReceiptOcrApiUrl` | `''` | `http` 공급자 URL |
| `ReceiptOcrApiKey` | `''` | NoEcho. `http` 공급자 Bearer 키 (Lambda 서버에만) |
| `ReceiptMerchantKeywords` | `OK복싱,오케이복싱,OKBOXING,OK BOXING` | 가맹점명 키워드(쉼표 구분) |
| `ReceiptMaxAgeDays` | `365` | 결제일 인정 기간(일) |
| `ReceiptMinAmountKrw` | `0` | 최소 승인금액(0 이면 1원 이상 통과) |
| `ProLifetimePriceKrw` | `4900` | 평생 소장 가격 — `GET /entitlement/status.priceKrw` |

예) Textract 로 켜는 배포:

```bash
cd aws
sam build
sam deploy --parameter-overrides \
  Stage=prod EnableGoogle=true EnableKakao=true EnableNaver=true \
  ReceiptOcrProvider=textract ReceiptMerchantKeywords="OK복싱,오케이복싱,OKBOXING"
```

예) 외부 비전 OCR API 로 켜는 배포:

```bash
sam deploy --parameter-overrides \
  Stage=prod ReceiptOcrProvider=http \
  ReceiptOcrApiUrl=https://ocr.example.com/verify ReceiptOcrApiKey=<시크릿>
```

- 템플릿 검증(배포 전 필수): `python3 scripts/check_cfn_cycles.py` (기본 · `--param ReceiptOcrProvider=textract` 둘 다) ·
  `cfn-lint aws/template.yaml` · `sam validate --lint`.
- 새 라우트 `GET /entitlement/status` · `POST /entitlement/receipt-verify` 는 `BoxingAuthorizer` 기본 인증을 그대로 씁니다.
- `http` 공급자 키는 Lambda 환경변수에만 있고 앱 번들(`EXPO_PUBLIC_*`)에는 넣지 않습니다.

### 앱 (`.env` · EAS 빌드)

기존 클라우드 4값(`EXPO_PUBLIC_API_BASE` · `EXPO_PUBLIC_COGNITO_DOMAIN` · `EXPO_PUBLIC_COGNITO_CLIENT_ID` ·
`EXPO_PUBLIC_COGNITO_REGION`) + (선택) `EXPO_PUBLIC_ENABLE_NAVER=true` 에 추가로:

| 변수 | 기본 | 설명 |
|---|---|---|
| `EXPO_PUBLIC_ENABLE_STORE_BILLING` | `false` | Google Play Billing 실연동 전 준비 플래그. 지금은 켜도 결제 승인이 없다(어댑터 `storeConnected=false`) |

- **`expo-image-picker` (`~58.0.10`) 추가** — `app.json` plugins 에 사진/카메라 권한 문구를 등록했습니다.
  네이티브 모듈이므로 **APK/AAB 를 새로 빌드(EAS)** 해야 영수증 촬영이 동작합니다. (기존 설치본에는 위젯 없음)
- 클라우드 `.env` 가 비어 있으면 정책상 모든 기능이 `open` — "클라우드 연결 전 · 로컬 저장 모드" 기존 동작 그대로입니다.

### 수동으로 평생 소장(pro_lifetime) 부여 (운영/테스트)

스토어 결제 실연동 전에는 앱에서 `pro_lifetime` 이 생기는 경로가 없습니다. 테스트/이벤트 당첨 등으로 부여하려면 DynamoDB 에서 해당 사용자의 엔타이틀먼트 항목을 직접 씁니다.

- `pk = USER#<sub>`, `sk = ENTITLEMENT`, `type = entitlement`, `tier = pro_lifetime`, `source = purchase`,
  `verifiedAt = <epoch ms>`, `priceKrw = 4900`, `updatedAt = <verifiedAt 보다 큰 ms>`
- (참고) 기존 화면 호환용 `PROFILE.entitlement = lifetime_pro` 도 맞춰 주면 `/me` Chip 도 갱신됩니다. 앱은 로그인 시
  `GET /entitlement/status` 를 다시 받아 즉시 반영합니다.

---

## 6. 테스트

- 앱: `npm run type-check` · `npm test` — `tests/entitlement.test.ts`(정책·문구·구매 어댑터) ·
  `tests/entitlementApi.test.ts`(API 래퍼·오류 매핑) · `tests/awsEntitlement.test.ts`(해시·중복 차단·미설정 503)
- 백엔드: `cd aws && npm test` — `test/entitlement.test.mjs` (라우트·인증·성공/중복/불일치/날짜/금액/형식/용량/
  공급자 미설정/해시 정규화/메모리 0-필/Textract 파서/HTTP 어댑터)
