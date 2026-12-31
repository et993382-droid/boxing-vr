# 원투레이너 — 엔타이틀먼트(맛보기 · 회원 영수증 인증 · ₩4,900 평생 소장) 가이드

이 문서는 ① 비로그인 맛보기 → 클라우드 저장 로그인 유도, ② **제휴 체육관 결제 영수증 AI 인증(무료 해금)**,
③ **외부 유저 ₩4,900 1회 결제 평생 소장 게이트**의 정책·API·배포 설정을 정리합니다.

> **리뷰 작성 조건 없음.** 영수증 인증은 오직 **제휴 체육관 결제 영수증으로 회원 자격을 확인**하는 용도입니다.
> 리브랜딩(PR #21) 이후 앱 UI 문구는 특정 상호를 노출하지 않는 **"제휴 체육관"** 중립 표현을 쓴다. 백엔드 `aws/src/entitlement.mjs` 의 OCR 매칭 키워드·매장 식별자는 기존 배포·실물 영수증 호환을 위해 **그대로 유지**한다(4장).
> 리뷰를 작성해야 무료가 되는 조건은 코드·문구·정책 어디에도 없습니다.

---

## 1. 등급과 기능 경계 (단일 정책 파일 `src/core/entitlement.ts`)

| tier | 이름 | 해금 방법 | 앱에서 열리는 기능 |
|---|---|---|---|
| `free` | 무료 이용 | 소셜 로그인만 | 기본 루틴·가이드 드릴·자율 쉐도우·기록/클라우드 저장 |
| `member_receipt` | 제휴 체육관 회원 | 제휴 체육관 결제 영수증 AI 인증 (무료) | 위 + **암기 드릴 4종**(Pro) |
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
- **스토어 결제(Google Play ₩4,900 평생 소장)** — `EXPO_PUBLIC_ENABLE_STORE_BILLING=false` 기본값에서는 `src/entitlement/purchaseAdapter.ts` 가 "스토어 결제 준비 중" 안내만 돌려주고 어떤 경우에도 `pro_lifetime` 을 만들지 않습니다. 플래그를 켜고 네이티브 빌드(`react-native-iap` 17.7.6 + `react-native-nitro-modules` 0.37.2)하면 1회 결제 → `POST /entitlement/purchase-verify` 서버 검증(Google Play Android Developer API)이 성공한 뒤에만 `finishTransaction` 으로 거래를 완료하고 `pro_lifetime` 을 부여합니다. Pro 모달에는 **구매 복원** 버튼이 있고, iOS 는 App Store 서버 검증이 생길 때까지 "준비 중" 안내로 실패합니다. 설정 절차는 [`play-billing-setup.md`](play-billing-setup.md).
- 무료 체험 1라운드 제한은 타이머 설정 모달(`TimerScreen.maxRounds`)에서도 라운드 상한으로 막힙니다.

### 앱 쪽 파일

| 파일 | 역할 |
|---|---|
| `src/core/entitlement.ts` | **단일 정책 파일** — 등급·접근 등급·가격(₩4,900)·안내 문구·오류 코드 매핑·스토어 결제 판정 |
| `src/entitlement/entitlementApi.ts` | `GET /entitlement/status` · `POST /entitlement/receipt-verify` · `POST /entitlement/purchase-verify` fetch 래퍼 |
| `src/entitlement/entitlementStorage.ts` | 마지막으로 확인된 등급 로컬 캐시 (로그아웃 시 삭제) |
| `src/entitlement/useEntitlement.ts` | 등급 훅 — 로그인/토큰 갱신 시 서버 동기화, 영수증 인증 · 구매 토큰 검증 호출 |
| `src/entitlement/receiptPicker.ts` | `expo-image-picker` 사진 촬영/선택 래퍼 (base64, 메모리에서만) |
| `src/entitlement/purchaseAdapter.ts` | Google Play Billing 어댑터 — `react-native-iap` 지연 로드(네이티브 모듈 없어도 크래시 0), 상품 조회·구매 이벤트·구매 복원·finishTransaction |
| `src/ui/EntitlementGateModal.tsx` | 로그인 유도 / Pro(₩4,900 결제 · 구매 복원) / 영수증 인증 모달 |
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
| 422 | `RECEIPT_MERCHANT_MISMATCH` | 등록된 매장(제휴 체육관) 식별자 불일치 — 상호 키워드·전화번호·가맹점 번호·도로명 주소 어느 것도 일치하지 않음 (앱 표시 문구는 "제휴 체육관 가맹점 영수증이 아니에요") |
| 422 | `RECEIPT_DATE_OUT_OF_RANGE` | 결제일이 허용 기간(기본 365일) 밖이거나 미래 |
| 422 | `RECEIPT_AMOUNT_INVALID` | 승인금액을 읽을 수 없음 / 최소 금액 미달 |
| 422 | `RECEIPT_UNREADABLE` | 가맹점명·결제일을 읽지 못함 |
| 502 | `PROVIDER_ERROR` | OCR 공급자 호출 실패 |
| 503 | `PROVIDER_NOT_CONFIGURED` | OCR 공급자 미설정 — **자동 승인하지 않음** |

### `POST /entitlement/purchase-verify` (스토어 1회 결제 · `pro_lifetime` — Google Play + App Store)

요청:
- Android: `{ "platform": "android", "productId": "pro_lifetime", "purchaseToken": "<Google Play 구매 토큰>" }`
- iOS: `{ "platform": "ios", "productId": "pro_lifetime", "transactionId": "<StoreKit 2 거래 ID>", "signedTransactionInfo": "<JWS · 선택>" }`

- 보호 경로(로그인 필수). `platform` 에 따라 서버 모듈이 갈립니다 — `aws/src/playBilling.mjs`(Android) · `aws/src/appleBilling.mjs`(iOS).
- **Android** (`playBilling.mjs`): 의존성 없는 RS256 JWT(`node:crypto` + `fetch`)로 서비스 계정 토큰을 교환하고
  `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{packageName}/purchases/products/{productId}/tokens/{token}` 를 조회합니다.
  - `purchaseState === 0`(구매 완료)만 허용 — 취소(1) `422 PURCHASE_CANCELED` · 승인 대기(2) `422 PURCHASE_PENDING`.
  - 재사용 차단: `SHA-256(purchaseToken)` 해시로 `pk = PLAY_TOKEN#<hash>`, `sk = PURCHASE` 조건부 쓰기(`attribute_not_exists`) — 같은 계정 재시도는 200 멱등, 다른 계정은 `409 PURCHASE_ALREADY_USED`.
  - 성공 `200 { ok: true, entitlement: { tier: 'pro_lifetime', source: 'purchase', ... }, verification: { platform: 'android', productId } }`.
  - 서비스 계정 미설정(`PlayBillingServiceAccountJson` 빈 값) → `503 BILLING_NOT_CONFIGURED` (**자동 승인 없음**).
- **iOS** (`appleBilling.mjs`): 의존성 없는 ES256(P-256) JWT(`node:crypto` + `fetch`)로 App Store Server API
  `GET /inApps/v1/transactions/{transactionId}` 를 조회하고(production → 404 면 sandbox 한 번 더), 응답 `signedTransactionInfo` JWS 를 검증합니다.
  - JWS 검증: 헤더 `alg=ES256` · x5c 인증서 체인을 **Apple Root CA - G3**(루트 DER 핀 고정)까지 검증 · x5c leaf 공개키로 JWS 서명 검증.
  - payload 검증: `bundleId === AppleBundleId` · `productId === 'pro_lifetime'` · `revocationDate` 없음 · `transactionId` 일치 · environment Production/Sandbox.
    실패 코드 — `422 TRANSACTION_INVALID` · `422 PRODUCT_MISMATCH` · `422 TRANSACTION_REVOKED` · `422 TRANSACTION_NOT_FOUND` · `502 APPLE_API_ERROR`.
  - 재사용 차단: `SHA-256(originalTransactionId)` → `pk = APPLE_TXN#<hash>`, `sk = PURCHASE` 조건부 쓰기 — 같은 계정 200 멱등 · 다른 계정 `409 PURCHASE_ALREADY_USED`.
  - 클라이언트가 보낸 `signedTransactionInfo` 는 신뢰하지 않습니다(transactionId 힌트 용도만). 진위는 항상 App Store Server API 응답 JWS 로 판정합니다.
  - 설정 미비(`AppleBillingEnabled=false` 또는 `AppleIssuerId`·`AppleKeyId`·`ApplePrivateKeyPem` 빈 값) → `503 BILLING_NOT_CONFIGURED` (**자동 승인 없음**).
- 저장·로그에는 토큰/거래 해시 · HTTP 상태 · 오류 코드만 — 원본 purchaseToken · transactionId · JWS · 서비스 계정 JSON · Apple 개인키(.p8)는 남기지 않습니다.
- 배포 파라미터:
  - Android — `PlayBillingPackageName`(기본 `com.eunseon.boxingvr`) · `PlayBillingProductId`(기본 `pro_lifetime`) · `PlayBillingServiceAccountJson`(NoEcho)
  - iOS — `AppleBillingEnabled`(기본 `false`) · `AppleBillingEnv`(기본 `production`) · `AppleBundleId`(기본 `com.eunseon.boxingvr`) · `AppleProductId`(기본 `pro_lifetime`) · `AppleAppId`(선택) · `AppleIssuerId` · `AppleKeyId` · `ApplePrivateKeyPem`(NoEcho)
  - 콘솔 설정·테스트 절차는 [`play-billing-setup.md`](play-billing-setup.md).

---

## 3. 개인정보 · 중복 방지 설계

- OCR 에서 뽑는 값은 **가맹점명 · 결제일시 · 승인금액** 과, 매칭 보조 증거(**전화번호 · 주소 · 가맹점 번호 · OCR 원문**)입니다. 보조 증거는 **메모리에서 매칭에만 쓰고 저장・로깅하지 않습니다**(원문 길이는 8,192자 상한).
- **이미지 원본은 S3 · DynamoDB · CloudWatch 로그 어디에도 저장하지 않습니다.**
  핸들러의 `finally` 에서 디코드한 이미지 버퍼를 0으로 채워 즉시 폐기합니다(`bytes.fill(0)`).
  요청 본문(base64)도 로그로 남기지 않으며, 오류 로그에는 안전한 진단 메타(`err.name` · `err.code` · `err.$metadata.httpStatusCode`)만 기록합니다(예외 메시지·스택·영수증 원문·이미지 금지).
- 저장하는 것은 `SHA-256(normalizedMerchant|approvedAt|amount)` **해시 하나**입니다. (상호가 안 읽히면 `normalizedMerchant` 자리에 일치한 매장 식별자 키 `phone:028161230` 등을 씁니다)
  - DynamoDB 아이템: `pk = RECEIPT_HASH#<hash>`, `sk = RECEIPT`, `type = receipt_hash`, `createdAt`
  - `attribute_not_exists(pk)` **조건부 쓰기**로 원자적 선점 → 같은 영수증은 같은 사용자든 다른 사용자든 재인증 불가(409).
  - 가맹점명·금액·결제일시 원문은 DynamoDB 에 저장하지 않습니다. (응답의 `verification` 은 그 요청에 대한 안내용)
- 정규화: 가맹점명은 소문자·공백/문장부호 제거·법인 표기 `(주)/㈜/주식회사/유한회사` 제거,
  결제일시는 한국 카드영수증 표기(`2026/07/13 17:39:10` · `2026-07-13` · `2026.07.13` · `26/07/13` · `2026년 7월 13일`)와 외부 OCR 의 `MM/DD/YYYY` 를 `YYYY-MM-DD`(한국 달력 날짜 기준)로 통일,
  금액은 `150,000원`/`₩150,000`/`150000.00` → 정수 원.
- 영수증 해시 항목은 TTL 없이 유지됩니다(재사용 차단 목적, 해시+시각만 저장).

---

## 4. OCR 어댑터 (`aws/src/receiptOcr.mjs`) · 매장 매칭

`RECEIPT_OCR_PROVIDER` 로 선택합니다. 템플릿 기본값은 `textract` 이고, **텍스트를 비워 두거나 알 수 없는 값이면 `PROVIDER_NOT_CONFIGURED`** 를 돌려주며
어떤 입력도 승인하지 않습니다. 단위 테스트에서만 추출기를 목 주입합니다.

| 값 | 동작 | 필요한 설정 |
|---|---|---|
| `textract` (템플릿 기본) | Amazon Textract `DetectDocumentText` — **한국어 공식 지원** (Category 3, 1,000장 $1.50). `Blocks` LINE 원문에서 `상호`/`가맹점명` · 거래일시 · 승인금액(`승인금액` > `합계` > `결제금액` > `총액` > `금액`, 없으면 가장 큰 원화 금액) + (읽힌 경우) 전화(`TEL`) · 주소 · 가맹점 번호(`가맹`) 추출 | IAM `textract:DetectDocumentText` (템플릿이 `UseTextractOcr` 조건으로 부여) · `@aws-sdk/client-textract` dependency · 영수증 1장당 과금 (`AnalyzeExpense` 는 영어 전용 · 1,000장 $10 이라 전환) |
| `''` (명시적으로 끔) | PROVIDER_NOT_CONFIGURED (503) | — |
| `ocrspace` | [OCR.space](https://ocr.space/ocrapi) Parse API (Engine 2 · 한국어 자동 인식 · `isTable=true` 줄 단위). 돌려받은 `ParsedText` 원문을 Textract 와 같은 줄 단위 추출기(`parseReceiptText`)로 분석한다. **Textract 를 쓸 수 없는 AWS 무료 요금제 계정용** | `RECEIPT_OCR_API_KEY` 필수(`apikey` 헤더) · (선택) `RECEIPT_OCR_API_URL` 로 PRO 엔드포인트. 무료 키는 이미지 **1MB** 제한 — 넘으면 호출하지 않고 413 `IMAGE_TOO_LARGE`. 호출 제한 초과(429)·시간 초과(20초)는 502 `PROVIDER_ERROR` |
| `http` | 외부 AI/비전 OCR HTTP API `POST { imageBase64, mimeType }` → `{ merchant, approvedAt, amount, (선택) phone, address, merchantNumber, rawText }` | `RECEIPT_OCR_API_URL` · (선택) `RECEIPT_OCR_API_KEY` (Bearer) |

### 매장 매칭 규칙 — 상호가 흐려도 등록 매장 영수증임을 확인 (백엔드 동작은 리브랜딩 후에도 그대로)

실물(열전사) 영수증은 흐려짐으로 상호가 **`오케이복심`** 처럼 잘못 찍힙니다(실제 제보 사진: `상호:오케이복심` · `TEL:02-816-1230` · `가맹:99884271` · `서울 동작구 양녕로 257 지하1층(상도1동)`).
그래서 가맹점 판별은 아래 **OR 조건**입니다 — 하나라도 일치하면 OK복싱 상도점 영수증으로 인정합니다.

| 식별자 | 기본값 | 배포 파라미터 · 환경변수 | 비교 방법 |
|---|---|---|---|
| 상호 키워드 (기존 상호 — 백엔드 유지) | `OK복싱` · `오케이복싱` · `OKBOXING` · `OK BOXING` · `오케이복심` | `ReceiptMerchantKeywords` · `RECEIPT_MERCHANT_KEYWORDS` | 소문자·공백/문장부호·법인 표기 제거 후 포함 |
| 전화번호 | `02-816-1230` | `ReceiptMerchantPhones` · `RECEIPT_MERCHANT_PHONES` | 숫자 사이 `-` 공백 `.` `()` 무시 — `028161230` 도 일치. 다른 숫자에 붙은 경우(`...12300`)는 불일치 |
| 가맹점 번호 | `99884271` | `ReceiptMerchantIds` · `RECEIPT_MERCHANT_IDS` | 독립된 숫자 토큰으로 일치 |
| 도로명 주소 | `양녕로 257` | `ReceiptMerchantAddresses` · `RECEIPT_MERCHANT_ADDRESSES` | 공백·문장부호 무시 후 부분 일치 (`양녕로257` 포함). 숫자 경계 확인(`양녕로 2570` 은 불일치) |

- 매칭 텍스트는 OCR 이 돌려준 `merchant` · `phone` · `address` · `merchantNumber` · `rawText`(Textract `Blocks` LINE 원문, 최대 8,192자)를 합친 것입니다. 상호가 비어도 원문의 전화·가맹점 번호·주소로 확인합니다.
- **`서울` · `동작구` 같은 도시/지역명만으로는 통과하지 않습니다.** 매장 고유 식별자만 인정합니다(오탐 방지).
- 목록은 쉼표 구분으로 바꿀 수 있고, 코드에 명시적 빈 배열(`[]`)을 주면 그 식별자는 꺼집니다. 빈 환경변수는 코드 기본값을 씁니다.
- 상호가 안 읽혀 식별자로 통과한 경우 `verification.merchant` 에는 일치한 식별자 값(예: `02-816-1230` · `99884271` · `양녕로 257`)이 다 표시되고, 중복 방지 해시의 가맹점 키는 `phone:028161230` 같은 식별자 값이 됩니다.

> Textract 모델은 한국어를 공식 지원하지만 열전사(감열지) 영수증은 흐려짐으로 일부 글자가 잘못 읽힐 수 있습니다. 실제 운영에서는 `http` 로 국내 영수증 OCR/비전 API 를 붙이거나
> Textract 결과를 확인한 뒤 키워드·식별자 기준을 조정하세요.

---

## 5. 배포 · 환경변수 체크리스트

### 백엔드 (`aws/template.yaml` — SAM 파라미터)

| 파라미터 | 기본값 | 설명 |
|---|---|---|
| `ReceiptOcrProvider` | `textract` | `textract` \| `ocrspace` \| `''` \| `http`. 기본값 `textract`(Textract `DetectDocumentText`)라 별도 지정 없이 영수증 인증이 동작한다(영수증 1장당 소액 과금 · IAM 은 조건부). `''` 이면 503 (앱은 친절한 "준비 중" 안내) |
| `ReceiptOcrApiUrl` | `''` | `http` 공급자 URL |
| `ReceiptOcrApiKey` | `''` | NoEcho. `http` 공급자 Bearer 키 · `ocrspace` 공급자 `apikey` (Lambda 서버에만) |
| `ReceiptMerchantKeywords` | `OK복싱,오케이복싱,OKBOXING,OK BOXING,오케이복심` | 상호 키워드(쉼표 구분, 백엔드 유지) — `오케이복심` 은 흐려진 오인식 상호 |
| `ReceiptMerchantPhones` | `02-816-1230` | 매장 대표 전화번호(쉼표 구분, 구분자 무시) |
| `ReceiptMerchantIds` | `99884271` | 매장 가맹점 번호(쉼표 구분) |
| `ReceiptMerchantAddresses` | `양녕로 257` | 매장 도로명 주소 키(쉼표 구분, 공백 무시) |
| `ReceiptMaxAgeDays` | `365` | 결제일 인정 기간(일) |
| `ReceiptMinAmountKrw` | `0` | 최소 승인금액(0 이면 1원 이상 통과) |
| `ProLifetimePriceKrw` | `4900` | 평생 소장 가격 — `GET /entitlement/status.priceKrw` |

예) Textract 로 켜는 배포(기본값이 textract 라 `ReceiptOcrProvider` 를 생략해도 된다):

```bash
cd aws
sam build
sam deploy --parameter-overrides \
  Stage=prod EnableGoogle=true EnableKakao=true EnableNaver=true \
  ReceiptOcrProvider=textract
```

예) 외부 비전 OCR API 로 켜는 배포:

```bash
sam deploy --parameter-overrides \
  Stage=prod ReceiptOcrProvider=http \
  ReceiptOcrApiUrl=https://ocr.example.com/verify ReceiptOcrApiKey=<시크릿>
```

예) OCR 을 끄는 배포(`PROVIDER_NOT_CONFIGURED` · 자동 승인 없음):

```bash
sam deploy --parameter-overrides Stage=prod ReceiptOcrProvider=""
```

- 템플릿 검증(배포 전 필수): `python3 scripts/check_cfn_cycles.py` (기본 · `--param ReceiptOcrProvider=textract` 둘 다) ·
  `cfn-lint aws/template.yaml` · `sam validate --lint`.
- `ReceiptOcrProvider` 기본값을 `textract` 로 바꿔도 `UseTextractOcr` 조건 덕분에 IAM `textract:DetectDocumentText` 정책은 `textract` 일 때만 붙고, 다른 값이면 붙지 않는다.
- 새 라우트 `GET /entitlement/status` · `POST /entitlement/receipt-verify` 는 `BoxingAuthorizer` 기본 인증을 그대로 씁니다.
- `http` 공급자 키는 Lambda 환경변수에만 있고 앱 번들(`EXPO_PUBLIC_*`)에는 넣지 않습니다.

### 앱 (`.env` · EAS 빌드)

기존 클라우드 4값(`EXPO_PUBLIC_API_BASE` · `EXPO_PUBLIC_COGNITO_DOMAIN` · `EXPO_PUBLIC_COGNITO_CLIENT_ID` ·
`EXPO_PUBLIC_COGNITO_REGION`) + (선택) `EXPO_PUBLIC_ENABLE_NAVER=true` 에 추가로:

| 변수 | 기본 | 설명 |
|---|---|---|
| `EXPO_PUBLIC_ENABLE_STORE_BILLING` | `false` | Google Play Billing 실연동 플래그. `false` 면 결제 버튼이 "스토어 결제 준비 중" 안내만 띄운다(승인 없음). 켜려면 `react-native-iap` 네이티브 빌드 필요 — 절차는 [`play-billing-setup.md`](play-billing-setup.md) |

- **`expo-image-picker` (`~58.0.10`) 추가** — `app.json` plugins 에 사진/카메라 권한 문구를 등록했습니다.
  네이티브 모듈이므로 **APK/AAB 를 새로 빌드(EAS)** 해야 영수증 촬영이 동작합니다. (기존 설치본에는 위젯 없음)
- **`react-native-iap` (`17.7.6`) + `react-native-nitro-modules` (`0.37.2`) 추가** — Google Play 결제용 네이티브 모듈.
  **Expo Go 에서는 동작하지 않으며**(모듈이 없으면 "준비 중" 안내로 안전하게 끝남), `expo prebuild` 또는 EAS Build 로 새 AAB/APK 를 빌드해야 합니다.
- 클라우드 `.env` 가 비어 있으면 정책상 모든 기능이 `open` — "클라우드 연결 전 · 로컬 저장 모드" 기존 동작 그대로입니다.

### 수동으로 평생 소장(pro_lifetime) 부여 (운영/테스트)

플래그가 꺼져 있거나 서버 서비스 계정이 미설정이면 앱에서 `pro_lifetime` 이 생기는 경로가 없습니다. 테스트/이벤트 당첨 등으로 부여하려면 DynamoDB 에서 해당 사용자의 엔타이틀먼트 항목을 직접 씁니다.

- `pk = USER#<sub>`, `sk = ENTITLEMENT`, `type = entitlement`, `tier = pro_lifetime`, `source = purchase`,
  `verifiedAt = <epoch ms>`, `priceKrw = 4900`, `updatedAt = <verifiedAt 보다 큰 ms>`
- (참고) 기존 화면 호환용 `PROFILE.entitlement = lifetime_pro` 도 맞춰 주면 `/me` Chip 도 갱신됩니다. 앱은 로그인 시
  `GET /entitlement/status` 를 다시 받아 즉시 반영합니다.

---

## 6. 테스트

- 앱: `npm run type-check` · `npm test` — `tests/entitlement.test.ts`(정책·문구·구매 어댑터) ·
  `tests/entitlementApi.test.ts`(API 래퍼·오류 매핑) · `tests/storePurchase.test.ts`(react-native-iap 드라이버·플래그 꺼짐/iOS/Android 결제·복원·purchase-verify API) · `tests/awsEntitlement.test.ts`(해시·중복 차단·미설정 503)
- 백엔드: `cd aws && npm test` — `test/entitlement.test.mjs` (라우트·인증·성공/중복/불일치/날짜/금액/형식/용량/
  공급자 미설정/해시 정규화/메모리 0-필/Textract `DetectDocumentText` 파서(실물 OK복싱 영수증 LINE 블록 → `오케이복심`·`2026-07-13`·`330,000원` PASS · 무관한 매장 REJECT · 빈 Blocks UNREADABLE · 예외 PROVIDER_ERROR + 안전 로그)/HTTP 어댑터/실물 영수증 `오케이복심`·전화·가맹점 번호·주소 매칭·오탐 거절) · `test/playBilling.test.mjs` (RS256 JWT 서명 검증 · 토큰 교환/캐시/401 재시도 · 유효 구매 200 · 잘못된 상품/취소/대기 · 미설정 503 · 계정 간 재사용 409 · 같은 계정 멱등 · Google 오류 매핑 · 토큰 원문/개인키 비저장·비로깅)
