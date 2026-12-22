# OK복싱 트레이너 — AWS Cognito(Google · 카카오) + DynamoDB 동기화 설정 가이드

이 문서는 `aws/template.yaml`(AWS SAM) 스택을 배포하고, 앱에서 **Google · 카카오 로그인 + 운동 기록/스트릭/내 콤보 클라우드 동기화**를 켜는 순서를 다룹니다.
스택 구성은 모두모아(`work/modumoa/aws/template.yaml`)와 같습니다: **SAM `nodejs22.x` arm64 + HTTP API + DynamoDB On-Demand(단일 테이블) + Cognito**.

> 로그인하지 않거나 `.env` 가 비어 있으면 앱은 기존과 100% 동일한 **로컬 저장 모드**로 동작합니다.

---

## 0. 준비물

- Node.js 22 (앱·백엔드 테스트 모두 Node 22 기준)
- AWS CLI v2 (자격 증명 설정 완료) · **AWS SAM CLI** (`sam --version`)
- Google Cloud Console 계정, Kakao Developers 앱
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
| Parameter `CognitoDomainPrefix` | 빈 값(자동 `okboxing-<계정ID>-dev`) 또는 전 세계 유일한 접두사 |
| Deploy artifacts to S3 / Create IAM role | 기본값(Y) |

배포가 끝나면 **Outputs** 에서 아래 두 값을 확인합니다. (AWS 콘솔 → CloudFormation → `okboxing-dev` → Outputs)

- `CognitoDomain` — 예: `okboxing-123456789012-dev.auth.ap-northeast-2.amazoncognito.com`
- `CognitoIdpRedirectUri` — 예: `https://okboxing-123456789012-dev.auth.ap-northeast-2.amazoncognito.com/oauth2/idpresponse`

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
| `CognitoDomainPrefix` | 1단계와 **동일하게** (빈 값이면 자동 생성된 접두사가 유지됨) |

- 한쪽만 켜도 됩니다(`EnableGoogle=false` / `EnableKakao=false`).
- 재배포 후 앱 클라이언트(`BoxingUserPoolClient`)의 `SupportedIdentityProviders` 가 켠 공급자에 맞게 갱신됩니다.

재배포 후 **Outputs** 전체:

| Output | 앱 환경변수 |
|---|---|
| `ApiUrl` | `EXPO_PUBLIC_API_BASE` |
| `CognitoDomain` | `EXPO_PUBLIC_COGNITO_DOMAIN` |
| `UserPoolClientId` | `EXPO_PUBLIC_COGNITO_CLIENT_ID` |
| `Region` (또는 `ap-northeast-2`) | `EXPO_PUBLIC_COGNITO_REGION` |

### 동작 확인 (선택)

```bash
API=$(aws cloudformation describe-stacks --stack-name okboxing-dev \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
curl "$API/health"          # {"ok":true,"service":"okboxing-api","stage":"dev",...}
curl -i "$API/me"           # 401 UNAUTHORIZED (JWT 없음)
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
```

- 네 값 중 하나라도 비어 있으면 앱은 **"클라우드 연결 전 · 로컬 저장 모드"** 로만 표시됩니다.
- 이 값들은 `EXPO_PUBLIC_` 접두사라 번들에 포함됩니다. **클라이언트 시크릿·AWS 키는 절대 넣지 마세요.**

2. EAS 빌드에도 같은 값을 넘깁니다. (`.env` 는 EAS 빌드 서버에 자동 업로드되지 않습니다)

```bash
# 예: preview / production 환경에 등록 (plaintext = 번들에 포함되는 공개 값)
eas env:create --name EXPO_PUBLIC_API_BASE --value "$API_URL" --environment preview --visibility plaintext
eas env:create --name EXPO_PUBLIC_COGNITO_DOMAIN --value "$COGNITO_DOMAIN" --environment preview --visibility plaintext
eas env:create --name EXPO_PUBLIC_COGNITO_CLIENT_ID --value "$CLIENT_ID" --environment preview --visibility plaintext
eas env:create --name EXPO_PUBLIC_COGNITO_REGION --value "ap-northeast-2" --environment preview --visibility plaintext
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
   - 설정 완료 → **Google로 시작** / **카카오로 시작** 버튼 표시
   - 로그인 후 → 닉네임(탭해서 편집) · 이용 등급 라벨 · 마지막 동기화 시각 · **지금 동기화** · **로그아웃**

### 로컬에서 웹 번들로 빠르게 확인 (선택)

```bash
npx expo start --android    # 개발 빌드/에뮬레이터. .env 값이 인라인됨
```

---

## API 요약

모든 보호 경로는 Cognito JWT(`Authorization: Bearer <access_token>`)가 필요하며,
데이터는 JWT `sub` 기준 `pk = USER#<sub>` 로만 격리됩니다 (요청 본문의 `sub`/`pk` 는 무시).

| Method | Path | 인증 | 설명 |
|---|---|---|---|
| GET | `/health` | 없음 | 헬스체크 |
| GET | `/me` | JWT | 프로필 조회 — `nickname`, `preferredCoachId`, `preferredLevel`, `entitlement`·`gymCode`(읽기 전용), `updatedAt` |
| PUT | `/me` | JWT | 프로필 부분 갱신 — `nickname`·`preferredCoachId`·`preferredLevel` 만 수정 가능 (`entitlement`·`gymCode` 는 서버가 무시) |
| GET | `/sync?since=<ms>` | JWT | `since` 초과 변경분(프로필·세션·내 콤보, 톰스톤 포함) 증분 조회 |
| POST | `/sync` | JWT | 배치 멱등 upsert(`updatedAt` LWW, 동시각은 톰스톤 우선, `deletedAt` 소프트 삭제·90일 TTL) + `since` 초과분 응답 |

- 축소/삭제는 `deletedAt`(ms) 톰스톤으로 전파되며, 같은 시각에는 삭제가 이깁니다.
- 응답의 `serverTime` 을 다음 요청의 `since` 로 사용합니다.

---

## 문제 해결

| 증상 | 확인 |
|---|---|
| 기록 탭에 "클라우드 연결 전 · 로컬 저장 모드" | `.env` 네 값이 모두 있는지, 새 네이티브 빌드인지 확인 |
| 브라우저에 `redirect_mismatch` | Google/Kakao 에 등록한 Redirect URI 가 `https://<CognitoDomain>/oauth2/idpresponse` 와 정확히 같은지(슬래시·http 포함) |
| 로그인 후 `unauthorized_client` / 공급자 오류 | `EnableGoogle`/`EnableKakao` 가 `true` 로 재배포됐는지, Outputs `UserPoolClientId` 가 최신인지 확인 |
| 카카오 로그인 후 이메일이 없다는 오류 | 정상입니다. 앱은 `sub` 로 식별하므로 이메일을 비즈앱 설정하지 않아도 됩니다 |
| `sam deploy` 에서 도메인 충돌 | `CognitoDomainPrefix` 는 전 세계 유일해야 합니다. 다른 접두사로 재배포 |
| 401 `UNAUTHORIZED` | access token 만료 → 앱에서 **지금 동기화**(자동 갱신 포함) 또는 재로그인 |
| 오프라인인데 기록이 사라짐 | 동기화 실패 시 로컬 AppData 는 건드리지 않습니다. 기록 탭의 로컬 기록을 확인하고 네트워크 복구 후 **지금 동기화** |

---

## 향후 유료화 확장 메모 (OK복싱 초대 코드 무료 + Play 비소모성 1회 결제)

- 프로필에 `entitlement`(`'free' | 'gym_member' | 'lifetime_pro'`, 기본 `'free'`)와 `gymCode`(`string | null`)를 **서버 전용 읽기 필드**로 넣어 두었습니다. 클라이언트 `PUT /me`·`POST /sync` 로는 보내도 서버가 무시하므로 스스로 상향할 수 없습니다.
- 확정 모델: **OK복싱 회원은 초대/매장 코드(`gymCode`)로 `gym_member` 무료**, 외부 유저는 **Google Play 비소모성 상품 1회 결제(예: 4,900~9,900원)로 `lifetime_pro` 평생 소장**.
- 다음 PR 에서 Play 영수증 검증(서버 전용 쓰기 경로)과 매장 코드 매핑(`gymCode → gym_member`)만 추가하면 되고, 앱 카드의 등급 라벨(`ENTITLEMENT_LABELS`)과 `AccountSyncCard` 는 그대로 씁니다.
