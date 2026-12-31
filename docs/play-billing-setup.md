# 원투레이너 — Google Play 결제(₩4,900 평생 소장) 연동 체크리스트

Google Play Billing 으로 **일회성 상품 `onetwotrainer_pro_lifetime` (₩4,900 · 평생 소장)** 을 판매하고,
서버가 Google Play Android Developer API 로 구매 토큰을 검증한 뒤에만 `pro_lifetime` 을 부여합니다.
결제 콜백만으로는 등급이 열리지 않습니다.

```
앱: react-native-iap 17.7.6 (+ react-native-nitro-modules 0.37.2)
    initConnection → fetchProducts → requestPurchase → purchaseUpdatedListener
    → POST /entitlement/purchase-verify (purchaseToken) → 성공 시에만 finishTransaction
서버: aws/src/playBilling.mjs · POST /entitlement/purchase-verify (로그인 필수)
    서비스 계정 RS256 JWT → OAuth 토큰 교환 → purchases.products.get
    purchaseState === 0 만 허용 · SHA-256(purchaseToken) 조건부 선점으로 계정 간 재사용 차단
```

> ⚠️ **`EXPO_PUBLIC_ENABLE_STORE_BILLING` 기본값은 `false`** 입니다. 꺼져 있으면 결제 버튼은
> "스토어 결제 준비 중" 안내만 띄우고 아무 일도 하지 않습니다(크래시 0 · 가짜 승인 0).
> 서버도 서비스 계정이 비어 있으면 **503 `BILLING_NOT_CONFIGURED`** 로 거절합니다.

---

## 1. Google Play Console — 일회성 상품 등록 + 판매자 결제 프로필

- [ ] **판매자 결제 프로필**을 설정합니다.
  - Play Console → **설정 → 결제 프로필** (또는 지급/수취 계정)에서 판매자 유형·세금·계좌 정보를 등록합니다.
  - 결제 프로필이 연결되지 않은 앱은 인앱 상품을 **활성화할 수 없습니다**.
- [ ] **Play Console → 앱(`com.eunseon.boxingvr`) → 수익화 → 제품 → 인앱 상품 → 새 상품 만들기**
  - 상품 ID: `onetwotrainer_pro_lifetime` (한 번 만들면 변경 불가 — 서버 기본값 `PlayBillingProductId` 와 같아야 합니다)
  - 이름/설명: 예) `원투레이너 Pro 평생 소장` — 앱 안의 Pro 혜택(암기 드릴 등)이 드러나게 적습니다.
  - 가격: **₩4,900** (기본 가격 설정 → 한국 ₩4,900)
  - 상태: **활성화** (활성화까지 몇 시간 걸릴 수 있습니다)
- [ ] 앱을 **내부 테스트 트랙**에 올리고 **라이선스 테스트 계정**을 등록합니다.
  - **설정 → 라이선스 테스트**에서 테스터 이메일 추가 (실결제 없이 테스트 구매 가능)
  - 테스트 빌드(아래 4장)를 내부 테스트 트랙에 업로드해 설치합니다.

## 2. Google Cloud 서비스 계정 JSON 발급 + Play Console API 권한 연결

- [ ] Google Cloud Console → **API 및 서비스 → 라이브러리**에서 **Google Play Android Developer API** 를 사용 설정합니다.
- [ ] **IAM 및 관리자 → 서비스 계정 → 서비스 계정 만들기** (예: `play-billing-verifier`)
  - **키 → 새 키 만들기 → JSON** 으로 다운로드합니다. (예: `play-billing-sa.json`)
  - 이 파일은 **비밀**입니다 — 저장소에 커밋하거나 앱 번들(`EXPO_PUBLIC_*`)에 넣지 마세요.
- [ ] Play Console → **사용자 및 권한 → 사용자 초대**에서 위 서비스 계정 이메일
  (`...@<project>.iam.gserviceaccount.com`)을 추가하고, 앱 범위에서 **재무 데이터 보기**
  (View financial data — 주문/구매 토큰 조회에 필요) 권한을 줍니다. 앱 정보 보기 권한도 함께 부여합니다.

## 3. `sam deploy` 파라미터 입력

`aws/template.yaml` 에 추가된 파라미터(기본값은 기존 스택 배포를 깨지 않습니다):

| 파라미터 | 기본값 | 설명 |
|---|---|---|
| `PlayBillingPackageName` | `com.eunseon.boxingvr` | `app.json` 의 `expo.android.package` |
| `PlayBillingProductId` | `onetwotrainer_pro_lifetime` | 1장에서 만든 인앱 상품 ID |
| `PlayBillingServiceAccountJson` | `''` (NoEcho) | 서비스 계정 JSON 전문(한 줄). 비어 있으면 503 `BILLING_NOT_CONFIGURED` |

- [ ] 배포 전 검증: `cfn-lint aws/template.yaml` · `python3 scripts/check_cfn_cycles.py` · `sam validate --lint`
- [ ] 배포 예 (JSON 은 한 줄로 그대로 넘깁니다):

```bash
cd aws
sam build
sam deploy --parameter-overrides \
  Stage=prod EnableGoogle=true EnableKakao=true EnableNaver=true \
  PlayBillingProductId=onetwotrainer_pro_lifetime \
  PlayBillingServiceAccountJson="$(tr -d '\n' < ../play-billing-sa.json)"
```

- [ ] 배포 후 확인
  - `POST https://<ApiUrl>/entitlement/purchase-verify` 가 라우트에 추가되었는지 확인
  - 서비스 계정이 **빈 값**이면 같은 요청이 `503 { "error": "BILLING_NOT_CONFIGURED", "code": "BILLING_NOT_CONFIGURED" }` 를 돌려줍니다(자동 승인 없음).
  - Lambda 환경변수에 서비스 계정 JSON 이 들어가므로 **CloudWatch 로그에 토큰·키가 찍히지 않습니다**
    (로그에는 HTTP 상태·오류 코드만 남습니다).
  - DynamoDB 재사용 차단 항목: `pk = PLAY_TOKEN#<sha256(purchaseToken)>`, `sk = PURCHASE`
    — 같은 토큰은 같은 계정의 재시도만 200, 다른 계정은 409 `PURCHASE_ALREADY_USED`.

## 4. 앱 `.env` 플래그 켜기 + 새 AAB/APK 빌드

- [ ] `.env` 에 추가:

```bash
EXPO_PUBLIC_ENABLE_STORE_BILLING=true
```

  - EAS 빌드에도 반영: `eas env:create` 또는 `eas.json` 의 `build.env` 에 같은 값을 등록합니다.
- [ ] **새 네이티브 빌드**가 필요합니다 — `react-native-iap` · `react-native-nitro-modules` 는 네이티브 모듈이라
  **Expo Go 에서는 동작하지 않습니다.** (코드는 모듈이 없어도 크래시 없이 "준비 중" 안내로 끝나지만 실제 결제는 안 됩니다)
  - `npx expo prebuild --platform android` (또는 EAS Build) 로 `android/` 네이티브 프로젝트를 새로 만들고 AAB/APK 를 빌드합니다.
  - JS 번들만 확인하려면: `npx expo export --platform android --output-dir /tmp/expo-export-check --max-workers 1`
  - autolinking 확인: `npx expo-modules-autolinking react-native-config --platform android | grep -E "react-native-iap|nitro"`

## 5. 내부/라이선스 테스트 계정으로 실결제 · 복원 테스트

- [ ] 라이선스 테스트 계정으로 앱에 로그인 → 암기 드릴 또는 Pro 메뉴에서 **Pro 모달**을 엽니다.
  - 가격 표시가 Google Play 상품 가격(₩4,900)으로 바뀌는지 확인합니다.
- [ ] **결제 버튼 → Google Play 결제 시트 → 구매 완료** → 서버 검증 → 평생 소장 활성화(등급 `pro_lifetime`, `source: purchase`) 확인.
- [ ] **취소**: 결제 시트를 닫으면 아무 등급 변화 없이 모달이 그대로 유지됩니다.
- [ ] **승인 대기**(현금 결제 등 일부 수단): "결제가 아직 승인 대기 중" 안내가 나오고 등급은 열리지 않습니다.
  승인 후 모달의 **구매 복원**으로 확인합니다.
- [ ] **구매 복원**: 앱을 지우고 다시 설치(또는 다른 기기) 후 같은 계정으로 로그인 → Pro 모달 → **구매 복원** →
  서버 재검증 후 `pro_lifetime` 활성화 + 미완료 거래 완료 처리.
- [ ] **계정 재사용 차단**: 같은 Google 계정으로 앱에서 로그아웃하고 다른 계정으로 로그인 → 같은 구매는 다시 쓰이지 않습니다
  (앱은 계정별로 구매 복원 시 409 `PURCHASE_ALREADY_USED` 안내).
- [ ] **iOS**: iPhone 에서는 "iPhone(iOS) 앱스토어 결제는 아직 준비 중" 안내만 나옵니다
  (App Store Connect 상품 등록 + 서버 Apple 영수증 검증이 추가될 때까지 의도된 동작).
- [ ] 테스트 구매는 Play Console 주문 관리에서 정기적으로 **환불** 처리합니다.

---

## 오류 코드 참고

| HTTP | `code` | 의미 / 앱 안내 |
|---:|---|---|
| 400 | `INVALID_BODY` | platform 은 `'android'` 만 · productId/purchaseToken 형식 오류 |
| 400 | `PRODUCT_MISMATCH` | 요청 productId 가 `PlayBillingProductId` 와 다름 |
| 401 | `UNAUTHORIZED` | 로그인 필요 (authorizer) |
| 409 | `PURCHASE_ALREADY_USED` | 같은 구매 토큰이 이미 다른 계정에 등록됨 |
| 422 | `PURCHASE_PENDING` | `purchaseState=2` 승인 대기 — 나중에 구매 복원으로 확인 |
| 422 | `PURCHASE_CANCELED` | `purchaseState=1` 취소 |
| 422 | `PURCHASE_NOT_FOUND` / `PURCHASE_INVALID` | Google Play 에서 토큰을 찾지 못함 / 유효하지 않음 |
| 502 | `PLAY_API_ERROR` | Google OAuth/결제 API 호출 실패 — 잠시 후 재시도 |
| 503 | `BILLING_NOT_CONFIGURED` | `PlayBillingServiceAccountJson` 미설정 — 자동 승인 없음 |

- 앱은 같은 코드를 `purchaseErrorMessage()`(`src/core/entitlement.ts`)로 한국어 안내로 바꿔 보여 줍니다.
- 응답 본문은 `{ "error": "<CODE>", "code": "<CODE>", "message": "<한국어 안내>" }` 형식입니다.
