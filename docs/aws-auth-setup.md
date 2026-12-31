# 원투레이너 — AWS Cognito(Google · 카카오) + 네이버 로그인 + DynamoDB 동기화 설정 가이드

이 문서는 `aws/template.yaml`(AWS SAM) 스택을 배포하고, 앱에서 **Google · 카카오 · 네이버 로그인 + 운동 기록/스트릭/내 콤보 클라우드 동기화**를 켜는 순서를 다룹니다.
스택 구성은 모두모아(`work/modumoa/aws/template.yaml`)와 같습니다: **SAM `nodejs22.x` arm64 + HTTP API + DynamoDB On-Demand(단일 테이블) + Cognito**.

- **Google · 카카오** — Cognito Hosted UI(OIDC/소셜 공급자) + PKCE
- **네이버** — 네이버는 표준 OIDC discovery(`/.well-known/openid-configuration`)·JWKS 가 없어 Cognito OIDC IdP 에 바로 붙지 않습니다.
  그래서 Lambda 가 Client Secret 을 지니고 네이버와 OAuth 2.0 을 대신 처리하는 **OAuth 어댑터**(`/auth/naver/start` → `/callback` → `/exchange` → `/refresh`)를 씁니다. 앱에는 비밀값이 전혀 들어가지 않습니다.

> 로그인하지 않거나 `.env` 가 비어 있으면 앱은 기존과 100% 동일한 **로컬 저장 모드**로 동작합니다.

---

## 0. 준비물

- Node.js 22 (앱·백엔드 테스트 모두 Node 22 기준)
- AWS CLI v2 (자격 증명 설정 완료) · **AWS SAM CLI** (`sam --version`)
- Google Cloud Console 계정, Kakao Developers 앱, Naver Developers 앱
- (앱 빌드용) EAS CLI (`npm i -g eas-cli`, `eas login`)

스택은 **dev/prod** 를 파라미터로 구분합니다. 아래 예시는 `dev` 기준입니다.

---

## 1단계. 먼저 기본 스택을 배포해 Cognito 도메인을 확보한다

Google·카카오 콘솔에 등록할 Redirect URI 는 Cognito 도메인 주소(`https://<domain>/oauth2/idpresponse`)인데,
그 도메인은 스택을 배포해야 만들어집니다. 그래서 **소셜 공급자를 끈 상태로 한 번 배포 → 도메인 확인 → 콘솔 등록 → 공급자를 켜서 재배포** 순서로 진행합니다.

```bash
cd aws
npm install
sam build
sam deploy --guided
```

`sam deploy --guided` 입력 예시:

| 항목 | 값 |
|---|---|
| Stack name | `okboxing-dev` |
| AWS Region | `ap-northeast-2` |
| Parameter `Stage` | `dev` |
| Parameter `EnableGoogle` | `false` (이번 단계는 끔) |
| Parameter `EnableKakao` | `false` (이번 단계는 끔) |
| Parameter `GoogleClientId` / `GoogleClientSecret` | 빈 값 |
| Parameter `KakaoClientId` / `KakaoClientSecret` | 빈 값 |
| Parameter `EnableNaver` | `false` (이번 단계는 끔) |
| Parameter `NaverClientId` / `NaverClientSecret` | 빈 값 |
| Parameter `NaverJwtSecret` | 빈 값 |
| Parameter `CognitoDomainPrefix` | 빈 값(자동 `okboxing-<계정ID>-dev`) 또는 전 세계 유일한 접두사 |
| Deploy artifacts to S3 / Create IAM role | 기본값(Y) |

배포가 끝나면 **Outputs** 에서 아래 값을 확인합니다. (AWS 콘솔 → CloudFormation → `okboxing-dev` → Outputs)

- `CognitoDomain` — 예: `okboxing-123456789012-dev.auth.ap-northeast-2.amazoncognito.com`
- `CognitoIdpRedirectUri` — 예: `https://okboxing-123456789012-dev.auth.ap-northeast-2.amazoncognito.com/oauth2/idpresponse`
- `ApiUrl` — 예: `https://xxxxxxxxxx.execute-api.ap-northeast-2.amazonaws.com` (앱의 `EXPO_PUBLIC_API_BASE`)
- `NaverCallbackUrl` — 예: `https://xxxxxxxxxx.execute-api.ap-northeast-2.amazonaws.com/auth/naver/callback` (**3-B단계 네이버 콜백 URL 로 그대로 등록**)

> `samconfig.toml` 은 `aws/samconfig.toml.example` 을 참고해 만드세요. **계정 ID·클라이언트 시크릿을 samconfig.toml 에 적어 커밋하지 마세요** (`.gitignore` 에 포함됨). NoEcho 파라미터 시크릿은 `--guided` 또는 배포 시 입력으로 넣습니다.

---

## 2단계. Google Cloud Console OAuth 2.0 클라이언트 만들기

1. [Google Cloud Console](https://console.cloud.google.com/) → 프로젝트 선택(또는 새 프로젝트) → **API 및 서비스 → OAuth 동의 화면**
   - User Type: **외부(External)** → 앱 이름·지원 이메일 입력 → 범위에 `openid`, `email`, `profile` 추가 → 테스트 사용자에 본인 계정 추가(테스트 모드인 동안).
2. **API 및 서비스 → 사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
   - 애플리케이션 유형: **웹 애플리케이션**
   - 이름: 예) `okboxing-cognito-dev`
   - **승인된 리디렉션 URI**에 1단계의 `CognitoIdpRedirectUri` 를 그대로 추가:
     `https://<CognitoDomain>/oauth2/idpresponse`
   - 승인된 JavaScript 원본은 필요 없습니다.
3. 생성된 **클라이언트 ID** 와 **클라이언트 시크릿** 을 메모합니다 → 각각 `GoogleClientId`, `GoogleClientSecret`.

> Cognito 의 Google 공급자는 `authorize_scopes` 가 `email profile openid` 조합이어야 합니다(템플릿에 이미 설정됨).
> 앱의 OAuth 스코프는 `openid profile` 이며, 사용자 식별은 이메일이 아니라 **Cognito `sub`** 기준입니다.

---

## 3단계. Kakao Developers 앱 설정 (OIDC)

1. [Kakao Developers](https://developers.kakao.com/) → 내 애플리케이션 → **애플리케이션 추가하기**
2. **앱 설정 → 플랫폼 → Web 사이트 도메인** 에 Cognito 도메인을 등록:
   `https://<CognitoDomain>`
3. **제품 설정 → 카카오 로그인** → **활성화 설정 ON**
4. **카카오 로그인 → 일반**
   - **OpenID Connect 활성화 ON** (필수 — Cognito 는 OIDC `issuer: https://kauth.kakao.com` 을 사용)
   - **Redirect URI** 에 `CognitoIdpRedirectUri` 등록: `https://<CognitoDomain>/oauth2/idpresponse`
   - **Client Secret**: 발급 후 **활성화 ON** → 값을 `KakaoClientSecret` 으로 사용
5. **카카오 로그인 → 동의항목**
   - 닉네임(`profile_nickname`), 프로필 사진(`profile_image`)을 **필수 동의**로 설정 (템플릿의 `authorize_scopes: openid profile_nickname profile_image` 와 일치)
   - 이메일은 설정하지 않아도 됩니다. **비즈앱 미전환 시 카카오는 이메일을 제공하지 않으며, 앱은 `sub` 기반으로 식별하므로 문제없습니다.** (User Pool 에 `email` 필수 제약을 두지 않음)
6. **앱 키** 에서 **REST API 키** 를 복사 → `KakaoClientId` (JavaScript 키·네이티브 앱 키가 아님)

> 참고: Kakao OIDC discovery 문서(`https://kauth.kakao.com/.well-known/openid-configuration`) 기준 엔드포인트를 템플릿에 명시해 두었습니다.
> 카카오 심사(동의항목) 상태에 따라 실제 로그인 시 동의 화면 문구는 달라질 수 있습니다.

---

## 3-B단계. 네이버 로그인 — Naver Developers 앱 등록 + Lambda OAuth 어댑터 설정

네이버는 OIDC discovery·ID 토큰(JWKS)을 제공하지 않아 Cognito OIDC 공급자로 붙일 수 없습니다.
대신 **Lambda 가 Client Secret 을 들고 네이버와 OAuth 2.0 을 대신 처리**합니다:

```
앱  ── POST /auth/naver/start ─────────▶ Lambda : state(10분 TTL) 생성 → 네이버 authorize URL 반환
앱  ── 인앱 브라우저로 authorize URL 오픈 ▶ nid.naver.com 로그인·동의
네이버 ─ GET /auth/naver/callback ───────▶ Lambda : state 1회 소비·만료 검사
                                                 → Client Secret 으로 네이버 토큰 교환 → /v1/nid/me 프로필 조회
                                                 → 일회용 code(2분 TTL) 발급 → 302 okboxing://auth/callback?code=..&state=..
앱  ── POST /auth/naver/exchange {code} ─▶ Lambda : code 1회 소비 → HS256 서명 토큰(access/id) + refresh 토큰
앱  ── POST /auth/naver/refresh {refresh_token} ─▶ 회전(rotating) 갱신     (Google·카카오의 refresh_token 흐름과 동일)
앱  ── POST /auth/naver/logout  {refresh_token} ─▶ refresh 토큰 폐기
```

1. [Naver Developers](https://developers.naver.com/) → **Application → 애플리케이션 등록**
   - 애플리케이션 이름: 예) `원투레이너`
   - **사용 API**: `네이버 로그인` 선택
   - **권한·제공 정보**: `닉네임`, `프로필 사진`(또는 기본 제공 항목)이면 충분합니다. **이메일은 선택하지 않아도 됩니다** — 앱은 이메일 없이 `response.id`(애플리케이션별 고유 식별자)로 `sub = naver:<id>` 를 만들고 `pk = USER#naver:<id>` 로 데이터를 격리합니다.
   - **로그인 오픈 API 서비스 환경**: `PC 웹`(또는 `모바일 웹`) 선택 후 **Callback URL** 에 1단계 Outputs 의 `NaverCallbackUrl` 을 **글자 하나까지 그대로** 입력:
     `https://<ApiUrl 호스트>/auth/naver/callback`  (예: `https://xxxxxxxxxx.execute-api.ap-northeast-2.amazonaws.com/auth/naver/callback`, `https`·슬래시 주의)
   - ※ Naver Developers 는 등록한 Callback URL 과 정확히 일치하는 주소로만 리다이렉트합니다. `api-gateway` 기본 도메인이 바뀌면 다시 등록하세요.
2. 등록 후 **내 애플리케이션 → 개요** 에서 **Client ID** 와 **Client Secret** 을 확인합니다 → 각각 `NaverClientId`, `NaverClientSecret`.
3. 네이버 토큰과는 별개로, Lambda 가 앱에 줄 **자체 HS256 서명 키** `NaverJwtSecret` 을 만듭니다(32자 이상). 예:

   ```bash
   openssl rand -base64 48
   ```

   - `NaverJwtSecret` 은 `NoEcho` 파라미터라 스택 어디에도 평문으로 남지 않습니다. 회전하고 싶을 때만 새 값으로 재배포하면 **기존 네이버 로그인 토큰이 모두 만료**됩니다(재로그인 필요).

> **콜백 URL 은 어디서 오나**
> - 템플릿은 `NAVER_CALLBACK_URL` 환경변수를 **넣지 않습니다** — `!Sub 'https://${BoxingApi}...'` 를 `BoxingFunction` 환경변수에 넣으면 `BoxingFunction → BoxingApi`, `BoxingApi(OpenAPI 통합 uri → ${BoxingFunction.Arn}) → BoxingFunction` **순환 의존성**이 생겨 `sam deploy` changeset 생성이 실패합니다.
> - 대신 `/auth/naver/start` 가 요청의 `event.requestContext.domainName`(+ 기본 스테이지 `$default` 가 아니면 `stage`)에서 콜백 URL 을 유도합니다 (`aws/src/naver.mjs` `deriveCallbackUrl`). `domainName` 은 API Gateway 가 직접 채우는 신뢰 값이고, `Host`·`X-Forwarded-Host` 헤더는 쓰지 않습니다.
> - 기본 스테이지는 `https://<API ID>.execute-api.<리전>.amazonaws.com/auth/naver/callback` 이라 아래 Outputs `NaverCallbackUrl` 과 같습니다. `NAVER_CALLBACK_URL` 환경변수를 명시적으로 넣으면(테스트·커스텀 도메인 오버라이드) 그 값이 우선합니다.
> - 배포 전 템플릿을 고쳤다면 `python3 scripts/check_cfn_cycles.py` 로 순환 0건을 확인하세요 (`aws-sam-translator` 로 실제 변환 후 의존성 그래프 검사).

> **보안 원칙**
> - `NaverClientSecret` · `NaverJwtSecret` 은 **Lambda(서버) 환경변수에만** 있습니다. 앱 `.env`·번들(`EXPO_PUBLIC_*`)·`eas.json` 에는 절대 넣지 마세요.
> - 앱 딥링크(`okboxing://auth/callback`)에는 **일회용 code·state 만** 실립니다. 네이버 토큰·프로필·네이버 id 는 딥링크에 뜬 적이 없습니다(서버→서버 통신).
> - state 는 32바이트 무작위로 DynamoDB 에 10분 TTL 저장 후 콜백에서 **조건부 삭제(1회 소비)** 하며 만료를 검사합니다 (CSRF·재전송 방어).
> - 일회용 code(2분 TTL)·refresh 토큰(30일 TTL)도 DynamoDB 에 **SHA-256 해시만 키로** 저장하고 교환 시 원자적으로 1회 소비합니다. 네이버 접근 토큰은 프로필 조회 직후 폐기(best effort)하고 저장하지 않습니다.
> - `NaverJwtSecret` 으로 서명한 토큰은 `iss=okboxing-naver`, `aud=okboxing-app`, `token_use=access`, `sub=naver:<id>` 이고, **access 토큰만** API Bearer 인증에 쓸 수 있습니다(ID 토큰 거부).

---

## 4단계. 소셜 공급자를 켜서 `sam deploy` 재배포

이제 발급받은 키로 스택을 다시 배포합니다.

```bash
cd aws
sam deploy --guided   # 또는 기존 samconfig 를 쓰고 parameter_overrides 만 수정
```

변경할 파라미터:

| 파라미터 | 값 |
|---|---|
| `EnableGoogle` | `true` (Google 켤 때) |
| `GoogleClientId` | 2단계의 클라이언트 ID |
| `GoogleClientSecret` | 2단계의 클라이언트 시크릿 |
| `EnableKakao` | `true` (카카오 켤 때) |
| `KakaoClientId` | 3단계의 REST API 키 |
| `KakaoClientSecret` | 3단계의 Client Secret |
| `EnableNaver` | `true` (네이버 켤 때) |
| `NaverClientId` | 3-B단계의 Client ID |
| `NaverClientSecret` | 3-B단계의 Client Secret |
| `NaverJwtSecret` | 3-B단계에서 만든 HS256 서명 키(32자 이상, `openssl rand -base64 48`) |
| `CognitoDomainPrefix` | 1단계와 **동일하게** (빈 값이면 자동 생성된 접두사가 유지됨) |

- 한쪽만 켜도 됩니다(`EnableGoogle=false` / `EnableKakao=false` / `EnableNaver=false`).
- 재배포 후 앱 클라이언트(`BoxingUserPoolClient`)의 `SupportedIdentityProviders` 가 켠 공급자에 맞게 갱신됩니다.
- **인증 구조 변경 안내**: HTTP API 는 라우트당 authorizer 를 하나만 둘 수 있어, `/me`·`/sync` 는 기존 기본 Cognito JWT authorizer 대신 **Lambda authorizer(`BoxingAuthorizerFunction`)** 가 검증합니다. 이 authorizer 는
  - Google·카카오 **Cognito JWT** 를 기존과 **같은 규칙**(RS256 서명=JWKS, `iss`, `client_id`/`aud`, `token_use`, `exp`)으로 검증하고,
  - 네이버 로그인의 **HS256 서명 토큰**을 `NaverJwtSecret` 으로 검증합니다.
  결과는 간이 응답(payload 2.0)으로 `event.requestContext.authorizer.lambda` 컨텍스트에 전달되고, authorizer 캐시는 끕니다(`ReauthorizeEvery: 0`). `EnableNaver=false` 여도 이 authorizer 로 동기화는 그대로 동작합니다.

재배포 후 **Outputs** 전체:

| Output | 앱 환경변수 |
|---|---|
| `ApiUrl` | `EXPO_PUBLIC_API_BASE` |
| `CognitoDomain` | `EXPO_PUBLIC_COGNITO_DOMAIN` |
| `UserPoolClientId` | `EXPO_PUBLIC_COGNITO_CLIENT_ID` |
| `Region` (또는 `ap-northeast-2`) | `EXPO_PUBLIC_COGNITO_REGION` |
| `NaverCallbackUrl` | (서버 전용 — Naver Developers Callback URL 에 등록하는 값, 앱에는 넣지 않음) |

### 동작 확인 (선택)

```bash
API=$(aws cloudformation describe-stacks --stack-name okboxing-dev \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
curl "$API/health"          # {"ok":true,"service":"okboxing-api","stage":"dev",...}
curl -i "$API/me"           # 401 (Bearer 토큰 없음 — Lambda authorizer 가 거부)
curl -s -X POST "$API/auth/naver/start"   # EnableNaver=true 면 {"state":"..","authorizeUrl":"https://nid.naver.com/oauth2.0/authorize?.."}
# EnableNaver=false 면 503 {"error":"NAVER_DISABLED",...}
```

---

## 5단계. 앱 `.env` 설정 및 EAS 빌드

1. 저장소 루트에서 `.env.example` 을 `.env` 로 복사하고 Outputs 값을 채웁니다.

```bash
cp .env.example .env
```

```dotenv
EXPO_PUBLIC_API_BASE=https://xxxxxxxxxx.execute-api.ap-northeast-2.amazonaws.com
EXPO_PUBLIC_COGNITO_DOMAIN=okboxing-123456789012-dev.auth.ap-northeast-2.amazoncognito.com
EXPO_PUBLIC_COGNITO_CLIENT_ID=<UserPoolClientId>
EXPO_PUBLIC_COGNITO_REGION=ap-northeast-2
EXPO_PUBLIC_ENABLE_NAVER=true
```

- 처음 네 값 중 하나라도 비어 있으면 앱은 **"클라우드 연결 전 · 로컬 저장 모드"** 로만 표시됩니다.
- `EXPO_PUBLIC_ENABLE_NAVER` 는 선택 항목입니다 — `true` 일 때만 **네이버로 시작** 버튼이 보이고, 비어 있거나 `false` 면 기존 화면(Google · 카카오) 그대로입니다.
- 이 값들은 `EXPO_PUBLIC_` 접두사라 번들에 포함됩니다. **클라이언트 시크릿·`NaverJwtSecret`·AWS 키는 절대 넣지 마세요** (네이버 관련 비밀값은 모두 Lambda 에만 있습니다).

2. EAS 빌드에도 같은 값을 넘깁니다. (`.env` 는 EAS 빌드 서버에 자동 업로드되지 않습니다)

```bash
# 예: preview / production 환경에 등록 (plaintext = 번들에 포함되는 공개 값)
eas env:create --name EXPO_PUBLIC_API_BASE --value "$API_URL" --environment preview --visibility plaintext
eas env:create --name EXPO_PUBLIC_COGNITO_DOMAIN --value "$COGNITO_DOMAIN" --environment preview --visibility plaintext
eas env:create --name EXPO_PUBLIC_COGNITO_CLIENT_ID --value "$CLIENT_ID" --environment preview --visibility plaintext
eas env:create --name EXPO_PUBLIC_COGNITO_REGION --value "ap-northeast-2" --environment preview --visibility plaintext
eas env:create --name EXPO_PUBLIC_ENABLE_NAVER --value "true" --environment preview --visibility plaintext
```

또는 `eas.json` 의 `build.preview.env` / `build.production.env` 에 같은 키를 직접 넣어도 됩니다.

3. 빌드 —

```bash
eas build --platform android --profile preview    # 내부 배포 APK
# 또는 production (AAB)
eas build --platform android --profile production
```

> 이번 PR 에서 `expo-web-browser` · `expo-crypto` 네이티브 모듈이 추가되고 `app.json` 의 `scheme` 이 `okboxing` 이 되었습니다.
> 기존 설치본은 OTA 로는 반영되지 않으니 **새로 빌드한 APK/AAB 를 설치**해야 로그인이 동작합니다.

4. 앱에서 **기록 탭 상단 카드** 확인:
   - 설정 완료 → **Google로 시작** / **카카오로 시작** (+ `EXPO_PUBLIC_ENABLE_NAVER=true` 면 **네이버로 시작**(브랜드 컬러 `#03C75A`, 흰 글씨) 버튼 추가)
   - 로그인 후 → 닉네임(탭해서 편집) · 이용 등급 라벨 · 마지막 동기화 시각 · **지금 동기화** · **로그아웃** (Google·카카오·네이버 모두 동일)
   - 네이버 로그인도 토큰 만료 전 자동 갱신(`/auth/naver/refresh` 회전) · 로그아웃 시 refresh 토큰 폐기(`/auth/naver/logout`)가 Google·카카오와 같은 흐름으로 동작합니다.

### 로컬에서 웹 번들로 빠르게 확인 (선택)

```bash
npx expo start --android    # 개발 빌드/에뮬레이터. .env 값이 인라인됨
```

---

## API 요약

모든 보호 경로는 `Authorization: Bearer <access_token>` 이 필요하며,
데이터는 검증된 토큰의 `sub` 기준 `pk = USER#<sub>` 로만 격리됩니다 (요청 본문의 `sub`/`pk` 는 무시).
`sub` 는 Google·카카오면 Cognito `sub`(UUID), 네이버 로그인이면 `naver:<response.id>` 입니다.

| Method | Path | 인증 | 설명 |
|---|---|---|---|
| GET | `/health` | 없음 | 헬스체크 |
| GET | `/me` | Bearer | 프로필 조회 — `nickname`, `preferredCoachId`, `preferredLevel`, `entitlement`·`gymCode`(읽기 전용), `updatedAt` |
| PUT | `/me` | Bearer | 프로필 부분 갱신 — `nickname`·`preferredCoachId`·`preferredLevel` 만 수정 가능 (`entitlement`·`gymCode` 는 서버가 무시) |
| GET | `/sync?since=<ms>` | Bearer | `since` 초과 변경분(프로필·세션·내 콤보, 톰스톤 포함) 증분 조회 |
| POST | `/sync` | Bearer | 배치 멱등 upsert(`updatedAt` LWW, 동시각은 톰스톤 우선, `deletedAt` 소프트 삭제·90일 TTL) + `since` 초과분 응답 |
| POST | `/auth/naver/start` | 없음 | 네이버 로그인 시작 — `{ state, authorizeUrl, expiresIn }` (state 10분 TTL) |
| GET | `/auth/naver/callback` | 없음 | 네이버 콜백 — state 검증 후 `302 okboxing://auth/callback?code=<일회용 code>&state=<state>` (오류는 `?error=..&error_description=..`) |
| POST | `/auth/naver/exchange` | 없음 | `{ code }` → `{ access_token, id_token, refresh_token, token_type, expires_in }` (code 2분 TTL·1회용) |
| POST | `/auth/naver/refresh` | 없음 | `{ refresh_token }` → 새 토큰 세트 (회전, 30일) |
| POST | `/auth/naver/logout` | 없음 | `{ refresh_token }` → refresh 토큰 폐기(멱등) |

- `Bearer` 인증은 Lambda authorizer 가 **Cognito JWT(Google·카카오, RS256)** 와 **네이버 HS256 토큰**을 모두 검증합니다. 실패는 401.
- 축소/삭제는 `deletedAt`(ms) 톰스톤으로 전파되며, 같은 시각에는 삭제가 이깁니다.
- 응답의 `serverTime` 을 다음 요청의 `since` 로 사용합니다.

---

## 문제 해결

| 증상 | 확인 |
|---|---|
| 기록 탭에 "클라우드 연결 전 · 로컬 저장 모드" | `.env` 네 값이 모두 있는지, 새 네이티브 빌드인지 확인 |
| Google·카카오만 보이고 **네이버로 시작** 버튼이 안 보임 | `.env`/EAS 에 `EXPO_PUBLIC_ENABLE_NAVER=true` 가 들어갔는지, 새 JS 번들(재빌드)인지 확인 |
| 네이버 로그인 시 503 `NAVER_DISABLED` | `EnableNaver=true` 와 `NaverClientId`·`NaverClientSecret`·`NaverJwtSecret`(32자 이상)이 채워진 스택인지 확인 |
| 네이버 로그인 시 500 `NAVER_CALLBACK_UNAVAILABLE` | API Gateway HTTP API 를 거치지 않았거나 `requestContext.domainName` 이 없는 요청입니다. Outputs `ApiUrl` 로 배포된 API 를 호출하는지 확인하세요 (콜백 URL 은 요청 컨텍스트에서 유도됩니다) |
| 브라우저에 `redirect_mismatch` | Google/Kakao 에 등록한 Redirect URI 가 `https://<CognitoDomain>/oauth2/idpresponse` 와 정확히 같은지(슬래시·http 포함) |
| 네이버 화면 뒤 `invalid_state` 오류 | 로그인을 10분 안에 마쳤는지 확인(재시도). state 는 1회용이라 뒤로 가기·새로고침으로 재사용할 수 없습니다 |
| 네이버 Developers 에서 Callback URL 불일치 | Naver Developers 에 등록한 URL 이 Outputs `NaverCallbackUrl` 과 글자 하나까지 같은지(`https`, 끝 슬래시 없음) 확인 |
| 로그인 후 `unauthorized_client` / 공급자 오류 | `EnableGoogle`/`EnableKakao` 가 `true` 로 재배포됐는지, Outputs `UserPoolClientId` 가 최신인지 확인 |
| 카카오 로그인 후 이메일이 없다는 오류 | 정상입니다. 앱은 `sub` 로 식별하므로 이메일을 비즈앱 설정하지 않아도 됩니다 |
| `sam deploy` 에서 도메인 충돌 | `CognitoDomainPrefix` 는 전 세계 유일해야 합니다. 다른 접두사로 재배포 |
| 401 `UNAUTHORIZED` | access token 만료 → 앱에서 **지금 동기화**(자동 갱신 포함) 또는 재로그인. 네이버는 `/auth/naver/refresh` 가 401 이면 재로그인 필요 |
| 오프라인인데 기록이 사라짐 | 동기화 실패 시 로컬 AppData 는 건드리지 않습니다. 기록 탭의 로컬 기록을 확인하고 네트워크 복구 후 **지금 동기화** |

---

## 엔타이틀먼트 — 제휴 체육관 회원 영수증 인증 + ₩4,900 평생 소장 게이트

- 이제 별도 API 와 배포 파라미터로 연결돼 있습니다: `GET /entitlement/status` · `POST /entitlement/receipt-verify`
  (+ 템플릿 파라미터 `ReceiptOcrProvider` · `ReceiptOcrApiUrl` · `ReceiptOcrApiKey` · `ReceiptMerchantKeywords` · `ReceiptMerchantPhones` · `ReceiptMerchantIds` · `ReceiptMerchantAddresses` · `ReceiptMaxAgeDays` · `ReceiptMinAmountKrw` · `ProLifetimePriceKrw`). `ReceiptOcrProvider` 기본값은 `textract`(Amazon Textract DetectDocumentText — 영수증 1장당 소액 과금 · `textract:DetectDocumentText` IAM 은 조건부 부여).
- 프로필의 `entitlement`(`'free' | 'gym_member' | 'lifetime_pro'`)·`gymCode` **서버 전용 읽기 필드**는 그대로 유지되며(클라이언트가 보내도 서버가 무시),
  실제 등급은 `USER#<sub> / ENTITLEMENT` 항목이 진실원입니다. (없으면 기존 PROFILE 슬롯을 폴백으로 읽음)
- 영수증 이미지 원본은 저장하지 않고 해시(`RECEIPT_HASH#<sha256>`)만 조건부 저장으로 중복을 막습니다. OCR 미설정 시 `PROVIDER_NOT_CONFIGURED`(503).
- 전체 정책 · API · 개인정보 설계 · 배포 체크리스트는 [`docs/entitlement-receipt.md`](entitlement-receipt.md) 를 보세요.
- `gymCode`(매장 코드) 무료 해금은 아직 미구현입니다. Google Play 1회 결제 서버 검증(`POST /entitlement/purchase-verify` · `PlayBillingServiceAccountJson`)은 코드 연동 완료 — 운영 켜기는 [`play-billing-setup.md`](play-billing-setup.md) 체크리스트를 따르세요(서비스 계정 미설정 시 503 · `EXPO_PUBLIC_ENABLE_STORE_BILLING=false` 기본).
