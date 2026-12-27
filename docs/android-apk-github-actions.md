# GitHub Actions 로 Android APK 빌드 (수동)

EAS Free 빌드 한도를 다 써서(EAS 클라우드 빌드는 2027-01-01 초기화) Windows PC에 Android SDK/JDK를 깔기 어려울 때 쓰는 우회로다.
GitHub Actions 무료 `ubuntu-latest` 러너에서 release APK를 빌드해 워크플로 아티팩트로 내려받는다.
워크플로 파일: `.github/workflows/android-apk.yml` (트리거: `workflow_dispatch` 수동 실행만).

## 1분 사용법

1. 이 PR을 `main`에 머지한 뒤 GitHub 저장소(**et993382-droid/boxing-vr**) → **Actions** 탭을 연다.
2. 왼쪽 목록에서 **Android APK (수동 빌드)** 를 고르고 **Run workflow** 버튼을 누른다.
3. 브랜치 `main` 그대로 **Run workflow** 실행. (보통 10~20분, 최대 35분)
4. 실행이 끝나면 실행 페이지 아래 **Artifacts** 에서 `okboxing-trainer-release-apk-<실행번호>.zip` 을 내려받아 압축을 풀면 `app-release.apk` 가 나온다.
   - 아티팩트 보관 기간은 14일이다.
5. APK를 폰으로 옮겨 설치한다. **서명 키가 기존 EAS preview APK와 달라서 기존 앱 위에 덮어 설치되지 않는다 → 기존 앱을 삭제한 뒤 설치해야 한다.**
   - 앱을 삭제하면 폰에 저장된 기록(세션 기록 · 내 콤보 · 설정)도 함께 지워진다.
   - 클라우드 동기화(`EXPO_PUBLIC_*` 4개)를 넣어 빌드한 APK라면 삭제 전에 앱에서 동기화해 두면 다시 로그인한 뒤 기록이 돌아온다. 로컬 모드였다면 앱 안의 기록은 복구되지 않는다.
   - `versionCode` 가 prebuild 기본값 `1` 고정이라 어차피 덮어 설치가 되지 않는다(EAS는 `appVersionSource: remote` 로 버전을 서버에서 올린다).

> 참고: 이 저장소는 공개 저장소다. 공개 저장소의 Actions 아티팩트(APK)는 누구나 내려받을 수 있고, `EXPO_PUBLIC_*` 값은 APK 번들에 그대로 인라인된다. 아래 목록의 공개 클라이언트 값만 넣고 **클라이언트 시크릿 · AWS 액세스 키는 절대 넣지 않는다** (`.env.example` 과 같은 규칙).

## `EXPO_PUBLIC_*` 시크릿 연결 (선택)

값이 없어도 빌드는 그대로 성공하며, 앱은 클라우드 로그인·GA4 없이 기존과 같은 로컬 저장 모드로 동작한다.

GitHub 저장소 → **Settings → Secrets and variables → Actions → New repository secret** 에 아래 이름으로 등록한다.
(`.env.example`, `.env.ga4.example`, `docs/aws-auth-setup.md`, `docs/ga4-setup.md` 에서 가져오는 값)

| 시크릿 이름 | 값 출처 | 비고 |
|---|---|---|
| `EXPO_PUBLIC_API_BASE` | `sam deploy` Outputs `ApiUrl` | 예: `https://xxxxxxxxxx.execute-api.ap-northeast-2.amazonaws.com` |
| `EXPO_PUBLIC_COGNITO_DOMAIN` | Outputs `CognitoDomain` | 프로토콜 없이 호스트만 |
| `EXPO_PUBLIC_COGNITO_CLIENT_ID` | Outputs `UserPoolClientId` | public client(PKCE) |
| `EXPO_PUBLIC_COGNITO_REGION` | 예: `ap-northeast-2` | 비어 있으면 클라우드 로그인이 숨겨짐 |
| `EXPO_PUBLIC_GA4_MEASUREMENT_ID` | GA4 측정 ID | 예: `G-XXXXXXXXXX` |
| `EXPO_PUBLIC_GA4_API_SECRET` | GA4 Measurement Protocol API secret | 번들에 들어가는 클라이언트 키 |

- 네 개의 Cognito/API 값이 모두 유효해야 앱 기록 탭에 **Google로 시작 / 카카오로 시작** 버튼이 나타난다. 하나라도 없으면 로컬 저장 모드다.
- 워크플로는 값이 있는 시크릿만 `.env` (gitignore 대상)에 써 넣는다. 로그에는 변수 이름과 set/unset 여부만 찍는다.

## 빌드 설정 메모 (2026-12-24 prebuild 결과 기준)

- `app.json`: 이름 `OK복싱 트레이너`, Android 패키지 `com.eunseon.boxingvr`, version `2.0.0`, scheme `okboxing`, 플러그인 `expo-splash-screen` · `expo-web-browser`.
- `eas.json` 의 `preview` 프로필(`distribution: internal`, `android.buildType: apk`)은 **EAS 전용 설정**이라 이 워크플로의 Gradle 빌드에는 영향을 주지 않는다. 대신 `expo prebuild` 가 만든 템플릿의 `release` buildType을 그대로 쓴다:
  - `signingConfig signingConfigs.debug` → `android/app/debug.keystore` 의 debug 서명. 별도 keystore 시크릿 없이 설치 가능한 APK가 나온다.
  - `minifyEnabled true` (R8, `proguard-android-optimize.txt` + `android/app/proguard-rules.pro`) — Expo SDK 58 템플릿 기본값 `android.enableMinifyInReleaseBuilds=true`.
  - `shrinkResources false`, `crunchPngs true`.
- **커스텀 R8/ProGuard 설정은 없다.** v1의 `expo-build-properties` + `extraProguardRules`(expo-gl keep 규칙)는 v2에서 `expo-gl` 을 제거하면서 함께 빠졌다. `app.json` 에 `expo-build-properties` 플러그인도 없고, `proguard-rules.pro` 에는 reanimated/turbomodule 기본 keep 2줄만 있다.
- prebuild가 쓰는 Android 툴체인(Expo SDK 58 기본값): compileSdk 37 · targetSdk 36 · minSdk 24 · buildTools 37.0.0 · NDK 27.1.12297006 · Gradle 9.4.1 · JDK 17 · ABI `armeabi-v7a,arm64-v8a,x86,x86_64` 전부.
- prebuild 로그에 `userInterfaceStyle: Install expo-system-ui` 경고가 뜨지만 빌드는 진행된다(앱은 자체 다크 테마 사용, 의존성 추가 안 함).
- `versionName` 은 `app.json` 의 `2.0.0`, `versionCode` 는 prebuild 기본값 `1`.

## 워크플로가 하는 일 (로컬 재현)

```bash
npm ci
# EXPO_PUBLIC_* 값을 .env 에 넣은 경우에만 클라우드/분석 활성화
CI=1 npx expo prebuild --platform android --no-install
cd android
./gradlew assembleRelease --no-daemon -x lint
# 결과물: android/app/build/outputs/apk/release/app-release.apk
```

> `npx expo prebuild --non-interactive` 플래그는 Expo CLI가 지원하지 않는다(`--non-interactive is not supported, use $CI=1 instead` 경고 후 그대로 진행). 워크플로는 `CI=1` 환경변수로 비대화 실행한다.

## 주의 · 트러블슈팅

- **기존 앱 삭제 후 설치**: 위 서명 키 차이 때문. "앱이 설치되지 않았습니다" 가 뜨면 기존 OK복싱 트레이너를 삭제하고 다시 설치한다.
- **첫 실행이 가장 느리다**: Gradle·npm 캐시가 비어 있어 20분 안팎까지 걸릴 수 있다. 35분을 넘기면 실행이 취소되니, 타임아웃 시 워크플로의 `timeout-minutes` 를 늘리거나 `./gradlew` 에 `-PreactNativeArchitectures=arm64-v8a,armeabi-v7a` 를 붙여 ABI를 2개로 줄인다.
- 만약 GitHub 러너에 Android SDK 37 이 없어 실패하면 로그에 `Failed to install the following Android SDK packages` 가 찍힌다. 이 경우에도 AGP가 라이선스 동의 하에 자동 설치를 시도하며, 실패 시 러너 이미지의 SDK 구성 변경을 기다리거나 워크플로에서 `sdkmanager "platforms;android-37" "build-tools;37.0.0"` 설치 스텝을 추가한다.
- EAS Free 빌드 한도는 2027-01-01 에 초기화되므로, 그 이후에는 기존 EAS `preview` 빌드를 다시 쓸 수 있다.
