# PhoneMote — Architecture

> Android 스마트폰을 Wii 리모컨(센서 + 버튼)으로, PC를 게임기(렌더링 + 게임 로직)로 쓰는
> 웹 기반 모션 게임 플랫폼의 설계 문서.
>
> **이 문서가 코드보다 먼저다.** 구조가 바뀌면 코드보다 이 문서를 먼저 고친다.
> 특히 5장(좌표계)의 매핑표는 실기기 검증 결과로만 바뀌며, 코드에 임시 부호 반전을 넣지 않는다.

- 상태: **Phase 0~6 구현, v1 배포됨** (웹 빌드 + 자체 서버). 실기기에서 남은 것은 Phase 6 게임의 체감뿐
- 최종 갱신: 아케이드 게임 2종과 폰 패드(D65~D70). 새 패드와 두 게임의 **실기기 체감은 아직 확인 전**이다

---

## 1. 개요

### 1.1 한 줄 정의

폰 = 센서 소스, 서버 = 릴레이, PC = 해석기 + 게임.

### 1.2 설계 원칙 (위반 시 리뷰에서 반려)

| # | 원칙 | 의미 |
|---|---|---|
| P1 | 서버는 패킷을 해석하지 않는다 | 룸 라우팅과 소켓 수명 관리만. 게임 로직·센서 해석 0줄. |
| P2 | 폰은 게임을 모른다 | raw 센서값 + 버튼 비트마스크만 보낸다. 좌표 변환·보정·필터 없음. |
| P3 | 모든 해석은 PC | 좌표계 통일 = `SensorNormalizer`, 의미 부여 = `InputMapper`. |
| P4 | Scene은 `GameAction`만 본다 | `scenes/` 에서 `SensorFrame` import 금지. Phase 3에서 lint 규칙으로 강제. |
| P5 | 단방향 파이프라인 | Raw → Canonical → GameAction. 역방향 참조·우회 경로 없음. |
| P6 | 순수 함수 우선 | Normalizer / PointerMode / SwingDetector / TiltMode 는 상태를 명시적 인자·인스턴스 필드로만 갖고 DOM·시간·네트워크를 직접 만지지 않는다(`dt`는 인자로 주입). 그래서 테스트 가능하다. |

### 1.3 지원 환경 (고정)

| 역할 | 환경 | 비고 |
|---|---|---|
| Controller | Android 최신 Google Chrome | **유일한 지원 대상.** iOS/Safari 분기 코드 작성 금지. |
| Game | PC, Chromium 계열 우선 | Phaser 3 |
| Relay | Node.js 22.13+ (개발 머신은 v24, D55) | `ws` + Node `https` |

Out of scope: iOS, Android Chrome 외 모바일 브라우저, 네이티브 앱, 인터넷 원격 플레이,
계정/랭킹, 카메라·IR 포인팅.

---

## 2. 실행 토폴로지

```
  [Android Chrome]                 [Node.js]                    [PC Browser]
  controller app                   relay server                  game app
  https://<LAN-IP>:5174   ──WSS──> wss://<LAN-IP>:8443 <──WSS──  https://<LAN-IP>:5173
        (Vite)                    (https + ws)                      (Vite)
```

- **모든 통신은 secure context.** `http://`, `ws://` 는 어디에도 쓰지 않는다.
  - 이유 1: `DeviceMotionEvent` / `DeviceOrientationEvent` 는 secure context에서만 발화한다.
  - 이유 2: HTTPS 페이지에서 `ws://` 를 열면 mixed content로 차단된다.
- 세 프로세스 모두 같은 mkcert 인증서(LAN IP를 SAN에 포함)를 쓴다.
- Vite 두 앱 모두 `server.host: '0.0.0.0'`, `server.https: { key, cert }`.

### 2.1 LAN IP 결정 규칙 (`apps/server/src/lanIp.ts`)

1. 환경변수 `PHONEMOTE_HOST` 가 있으면 무조건 그 값을 쓴다.
2. 없으면 `os.networkInterfaces()` 중 IPv4 · non-internal · 사설 대역(`10.`, `172.16~31.`, `192.168.`)만 후보.
3. 인터페이스 이름에 `docker`, `veth`, `vmnet`, `vEthernet`, `tailscale`, `wsl`, `br-` 가
   포함되면 제외 (대소문자 무시).
4. 후보가 여러 개면 전부 콘솔에 출력하고 첫 번째를 사용, `PHONEMOTE_HOST` 로 고정하라는 안내를 출력한다.

이 개발 머신에서의 실제 결과 (참고):

| 인터페이스 | IPv4 | 판정 |
|---|---|---|
| `Tailscale` | 100.100.28.127 | 제외 (이름 필터 + CGNAT 대역) |
| `이더넷 2` | 192.168.0.2 | **채택** |
| `vEthernet (WSL (Hyper-V firewall))` | 172.28.192.1 | 제외 (이름 필터) |

---

## 3. 폴더 구조

리포지토리 루트 = 프로젝트 폴더 그 자체다. 별도 `phonemote/`
하위 폴더를 만들지 않는다. → 13.1 결정 D1.

```
<repo root>/
├── ARCHITECTURE.md
├── README.md                      # Android 루트 CA 신뢰 절차 포함
├── .gitignore                     # certs/, .env, node_modules, dist
├── package.json                   # 워크스페이스 루트 + dev/typecheck/test/lint 스크립트
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── certs/                         # gitignore. mkcert 산출물
├── scripts/
│   └── setup-certs.sh             # mkcert 래퍼 (LAN IP를 SAN에)
├── packages/
│   └── protocol/                  # @phonemote/protocol
│       └── src/
│           ├── messages.ts        # JSON 제어 메시지 타입 + 타입 가드
│           ├── frame.ts           # SensorFrame 타입
│           ├── binary.ts          # encodeSensor / decodeSensor
│           ├── trace.ts          # .pmtrace 포맷 (녹화/재생)
│           ├── constants.ts       # 버튼 비트, 룸코드 문자셋, 포트, 색상, 필드 인덱스
│           └── index.ts
└── apps/
    ├── server/src/                # 릴레이 (게임 로직 0)
    │   ├── index.ts               # https 서버 + ws 업그레이드 + 메시지 라우팅 + 하트비트
    │   ├── room.ts                # Room / RoomRegistry / 재접속 유예
    │   ├── lanIp.ts
    │   ├── certHosts.ts           # 인증서 SAN 목록 출력 (setup-certs.sh용)
    │   ├── recorder.ts            # --record 트레이스 기록 + /traces 서빙
    │   ├── makeCorpus.ts          # 합성 트레이스 코퍼스 생성
    │   ├── throughput.ts          # 60Hz 파이프 측정 하네스 (개발 전용)
    │   └── https.ts               # 인증서 로드, 부재 시 친절한 에러
    ├── controller/src/            # 폰
    │   ├── main.ts                # 부트스트랩
    │   ├── sensors.ts             # capability check + raw 값 캐시 (변환 없음)
    │   ├── transport.ts           # WSS 송신, 재연결, pong
    │   ├── identity.ts            # localStorage clientId (재접속 복구)
    │   ├── ui.ts                  # 룸코드 폼, 버튼, 상태 표시, 진동
    │   ├── actionPad.ts           # 게임이 요청하면 뜨는 패드: 스틱 + 버튼 (D65)
    │   ├── stick.ts, layout.ts    # 스틱 값, 스위치·리모컨·핸들 배치 (순수 모듈)
    │   ├── debug.ts               # raw 값 표시 (Phase 1)
    │   └── wakelock.ts
    └── game/src/                  # PC
        ├── main.ts                # Phaser 부트 + 씬 등록
        ├── session.ts             # 소켓 + 입력 파이프라인 ↔ Scene 경계
        ├── games.ts               # 게임 레지스트리 (씬이 아니라 배선)
        ├── dev/
        │   ├── FakeController.ts  # 키보드 → raw 프레임 (?fake=1)
        │   └── replay.ts          # 트레이스 재생 (?replay=이름)
        ├── net/
        │   ├── client.ts          # WSS, 메시지 → 이벤트
        │   └── latency.ts         # ping/pong RTT 통계
        ├── input/
        │   ├── types.ts           # CanonicalSensorFrame, GameAction
        │   ├── SensorNormalizer.ts
        │   ├── ComplementaryFilter.ts
        │   ├── pose.ts            # 중력 방향 자세 판정
        │   ├── InputMapper.ts
        │   ├── PointerMode.ts
        │   ├── SwingDetector.ts
        │   ├── TiltMode.ts
        │   └── __tests__/
        ├── scenes/
        │   ├── LobbyScene.ts
        │   ├── CalibrationScene.ts
        │   ├── lobby/              # DOM 메뉴, 책상 위 장난감, 게임 그림
        │   └── games/
        │       ├── layer.ts        # Phaser 위의 three.js 레이어: 모든 게임의 부모 (D66, D73)
        │       ├── arcade.ts       # 그중 60 Hz 고정 틱으로 도는 셋: Brawl, Kart, Party
        │       ├── table/          # 공용 부품: 장난감·책상·조명·HUD·소리·분할 화면
        │       ├── *State.ts       # 규칙 (Phaser·three.js 비의존, 단위 테스트 대상)
        │       ├── Tennis.ts, tennis/ …  # 게임마다 씬 하나와 view·hud
        │       ├── Party.ts, party/  # 미니게임 여섯, 봇, 점수 (D75)
        │       ├── Brawl.ts, brawl/  # 규칙·봇·선택 / view/(three.js) / hud / audio
        │       └── Kart.ts, kart/    # 같은 구성 + 트랙 데이터, 핸들 조향
        └── ui/
            ├── DebugOverlay.ts
            ├── audio.ts            # Web Audio 합성 효과음
            └── synth.ts, chiptune.ts  # 악기와 시퀀서 (D69)
```

의존 방향: `protocol` ← `server`, `protocol` ← `controller`, `protocol` ← `game`.
`server` 는 `controller`/`game` 을 import 하지 않는다. `game/scenes` 는 `game/input` 의
**공개 타입(`GameAction`, `PlayerId`)만** import 한다.

---

## 4. 데이터 흐름

```
Android Chrome
  DeviceOrientationEvent { alpha, beta, gamma }
  DeviceMotionEvent { rotationRate{alpha,beta,gamma}, acceleration{x,y,z} }
  screen.orientation.type / 버튼 DOM
        │  (변환 없음 · 최신값 캐시)
        ▼
  rAF 루프, 최대 60Hz  →  SensorFrame (raw)
        │  encodeSensor() → 56 byte ArrayBuffer
        ▼
  WSS ──────────────► Relay Server ──────────────► WSS
        (해석 없이 같은 룸의 game 소켓으로 그대로 전달)
                                                    │ decodeSensor()
                                                    ▼
                                              SensorFrame (raw)
                                                    │
                                          SensorNormalizer.normalize()
                                          (screenOrientation 보정만)
                                                    ▼
                                          CanonicalSensorFrame
                                            orientation      { yaw, pitch, roll }   deg
                                            angularVelocity  { yaw, pitch, roll }   deg/s
                                            acceleration     { x, y, z }            m/s^2
                                            buttons, playerId, seq, dt
                                                    │
                                          InputMapper.update(frame)
                                    ┌───────────────┼───────────────┐
                                 PointerMode    SwingDetector    TiltMode
                                    └───────────────┼───────────────┘
                                                    ▼
                                             GameAction[]
                                                    ▼
                                            Phaser Scene  (여기서만 소비)
                                                    │ 게임 이벤트
                                                    ▼
                              game → server → controller → navigator.vibrate()
```

---

## 5. 좌표계 — 이 프로젝트의 핵심

**여기가 틀리면 나머지가 전부 틀린다.** 실기기 결과가 이 표와 다르면,
코드에 임시 부호 반전을 넣지 말고 **이 장을 먼저 고친 뒤** Normalizer와 테스트를 고친다.

### 5.1 기준 자세 (canonical pose) — **세로가 기본**

- 폰을 **세로(portrait)** 로 쥔다. 사람이 폰을 잡는 그 자세다.
- 화면은 플레이어를 향한다. 따라서 **겨냥 방향은 폰의 뒷면 쪽**(`−Z`)이고, TV를 향한다.
  "위쪽 끝으로 겨눈다"가 아니다 — 이 표현이 모호해서 측정 단계에서 실제로 오해가 났다.
- 이 자세는 `portrait-primary` (angle 0)이며, 이때 canonical 축 = 기기 축이다.

> **실기기 측정으로 바뀐 항목이다.** 초안은 가로를 기준으로 삼았는데, 실제로는 아무도
> 그렇게 잡지 않았다. 축 측정 세션(`pnpm --filter @phonemote/server run axis`)의 기록:
>
> | 단계 | raw beta / gamma | canonical up |
> |---|---|---|
> | 정면 유지 | 57 / **−13** | (−0.8, 0.1, 0.5) |
> | 오른쪽 90° | −2 / **+81** | (0.0, −1.0, 0.2) |
> | 왼쪽 90° | −7 / **−83** | (0.1, 1.0, 0.1) |
>
> 가로로 쥐었다면 정면 유지에서 `gamma ≈ −90` 이어야 하는데 −13이었고, 좌우 90°에서 gamma가
> ±82로 갈렸다. 즉 **세로로 쥔 상태에서 좌우 가로로 눕힌 것**이다. 같은 측정의 `up` 을 기기
> 좌표로 되돌리면 (0.1, 0.8, 0.5) — 세로로 들고 30° 뒤로 기운, 정확히 사람이 폰 드는 자세다.
>
> 각도 자체는 맞게 계산되고 있었고 **프레임만 90° 돌아가 있었다.** 그래서 "각도는 얼추 맞는데
> 축이 이상하다"로 느껴졌다.

### 5.2 Canonical 축 (오른손 좌표계)

| 축 | 방향 (세로로 쥔 기준 자세에서) |
|---|---|
| `+X` | 플레이어 기준 **오른쪽** (폰의 오른쪽 변) |
| `+Y` | **위** (폰의 위쪽 끝) |
| `+Z` | 화면 밖, **플레이어 쪽** |

`X × Y = Z` 인 오른손계. 겨냥 방향(폰이 가리키는 곳, TV 쪽)은 `−Z` 다.

### 5.3 각도 부호 규약 (aviation body convention)

canonical 각도는 항공기 관례를 쓴다. body 축은
**forward `f = −Z`, right `r = +X`, down `d = −Y`** (이 셋도 오른손계: `f × r = d`).

| 각/각속도 | 회전축 | 양(+)의 의미 | 물리적 확인 방법 |
|---|---|---|---|
| `pitch` | `r = +X` | 겨냥 방향이 **위로** | 폰 뒷면을 천장 쪽으로 들면 `pitch +` |
| `yaw` | `d = −Y` | 겨냥 방향이 **오른쪽으로** | 몸을 축으로 폰을 오른쪽으로 돌리면 `yaw +` |
| `roll` | `f = −Z` | 폰의 **오른쪽 변이 아래로** (플레이어 시점 시계방향) | 손목을 오른쪽으로 비틀면 `roll +` |

canonical XYZ 축 성분(`ω_x, ω_y, ω_z`)으로 쓰면:

```
pitch =  +ω_x
yaw   =  −ω_y
roll  =  −ω_z
```

이 규약 덕분에 `PointerMode` 의 `x += yawRate·dt·s`, `y −= pitchRate·dt·s`
(화면 y는 아래가 +) 공식이 직관과 일치한다.

### 5.4 Android(W3C) 기기 좌표계 — 입력 원본

W3C DeviceOrientation Event 스펙 기준. Chrome/Android는 **화면 회전에 따라 축을 돌려주지 않고**
기기 몸체(자연 방향 = portrait) 기준 값을 그대로 준다. 그래서 우리가 보정해야 한다.

| 기기 축 | portrait로 세워 들었을 때 방향 |
|---|---|
| `+x_d` | 화면 오른쪽 |
| `+y_d` | 화면 위쪽 |
| `+z_d` | 화면 밖(사용자 쪽) |

- `DeviceOrientationEvent`: `alpha` = z축 회전(0~360), `beta` = x축 회전(−180~180),
  `gamma` = y축 회전(−90~90). 회전 순서는 intrinsic **Z–X'–Y''**.
- `DeviceMotionEvent.rotationRate`: **실기기에서는 `alpha`, `beta`, `gamma` 가 각각
  `x`, `y`, `z` 축 각속도다.** W3C 스펙은 z, x, y 라고 적고 있지만 이 기기는 그렇지 않다.
  자세각(alpha/beta/gamma)은 스펙대로이고 **각속도만** 다르다.

  > **측정 근거.** 연속된 자세각으로 회전행렬을 만들어 `R1ᵀR2` 에서 진짜 body 각속도를 뽑고
  > 보고값과 대조했다. 5개 세션, 움직임이 충분한 샘플 수백 개의 상관계수:
  > `true x ↔ alpha +0.92`, `true y ↔ beta +0.78`, `true z ↔ gamma +0.90`.
  > 개별 동작으로도 같은 결론이다 — 좌우로 눕히기(z축 회전)는 `gamma −228`,
  > 앞뒤로 끄덕이기(x축 회전)는 `alpha +47/−83`, 뒤집기(y축 회전)는 `beta −81` 로 나왔다.
  >
  > **증상.** 스펙대로 믿었을 때 끄덕임(x축)이 `alpha` 로 들어와 **roll 로 새어나갔고**,
  > canonical `pitch` 는 거의 반응하지 않았다. 포인터의 상하가 동작하지 않은 원인이 이것이다.
  > 좌우는 z축 회전이 `gamma` → `yaw` 로 흘러 우연히 그럴듯하게 동작했다.
- `DeviceMotionEvent.acceleration`: 기기 축 `x, y, z` 성분, 중력 제외, m/s².

벡터로 다룰 때:
`a_d = (ax, ay, az)`, `ω_d = (rotationRate.alpha, rotationRate.beta, rotationRate.gamma)`.

`ω_d` 의 순서가 스펙과 다른 이유는 바로 위 측정 근거를 볼 것. 다른 기기에서 어긋나면
이 줄과 5.6 표를 먼저 고치고 코드를 따라오게 한다.

### 5.5 화면 회전 보정 (Normalizer의 전부)

화면 회전은 항상 기기 z축 회전이므로, canonical 변환은 **z축 회전 한 번**이다.

```
v_canonical = Rz(θ) · v_device ,   θ = 화면 회전각
Rz(θ) : (x, y, z) → (x·cosθ − y·sinθ,  x·sinθ + y·cosθ,  z)
```

`θ` 는 프레임 인덱스 13의 `screenOrientation` 열거값에서 얻는다.

> **실기기 이슈 — 화면 회전 잠금**: 회전 잠금이 켜져 있으면 폰을 물리적으로 어떻게 들든
> Chrome은 계속 `portrait-primary` 를 보고한다. 그래서 컨트롤러에 "잡는 방향"
> (세로 고정 / 가로 고정 / 자동) 선택을 두고 **기본값을 세로 고정**으로 한다.
> canonical 자세가 세로이므로(5.1) 세로 고정은 `θ = 0`, 즉 canonical 축 = 기기 축이다.
> OS가 갱신을 거부하는 값을 믿는 것보다 플레이어의 선언을 쓰는 쪽이 더 정확하다.
> 디버그 패널에는 "보냄"과 "폰보고" 값을 모두 표시해 어긋남을 눈으로 확인할 수 있게 한다.

| enum | `screen.orientation.type` | θ |
|---|---|---|
| 0 | `portrait-primary` | 0° |
| 1 | `landscape-primary` | 90° |
| 2 | `portrait-secondary` | 180° |
| 3 | `landscape-secondary` | 270° |

> **가정 A1**: 기기의 자연 방향이 portrait 이다(일반적인 Android 폰). 자연 방향이 landscape인
> 태블릿에서는 이 enum↔θ 표가 어긋난다. 대안은 `screen.orientation.angle / 90` 을 그대로
> 싣는 것이며, Phase 1 Manual 검증에서 어긋나면 그때 표(와 인코딩)를 바꾼다. → 13.3 Q3

### 5.6 매핑표 — **실기기 확정됨**

`Rz(θ)` 를 전개한 결과. **세로 기준(θ = 0)으로 실기기 측정 완료.**

측정 기록 (`pnpm --filter @phonemote/server run axis`, 세로 고정, `screen 0`, 정지 구간 평균):

| 동작 | 측정된 `up` | 예상 | |
|---|---|---|---|
| 정면 유지 | (0.1, **1.0**, 0.2) | (0, 1, 0) | ✅ |
| 오른쪽 90° 기울임 | (**−1.0**, 0.0, 0.3) | (−1, 0, 0) | ✅ `roll +92` |
| 왼쪽 90° 기울임 | (**1.0**, 0.0, 0.2) | (1, 0, 0) | ✅ `roll −92` |
| 화면을 하늘로 눕힘 | (0.1, 0.0, **1.0**) | (0, 0, 1) | ✅ |
| 오른쪽으로 회전 | yaw rate **+247** | + | ✅ |
| 왼쪽으로 회전 | yaw rate **−60** | − | ✅ |
| 앞으로 스윙 | accel z **−45** | 큰 음수 | ✅ |

모든 `|up|` 이 1.00 이었다(자세가 하나로 유지됐다는 뜻). 부호 규약(5.3)과 각속도 표가
실기기와 일치한다. **여기까지가 Phase 1의 Manual DoD였고, 이제 통과했다.**

> 처음 측정에서 `화면을 바닥으로` 와 `화면을 하늘로` 두 항목만 어긋났는데, 원인은 축이 아니라
> **문구였다.** 당시 문구가 "끝을 하늘로"여서 플레이어는 폰의 위쪽 끝을 위로 향하게 했고,
> 그건 세로 기준 자세 그 자체다. 측정값이 정면 유지와 동일하게 나온 것이 그 증거다.
> 자세 이름은 전부 **화면이 어디를 보는지**로 바꿨다. 축을 의심하기 전에 말을 의심할 것.

**가속도** `acceleration` (canonical X, Y, Z):

| screenOrientation | canonical X | canonical Y | canonical Z |
|---|---|---|---|
| 0 portrait-primary | `+ax` | `+ay` | `+az` |
| 1 landscape-primary | `−ay` | `+ax` | `+az` |
| 2 portrait-secondary | `−ax` | `−ay` | `+az` |
| 3 landscape-secondary | `+ay` | `−ax` | `+az` |

**각속도** `angularVelocity` (5.3의 부호 규약까지 적용한 최종값).
`α, β, γ` 는 `rotationRate.alpha/beta/gamma`:

| screenOrientation | `pitch` (= +ω_x) | `yaw` (= −ω_y) | `roll` (= −ω_z) |
|---|---|---|---|
| 0 portrait-primary | `+α` | `−β` | `−γ` |
| 1 landscape-primary | `−β` | `−α` | `−γ` |
| 2 portrait-secondary | `−α` | `+β` | `−γ` |
| 3 landscape-secondary | `+β` | `+α` | `−γ` |

`roll` 축은 화면 회전축과 같으므로 항상 `−γ` 다 (좋은 자체 검산 포인트).
초안에는 `−α` 라고 적혀 있었는데, 그건 스펙이 말하는 채널 순서를 믿었기 때문이다.

**기준 자세(portrait-primary, θ = 0) 손검산**: 이 자세에서 canonical 축 = 기기 축이므로
표의 첫 줄이 그대로 적용된다. 폰을 오른쪽으로 겨누는 동작은 세계 연직축 = canonical `+Y`
= 기기 `+y_d` 축 둘레의 회전이고, 겨냥이 오른쪽으로 가려면 그 축 둘레로 음의 회전
→ `β < 0` → `yaw = −β > 0`. 규약(오른쪽 겨눔 = `yaw +`)과 일치. ✔
그리고 앞뒤로 끄덕이면 x축 회전이므로 `α` 가 움직이고 `pitch = +α` 로 상하가 반응한다. ✔

### 5.7 자세각(orientation) 변환

`alpha/beta/gamma` 는 벡터가 아니라 오일러각이므로 축 치환으로 끝나지 않는다.
회전행렬을 만들어 canonical body 축을 세계 좌표로 옮긴 뒤 각을 다시 뽑는다.
세계 좌표계는 W3C 정의(`X`=동, `Y`=북, `Z`=천정).

```
R_dw = Rz(alpha) · Rx(beta) · Ry(gamma)          // device → world (W3C)
R_cw = R_dw · Rz(−θ)                             // canonical → world

f = R_cw · ( 0,  0, −1)      // forward (겨냥 방향)
r = R_cw · ( 1,  0,  0)      // right
d = R_cw · ( 0, −1,  0)      // down

pitch = asin( clamp(f.z, −1, 1) )
roll  = atan2( −r.z, −d.z )
yaw   = atan2(  f.x,  f.y )     // 북 기준. 절대값 아님 → 상대값으로만 사용
```

- `pitch`, `roll` 은 중력 기준이라 **절대적으로 신뢰 가능**하다.
- `yaw` 는 Chrome Android의 비-absolute `deviceorientation` 에서 기준점이 임의이고 드리프트가
  있다. **게임 로직은 yaw 절대값에 의존하지 않는다.** 좌우 겨눔은 `angularVelocity.yaw`
  적분(PointerMode) + 캘리브레이션 오프셋으로 처리한다. Phase 4에서 상보 필터를 도입한다.

### 5.8 중력 방향 (`up`) — 각도보다 먼저 보는 값

`pitch`/`roll`/`yaw` 는 사람이 읽기 좋지만 **특이점이 있다.**

- 폰을 평평하게 눕히거나 수직으로 세우면 겨냥 방향이 연직이 되어 `roll` 이 무의미해진다
  (`atan2(-r.z, -d.z)` 의 두 인자가 동시에 0으로 수렴한다).
- 그 근방에서는 물리적으로 아주 작은 움직임이 각도를 크게 튀게 만든다.

그래서 Normalizer는 **세계의 위 방향을 canonical 좌표로 표현한 단위벡터 `up`** 을 함께 낸다.

```
up.x =  r.z        // canonical +X 축의 세계 z 성분
up.y = -d.z
up.z = -f.z
```

`up` 은 특이점이 없다. 자세 판정(`poseMatch`)은 목표 `up` 과 측정된 `up` 사이의 **각도 하나**로
하며, 축별 허용오차나 각도 되감기(wrap) 처리가 필요 없다. 자세를 다루는 게임은 각도가 아니라
이 벡터를 쓴다.

| 자세 | `up` |
|---|---|
| 기준 자세(가로, 수평) | `(0, 1, 0)` |
| 오른쪽으로 90° 기울임 | `(-1, 0, 0)` 쪽 |
| 화면이 하늘을 보게 눕힘 | `(0, 0, 1)` 쪽 |
| 정면을 겨눔(수직으로 세움) | `(0, 0, -1)` 쪽 |

---

### 5.9 8방향 (`direction8`)

스윙 피크 시점의 canonical 가속도를 `X–Y` 평면에 투영해 결정한다.
`angle = atan2(a.y, a.x)` (deg), 45° 섹터:

| 섹터 중심 | 0° | 45° | 90° | 135° | 180° | −135° | −90° | −45° |
|---|---|---|---|---|---|---|---|---|
| `direction8` | `E` | `NE` | `N` | `NW` | `W` | `SW` | `S` | `SE` |

`N` = canonical `+Y`(위), `E` = canonical `+X`(오른쪽). 화면 좌표가 아니라 **항상 canonical 기준**.

---

## 6. 프로토콜 (`packages/protocol`)

### 6.1 제어 메시지 — JSON (텍스트 프레임)

```ts
// client → server
type ClientHello =
  | { type: 'hello'; role: 'game' }
  | {
      type: 'hello';
      role: 'controller';
      roomCode: string;
      name?: string;
      /** localStorage에 보관하는 폰 고유 id. 재접속 시 같은 슬롯 복구용 */
      clientId?: string;
    };

// server → client
type ServerMsg =
  | { type: 'room'; roomCode: string; wsUrl: string; controllerUrl: string }   // → game
  | { type: 'joined'; playerId: number; color: string; resumed?: boolean }     // → controller
  | { type: 'player_join'; playerId: number; name: string; color: string; resumed?: boolean }
  | { type: 'player_leave'; playerId: number }                                 // → game
  | { type: 'error'; code: 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'GAME_LEFT'; message: string };

// 지연 측정: game → server → controller, controller는 즉시 그대로 pong
type Ping = { type: 'ping'; id: number; playerId: number };
type Pong = { type: 'pong'; id: number; playerId: number };

// 피드백: game → server → controller
type Feedback = { type: 'vibrate'; playerId: number; pattern: number[] };

// 폰 화면: game → server → controller (D65). 폰은 받은 글자를 그릴 뿐 게임을 모른다(P2)
type ViewMessage = { type: 'view'; playerId: number; view: ControllerView };
interface ControllerView {
  pad: 'classic' | 'action';                 // 지금까지의 리모컨 / 스틱이 있는 패드
  labels?: Partial<Record<ButtonName, string>>;
  headline?: string; detail?: string; prompt?: string; accent?: string;
  hold?: 'remote' | 'wheel';                 // 한 손 스타일을 세워 들지, 핸들처럼 눕혀 들지
}
```

- `controllerUrl` = `https://<LAN-IP>:5174/?room=XXXX`. **LobbyScene은 URL을 조립하지 않고
  서버가 준 값을 그대로 QR로 만든다.** 룸코드 직접 입력 경로도 같은 URL 형식으로 수렴한다.
- 플레이어 색상은 서버가 슬롯 순서대로 고정 배정: `#FF4757`, `#3742FA`, `#2ED573`, `#FFA502`.

### 6.2 센서 패킷 — 바이너리 (`Float32Array(19)`, 76 byte, little-endian)

| idx | 필드 | 단위 / 비고 |
|---|---|---|
| 0 | `playerId` | 1~10 |
| 1 | `seq` | 폰이 증가시킴. 유실 감지용 |
| 2 | `timestamp` | 폰 `performance.now()` ms. **프레임 간 dt 전용, 기기 간 비교 금지** |
| 3~5 | `orientation.alpha/beta/gamma` | deg, raw |
| 6~8 | `rotationRate.alpha/beta/gamma` | deg/s, raw |
| 9~11 | `acceleration.x/y/z` | m/s², 중력 제외, raw |
| 12 | `buttons` | 비트마스크 |
| 13 | `screenOrientation` | 0~3 (5.5 표) |
| 14 | `version` | 프레임 포맷 버전. 현재 3 |
| 15 | `motionSeq` | `devicemotion` 이벤트 카운터. **센서 정지 감지의 근거** |
| 16 | `flags` | 비트마스크. `LINEAR_ACCEL=1`(중력 제외 가속도 사용 가능), `ROTATION_RATE=2`, `ORIENTATION=4`, `HOLD_OVERRIDE=8`, `WAND=16`(한 손 스타일 사용 중) |
| 17~18 | `stickX`, `stickY` | 화면 스틱, −1~1. 오른쪽·위가 +. 손을 떼면 0. 디코더가 범위를 자른다 |

**v3**(D65)은 스틱 두 칸과 `WAND` 비트를 더한 것이다. 앞의 17칸은 v2와 같다.

**v2에서 바뀐 것과 이유**

- `timestamp`(idx 2)는 이제 **송신 시각이 아니라 `DeviceMotionEvent.timeStamp`** 다. 폰은
  rAF가 아니라 `devicemotion` 이벤트에서 전송한다. 예전 방식은 센서가 멎어도 캐시값을 60Hz로
  재전송하면서 타임스탬프만 계속 전진시켰고, PC는 **죽은 각속도를 살아있는 dt로 적분**했다
  (500ms 스톨 = 화면폭 0.42의 유령 이동). 두 값 모두 `performance.now()` 원점이라 폰 안에서는
  비교 가능하고, 기기 간 비교 금지 규칙은 그대로다.
- `motionSeq`가 값-동일성 추측을 대체한다. 같은 값이 두 번 오는 것은 정상일 수 있지만
  같은 `motionSeq`가 두 번 오는 것은 정지다.
- `flags`는 기기가 무엇을 실제로 제공하는지 알린다. 중력 제외 가속도가 없는 기기에서
  스윙이 영영 감지되지 않는 상황을 **조용히 실패하는 대신 표시**하기 위한 것이다.

버튼 비트: `A=1, B=2, TRIGGER=4, MINUS=8, PLUS=16, HOME=32`.

`binary.ts` API: `encodeSensor(frame: SensorFrame): ArrayBuffer`,
`decodeSensor(buf: ArrayBuffer): SensorFrame`. 디코더는 NaN을 0으로, 무한대를 유한한 값으로 바꾼다 — 하나라도 통과하면 필터와 게임 상태에
영영 남는다. 또 **76 byte(v3)와 68 byte(v2),
56 byte(v1)를 모두** 받는다. 옛 버전은 녹화된 트레이스를 계속 읽기 위한 것이며, 없는 필드는 기본값으로 채운다.
라운드트립 테스트 필수(Float32 정밀도 허용오차 사용).
센서값이 `null` 인 경우(초기 프레임 등)는 `0` 으로 인코딩한다.

> `seq`/`playerId`/`buttons` 를 Float32에 담는 것은 스펙 고정 사항이다. Float32는 정수를
> 2^24 까지 정확히 표현하므로 `seq` 는 약 46시간(60Hz) 동안 안전하다. 그 이상은 wrap 시킨다.

### 6.3 지연시간 측정

- 폰과 PC의 `performance.now()` 는 원점이 다르다.
  **one-way latency를 timestamp 차이로 계산하지 않는다.**
- `latency.ts`: 1초마다 `ping`, RTT의 median / p95 산출. **100 샘플 이상 모인 뒤에만 보고**한다.
- `seq` 갭 → 유실률. 수신 `timestamp` 간격 → 폰의 실제 전송 Hz.

---

## 7. 모듈 책임

### 7.1 Server (`apps/server`)

- `https.ts`: `certs/` 에서 key/cert 로드. 없으면 `scripts/setup-certs.sh` 안내와 함께 즉시 종료.
- `room.ts`
  - 룸코드: 문자셋 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (혼동 문자 I, O, 0, 1 제외) 4자리,
    `do { code = gen() } while (rooms.has(code))`.
  - 룸당 game 소켓 1개, controller 최대 10개(`MAX_PLAYERS`). 초과 시 `ROOM_FULL` 후 close.
  - `playerId` 는 1~10 슬롯. 슬롯 인덱스가 색상 인덱스.
  - game 소켓이 끊기면 룸 삭제 + 남은 controller에 `GAME_LEFT` 전송 후 close.
  - controller가 끊기면 game에 `player_leave`.
- `index.ts` 라우팅 규칙
  - binary 프레임 → 같은 룸의 game 소켓으로 그대로 전달(파싱하지 않는다).
  - `ping` (game→) → 대상 playerId의 controller.
  - `pong`, 센서 프레임 (controller→) → game.
  - `vibrate` (game→) → 대상 controller.
- **재접속 복구 (Phase 4)**: controller가 끊기면 `clientId` 기준으로 슬롯을 `REJOIN_GRACE_MS`
  (10초) 동안 예약해 둔다. 같은 `clientId` 가 그 안에 돌아오면 같은 `playerId`·색상·이름으로
  복귀하고 `resumed: true` 가 실린다. `clientId` 가 없는 폰은 항상 새 플레이어다.
- **하트비트**: 15초마다 WebSocket ping. 다음 주기까지 응답이 없으면 `terminate()`.
  Wi-Fi가 끊긴 폰의 소켓은 여기서만 정리된다(close 이벤트가 오지 않는다).

### 7.2 Controller (`apps/controller`) — 폰

- `sensors.ts`: 부팅 시 `'DeviceMotionEvent' in window` / `'DeviceOrientationEvent' in window`
  capability check. 없으면 UI에 명확한 오류. **iOS 권한 분기(`requestPermission`) 없음.**
  이벤트 핸들러는 최신값을 캐시만 하고, 전송은 rAF 루프에서 최대 60Hz.
- `transport.ts`: WSS 연결, 1초 간격 재연결, 백프레셔 방지를 위해
  `ws.bufferedAmount` 가 임계값 이상이면 해당 프레임 드롭.
- `ui.ts`: 룸코드 입력 폼(`?room=` 있으면 자동 채움), 버튼(A/B/TRIGGER/±/HOME),
  연결 상태 표시, `if ('vibrate' in navigator) navigator.vibrate(pattern)`.
  진동이 없어도 게임은 정상 진행.
- `actionPad.ts`(D65): 게임이 `view` 로 `pad: 'action'` 을 요청하면 뜨는 패드. 스타일 두 가지를
  플레이어가 고르고 폰에 저장한다. **스위치**: 가로로 들고 왼손 스틱 + 오른손 버튼. **Wii**: 한 손에
  세워 들고 끌기 = 이동, 톡 = 점프, 휘두르기 = 공격. 게임이 `hold: 'wheel'` 을 주면 Wii 스타일이
  가로 핸들 배치로 바뀐다. 한 손 스타일일 때는 "잡는 방향" 설정과 무관하게 `screenOrientation = 0`,
  즉 **폰 자체의 축**을 보낸다(D67).
- `wakelock.ts`: `navigator.wakeLock.request('screen')`, `visibilitychange` 시 재획득 (Phase 2).
- 버튼 입력은 `pointerdown` / `pointerup` + `touch-action: none` + `user-select: none`.

### 7.3 Game 입력 레이어 (`apps/game/src/input`)

| 모듈 | 입력 | 출력 | 상태 |
|---|---|---|---|
| `SensorNormalizer` | `SensorFrame` | `CanonicalSensorFrame` | 없음(순수 함수) |
| `PointerMode` | canonical yawRate/pitchRate, `dt` | `{x, y}` 0~1 | 커서 위치 |
| `SwingDetector` | canonical acceleration, `t` | swing 이벤트 | 윈도우/쿨다운 |
| `TiltMode` | canonical pitch/roll | `{x, y}` −1~1 | 캘리브레이션 오프셋 |
| `ComplementaryFilter` | canonical 자세 + 각속도 | 융합 자세 | 이전 pitch/roll/yaw |
| `InputMapper` | `SensorFrame` | `GameAction[]` | 플레이어별 모드 + 이전 buttons |
| `grip` | 정지 샘플들, `up` | `Grip`, 부호 있는 roll/pitch/기울기벡터 | 없음(순수 함수) |
| `Stillness` | `|ω|`, `dt` | `{rate, still, steadyMs}` | EMA + 히스테리시스 |
| `StrokeDetector` | `CanonicalSensorFrame` | stroke 이벤트 (40~300 deg/s 대역) | 진행 중 구간 |
| `GyroBias` | 각속도, `dt` | 바이어스 보정된 각속도 | 0.5초 링버퍼 + 추정치 |

**Phase 6에서 추가된 네 모듈의 존재 이유** — 여섯 개 신규 게임 중 다섯이 "자기 그립 대비 부호 있는
기울기"를 필요로 하는데 그걸 만드는 코드가 없었다. `pose.ts` 는 부호 없는 각도만 주고(`poseOffByDeg`),
`TiltMode` 는 `InputMapper` 벽 뒤에 있다. 안 만들면 `freezeState.calibrate()` 의 로직이 여섯 번 복사된다.

```ts
type GameAction =
  | { kind: 'pointer_move'; playerId: number; x: number; y: number }
  | { kind: 'swing'; playerId: number; strength: number; power: number;
      direction: { x: number; y: number; z: number };
      direction8: 'N'|'NE'|'E'|'SE'|'S'|'SW'|'W'|'NW';
      phase: 'strike' | 'single'; peakRate: number;
      // 축별 적분 원본. tipTravel 이 yaw+roll 로 뭉개기 전 값이고,
      // 볼링의 훅과 골프의 페이스 각이 정확히 이 비를 필요로 한다.
      rotation: CanonicalAngles;
      onsetAt: number; peakAt: number; durationMs: number; timestamp: number }
  | { kind: 'stroke'; playerId: number; angleDeg: number; axis: CanonicalVector;
      durationMs: number; peakRate: number; reversedFromPrevious: boolean; timestamp: number }
  | { kind: 'release'; playerId: number; at: number; rate: number; rotation: CanonicalAngles }
  | { kind: 'stillness'; playerId: number; rate: number; still: boolean;
      steadyMs: number; stalled: boolean }
  | { kind: 'tilt'; playerId: number; x: number; y: number }
  | { kind: 'pose'; playerId: number; up: CanonicalVector }
  | { kind: 'button_down'; playerId: number; button: ButtonName }
  | { kind: 'button_up'; playerId: number; button: ButtonName };
```

- **버튼 edge는 `InputMapper` 가 만든다** (이전 프레임 비트마스크와 XOR). 폰은 레벨만 보낸다.
- `PointerMode` 기본값: `sensitivity` = 화면폭의 1/60 per deg, 데드존 `|rate| < 2 deg/s`,
  `HOME` → 중앙(0.5, 0.5) 리셋, 0~1 클램프.
- `SwingDetector` — **각속도(|ω|)로 구간을 나눈다.** 가속도가 아니다.
  - 스윙은 어깨와 손목의 회전이고 `|a|` 는 그 증인으로 부적합하다. 500 deg/s · 팔 0.6m면
    구심 가속도가 **45 m/s², 진행 방향이 아니라 어깨 쪽**을 가리킨다. 게다가 팔은 가속보다
    감속이 세서 버스트 최대 `|a|` 가 종종 **정반대 방향의 종단 감속**이다. 그리고 `|a|` 는
    많은 폰에서 8g에 클리핑되지만 `|ω|` 는 2000 deg/s 헤드룸이 있다.
  - `|ω|` 는 **폰이 가장 빠른 순간**에 최대가 된다. 공을 맞히는 순간이 거기이므로, 그 감쇠에
    반응하면 이벤트가 접촉 직후 수십 ms에 나온다. 고정 윈도우를 기다릴 때의 ~190ms 지연이 사라진다.
  - 상수: `SWING_OMEGA_ON 300 deg/s`(의도적 느린 회전이 247까지 나왔다), `SWING_OMEGA_MAX 900`
    (실측 스윙 피크 914), `SWING_DECAY_RATIO 0.8`, `SWING_ARM_SAMPLES 2`(스파이크 1개는 스윙이 아니다),
    `SWING_MIN_WINDOW 20ms`, `SWING_CAPTURE_WINDOW 400ms`(가라앉지 않는 버스트의 보호장치),
    `SWING_COOLDOWN 80ms`.
  - **방향은 회전축이 아니라 폰의 먼 끝이 간 곳**이고, 그 수평 성분은 **yaw + roll** 이다.
    포인터처럼 쥐면 먼 끝이 겨냥축(−Z)이라 yaw가, 라켓처럼 쥐면 먼 끝이 위쪽 변(+Y)이라 roll이
    수평 스윕을 만든다. 둘을 더하면 두 그립을 모두 포용하고, 중간으로 쥔 손은 양쪽에서 몫을
    받는다. pitch는 어느 그립이든 상하 성분이다.

    > 이 항목의 근거로 한때 "실측 스윙이 roll 우세"라고 적혀 있었으나 **그건 5.4의 각속도 축
    > 오해에서 나온 값이었다.** 같은 기록을 바로잡고 다시 읽으면 순 이동 `x 2, y −36` 의
    > 내리치는 스윙이다. roll을 포함하는 이유는 위의 기하이지 그 측정이 아니다. 겨냥 축(`−Z`) 위의 점은 `ω × r` 로 움직이고,
    이는 canonical X-Y에서 `(yaw, pitch)` 가 된다. 오른쪽으로 돌리면 끝이 오른쪽으로 쓸린다.
    버스트 전체를 적분해서 쓰므로 한 샘플의 운에 좌우되지 않는다.
  - `phase`: 최근의 더 약한 버스트를 **반대 방향으로 뒤집은** 버스트는 `'strike'` 다.
    백스윙은 일어나는 시점에는 라벨을 붙일 수 없고(약한 스윙과 구분되지 않는다) 정타가 도착할 때
    비로소 알 수 있다. 지연을 숨기려는 게임은 아무 버스트에서 애니메이션을 시작하고
    `'strike'` 에서 확정하면 된다.
- `TiltMode`: canonical `pitch`/`roll` → −1~1, 캘리브레이션 시점 오프셋, 데드존 5%, 지수 커브 옵션.
- 시간 기준: 스윙 윈도우/쿨다운은 **폰 timestamp(idx 2)** 로 잰다. 같은 기기 안에서는 단조 증가라
  안전하고, PC 수신 지터의 영향을 받지 않는다.
- `ComplementaryFilter` (Phase 4, 기본 켜짐): pitch/roll은 자이로 적분에 중력 기준값을 가중치
  0.02로 계속 끌어당긴다(스파이크 억제 + 드리프트 제거). yaw는 끌어당길 절대 기준이 없으므로
  순수 적분이며 상대값으로만 쓴다. dt가 0.25초를 넘으면 적분을 버리고 절대값에서 다시 시작한다.
  **DebugOverlay는 융합 전 canonical 값을 그대로 보여준다** — 축 검증이 필터에 오염되면 안 된다.
- `session.ts` 가 소켓·정규화·매핑을 모두 소유하고 Scene에는 `GameAction` 만 넘긴다.
  P4를 코드 구조로 강제하는 지점이다.

### 7.4 Game Scene (`apps/game/src/scenes`)

- `LobbyScene`: 메뉴와 QR·방 코드는 DOM(`lobby/hud.ts`)이라 바로 뜨고, 장난감이 선 책상(`lobby/view.ts`)은 뒤에서 불러온다(D74).
  열 명 모두 자기 장난감으로 선다. 3D를 못 그리는 브라우저에서도 메뉴는 그대로 쓴다.
- `CalibrationScene`(Phase 2): "폰을 화면 중앙으로 향하고 A" → 오프셋 저장.
- `games/PointerTest`(Phase 1): 기울기로 원 이동, A로 색 변경.
- `games/BaseGameScene`(Phase 6): 모든 게임 씬의 부모. `init(data)` 에서 run-scoped 필드 초기화,
  `cleanups` 일괄 해제, HOME·ESC 통일, `waitingFor()` 오버레이, `returnToLobbyAfter()`,
  `debugState()`. 존재 이유는 취향이 아니라 실제 버그다 — Phaser는 재시작 때 같은 인스턴스를
  재사용하므로 클래스 필드가 살아남고, 그래서 `LobbyScene.qrShown` 이 리셋되지 않아 **첫 게임
  이후로는 로비에 QR이 다시 나오지 않았고**, `Tennis.overSince` 도 리셋되지 않아 두 번째 매치의
  승자 화면이 한 프레임만 보였다. 한 곳에서 막는다.
- `games/Tennis`(Phase 3): 상태 머신 `serve → rally → point → gameover`.
- `games/FreezeFrame`(Phase 3): 상태 머신 `ready → holding → reveal → over`.
- `games/{Bowling,Golf,Archery,Ski,StatueRace,TogetherTable}`(Phase 6): 11.1 참조.
- `games/seats.ts`, `games/turnOrder.ts`(Phase 6): 좌석과 턴. 둘 다 순수 모듈.
- `lobbyLayout.ts`(Phase 6): 타일 격자. Phaser를 import하지 않아 Phaser 없이 테스트된다.
- **규칙과 그리기의 분리**: 두 게임 모두 규칙은 Phaser를 import 하지 않는 순수 모듈
  (`games/tennisState.ts`, `games/freezeState.ts`)에 있고, 씬은 그것을 그리고
  소리·진동만 붙인다. 규칙이 씬 안에 있으면 자동 검증할 방법이 사실상 없다 (8장).
  `freezeState`는 소리·진동이 필요한 순간을 `FreezeEvent[]` 로 반환한다.
- `games/layer.ts`(D66, D73): 모든 게임의 부모. Phaser 캔버스 위에 레이어를 얹고 불러오기 실패, 폰 화면,
  음소거, 시계 기준 시간을 맡는다. 씬 전환·HOME·E2E 구동은 여전히 Phaser 것이다.
  `games/arcade.ts` 는 그 위에 60 Hz 고정 틱과 패드 상태를 더한 것으로 `Brawl`, `Kart`, `Party` 가 쓴다.
- `games/table/`: 공용 부품. `world.ts`(책상·조명·카메라·효과), `actor.ts`(장난감과 동작), `hud.ts`(DOM 스티커),
  `audio.ts`·`songs.ts`(효과음과 곡), `panes.ts`(분할 화면). 새 게임은 규칙과 자기 무대만 만든다.
  각 게임은 네 조각이다: **규칙**(순수 모듈, 이벤트 배열 반환), **view**(three.js, 상태를 읽기만),
  **hud**(DOM), **audio**(Web Audio). 씬이 넷을 잇는다.
- `ui/DebugOverlay`: 선택 플레이어의 raw ↔ canonical 값 나란히 표시, RTT median/p95, Hz, 유실률.

**모드는 1급 개념이다** (Phase 6). `games.ts` 의 `GameDefinition.modes: readonly GameMode[]`,
`GameMode = { key, title, minPlayers, maxPlayers, input }`. 로비가 `scene.start(key, { mode })` 로
넘기고 씬은 `init(data)` 에서 읽는다. 그전에는 `Tennis.create()` 가 `players.length >= 2 ? 2 : 1` 로
접속 폰 수에서 모드를 **추측**했다 — 폰이 두 대면 연습을 고를 방법이 없고 한 대면 대전을 고를 방법이
없었다. 인원이 안 되는 모드는 숨기지 않고 흐리게 + 이유를 쓴다("4명 필요, 지금 2명"): 조용히
사라지는 메뉴는 고장난 것으로 읽힌다.

---

## 8. 테스트 전략

| 대상 | 방식 | Phase |
|---|---|---|
| `binary.ts` 라운드트립 | Vitest, 무작위 값 + 경계값 | 1 |
| `SensorNormalizer` 축 부호 | Vitest, 4개 orientation × 6개 축 케이스 (5.6 표가 기대값의 근거) | 1 |
| 룸 생성 / 코드 충돌 / `ROOM_FULL` / `GAME_LEFT` | Vitest + 인메모리 소켓 더블 | 1 |
| 전송 Hz | Node 가짜 controller가 60Hz 송신 → game 수신 ≥ 55Hz | 1 |
| `PointerMode` | 고정 각속도 1초 이동량, 데드존, HOME 리셋, 클램프 | 2 |
| `SwingDetector` | 1스윙=1이벤트, 쿨다운 무시, 임계 미만 무반응, strength 경계(15→0, 40→1, 50→1) | 2 |
| Tennis 상태 머신 | Vitest (serve→rally→point→gameover, 벽치기 포함) | 3 |
| P4 (Scene의 `SensorFrame` import 금지) | ESLint `@typescript-eslint/no-restricted-imports` | 3 |
| **골든 트레이스** | `traces/corpus/*.pmtrace` 를 실제 파이프라인에 재생 | 확장 1단계 |
| 센서 정지 | 가속도가 임계값 위에 얼어붙은 트레이스 → 스윙 0, 포인터 정지 | 확장 1~2단계 |
| 중력 자세 (`up`) | 4개 자세의 벡터 부호 + roll 특이점 근방 안정성 | 확장 3단계 |
| 게임 레지스트리 | 레지스트리 key == 씬 key (Phaser 모킹) | 확장 3단계 |
| **실기기 트레이스** | 측정 세션을 `.pmtrace` 로 승격(`trace-from-log`) → 실제 스윙 1회 감지, 정지 0회 | 확장 4단계 |
| QR 라운드트립 | `qrcode` 로 렌더 → `jsqr` 로 디코딩 == `controllerUrl` | 2 |
| 재접속 유예 | 주입한 시계로 10초 경계 검증 | 4 |
| 상보 필터 | 스파이크 억제 / 수렴 / yaw 적분 / 스톨 후 리셋 | 4 |
| Freeze Frame 상태 머신 | Vitest (그립 보정·유지 판정·목숨·순서 점수·방 변경) | 확장 5단계 |
| **브라우저 종주** | 개발 전용 핸들로 게임 루프와 가짜 폰을 합성 시계로 돌려 한 판 완주 | 확장 5단계 |
| **E2E (Playwright)** | 웹 빌드에서 12개 게임 × 모든 모드를 30초씩, 그중 셋은 열 명으로 한 번 더, 페이지 오류·콘솔 오류 0, 게임 씬 도달 확인, 화면 캡처 (D57) | v1 |
| **E2E 연결** | 실제 `RTCPeerConnection` 으로 폰 페이지 입장·좌석·재입장. 이 머신에 띄운 PhoneMote 서버로 시그널링, 그리고 `relay=only` 로 서버 중계만 써서 프레임 20 Hz 초과·핑 2회 이상 (D60·D63) | v1 |
| **E2E 패드** | 폰 페이지에서 실제로: 핸들처럼 돌린 `deviceorientation` → 카트가 같은 쪽으로 조향(양쪽으로 들었을 때 모두), 스틱 → 캐릭터 이동, 트리거 → 차지 (D65·D67) | 아케이드 |
| **E2E 로비** | 열 명 입장, 정원을 넘으면 이유 표시, 마우스로 고르고 시작, WebGL2가 없는 브라우저에서도 메뉴 동작 (D74) | 파티 |
| 난투·레이스·파티 규칙 | Vitest. 판정·낙하·드리프트·아이템·순위, 그리고 봇끼리 끝까지 도는 판의 승률·랩타임 범위 | 아케이드 |
| 숫자 표기 | `signed()` — 반올림 후 부호, `-0.0` 금지 | v1 |

**트레이스가 이 표의 절반을 실기기 없이 재현 가능하게 만든다.** 릴레이의 `--record` 로 실제
세션을 기록하고 골든 테스트에 넣으면, 임계값 변경이 무엇을 얻고 무엇을 잃었는지 숫자로 나온다.
합성 코퍼스는 그중 **음성 사례**(가만히 둔 폰, 걷는 폰, 죽은 센서)를 담당한다.

**브라우저 종주**는 `import.meta.env.DEV` 에서만 붙는 두 개의 핸들(`window.phonemote`,
`window.phonemoteFake`)로 한다. 자동화 브라우저에는 `requestAnimationFrame` 이 아예 없고
타이머도 억제되어 Phaser 루프와 60Hz 가짜 폰이 함께 멎는다. 프레임 주입과 `game.step` 을
호출자가 정한 시계로 직접 돌리면 한 판이 수 ms 만에 끝나고 결과가 재현 가능하다.
이것으로 확인되는 것은 **파이프라인 전체**(가짜 센서 프레임 → 정규화 → 검출 → GameAction →
규칙 → 렌더)이지, 실제 센서가 아니다.

**여전히 실기기·사람의 체감·물리 센서가 필요한 항목은 자동 검증 대상이 아니다.** 각 Phase 보고에서
`Automated` / `Manual` 로 나누고, Manual 항목은 확인 절차를 함께 적는다.

---

## 9. 개발 환경

### 9.1 인증서

`scripts/setup-certs.sh` 가 mkcert로 `localhost`, `127.0.0.1`, `<LAN-IP>` 를 SAN에 넣은
인증서를 `certs/` 에 생성한다. `certs/` 는 커밋하지 않는다.

Android에서 경고 없이 열려면 **폰에 mkcert 루트 CA를 설치**해야 한다. 클릭해서 경고를
통과하면 페이지 자체는 열리고 `isSecureContext` 도 `true` 지만, **WSS 핸드셰이크에는
우회 화면이 없어서** 센서 스트림이 그냥 실패한다. 즉 CA 설치는 선택이 아니다.

파일 전달을 쉽게 하려고 `setup-certs.sh` 가 루트 CA **공개 인증서만**
`apps/controller/public/rootCA.crt` 로 복사하고, 컨트롤러 Vite 서버가 이를
`application/x-x509-ca-cert` + `Content-Disposition: attachment` 로 내려준다.
폰에서 `https://<LAN-IP>:5174/rootCA.crt` 를 열면 다운로드된다.
개인키(`rootCA-key.pem`)는 절대 복사하지 않는다. 이 복사본도 gitignore 대상이다.

설치는 반드시 **설정 → 보안 → 암호화 및 사용자 인증 정보 → 인증서 설치 → CA 인증서**
경로로 한다(파일을 탭해서 여는 방식은 대개 실패한다). 상세 절차는 README 3장.

### 9.2 실행

```
pnpm install
pnpm setup:certs      # 최초 1회
pnpm dev              # server + controller + game 동시 실행
pnpm typecheck / pnpm test / pnpm lint
```

TypeScript는 **strict + `noUncheckedIndexedAccess`**, `any` 금지(ESLint 에러).

---

## 10. Git 규칙 (요약)

- Conventional Commits. 의미 있는 작업 단위마다 커밋(Phase 끝에 몰아서 하지 않는다).
- 커밋 전 그 시점에 존재하는 `typecheck` / `test` / `lint` 실행.
  실패 상태를 정상 커밋으로 남기지 않는다.
- 같은 검사에 `build` 를 더해 GitHub Actions(`.github/workflows/ci.yml`)가 `main` push와
  PR마다 Node 22.13·24에서 다시 돌린다. 인증서도 `node_modules` 도 없는 깨끗한 체크아웃이라,
  "내 PC에서만 되는" 상태를 잡는 것이 이 검사의 몫이다.
- `certs/`, `.env`, `node_modules`, `dist` 커밋 금지.
- `git reset --hard` / force push / rebase 등 history 변경은 사용자 승인 없이 하지 않는다.
- push 시점: ARCHITECTURE 승인 직후, 스캐폴딩 후, 핵심 기능 단위 후, 각 Phase 종료 후,
  큰 리팩터링 직전/직후.

---

## 11. Phase 로드맵

| Phase | 목표 | 산출물 | 상태 |
|---|---|---|---|
| 0 | 뼈대와 문서 | ARCHITECTURE, 모노레포, HTTPS, README | ✅ |
| 1 | 파이프라인 검증 + **좌표계 확정** | protocol, 릴레이, raw 전송, Normalizer, TiltMode, PointerTest, DebugOverlay | ✅ (5.6 실기기 확정) |
| 2 | 입력 레이어 완성 + 페어링 UX | PointerMode, SwingDetector, QR, 캘리브레이션, 리모컨 UI, 진동 | ✅ |
| 3 | 첫 게임: 테니스 | Tennis, P4 lint 강제 | ✅ |
| 4 | 정밀도와 안정성 | 상보 필터, 재접속 identity 복구, 하트비트 | ✅ |
| 5 | 두 번째 게임 + 관측 도구 | Freeze Frame, 트레이스 녹화/재생, 가짜 컨트롤러, 브라우저 종주 | ✅ |
| 6 | **로스터 확장** | 모드 개념, 로비 격자, 좌석·턴, 입력 프리미티브 4종, 신규 게임 6종, 전 게임 연습 모드 | 구현 완료, 실기기 검증 남음 |
| v1 | **완성도** | CI(Node 22.13·24), E2E 33개(9개 게임 전 모드 + 폰 연결·서버 시그널링·중계 + 로비 키보드), 웹 빌드 + Pages 자동 배포, 웹 주소·QR만으로 폰 연결(D60·D61), 자체 서버 시그널링·중계(D63), UI 전수 점검 | ✅ (연결은 실기기 확인, D63) |
| 아케이드 | **3D 게임 2종 + 폰 패드** | Desk Brawl, Desk Kart, 스위치/Wii/핸들 패드, frame v3, 합성 음악 | 구현 완료, 실기기 체감 확인 남음 |
| 7 | (선택) 정밀도 2차 | 쿼터니언 자세, 중력 와이어 전송(frame v4), 축별 노이즈 캘리브레이션 | 미착수 |

Phase 1의 Manual 검증에서 5.6 매핑표가 틀린 것으로 드러나면,
`docs: confirm android sensor axis mapping` 커밋으로 이 문서를 먼저 고친 뒤 코드를 고친다.

### 11.1 게임 로스터 (Phase 6)

각 게임은 **읽는 신호**로 정의된다. 신호가 겹치는 게임은 같은 실패 모드를 공유하므로, 로스터는
"무엇을 재는가"가 서로 다르도록 짰다.

| key | 제목 | 인원 | 읽는 신호 | 왜 이 플랫폼에서 견고한가 |
|---|---|---|---|---|
| `brawl` | Desk Brawl | 1~4 | 스틱 + 버튼 / 한 손: 끌기·톡·스윙(스매시) | 이동은 센서가 아니라 엄지다. 스윙은 큰 한 방에만 쓰여 미검출이 치명적이지 않다 |
| `kart` | Desk Kart | 1~4 | 스틱 / 핸들: `up` 의 화면 평면 각도 | `ski` 처럼 중력 하나만 읽는다. 뒤로 눕혀도 각도가 변하지 않는다 |
| `party` | Desk Party | 1~10 | 스틱 + 점프·밀치기 버튼 / 한 손: 끌기·톡·스윙(밀치기) | 열 명이 한 화면에서 같은 규칙을 쓴다. 센서는 한 손 스타일의 밀치기에만 쓰고, 버튼으로도 같은 일을 한다 |
| `bowling` | Bowling | 1~4 | 정지 중 `up`(스탠스) + TRIGGER 릴리스 시점의 `|ω|`(속도) + 버스트 축별 적분비(훅) | 릴리스가 추정이 아니라 버튼 엣지다. 절대 방위 0 |
| `golf` | Golf | 1~4 | `up`(조준·어드레스) + swing `peakRate`(파워) + `rotation.roll/pitch`(페이스) + stroke 적분각(퍼팅) | 세게/페이스 두 값이 같은 버스트에서 나온다. 퍼팅은 임계가 아니라 반전으로 자른다 |
| `archery` | Archery | 1~4 | `up`(앙각) + 드로 중에만 적분하는 yaw + 릴리스 직전 `|ω|`(흔들림) + TRIGGER | 스윙 검출을 한 줄도 쓰지 않는다. 미검출이라는 실패 모드가 구조적으로 없다 |
| `ski` | Alpine Ski | 1~4 | `up` 하나, 연속 | 저주파 신호라 표본율이 낮아도 나빠지지 않는다. 검출기 0개 |
| `statue-race` | Statue Race | 1~10 | `|ω|` 하나 (전진 = 경로길이 적분, 판정 = 이동평균) | 정지 0.2 / 손 3.3 / 걷기 54 / 스윙 300+ 로 실측 분리가 압도적 |
| `together-table` | Together Table | 1~4 | 전원의 `up` 평균 | 유일한 협동. 한 명이 끊겨도 평균이 남는다 |
| `tennis` | Tennis | 2 (벽치기 1~4) | swing `peakRate` + 방향 | 기존 |
| `freeze-frame` | Freeze Frame | 1~10 | `up` + 유지 시간 | 기존 |
| `pointer-test` | Pointer Test | 1~10 | 전부 (도구) | 기존 |

**모든 게임은 `practice` 모드를 선언한다.** 예외 없음 — 조건부 규칙은 지켜지지 않는다.
`apps/game/src/__tests__/games.test.ts` 가 CI에서 이것을 강제한다. 연습 모드의 목적은
"점수 없이 하기"가 아니라 **보이지 않는 입력을 숫자로 보여주는 것**이다: 볼링은 궤적과 훅 비율,
골프는 백스트로크 적분각, 양궁은 홀드 구간의 `|ω|` 그래프, 스키는 중립 마커.
사람이 자기 동작을 못 보면 무엇을 고쳐야 할지 알 수 없고, 그때 "인식이 안 된다"고 말하게 된다.

### 11.2 실기기 트레이스의 한계 (정직하게)

`traces/corpus/real-*.pmtrace` 는 **폰의 스트림이 아니다.** `AxisRecorder` 가 50ms마다 마지막
수신 프레임을 PC 시계로 찍은 20Hz 폴링이고(`SAMPLE_EVERY_MS = 50`, `t: performance.now()`),
`traceFromLog.ts` 가 `motionSeq: index` 로 덮어쓴다. 따라서 이 파일들로는:

- 폰의 진짜 표본율을 알 수 없다 (`SENSOR_MAX_SEND_HZ = 100`, `devicemotion` 구동이라는 설계값만 있다)
- `motionSeq` 정지 판정을 검증할 수 없다
- 스윙이 3샘플로만 보인다 (합성은 7샘플)

**따라서 시간에 의존하는 모든 상수는 15Hz~100Hz에서 동일하게 동작해야 한다.** 60Hz를 가정한
상수는 실기기에서 조용히 다른 값이 된다 — 상보 필터의 회복 시간이 문서의 367ms가 아니라 1146ms인
것이 그 예다(D37). 폰 시계로 기록한 네이티브 레이트 트레이스를 얻기 전까지 이 제약은 유효하다.

---

## 12. 알려진 Web API 제약

| 항목 | 내용 | 대응 |
|---|---|---|
| Secure context | 센서 이벤트는 HTTPS에서만 발화 | 전 구간 HTTPS/WSS + mkcert |
| 이벤트 주기 | Chrome Android의 devicemotion은 약 60Hz 상한 | 설계 목표 자체가 60Hz |
| `alpha` 기준점 | 비-absolute `deviceorientation` 의 alpha는 기준 임의 + 드리프트 | yaw 절대값 미사용, 각속도 적분 + 캘리브레이션 |
| 시계 | 폰/PC `performance.now()` 원점 상이 | one-way latency 계산 금지, RTT만 사용 |
| `navigator.vibrate` | 기기·설정에 따라 무시될 수 있음 | 있으면 호출, 없어도 게임 진행 |
| Wake Lock | 백그라운드 진입 시 해제됨 | `visibilitychange` 에서 재획득 |
| 화면 회전 | Chrome은 센서 축을 화면 회전에 맞춰 돌려주지 않음 | 5.5 보정이 Normalizer의 존재 이유 |

---

## 13. 결정 · 가정 · 미해결 질문

### 13.1 스스로 결정한 것

| # | 결정 | 이유 |
|---|---|---|
| D1 | 리포 루트 = 현재 폴더(`wii project`). `phonemote/` 하위 폴더를 만들지 않음 | 폴더가 비어 있고 이미 프로젝트 전용. 경로에 공백이 있으므로 스크립트에서 경로를 항상 따옴표로 감싼다 |
| D2 | 브랜치 이름 `main` | 신규 저장소 |
| D3 | 각도 부호를 aviation 관례로 명문화 (5.3) | 스펙의 Manual DoD(오른쪽 기울임 = roll+, 위 겨눔 = pitch+)와 PointerMode 공식이 동시에 성립하는 유일한 일관 규약 |
| D4 | 스윙 타이밍 기준을 폰 timestamp로 | 같은 기기 내 단조 증가. 네트워크 지터 영향 배제 |
| D5 | 각 패키지는 `@phonemote/*` 스코프 패키지명 | 워크스페이스 참조 명확화 |
| D6 | `noUncheckedIndexedAccess` 추가 | 바이너리 배열 인덱싱이 많음 |
| D7 | `binary.ts` 는 `Float32Array` + `DataView(little-endian)` 로 명시 인코딩 | `Float32Array` 의 바이트 순서는 플랫폼 의존이므로 엔디안을 고정 |
| D8 | TypeScript 5.9 고정 (최신은 7.0) | typescript-eslint가 TS 7.0에서 로드를 거부한다. `any` 금지를 lint로 강제하는 쪽이 최신 컴파일러보다 가치 있다 |
| D9 | `vite.config.ts` 는 protocol을 상대 경로 + `.ts` 확장자로 import | Vite 설정은 TS 변환 전에 Node가 읽으므로 워크스페이스 `.ts` 엔트리를 해석하지 못한다. 포트 상수를 복제하는 대신 esbuild가 인라인하게 한다 |
| D10 | `session.ts` 를 Scene의 유일한 창구로 | P4를 문서가 아니라 코드 구조와 lint로 강제하기 위해 |
| D11 | 상보 필터 기본 켜짐, 단 DebugOverlay는 융합 전 값 표시 | 체감은 필터가 좋지만, 축 검증은 필터에 오염되면 안 된다 |
| D12 | `throughput.ts` 를 서버 워크스페이스에 둠 | `ws` 의존성이 그 워크스페이스에만 있어 `scripts/` 에서는 해석되지 않는다 |
| D13 | 스윙 판정은 헛스윙에 벌점을 주지 않음 | 타이밍 학습 중 불필요한 좌절을 만들지 않기 위해. 놓치면 실점이라는 결과로 충분하다 |
| D14 | 스윙 임계/상한을 15·40 → 25·90 으로 재조정 | 실기기 스윙 피크가 100 m/s² 부근. 스펙 값으로는 강도 구분이 아예 되지 않았다 |
| D15 | 스윙을 피크 감쇠 시점에 즉시 발화 | 고정 100ms 대기는 모든 타격에 100ms 지연을 더한다. 타이밍 게임에서 치명적 |
| D16 | 테니스 속도 0.55~1.5 → 0.32~0.8, 히트존 0.18 → 0.26 | 플레이 결과 타이밍 창이 사람이 반응할 수 있는 폭이 아니었다 |
| D17 | 컨트롤러에 "잡는 방향" 선택 추가, **기본 세로 고정** | 회전 잠금 시 `screen.orientation` 이 거짓말을 한다. 기준 자세는 5.1에서 실측으로 세로로 확정 |
| D18 | 전송을 rAF → `devicemotion` 이벤트 구동으로, 프레임 포맷 v2 | 캐시 재전송이 죽은 센서를 살아있는 dt로 적분하게 만들었다. 스트림 통계로는 절대 보이지 않는 종류의 버그다 |
| D19 | `motionSeq` 로 센서 정지를 판정 (값 비교 휴리스틱 폐기) | 같은 값이 두 번 오는 것은 정상일 수 있지만, 같은 이벤트 카운터가 두 번 오는 것은 정지다 |
| D20 | 버튼 유지용 10Hz keep-alive | 전송이 센서 구동이 되면서 센서가 멎으면 버튼까지 죽는 부작용이 생겼다 |
| D21 | 중력 방향 `up` 을 canonical 1급 출력으로, 자세는 `pose` GameAction | 각도는 평평/수직에서 특이점이 있다. Scene이 프레임을 직접 보게 하는 대신 액션으로 올려 P4를 지켰다 |
| D22 | 게임 레지스트리를 `scenes/` 밖에 배치 | 레지스트리는 씬이 아니라 배선이다. `scenes/` 안에 두면 P4 lint에 정당하게 걸린다 |
| D23 | 트레이스 녹화를 릴레이에 배치 | 이미 모든 프레임을 보고, 해석하지 않고도 기록할 수 있으며, 폰 수정이 0이다 |
| D24 | 스윙 구간 분할을 `|a|` → `|ω|` 로 | 구심 가속도가 진행 방향이 아니라 어깨를 가리키고, 감속 스파이크가 반대 방향을 준다. `|ω|` 는 클리핑도 없고 최대 시점이 접촉 순간이다 |
| D25 | 방향을 버스트 전체 적분의 tip 이동으로 | 한 샘플의 가속도 벡터보다 훨씬 안정적이고, 플레이어가 보는 것과 일치한다 |
| D27 | `rotationRate` 채널을 스펙(z,x,y)이 아니라 **실측(x,y,z)** 으로 해석 | 회전행렬로 뽑은 진짜 body 각속도와의 상관계수가 0.92/0.78/0.90 으로 대각선에 몰렸다. 스펙을 믿는 동안 끄덕임이 roll로 새어 포인터 상하가 죽어 있었다 |
| D26 | 측정 도구는 시간이 아니라 **조건**으로 진행 | 첫 실측에서 스윙과 뒤집기 두 단계가 창을 벗어났다. 이제 정지하면 자세를 찍고, 움직이면 동작을 찍는다 |
| D28 | 테니스 공 속도를 `strength` 가 아니라 `peakRate` 에서 산출 | `strength` 는 900°/s 에서 포화하는데 실제 스윙 피크가 900~1250 이다. 모든 타구가 최고속으로 나가던 원인이고, "공이 너무 빨라서 못 친다"의 실체다 |
| D29 | 타격 후 120ms 안에 더 강한 버스트가 오면 **그 타격을 대체** | 스트로크는 백스윙 다음에 본 스윙이고, 검출기는 둘 다 쏜다. 먼저 온 백스윙이 공을 치고 본 스윙은 존을 벗어나 "너무 늦었음"이 되던 것을 없앤다 |
| D30 | 히트존 자체를 라켓으로 그림 | 코트의 1/3 폭 존 한가운데에 14px 라켓을 그려두면, 창이 열려 있는데 닫힌 것처럼 보인다. 밝아지는 밴드가 "지금"을 말하는 유일한 신호다 |
| D31 | 아웃은 베이스라인이 아니라 그 너머 스트립 통과 | 공이 선을 넘자마자 멈췄다가 순간이동하던 것을 없애고, 눈에 보이게 나가는 동안은 아직 칠 수 있게 남긴다 |
| D32 | Freeze Frame 판정을 순간 각도 → **연속 유지(dwell)** 로 | 한 순간의 각도는 지나가던 손을 맞다고 하고, 먼저 도착해 숨 쉰 손을 틀렸다고 한다. 자세 게임이면 정지를 재야 한다 |
| D33 | 라운드 점수는 고정 순서(3·2·1), 목숨 3개 | 아무도 탈락하지 않으면 끝나는 조건이 없어 승자 화면이 도달 불가능한 코드였다 |
| D34 | 자세 후보를 **방 전체 그립**의 교집합에서 선택, 비면 다수결로 완화 | 중력은 자기 축 회전을 못 본다. 한 사람이 눕혀 들면 그 사람만 가만히 있어도 성공한다. 다만 교집합이 1개까지 줄면 같은 자세만 무한 반복되므로 완화가 필요하다 |
| D35 | 기준 그립을 창 평균이 아니라 **최신 샘플 기준**으로 정렬 후 평균 | 버튼으로 가는 손이 평균을 20° 끌고 가고, 그 평균 기준의 이상치 제거가 정작 좋은 샘플을 버린다 |
| D36 | 포인터 dt 클램프 50ms → `SENSOR_STALL_MS`(150ms) | 실기기 프레임 간격 중앙값이 51~55ms라 **39/39 스텝이 전부 클램프**되어 경과시간의 90.6%만 적분됐다. 커서가 손보다 조용히 느렸고, 지터에 따라 그 정도가 변했다. 합성 60Hz 트레이스는 0/599라 기존 테스트가 이걸 못 봤다 |
| D37 | 상보 필터 보정을 샘플당 → **시간 기반** `1-exp(-dt/τ)` | 고정 0.1 게인은 시정수가 표본율에 딸려간다. 30° 스텝의 90% 도달이 60Hz 367ms, 19.2Hz 1146ms, 10Hz 2200ms — 문서의 "0.2초 이하 회복"은 60Hz에서만 참이었다. τ는 60Hz에서 기존과 비트 동일하게 유도한다 |
| D38 | 상보 필터 보정을 프레임의 **동적 정도로 게이팅** | 중력 자세와 자이로 전파 자세의 차가 정지 시 0.19°인데 스윙 중 p95 29.8°, 최대 43.2°다. 고정 게인이면 접촉 순간 한 프레임에 4.6°를 주입한다 — 기준이 가장 못 믿을 순간에 가장 세게 걸린다 |
| D39 | 각속도 적분을 사각형 → **사다리꼴** | orientation 행렬 기준 ground truth 대비 스텝별 rate RMSE가 x 115.0→46.8, y 22.6→12.0, z 57.7→19.3 deg/s. 2초 개방루프 자세 오차 평균 12.04°→8.70°, 중앙 4.24°→2.06°. 정지 트레이스에서도 개선되므로 스윙 전용 아티팩트가 아니다 |
| D40 | 스윙 구간 분할에 **슈미트 트리거 + 룩백 + 가속도 veto** (D24 개정) | 분할은 여전히 `|ω|` 만 쓰지만, 단일 임계 300은 실기기 비-스윙 제스처에서 **12회 오발화**했다(눕히기 4, 세우기 3, 기울이기 3, 회전 2 — 진짜 스윙 발화는 9회). HI=400/LO=110 + 룩백 + 버스트 중 `max|a| ≥ 12 m/s²` 요구로 오발화 9→0(잔존 3회는 828 deg/s·43 m/s²의 진짜 휘두름), 검출률은 유지, 적분 이동거리 36°→96°. `|a|` 는 **분할이 아니라 발화 후 거부권**으로만 쓴다 — D24의 원래 논거(구심 가속도는 진행 방향이 아니다)는 그대로 유효하다 |
| D41 | `SwingEvent` 에 `rotation`/`onsetAt`/`peakAt`/`durationMs` 추가 (D25·D15 보강) | `tipTravel` 이 `{x: yaw+roll}` 로 yaw와 roll의 구분을 파괴하는데, 볼링의 훅과 골프의 페이스 각이 정확히 그 비를 필요로 한다. 값은 이미 계산되어 있었다. 그리고 발화 시각과 피크 시각은 다르다 — 검출 지연이 60Hz 합성 +33ms, 실기기 +50~102ms이고 지금까지 어떤 씬도 보정할 수 없었다 |
| D42 | 파워 스케일을 게임 상수 → **입력 계층의 플레이어별 값** (D28 개정) | 같은 사람의 "세게" 여섯 번이 297~1211 deg/s(4배 폭)이고 `SWING_OMEGA_MAX=900` 이 그중 셋을 1.00으로 포화시킨다. `tennisState` 안의 SOFT/HARD 상수를 스포츠 게임 다섯 개가 각자 재발견하게 둘 수 없다 |
| D43 | `TiltMode` 를 오일러각 → **`up` 벡터 기반** (D21 강화) | 오일러 roll의 증폭이 1/cos(pitch)다: −70°에서 2.75배, −85°에서 11.4배, −88°에서 28.6배. 0.1° 양자화 한 스텝이 35° 범위의 8%를 움직인다. 골프 어드레스·볼링 딜리버리가 정확히 그 자세다 |
| D44 | 자이로 **바이어스 추정(ZUPT)** 을 정지 게이트에 물려 추가 | 실측 커서 드리프트가 0.0166 화면폭/초 — 30초에 반 화면이고 기존 테스트 한계의 60%를 이미 쓰고 있다. 함의 바이어스는 축당 0.07~0.51 deg/s |
| D45 | 자세 매칭과 데드존에 **히스테리시스** (D32 보강) | 둘 다 맨 임계 비교라 경계에 선 손이 0.1° 양자화 위에서 통과/실패를 왕복한다. dwell이 세는 술어 자체를 안정화한다 |
| D46 | 좌석을 배열 위치 → **매치 시작에 고정한 id 목록** | `session.players.findIndex()` 는 id 정렬 배열이고 릴레이는 최저 공번호를 재사용한다. 랠리 중 합류한 낮은 id가 1번 좌석을 가져가고 기존 1번이 2번으로 밀리며 기존 2번이 관전자가 됐다 |
| D47 | 턴을 게임별 사설 구현 → **공용 `turnOrder.ts`** | `tennisState` 가 `server: Side` + `'not-your-turn'` + 자동 서브로 이미 사설 구현했다. 볼링 10프레임과 골프 9홀이 각자 다시 만들면 답이 셋이 된다. 끊긴 폰은 차례를 **건너뛰되 좌석과 점수는 유지**한다 |
| D48 | 재접속을 즉시 제거 → **유예 후 제거** | 소켓이 한 번 닫히면 모든 씬이 빈 로스터를 받고 `syncPlayers` 가 점수·목숨·그립을 새 레코드로 갈아엎었다. 2초짜리 wifi 끊김이 0점 재캘리브레이션이 된다. 볼링 10프레임·골프 9홀은 그 창을 훨씬 오래 연다 |
| D49 | 볼링 릴리스를 **TRIGGER 엣지**로, 스윙 게이트는 폴백 | 실측 "세게" 여섯 번 중 하나가 297 deg/s로 끝나 300 임계를 못 넘었다 — 부드러운 딜리버리가 조용히 아무 일도 안 일으키는 실패다. 버튼 엣지는 마스크 비교로 만들어지고 keep-alive(D20) 덕에 센서가 멎어도 살아남으므로, 릴리스 시점이 ±50ms 추정이 아니라 정확해진다. Wii 리모컨의 B 트리거가 하던 일 그대로다 |
| D50 | 골프 템포비는 **표시만 하고 채점하지 않는다** | 20Hz에서 구간 경계가 ±1샘플 = ±53ms라 3:1 템포가 2.4:1~3.8:1 어디로도 읽힌다. 네이티브 레이트 트레이스가 ±17ms를 증명하면 그때 넓은 밴드로 승격한다 |
| D51 | 그립 캡처 창을 **샘플 개수 → 시간(500ms)** 으로 | 네 게임이 전부 '30 샘플'로 창을 잡았는데 그건 60Hz에서만 0.5초다. 15Hz면 2초, 100Hz면 0.3초 — 손을 고쳐 잡고 A를 누른 사람이 얻는 영점이 자기 손이 아니라 자기 폰에 따라 달라졌다 (11.2) |
| D52 | 볼링 공 속도를 릴리스 **순간 속도 → 트리거를 쥔 동안의 스윙 최고 속도**로, 스윙 중 **실시간 파워 게이지** (D49 개정) | 실기기 테스트에서 "스윙하는 느낌이 안 난다". 원인은 속도가 트리거를 떼는 한 프레임의 |ω|로만 정해진 것이었다 — 앞스윙 최고점을 조금만 지나 떼도 세게 휘두른 공이 최저 속도로 굴렀고, 휘두르는 동안 화면은 아무것도 반응하지 않았다. 트리거를 쥔 동안의 최고 |ω|를 기록해, 그 최고점이 릴리스 450ms 이내면 그 값을 쓴다(앞스윙 피크→릴리스는 수백 ms, 20Hz 검출 지연 50~102ms 포함). 그보다 오래됐으면 망설이는 동안의 백스윙이므로 순간값을 쓴다. 릴리스 시점은 여전히 버튼 엣지다 — D49가 풀려던 문제(약한 딜리버리가 아무 일도 안 일으킴)는 그대로 막힌다 |
| D53 | 트리거 없이 던질 때 **첫 스윙에서 바로 굴린다** — 백스윙 짝짓기 폐기 (D49 폴백 개정) | 실기기 테스트: "슥 올렸을 때 공이 안 놓아지고, 내려갈 때 놓아져서 이상하다". 폴백은 첫 스윙을 백스윙으로 붙잡고 1.2초 안의 다음 스윙을 투구로 굴렸다 — 위로 퍼 올리는 투구는 붙잡히기만 하고, 팔을 내리는 동작이 투구로 굴렀다. 폰으로 볼링 흉내를 내는 자연스러운 동작은 퍼 올리기 하나이므로 첫 스윙이 곧 투구다. 검출기는 피크 감쇠에서 발화하므로 공은 올리는 스윙의 꼭대기 근처에서 나간다. 뒤로 뺐다가 앞으로 던지는 Wii식 동작은 트리거 경로(D49, D52)가 그대로 맡는다 |
| D54 | `vite.config.ts` 가 인증서를 **서빙할 때만** 읽는다 (`command === 'serve'`, `vite preview` 포함) | 설정 로드 시점에 `certs/dev-cert.pem` 을 무조건 읽어서, `setup:certs` 를 돌린 적 없는 머신에서는 `vite build` 가 `ENOENT` 로 죽었다. 깨끗한 클론에서 재현했다. CI와 정적 브라우저 데모가 바로 그 머신이다. 인증서가 없는데 서빙하려 하면 `ENOENT` 대신 `pnpm setup:certs` 를 하라고 말한다 |
| D55 | 지원 Node 하한을 `>=20` → `>=22.13`, `packageManager: pnpm@11.24.0` 고정 | pnpm 11.24의 `engines` 가 `>=22.13` 이라 Node 20에서는 `pnpm install` 부터 불가능했다 — 문서가 지원한다고 말한 버전에서 설치가 안 됐다. CI는 하한(22.13)과 개발 버전(24) 둘 다에서 돈다 |
| D56 | **브라우저 데모**: 같은 게임을 `vite build --mode demo` 로 정적 호스팅용으로 빌드. 릴레이 연결 없음, 키보드 대역이 항상 접속, 녹화 트레이스를 페이지 옆에 동봉 | 폰·같은 Wi-Fi·루트 CA 없이 링크 하나로 실행되는 유일한 형태다. 축소판이 아니라 9개 게임 전체이고, 키보드 대역은 GameAction을 흉내 내지 않고 raw 프레임을 `session.injectFrame` 으로 넣으므로 정규화→융합→매핑 파이프라인이 그대로 돈다. 빌드 시점 상수(`DEMO`)라 쿼리스트링으로 실제 게임을 릴레이 없이 켜는 사고가 불가능하다. 데모에서는 충돌할 릴레이 번호가 없으므로 키보드 플레이어 id를 90이 아니라 1부터 쓴다 — 씬 15곳 이상이 찍던 "P90" 이 사라진다 |
| D57 | **E2E: 9개 게임 × 모든 모드를 실제 브라우저에서 30초씩**, 배포되는 데모 빌드를 대상으로 (`apps/game/e2e`) | 단위 테스트는 규칙을 순수 상태 기계로 검증할 뿐 씬을 한 번도 실행하지 않는다. 종료된 씬의 텍스트 접근, 파괴된 스프라이트의 트윈, 렌더러로 흘러간 NaN은 씬이 실제로 돌 때만 보인다. 게임 루프를 재우고 합성 시계로 직접 스텝하므로(8장 브라우저 종주) 결정적이다. 소프트웨어 WebGL이라 6프레임에 1번만 그리고(그래도 초당 10회 렌더 경로를 통과), 워커는 4개로 고정 — 24코어 기본값(12개)은 서로 CPU를 빼앗아 단독 7초짜리 테스트가 120초에 타임아웃했다. CI는 이 테스트가 통과한 **바로 그 파일**을 Pages에 배포한다 |
| D58 | 로비 모드 기본값이 **방 인원을 따라간다** (직접 고르기 전까지) | 메뉴는 아무도 접속하기 전에 만들어지고 폰은 항상 그 뒤에 들어온다. 생성 시점 기본값은 "0명용" 이라 1명이 2인 모드에 착지했다 — 실기기에서도 똑같이 생기던 버그다 |
| D59 | 로비는 **키보드 대역의 포인터를 무시**한다 | 방향키가 메뉴 포커스를 직접 옮기는 동시에 합성 포인터도 움직여, → 로 모드를 바꾸면 커서가 옆 타일로 흘러가 선택까지 바뀌었다. 폰의 포인터는 그대로 쓴다 |
| D60 | **웹 빌드: 게임 페이지가 방장**, 폰은 WebRTC로 직접 연결 (`vite build --mode web`, GitHub Pages) | LAN 방식의 마찰 세 가지 — 폰마다 루트 CA 설치, PC에서 서버 실행, 같은 Wi-Fi — 를 한 번에 없앤다. 정식 HTTPS 출처에서 열리므로 폰이 secure context가 되는 데 인증서가 필요 없다. 릴레이의 `Room` 을 `@phonemote/protocol` 로 옮겨 **같은 규칙 코드**를 릴레이와 페이지가 함께 쓴다(좌석·색·재접속 유예·4명 제한). 채널은 둘: 제어 JSON은 순서 보장, 센서 프레임은 `ordered:false, maxRetransmits:0` — 늦은 프레임이 다음 프레임을 막지 않게 하고, 수신 측이 24비트 seq로 추월된 프레임을 버린다(`LatestOnly`). 인터넷의 낯선 상대를 전제로 이름·clientId 길이 제한, 좌석 번호 위장 프레임 폐기, pong의 playerId를 실제 좌석으로 덮어쓴다. 키보드 플레이어도 같은 `Room` 에서 좌석을 받아 폰과 번호가 겹칠 수 없다. LAN 방식은 그대로 남는다 |
| D61 | **시그널링을 여러 공개 채널에 동시에** (HiveMQ·EMQX MQTT + PeerJS, `FanoutSignaling`) | 실측: PeerJS 클라우드는 Cloudflare 뒤에서 상태를 공유하지 않는 원본들로 클라이언트를 나눠, 같은 방에 붙지 못하는 경우가 잦았다(공식 클라이언트도 운에 달림). 공개 MQTT는 HiveMQ 3번 중 1번 누락, EMQX는 이 망에서 접속 불가. 하나에 기대지 않고 방은 전부에서 듣고 폰은 전부로 부르며, 중복은 수신 측에서 한 번만 전달한다(두 번째 offer는 첫 연결을 끊는다). 늦게 열린 채널에는 15초 안에 보낸 메시지를 재전송한다 — 첫 offer가 유일하게 열려 있던 PeerJS에서 사라져 15초 타임아웃 뒤에야 붙던 것이 6.5초로 줄었다. MQTT 방 코드는 retained 메시지로 점유하고 연결의 will로 브라우저가 사라지면 브로커가 지운다. 폰은 이 점유를 조회해 오타를 빨리 알리되, SUBACK 뒤에도 비어 있을 때만 "없음"으로 보고, "없음"이어도 6초는 시도한다 — 고정 2초 조회가 있는 방을 없다고 해 폰을 잠근 일이 있었다. MQTT와 PeerJS는 라이브러리 없이 필요한 패킷만 직접 구현 |
| D62 | 이번에 E2E와 실측으로 드러난 버그 | 로비 재진입마다 QR 텍스처를 같은 키로 재등록("Texture key already in use") — 주소별 키로 한 번만 생성. 입장 폼이 열릴 때마다 submit 리스너를 추가해 방이 닫힌 뒤 재입장하면 연결이 둘 생김 — 생성자에서 한 번만. 재접속 표시 "복귀"가 직후의 좌석 번호 표시에 덮여 한 번도 보이지 않음 — 좌석과 함께 표시. 일반 빌드가 `dist/` 를 비우며 웹 빌드까지 지움 — `dist/lan` 분리 |
| D63 | **자체 서버** `coms.kw.ac.kr/phonemote` — 시그널링(`/signal`) + 중계(`/relay`) + 웹 빌드 정적 파일, 컨테이너 1개 | 공개 서비스만으로는 연결 시간이 6.5~35초로 들쭉날쭉했고 TURN이 없어 직접 연결이 막힌 망에서는 아예 붙지 않았다. 서버 시그널링을 첫 채널로 두고(공개 채널은 예비), WebRTC가 실패하면 폰이 443 WebSocket으로 서버를 거쳐 방에 붙는다 — TURN이 하던 일을 HTTPS 한 포트로. 방 페이지는 소켓 하나에 폰마다 번호 붙은 터널을 받고, **방의 시그널링 주소를 같은 토큰으로 가진 페이지만** 그 방의 중계 호스트가 될 수 있다. 폰과 방은 `Link`(WebRTC든 터널이든)만 보므로 좌석·핑·진동 규칙이 동일하다. 기존 웹사이트를 건드리지 않도록 nginx에는 `location ^~ /phonemote/` 하나만 추가하고(설치 스크립트가 백업 후 `nginx -t` 실패 시 자동 복구), 컨테이너는 127.0.0.1에만 연다. 링크로 서버 주소를 바꾸는 것은 localhost만 허용. **실기기 확인**(Galaxy S24, Android 16, Chrome): Pages 주소의 QR로 직접 연결 3.4초, 60 Hz, 손실 0.75%, RTT 30 ms. `?relay=only` 로 서버 중계만 쓰면 0.24초, 60 Hz, 손실 0%, RTT 37 ms — 중계가 붙는 데 걸리는 시간이 WebRTC 협상보다 짧다 |
| D64 | **폰은 시그널링 채널 하나가 열리면 바로 건다** (방은 2.5초 유예 유지) | 실기기 측정에서 3.2초 연결 중 2.6초가 "시그널링 열림"이었다. 서버 채널은 0.1초에 열렸는데 fan-out이 나머지 브로커를 2.5초 기다렸다. 늦게 열린 채널은 15초 백로그로 따라잡으므로 폰이 기다릴 이유가 없다. 방은 느린 채널에서 코드 충돌이 나는지 보고 나서 코드를 보여줘야 하므로 유예를 그대로 둔다. 대신 "방이 없다"는 판정은 아직 연결 중인 채널에도 물어본 뒤에만 내린다(하나라도 있다고 하면 즉시 있음). **측정**(Galaxy S24, 같은 날 같은 망, 7회): 탭→연결됨 3.2~3.4초 → 0.70~1.29초, 시그널링 열림 2.6초 → 0.10~0.16초, 직접 연결 0.45~0.60초. 7회 중 6회는 첫 1초부터 60 Hz였고, 1회는 연결 4초 뒤 표본이 0 Hz였다(핑은 정상, 이후 초 단위로 본 4회에서는 재현 안 됨) |
| D65 | **폰 화면을 게임이 정한다 — 단, 글자와 배치 이름만** (`view` 메시지, frame v3의 스틱) | 난투와 레이스는 스틱 없이는 조작할 수 없고, 버튼 이름이 게임마다 다르다. 폰에 게임별 화면을 넣으면 P2(폰은 게임을 모른다)가 깨지므로 PC가 `pad`·`labels`·`headline` 을 데이터로 보내고 폰은 그대로 그린다. 모르는 `hold` 값은 무시해서, 새 게임이 옛 폰 페이지를 멈추지 못한다. 스위치식과 Wii식은 게임이 아니라 **플레이어가** 고른다. Wi-Fi가 말없이 끊기면 서버는 최대 30초 뒤에야 알기 때문에, 게임은 폰이 0.5초(30틱) 동안 조용하면 눌린 것을 모두 놓은 것으로 보고 봇에게 맡긴다. 폰은 100 ms마다 말하므로 정상 연결에서는 걸리지 않는다 |
| D66 | **3D는 Phaser를 바꾸지 않고 위에 얹는다** (`arcade.ts`, three.js) | 엔진을 통째로 바꾸면 잘 도는 게임 9개를 다시 검증해야 한다. three.js는 게임 둘이 고를 때만 내려받고(gzip 191 kB), Phaser의 `POST_RENDER` 에서 그려 루프는 하나다. 규칙은 60 Hz 고정 틱이고 화면은 틱 사이를 보간한다. 한 프레임에 최대 8틱까지 따라잡으므로 8 fps까지는 게임 속도가 유지되고, 그보다 느리면 멈추는 대신 느려진다 |
| D67 | **핸들은 폰 자체의 축으로 읽는다** | 핸들을 돌리는 동안 폰은 가로·세로 사이를 오간다. `screenOrientation` 보정이 끼면 같은 동작이 90° 틀어진 값으로 온다 — "잡는 방향: 가로"를 골라 둔 사람은 조향이 통째로 어긋났을 것이다. 한 손 스타일은 항상 θ = 0으로 보낸다. 조향각은 `atan2(side·up.y, side·up.x)`, 4° 불감대, 55°에서 끝까지. 폰의 어느 쪽 변이 위인지(`side`)는 확실히 뒤집혔을 때만 바꾼다. 폰도 같은 판정으로 패드를 그리는 방향을 바꾼다(회전 잠금이면 페이지가 세로로 남는다). 부호는 폰 페이지 → 카트까지의 E2E로 고정했고, **실기기로는 아직 재지 않았다** |
| D68 | 캐릭터 4종은 생성 모델(Tripo) + **손으로 만든 키 포즈** | 모델은 같은 뼈 이름으로 정리하고 텍스처를 줄여 넷이 합쳐 1.4 MB다. 받아 온 모션 캡처는 네 체형(배 나온 곰, 머리 큰 토마토)에 맞지 않아 팔이 몸을 뚫었다. 포즈를 각도 표로 적고 체형별 보정만 얹으면 넷이 같은 규칙 틱에 맞춰 움직이고, 공격 판정과 그림이 어긋나지 않는다. 같은 넷이 카트도 운전한다 |
| D69 | 음악과 효과음은 **전부 합성** (`synth.ts`, `chiptune.ts`) | 음원 파일은 용량과 저작권을 함께 데려온다. 곡은 음표 표이고 시퀀서가 재생한다. M 키로 끄고, 탭이 가려지면 멈춘다. 자동 테스트 브라우저는 `--mute-audio` 로만 띄운다 |
| D70 | **그래픽 가속이 없는 기기**는 다른 재질로 그린다 | 소프트웨어 렌더링에서 레이스가 한 프레임 116 ms, 4분할 308 ms였다. (그림자는 이미 끈 상태에서) 안티앨리어싱과 환경 반사를 끄고 `MeshStandardMaterial` 을 `Lambert` 로 바꾸고 작은 소품을 빼면 28 ms와 73 ms다. 배경 소품은 색을 정점에 넣어 70 m 타일마다 메시 하나로 합치고, 카메라 밖의 타일과 운전자는 건너뛴다. 스프링은 1/60초보다 길게 적분하지 않는다: 12 fps 아래에서 발산해 캐릭터가 화면에서 사라졌고, CI의 느린 렌더링이 이것을 드러냈다. GPU에서는 드로 콜이 비싸서 합치고(타일로 나누기 전 4분할·카트 6대에 약 105회, M 시리즈 Mac에서 2.3 ms), 소프트웨어에서는 삼각형이 비싸서 나눈다. 시간은 Phaser의 델타가 아니라 시계로 잰다: 공용 장면은 한 프레임을 1/30초로 자르고 Phaser는 포커스를 얻은 뒤 120프레임을 1/60초로 세므로, 그대로 쓰면 30 fps 아래에서 게임이 느려진다. 이제 약 8 fps까지 제 속도다 |
| D71 | 방 정원 4 → **10명** (`MAX_PLAYERS`) | 파티 게임 하나가 열 명을 받으려면 방이 먼저 받아야 한다. 좌석·색·재접속 유예 규칙은 그대로고 상한과 색표만 늘었다. 게임마다 `maxPlayers` 가 다르므로 로비가 "최대 4명. 지금 10명"이라고 이유를 쓴다. |
| D72 | 캐릭터 4 → **10종**, 밸런스는 봇끼리 붙여 재서 맞춘다 | 열 명이 서로 다른 장난감이어야 자기를 찾는다. 새 여섯도 D68과 같은 뼈 이름과 포즈 표를 쓴다. 실력이 같은 봇 3,000판에서 난투 승률이 2.3~41.5 %로 벌어져 있던 것을 21~29 %로(4인전, 균등이면 25 %), 레이스 480회의 1위 비율을 12~20 %로(6대, 균등이면 16.7 %) 맞췄다. 고른 장난감은 게임을 옮겨도 따라오고, 방 안의 두 사람이 같은 장난감이 되는 일은 없다: 나중에 온 사람이 다음 빈 장난감으로 옮겨 간다(`seatAvatars`). 레이스의 중복 선택도 그래서 없앴다. 사람끼리의 체감은 아직 재지 않았다 |
| D73 | 옛 게임 9개도 **같은 3D 책상**으로 옮기고 규칙 모듈은 그대로 둔다 | 난투와 레이스만 3D여서 나머지가 시제품처럼 보였다. 공용 부품(`table/`)을 먼저 만들고 게임마다 무대만 새로 그렸다. 판정은 기존 `*State.ts` 와 그 테스트가 맡으므로 화면을 바꿔도 규칙이 흔들리지 않는다. 예외는 씬에 있던 동작 몇 가지다: 테니스·양궁은 경기가 끝난 뒤 A로 다시 겨루고, 프리즈 프레임의 재대결은 모드를 유지한다 |
| D74 | 로비 메뉴는 **DOM**, 3D는 뒤에서 | QR과 방 코드는 페이지가 열리자마자 보여야 한다. 장난감과 책상은 나중에 채워지고, WebGL2가 없으면 책상 없이 메뉴만 남는다. 스틱·폰 포인터·키보드·마우스가 같은 동작을 부른다. 폰 포인터는 리모컨 스타일에서만 쓴다: 두 손으로 쥔 패드는 화면을 가리키지 않는다 |
| D75 | **책상 파티**: 짧은 미니게임 여섯 중 다섯 판, 빈자리는 봇 | 열 명이 동시에 하려면 화면을 나눌 수 없다. 한 판(버터쿠키 통) 위에서 모두 보이고, 조작은 이동·점프·밀치기 셋뿐이며 한 판이 1분을 넘지 않는다. 점수는 n−등수+1에 1등 +3, 2등 +1, 마지막 판은 두 배라 끝까지 뒤집힐 수 있다. 봇은 게임마다 판단이 따로 있고 사람과 같은 입력만 내며, 판단에 쓰는 값은 화면에도 보인다(닳은 칸은 갈수록 갈색, 사라질 동전은 깜빡임). 떠난 사람의 장난감은 봇이 이어받는다: 판이 도는 중이면 다음 판부터, 시작 전이면 그 판부터. 폭탄·칠하기 봇은 단계 0.75와 1의 차이가 거의 없다 |
| D76 | 로비가 받는 인원과 **게임이 앉히는 인원을 테스트로 묶는다** | "CPU 난투"는 로비가 1~3명을 받는데 선택 화면은 한 명만 앉혀, 둘째 폰부터 자리가 없었다. 옛 테스트가 "한 명만 앉는다"를 기대값으로 갖고 있어 통과했다. 이제 난투와 레이스의 모든 모드에서 `maxPlayers` 명이 실제로 앉는지 확인한다 |
| D77 | 양궁이 **`release` 를 요청한다** | 규칙·연습 화면·README가 모두 당기는 동안의 좌우 회전을 말하는데 어느 모드도 입력 계층에 그 값을 요청하지 않아, 화살이 늘 좌우 한가운데로 날았다. 모드의 입력 설정으로 실제 `InputMapper` 를 돌리는 테스트를 추가했다. 폰을 25° 돌리면 과녁 가장자리다. **실기기로는 아직 재지 않았다** |
| D78 | E2E는 화면 이름이 아니라 **`playing`** 을 기다린다 | 모든 게임이 3D를 내려받으므로 합성 시계로는 기다릴 수 없다. 불러오기가 끝났다는 신호 하나를 `LayerScene` 에 두고, 소프트웨어 렌더링에서 한 프레임이 비싸므로 30프레임에 한 번 그린다 |
| D79 | 방은 두 채널이 다 열리기 전에 온 제어 메시지를 **보관했다가 먼저 읽는다** | 폰은 자기 쪽 두 채널이 열리면 바로 `hello`를 보낸다. 센서 채널을 알리는 패킷이 유실되면 `hello`가 먼저 도착하는데, 듣는 쪽이 없어 버려졌고 폰은 "연결 중…"에서 영원히 멈췄다. UDP 10% 유실에서 46번 중 7번 멈췄고, 고친 뒤 96번 중 0번이다. `main`의 E2E가 한 번 이것으로 실패했다 |

### 13.2 가정

- **A1**: 폰의 자연 방향은 portrait (5.5).
- **A2**: PC와 폰이 같은 LAN에 있고, AP가 클라이언트 격리(AP isolation)를 하지 않는다.
- **A3**: Windows 방화벽에서 Node/Vite의 5173 / 5174 / 8443 인바운드가 허용된다.

### 13.3 미해결 질문 (Phase 0 구현 전 답이 필요)

- ~~**Q1 (mkcert)**~~ → 해결. `winget install FiloSottile.mkcert` 로 1.4.4 설치, `mkcert -install` 완료.
- ~~**Q2 (GitHub 원격)**~~ → 해결. `github.com/choijunhuk/phonemote`, CI와 Pages 배포까지 연결됐다.
- **Q3 (screenOrientation 인코딩)**: idx 13을 스펙대로 `type` 열거값으로 둘지,
  `angle / 90` 으로 둘지. 일반 Android 폰에서는 두 값이 동일하다. 기본은 스펙대로 `type`.
- ~~**Q4 (pnpm)**~~ → 해결. `corepack enable` 은 `C:\Program Files\nodejs` 쓰기 권한(EPERM)으로
  실패해서 `npm install -g pnpm` 으로 설치했다 (11.24.0).
- **R2 (TypeScript 버전)**: typescript-eslint 8.68이 TS 7.0에서 로드를 거부한다
  (`Error: typescript-eslint does not support TS 7.0`). lint를 살리려고 TypeScript를 5.9로
  고정했다. typescript-eslint가 TS 7을 지원하면 올린다.
