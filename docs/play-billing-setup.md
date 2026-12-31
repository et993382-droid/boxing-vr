# 원투레이너 — 스토어 결제(₩4,900 평생 소장 · `pro_lifetime`) 연동 체크리스트

**Google Play(Android) + App Store(iOS)** 양대 마켓에서 **비소모성 일회성 상품 `pro_lifetime` (₩4,900 · 평생 이용권)** 을 판매하고,
서버가 스토어에서 구매를 직접 검증한 뒤에만 `pro_lifetime` 등급을 부여합니다.
결제 콜백만으로는 등급이 열리지 않습니다.

```
앱: react-native-iap 17.7.6 (+ react-native-nitro-modules 0.37.2)
    initConnection → fetchProducts → requestPurchase
      Android: request: { google: { skus: ['pro_lifetime'] } }
      iOS    : request: { apple:  { sku:  'pro_lifetime' } }
    → purchaseUpdatedListener
    → (결제 전) getAvailablePurchases 로 이미 소유 중인지 확인 → 소유 중이면 결제창 대신 구매 복원
    → POST /entitlement/purchase-verify
      Android: { platform: 'android', productId: 'pro_lifetime', purchaseToken }
      iOS    : { platform: 'ios', productId: 'pro_lifetime', transactionId, signedTransactionInfo? }
    → 서버 검증 성공 시에만 finishTransaction({ purchase, isConsumable: false })

서버: aws/src/playBilling.mjs  (Android · Google Play Android Developer API)
      aws/src/appleBilling.mjs (iOS · App Store Server API + signedTransactionInfo JWS 검증)
      POST /entitlement/purchase-verify (로그인 필수) — platform 으로 분기
    재사용 차단: SHA-256(purchaseToken) → pk=PLAY_TOKEN#<hash>  /  SHA-256(originalTransactionId) → pk=APPLE_TXN#<hash>
    같은 계정 재시도 200 멱등 · 다른 계정 409 PURCHASE_ALREADY_USED
```

> ⚠️ **`EXPO_PUBLIC_ENABLE_STORE_BILLING` 기본값은 `false`** 입니다. 꺼져 있으면 결제 버튼은
> "스토어 결제 준비 중" 안내만 띄우고 아무 일도 하지 않습니다(크래시 0 · 가짜 승인 0).
> 서버도 Google Play 서비스 계정이나 Apple App Store Server API 설정이 비어 있으면
> **503 `BILLING_NOT_CONFIGURED`** 로 거절합니다(자동 승인 절대 없음).

---

## 1. 공통 — 상품 ID · 가격

| 항목 | 값 |
|---|---|
| 상품 ID | **`pro_lifetime`** (Google Play 인앱 상품 ID · App Store Connect 제품 ID 동일) |
| 가격 | **₩4,900** |
| 유형 | **비소모성(non-consumable) 평생 이용권** — 한 번 구매하면 계정에 영구 유지 |
| 앱 상수 | `src/core/entitlement.ts` → `PRO_LIFETIME_PRODUCT_ID = 'pro_lifetime'` |
| 서버 기본값 | `PlayBillingProductId` · `AppleProductId` 기본값 `pro_lifetime` |
| Android 권한 | `app.json` `expo.android.permissions` 에 **`com.android.vending.BILLING`** 명시 |

---

## 2. Google Play (Android)

- [ ] **판매자 결제 프로필**을 설정합니다.
  - Play Console → **설정 → 결제 프로필**에서 판매자 유형·세금·계좌 정보를 등록합니다.
  - 결제 프로필이 연결되지 않은 앱은 인앱 상품을 **활성화할 수 없습니다**.
- [ ] **Play Console → 앱(`com.eunseon.boxingvr`) → 수익화 → 제품 → 인앱 상품 → 새 상품 만들기**
  - 상품 ID: **`pro_lifetime`** (한 번 만들면 변경 불가 — 서버 `PlayBillingProductId` 와 같아야 합니다)
  - 이름/설명: 예) `원투레이너 Pro 평생 소장` — 앱 안의 Pro 혜택(암기 드릴 등)이 드러나게 적습니다.
  - 가격: **₩4,900** (기본 가격 설정 → 한국 ₩4,900)
  - 상태: **활성화** (활성화까지 몇 시간 걸릴 수 있습니다)
- [ ] 앱을 **내부 테스트 트랙**에 올리고 **라이선스 테스트 계정**을 등록합니다.
  - **설정 → 라이선스 테스트**에서 테스터 이메일 추가 (실결제 없이 테스트 구매 가능)
- [ ] **Google Cloud 서비스 계정 JSON 발급 + Play Console API 권한 연결**
  - Google Cloud Console → **API 및 서비스 → 라이브러리**에서 **Google Play Android Developer API** 사용 설정
  - **IAM 및 관리자 → 서비스 계정 → 서비스 계정 만들기** → **키 → 새 키 만들기 → JSON** 다운로드 (`play-billing-sa.json`)
  - 이 파일은 **비밀**입니다 — 저장소에 커밋하거나 앱 번들(`EXPO_PUBLIC_*`)에 넣지 마세요.
  - Play Console → **사용자 및 권한 → 사용자 초대**에서 서비스 계정 이메일을 추가하고 앱 범위에서 **재무 데이터 보기**(주문/구매 토큰 조회에 필요) + 앱 정보 보기 권한을 줍니다.

## 3. Apple App Store (iOS)

- [ ] **App Store Connect → 앱(`com.eunseon.boxingvr`) → 수익화 → 인앱 구매 → 생성**
  - 제품 ID: **`pro_lifetime`** (서버 `AppleProductId` 와 같아야 합니다)
  - 유형: **비소모성(Non-Consumable)** — 평생 이용권
  - 가격: **₩4,900** (한국 기준 가격 설정)
  - 표시 이름/설명: 예) `원투레이너 Pro 평생 소장`
  - 검토 정보(스크린샷·설명)를 채우고 상태를 **‘심사 준비 완료’** 로 저장합니다(첫 심사 때 앱과 함께 제출).
- [ ] **App Store Connect API 키(In-App Purchase 키)** 발급 — App Store Server API 호출에 씁니다.
  - App Store Connect → **사용자 및 액세스 → 통합(Integrations) → App Store Connect API → 팀 키(In-App Purchase)** → 키 생성
  - **Key ID**(예: `2X9R4HXF34`) · **Issuer ID**(상단의 UUID) · **`.p8` 개인키 파일**(`AuthKey_XXXXXXXX.p8`, **한 번만 다운로드 가능**)을 받습니다.
  - 이 개인키는 **비밀**입니다 — 저장소·앱 번들·로그에 절대 넣지 마세요. Lambda 환경변수(NoEcho 파라미터)로만 전달합니다.
- [ ] **Sandbox 테스터** 등록 — App Store Connect → **사용자 및 액세스 → Sandbox → 테스터** (실결제 없는 테스트 구매용)
  - Sandbox 결제는 `AppleBillingEnv=production` 설정이어도 서버가 production 조회 404 시 **sandbox 호스트를 자동으로 한 번 더** 확인합니다.
  - Xcode 로컬 StoreKit 테스트(Xcode environment) 거래는 서버 검증 대상이 아닙니다 — TestFlight/개발 빌드의 Sandbox 거래로 확인하세요.
- [ ] **앱 코드 서명 설정** — App Store Connect API 키 또는 배포 인증서/프로비저닝 프로파일을 EAS(또는 Xcode)에 등록합니다.

### iOS 서버 검증 흐름 (`aws/src/appleBilling.mjs`)

1. 요청 본문 검증 — `{ platform: 'ios', productId: 'pro_lifetime', transactionId, signedTransactionInfo? }`
   - `transactionId` 가 없고 `signedTransactionInfo`(StoreKit 2 JWS)만 있으면 그 payload 의 `transactionId` 를 **힌트로만** 꺼내 조회합니다.
2. App Store Server API 인증 JWT — `node:crypto` ES256(P-256)로 직접 서명(`iss`·`iat`·`exp`·`aud: appstoreconnect-v1`·`bid: AppleBundleId`, `kid: AppleKeyId`), 30분 캐시.
3. `GET {https://api.storekit.itunes.apple.com | https://api.storekit-sandbox.itunes.apple.com}/inApps/v1/transactions/{transactionId}`
   → 응답 `signedTransactionInfo` JWS 를 검증:
   - 헤더 `alg === 'ES256'`, `x5c` 인증서 체인을 **Apple Root CA - G3**(루트 인증서 DER 핀 고정)까지 서명 검증
   - JWS 서명을 x5c **leaf 인증서 공개키**로 검증
   - `payload.bundleId === AppleBundleId` · `payload.productId === 'pro_lifetime'` · `payload.revocationDate` 없음(환불/취소 아님)
   - `payload.transactionId === 요청 transactionId` · `environment` 는 Production/Sandbox · `AppleAppId` 를 설정했다면 `appAppleId` 도 일치
4. 재사용 차단 — `SHA-256(originalTransactionId)` → DynamoDB `pk = APPLE_TXN#<hash>`, `sk = PURCHASE` 조건부 쓰기(`attribute_not_exists`)
   - 같은 계정 재시도 → 200 멱등 · 다른 계정 → **409 `PURCHASE_ALREADY_USED`**
5. 성공 시 `pro_lifetime` (`source: 'purchase'`) 부여 · 응답 `verification: { platform: 'ios', productId }`
6. 클라이언트가 보낸 `signedTransactionInfo` 는 **신뢰하지 않습니다** — 진위는 항상 App Store Server API 응답 JWS 로만 판정합니다.

---

## 4. `sam deploy` 파라미터 입력

`aws/template.yaml` 의 파라미터(기본값은 기존 스택 배포를 깨지 않습니다):

| 파라미터 | 기본값 | 설명 |
|---|---|---|
| `PlayBillingPackageName` | `com.eunseon.boxingvr` | `app.json` 의 `expo.android.package` |
| `PlayBillingProductId` | `pro_lifetime` | Google Play 인앱 상품 ID |
| `PlayBillingServiceAccountJson` | `''` (NoEcho) | Google 서비스 계정 JSON 전문(한 줄). 비어 있으면 Android 검증 503 `BILLING_NOT_CONFIGURED` |
| `AppleBillingEnabled` | `'false'` | `true` + 아래 Apple 키 3종이 모두 있어야 iOS 검증 동작 |
| `AppleBillingEnv` | `production` | `production` 이면 조회 404 시 `sandbox` 도 한 번 확인 |
| `AppleBundleId` | `com.eunseon.boxingvr` | `app.json` 의 `expo.ios.bundleIdentifier` |
| `AppleProductId` | `pro_lifetime` | App Store Connect 비소모성 상품 ID |
| `AppleAppId` | `''` | (선택) App Store Connect 앱 Apple ID(숫자). 비워 두면 검사 안 함 |
| `AppleIssuerId` | `''` | App Store Connect API Issuer ID |
| `AppleKeyId` | `''` | App Store Connect API Key ID |
| `ApplePrivateKeyPem` | `''` (NoEcho) | App Store Connect API 개인키 `.p8` PEM. 비어 있으면 iOS 검증 503 `BILLING_NOT_CONFIGURED` |

- [ ] 배포 전 검증(저장소 루트):
  `cfn-lint aws/template.yaml` · `python3 scripts/check_cfn_cycles.py` · `sam validate --lint`
- [ ] 배포 예 (JSON·PEM 은 한 줄로 그대로 넘겨도 Lambda 에서 `\n` 을 보정합니다):

```bash
cd aws
sam build
sam deploy --parameter-overrides \
  Stage=prod EnableGoogle=true EnableKakao=true EnableNaver=true \
  PlayBillingProductId=pro_lifetime \
  PlayBillingServiceAccountJson="$(tr -d '\n' < ../play-billing-sa.json)" \
  AppleBillingEnabled=true AppleBillingEnv=production \
  AppleBundleId=com.eunseon.boxingvr AppleProductId=pro_lifetime \
  AppleIssuerId=<ISSUER-UUID> AppleKeyId=<KEYID> \
  ApplePrivateKeyPem="$(cat ../AuthKey_<KEYID>.p8)"
```

- [ ] 배포 후 확인
  - `POST https://<ApiUrl>/entitlement/purchase-verify` 가 `platform: 'android'` / `'ios'` 를 모두 처리하는지 확인
  - 설정이 빈 값이면 같은 요청이 `503 { "error": "BILLING_NOT_CONFIGURED", "code": "BILLING_NOT_CONFIGURED" }` 를 돌려줍니다(자동 승인 없음).
  - Lambda 환경변수에 서비스 계정 JSON·`.p8` 이 들어가지만 **CloudWatch 로그에 토큰·키·거래 ID 가 찍히지 않습니다**(로그에는 HTTP 상태·오류 코드만).
  - DynamoDB 재사용 차단 항목: Android `pk = PLAY_TOKEN#<sha256(purchaseToken)>` · iOS `pk = APPLE_TXN#<sha256(originalTransactionId)>`, 모두 `sk = PURCHASE`.

## 5. 앱 `.env` 플래그 켜기 + 스토어 빌드

- [ ] `.env` 에 추가:

```bash
EXPO_PUBLIC_ENABLE_STORE_BILLING=true
```

  - EAS 빌드에도 반영: `eas env:create` 또는 `eas.json` 의 `build.env` 에 같은 값을 등록합니다.
- [ ] **새 네이티브 빌드**가 필요합니다 — `react-native-iap` · `react-native-nitro-modules` 는 네이티브 모듈이라
  **Expo Go 에서는 동작하지 않습니다.** (코드는 모듈이 없어도 크래시 없이 "준비 중" 안내로 끝나지만 실제 결제는 안 됩니다)
  - `app.json` 에 `com.android.vending.BILLING` 이 명시되어 있어, prebuild 시 `AndroidManifest.xml` 에 결제 권한이 들어갑니다.

### Android 출시용 AAB

`eas.json` 의 `production` 프로필은 `android.buildType: "app-bundle"` (AAB) 로 설정되어 있습니다.

```bash
# EAS Build (권장 · 클라우드에서 서명) — package.json 의 build:android:aab 와 같음
npx eas-cli build --platform android --profile production
# 또는
npm run build:android:aab

# 로컬에서 직접 빌드 (Android SDK + keystore 필요)
npx expo prebuild --platform android
cd android
./gradlew bundleRelease
# 산출물: android/app/build/outputs/bundle/release/app-release.aab
```

- 로컬 빌드 서명: `android/keystore.properties`(또는 `~/.gradle/gradle.properties`)에 업로드 keystore 정보를 지정하거나 `./gradlew bundleRelease -Pandroid.injected.signing.store.file=...` 로 넘깁니다.
- EAS Build 는 Play Console 업로드용 **업로드 키**(Play App Signing)를 사용합니다.

### iOS 출시용 IPA

```bash
npx eas-cli build --platform ios --profile production
# 또는
npm run build:ios
```

> 이 저장소 작업(PR) 환경에는 사용자의 Android keystore · Android SDK · Play Console / App Store Connect 자격 증명이 없어
> **서명된 AAB · IPA 는 실제로 빌드하지 않았습니다.** 위 명령을 사용자의 PC/CI 에서 실행해야 합니다.

- JS 번들 확인만: `npx expo export --platform android --output-dir /tmp/expo-export-check --max-workers 1` · `--platform ios` 도 동일.
- autolinking 확인: `npx expo-modules-autolinking react-native-config --platform android | grep -E "react-native-iap|nitro"`

## 6. 테스트 계정으로 실결제 · 복원 · 중복 결제 방지 확인

- [ ] 라이선스 테스트(Android) / Sandbox(Apple) 계정으로 앱에 로그인 → 암기 드릴 또는 Pro 메뉴에서 **Pro 모달**을 엽니다.
  - 가격 표시가 스토어 상품 가격(₩4,900)으로 바뀌는지 확인합니다.
- [ ] **결제 버튼 → 스토어 결제 시트 → 구매 완료** → 서버 검증 → 평생 소장 활성화(등급 `pro_lifetime`, `source: purchase`) 확인.
  - 결제 버튼은 결제·검증이 진행 중이면 비활성화되고(연타 불가), 이미 `pro_lifetime` 이면 결제창을 열지 않습니다.
  - 결제 전 스토어 계정의 기존 소유 구매를 먼저 확인해, 이미 있으면 새 결제 대신 **구매 복원 검증**으로 전환합니다.
- [ ] **취소**: 결제 시트를 닫으면 아무 등급 변화 없이 모달이 그대로 유지됩니다.
- [ ] **승인 대기**(현금 결제 등 일부 수단): "결제가 아직 승인 대기 중" 안내가 나오고 등급은 열리지 않습니다.
  승인 후 모달의 **구매 복원**으로 확인합니다.
- [ ] **구매 복원**: 앱을 지우고 다시 설치(또는 다른 기기) 후 같은 계정으로 로그인 → Pro 모달 → **구매 복원** →
  서버 재검증 후 `pro_lifetime` 활성화 + 미완료 거래 완료 처리.
- [ ] **중복 결제 방지**: 이미 평생 소장인 계정에서 결제 버튼을 눌러도 결제창이 열리지 않습니다 · 스토어 계정에 구매가 남아 있으면
  버튼을 눌렀을 때 결제창 대신 복원 검증이 실행됩니다 · 스토어가 `already-owned` 를 돌려줘도 자동으로 복원 검증으로 전환됩니다.
- [ ] **계정 재사용 차단**: 같은 스토어 계정으로 앱에서 로그아웃하고 다른 계정으로 로그인 → 같은 구매는 다시 쓰이지 않습니다
  (앱은 계정별로 구매 복원 시 409 `PURCHASE_ALREADY_USED` 안내).
- [ ] **환불/취소**: 스토어에서 환불한 거래는 `422 TRANSACTION_REVOKED`(iOS) · `422 PURCHASE_CANCELED`(Android)로 거절됩니다.
- [ ] 테스트 구매는 Play Console 주문 관리 / App Store Connect 에서 정기적으로 **환불** 처리합니다.

---

## 오류 코드 참고 (`POST /entitlement/purchase-verify`)

| HTTP | `code` | 의미 / 앱 안내 |
|---:|---|---|
| 400 | `INVALID_BODY` | platform 은 `'android'` · `'ios'` 만 · productId / purchaseToken / transactionId / JWS 형식 오류 |
| 400 | `PRODUCT_MISMATCH` | 요청 productId 가 서버의 평생 소장 상품 ID 와 다름 (iOS 거래 payload 의 productId 불일치는 422) |
| 401 | `UNAUTHORIZED` | 로그인 필요 (authorizer) |
| 409 | `PURCHASE_ALREADY_USED` | 같은 구매 토큰/거래가 이미 다른 계정에 등록됨 |
| 422 | `PURCHASE_PENDING` | (Android) `purchaseState=2` 승인 대기 — 나중에 구매 복원으로 확인 |
| 422 | `PURCHASE_CANCELED` | (Android) `purchaseState=1` 취소 |
| 422 | `PURCHASE_NOT_FOUND` / `PURCHASE_INVALID` | (Android) Google Play 에서 토큰을 찾지 못함 / 유효하지 않음 |
| 422 | `TRANSACTION_NOT_FOUND` | (iOS) App Store 에서 거래를 찾지 못함 (production·sandbox 모두 없음) |
| 422 | `TRANSACTION_INVALID` | (iOS) JWS 서명·체인 실패 · bundleId/transactionId 불일치 · environment 이상값 |
| 422 | `TRANSACTION_REVOKED` | (iOS) 환불·취소된 거래(`revocationDate` 존재) |
| 502 | `PLAY_API_ERROR` | (Android) Google OAuth/결제 API 호출 실패 — 잠시 후 재시도 |
| 502 | `APPLE_API_ERROR` | (iOS) App Store Server API 호출·인증 실패 — 잠시 후 재시도 |
| 503 | `BILLING_NOT_CONFIGURED` | Google 서비스 계정 또는 Apple App Store Server API 설정 미비 — 자동 승인 없음 |

- 앱은 같은 코드를 `purchaseErrorMessage()`(`src/core/entitlement.ts`)로 한국어 안내로 바꿔 보여 줍니다.
- 응답 본문은 `{ "error": "<CODE>", "code": "<CODE>", "message": "<한국어 안내>" }` 형식입니다.
