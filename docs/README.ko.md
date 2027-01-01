> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![Chrome 웹스토어에서 설치](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![Firefox Add-ons에서 설치](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.0-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

<p align="center">
  <img src="../extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

# Truncador — 결정론적 멀티 AI 에이전트 하네스 & 컨텍스트 압축기

**v0.6.2:** `/deck` 코크핏이 10개 언어로 완전 국제화, 🔔 Notification Bay, Bridge & Runner 필 — v0.6.0 코어 위에.

**v0.6.0** — 긴 AI 코딩 세션을 위한 로컬 우선 컨텍스트 압축, 시크릿 마스킹, QA 게이팅 — 이제 **대조적 Top-2 돌파구 메모리**, Ed25519 서명 cartridge 내보내기, 크래시 재개 스텝 저널, 멀티탭 클라우드 라우팅, Selector Doctor, `/arena` 벤치마커가 추가되었습니다. 런타임 npm 의존성 0: 러너에는 Node 내장 모듈, 확장에는 브라우저 Web API만 사용합니다.

Truncador는 컨텍스트 창의 죽음을 살아남습니다. 진행 중인 프로젝트 상태를 마스킹된 체크포인트로 압축하고, **Cloud Architect**(작업을 계획하는 AI)와 **Local Workhorse**(그것을 실행하는 모델) 사이의 원클릭 핸드오프를 만들며, 실패 영수증이 또 한 턴을 태우기 전에 모든 QA 단계를 로컬 Sentinel 심판에게 통과시킵니다.

모든 것은 `chrome.storage.local`와 `127.0.0.1`에 남습니다. 서버 없음, 텔레메트리 없음, 의존성 없음 — 빌드 시점에도 없습니다. **Chrome 웹스토어**에서 설치하거나 저장소 빌드를 압축 해제하여 로드하세요(*검증 및 로드* 아래 참조).

## 한눈에 보는 신경계

| 장기(Organ) | 컴포넌트 | 하는 일 |
|---|---|---|
| 👀 **눈과 손** | Observer(`content.js` + 📸 Snap Tab) · 러너 드라이버 | DOM을 보고, 새로고침/클릭/입력 — 사람 없이 UI를 자체 테스트. |
| 👄 **입과 귀** | Voice Co-Director(`[!SAY]` / `[!ASK_VOICE]`) | 로컬 TTS가 마스킹된 텍스트를 소리로 읽고, STT가 음성 답변 하나를 듣습니다. |
| 🧠 **작업 메모리** | 체크포인트, Deep Save, 크래시 재개 스텝 저널 | 컨텍스트 창의 죽음 *과* 프로세스 크래시를 모두 살아남는 ≤180/≤1,200 토큰 상태. |
| 📚 **장기 메모리** | Architect 아카이브(교훈 + `[!POTENTIAL_PATTERN]`), 👑 Grand Ledger | 가중 교훈과 대조적 돌파구 — 서명된 cartridge로 내보내기 가능. |
| 🛡️ **면역 체계** | Self-Healing Antibodies + Sentinel 게이트 | 모든 FAIL 영수증에서 학습; 결정론적 심판은 세 번째 턴을 절대 태우지 않습니다. |
| 🦴 **척추와 반사호** | 컨텍스트 예산 척추(`context-budget.mjs`) + 문법 스키마 | 동적 `[!ENV_BUDGET]`, 사전 부검 불변식, U커브 목표 앵커, 신선한 컨텍스트 인계로 긴 실행을 사람 도움 없이 레일 위에 유지. |

## v0.6.0 새로운 기능

- 📈 **단조적 역량 엔벨로프** — 역할 예산은 실행 중 위로만 래칫; 다운그레이드에는 명시적 `[!LESSON_OVERRIDE]`가 필요하며 조용한 리셋은 절대 없습니다.
- 🔁 **펜스 없는 스테이지 핸드오프** — `[!STAGE_HANDOFF]...[/STAGE_HANDOFF]`가 원시 작업을 스테이지 간에 펜스 이탈 0으로 이동; `/deck`는 Raw Handoff Vault를 유지합니다.
- 🛡️ **출력 가드 + 계약 잠금** — Smart-Quote·Completeness 가드가 잘린 답변을 막고, `[!API_LOCK]`이 API 계약을 실행 전체 동안 동결합니다.
- 🧬 **대조적 메모리** — Architect 아카이브는 무제한이며 `{ antiPattern, fixPattern }` 돌파구를 증류합니다(Sentinel FAIL 시 Top-2 recall), 검증된 교훈(`weight ≥ 0.65`)을 Ed25519 서명 cartridge 팩으로 내보냅니다.
- 📓 **크래시 재개 스텝 저널** — 모든 스텝이 저널링되며, 죽은 러너는 `[!LEASE]` 범위를 그대로 유지한 채 멈춘 지점에서 정확히 재개됩니다.
- 🗂️ **멀티탭 클라우드 라우팅** — 클라우드 슬롯이 탭 전반에 라우팅되고 탭 상한에서 자동 DOM 롤오버가 발생; 원클릭 **Selector Doctor**가 깨진 하네스 셀렉터를 수리합니다.
- 🏟️ **`/arena` 벤치마커 + Project·Doctor API** — 헤드투헤드 실행용 UCB1 피드 리더보드; `POST /project/scan`이 cartridge를 내 스택에 맞추, `POST /doctor/repair`가 안전한 수정을 적용하고, `npm run invite --stream`이 모든 초대에 검증된 StreamSync 룸 링크를 추가합니다.

*(v0.5.0의 모든 것 — `/deck` PWA, TOFU 핀, Quorum Gate, Cloud Rescue, `[!SHIFT_ROLE]`, cartridge 로딩, `npm run setup` — 여전히 현재 유효; 아래 체인지로그 참조.)*

## v0.5.0 새 기능

**Pass 2 — 결정론적 실행과 플릿 스케일링:**

- 🧭 **2-of-2 쿼럼 게이트**(`runner/quorum-gate.mjs`)— 파괴적 작업은 Architect + Sentinel의 합의(PASS/FAIL/TIMEOUT)가 필요; 파괴적 경로 패턴(`.truncador/`, 시크릿, auth)은 자동 승인을 위해 dry-reject.
- ☁️ **점진적 클라우드 레스큐** — 실패한 로컬 스텝은 Tier 1 로컬 → Tier 2 클라우드(마스킹된 페이로드만)→ Tier 3 인간으로 에스컬레이션; 조용한 재시도 없음.
- 🔀 **적응형 VRAM 시프트 모드**(`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`)— VRAM 압력 하에서 노드 간 Workhorse ↔ Architect 핫스왑; 세션 원장 0600, 2,400 토큰 상한, 서킷 브레이커 포함.
- 📦 **서명된 Skill Cartridge**(`runner/cartridge-loader.mjs`)— `truncador-pack.json`은 Ed25519 검증 후에만 로드; 신뢰할 수 없는 지시는 `fence.js`가 무력화, 실행 가능 키는 dry-reject.
- 🗺️ **공개 연방 디렉터리 없음** — 노드 발견은 명시적으로 페어링한 피어 간에만 발생(`npm run invite`, `known-peers.json`의 TOFU 핀); 공개 레지스트리도 릴레이도 인터넷 노출 엔드포인트도 없다.
- 🛠️ **`npm run setup`**(`scripts/setup.mjs`)— 하드웨어 튜너 + 스택 체크를 한 명령으로: GPU 티어 감지, llama-server 플랜, `/deck` URL.

**Pass 1 — 코크핏과 보이스:**

- 🖥️ **PWA 웹 코크핏** — 설치 가능한 워크스페이스 `GET /deck`: Sentinel PASS/FAIL + Antibody 라이브 SSE 스트림, `[!LEASE]` 소유 보드, 드래그 지원 Time-Lapse 바, 샌드박스된 StreamSync 서랍(루프백 게이트, 시크릿 제로).
- 🔐 **영구 TOFU 핀** — 피어의 Ed25519 키는 `~/.config/truncador/known-peers.json`(0600)을 통해 재시작을 넘어 생존; `invite.mjs --unpin`으로 로테이션. 설계상 HTTP unpin 경로 없음.
- 🎙️ **Discord 자동 덕킹** — 옵트인 덕킹은 Discord 보이스 중 미디어 sink-input을 35% 낮추고 부드럽게 복귀; Win/macOS에서는 no-op.

## 왜 대부분의 AI 도구는 8GB–16GB 소비자 GPU에서 실패하는가

진지한 AI 워크플로를 돌리는 데 클라우드 청구서나 24GB 카드가 필요하지 않습니다. 이 조합은 **데스크톱 PC(AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB) + LAN/Tailscale 메시에 연결된 GTX 1080 8GB 사이드카** 에 **무료 클라우드 Architect 티어**를 더한 것 — 그리고 이 조합을 작동시키는 것이 Truncador입니다: 엄격한 익명화가 시크릿을 집 안에 두고, 마스킹된 체크포인트가 컨텍스트 창의 생명을 연장하며, 로컬 Sentinel 심판이 작은 모델들을 정직하게 만듭니다. 4070 Ti가 Workhorse를 돌리고 1080 사이드카가 Verifier 역할을 맡습니다; 나머지는 절대 자기 네트워크 밖으로 벗어나지 않습니다.

## 6역할 자율 스택

6개의 역할 계약이 운영 핵심을 이룹니다 — *역할 계약*은 별도의 프로세스가 아니라 디렉티브 묶음과 검증 의무입니다. 하나의 물리 모델이 턴에 걸쳐 여러 모자를 쓸 수 있습니다; Sentinel은 쓰지 않습니다(그것은 코지, 프롬프트가 아닙니다). VRAM 등급별 모델 조합: [RECIPES.md](RECIPES.ko.md).

| # | 역할 | 임무 | 최소 사양 | 권장 |
|---|---|---|---|---|
| 1 | **Architect** | 디렉터/플래너 — 작업을 분해하고 큐 순서를 관리 | 로컬 `12GB` `Qwen4-35B-A3B` + SearXNG 또는 무료 클라우드 채팅 | 클라우드 최전선 `Gemini 2.5 Pro` / `Claude` / `GPT-5`, 또는 오픈웨이트 `70B–235B+` |
| 2 | **Scout** | 리포지토리 매퍼 & AST/로그 눈 — 누가 편집하기 전에 지형을 파악 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`(`≤1,800` 토큰) | `8GB–12GB` `Qwen2.5-Coder-7B` 또는 `Qwen4-35B-A3B`(`≤4,096` 토큰) |
| 3 | **Workhorse** | 코드 실행자 — 예산 안에서 한 번에 한 단계씩 | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL`(`≤4,096` 토큰) |
| 4 | **Verifier** | Diff & 2축 `Severity × Intent` 보안 비평가 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`(`≤1,800` 토큰) | `12GB+` `Qwen4-35B-A3B`, 또는 2-of-2 쿼럼 |
| 5 | **Observer** | 브라우저 DOM 스크럽 & `📸 Snap Tab` 시각 눈 | VRAM `0` — `content.js` 휴리스틱 미터 | `content.js` + 로컬 `1.5B–3B` 분류기 / `Qwen-VL` |
| 6 | **Sentinel** | 결정론적 게이트 & 권위 있는 `ISO-8601` 시계 | VRAM `0`, LLM 토큰 `0` — 순수 Node.js/확장 코드 | 동일 — 결정론 자체가 기능 |

모든 세션은 **3단계 사전 준비 핸드셰이크**로 시작합니다: Scout의 프로젝트/런타임 자동 프로브 → 자동 구성된 `truncador.qa.json` 드라이버 일치(Extension / Web / Desktop / CLI) → 🛑 킬 스위치(`Alt+Shift+K`)가 무장된 범위 지정 원클릭 동의 카드. 전체 사양: [ARCHITECTURE.md](ARCHITECTURE.ko.md) §2.

### 6역할 상호작용 맵

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>계획</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>코드 눈</i>"]
  S -->|"repo/AST 맵"| W["<b>Workhorse</b><br/><i>실행</i>"]
  W -->|"diff"| V["<b>Verifier</b><br/><i>2축 QA</i>"]
  V -->|"판정"| G["<b>Sentinel</b><br/><i>결정론적 게이트 · X/X DAG 배리어</i>"]
  G -->|"PASS / FAIL 영수증 ≤180 tok"| A
  O["<b>Observer</b><br/><i>DOM 맵 + 📸 Snap Tab</i>"] -->|"UI diff"| G
  H["<b>Hands</b><br/><i>플러거블 reload / click / type 드라이버</i>"] -->|"DOM 상태"| O
  W -.->|"UI 스텝"| H
  H -.->|"Soft-Skip Gate → [!TEST_WALKTHROUGH]"| G
```

### 손 + 눈: 자동 UI 자체 테스트

**Observer**는 눈입니다(`content.js` DOM 맵 + `📸 Snap Tab` 시각 캡처 — 최소 구성에서 VRAM 0); **truncador-runner**는 손입니다(플러gable reload/click/type 드라이버). 이 둘은 Architect와 Workhorse가 사람 없이도 UI 빌드를 검증하게 해줍니다:

1. **자체 테스트 루프** — Workhorse가 패널을 패치; Observer가 전/후 DOM을 스크럽하는 동안 러너가 리로드하고, 플로우를 클릭으로 따라가고, 콘솔 오류를 캡처합니다. Sentinel이 두 DOM 맵 + 스냅샷을 diff; 두 축 모두 깨끗 → PASS, 큐가 자동으로 진행됩니다.
2. **Soft-Skip 게이트** — 리팩터링이 하네스 셀렉터를 막는 예상치 못한 모달을 띄운 경우: 제품 실패가 아니라 *예상치 못한* UI 하네스 오류입니다. 해당 단계는 SKIPPED로 표시됩니다(턴을 태우지 않고, 에스컬레이션도 없음) và 최종 `[!TEST_WALKTHROUGH]` 체크리스트에 추가되어 워크스루 때 사람이 확인합니다.

## 4가지 핵심 액션(Simple 모드)

Simple 모드는 하나의 화면입니다: **Target AI**, **Checkpoint Depth**, **Project Scratchpad**, 그리고 핸드오프 버튼들. 중요한 4가지 워크플로는 Pro 모드의 다른 탭에 있지만 항상 Simple에서 한 클릭 거리입니다:

| 액션 | 위치 | 기능 |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | GPU 예산 선택(RTX 4070 Ti = 4,096 토큰 / Pascal 6GB = 1,800 토큰 / Custom), `[!CONSTRAINTS]` 작성, 청커 예산 무장. `[!AUTO_DECIDE]`는 분할을 AI가 고르게 합니다. |
| **Compact Send** | Pro → Checkpoints | ≤180토큰 마스킹 체크포인트 복사 — 창이 거의 가득 찼을 때의 정밀 핸드오프. |
| **Deep Save** | Pro → Checkpoints | 완전한 구조화 Deep Save 스키마(≤1,200 토큰, 마스킹됨): 변경된 파일, 마지막 명령, 미커밋 diff, 테스트 상태, 다음 단계. |
| **Chunk & Send** | Pro → Bridge / chunker | 예산 초과 페이로드를 라벨 붙은 `[CHUNK i/N]` 조각으로 분할 — `manual`(한 단계씩) 또는 `auto`(지연 + 킬 스위치 취소 훅이 있는 순차 전송). |

## 치트시트

### 와이어 디렉티브(항상 영어, UI는 모든 언어 가능)

| 디렉티브 | 목적 |
|---|---|
| `[!STEP_CONFIG]` | 3축 단계 설정: 컨텍스트 깊이, 출력 예산, 도구 접근 — 독립 축 잠금과 닫힌 열거 검증 포함. |
| `[!CRITIQUE: stance=...]` | 공동 설계 비평가: Supportive Hardening / Balanced Critic / Devil's Advocate를 모든 핸드오프에 첨부. |
| `[!ROADMAP]` | Roadmap Architect 프롬프트 — AI가 수정만 하지 말고 확장하도록 요청합니다. |
| `[!CADENCE:]` | 작업 스타일 카드(≤90 토큰): 페이스, 턴 길이, 체크인 리듬. |
| `[!STATELESS]` | 처음부터 다시 읽기를 강제; 기억된 파일 내용에 의존하지 않음. |
| `[!CONSTRAINTS]` | 엄격한 한계: 토큰 예산, 하드웨어 상한, 금지된 액션 — 모든 핸드오프에 `style=extract_not_golf` 추가(깔끔한 세로 코드; 골프식 한 줄 금지). |
| `[!AUTO_DECIDE]` | 분할 결정을 AI에 위임(`⚡ Pick Recommended` 칩 포함). |
| `[!THINKING]` | 추론 강도 다이얼: `off / low / med / high / auto`. 닫힌 열거 — 알 수 없는 수준은 거부되며 절대 추측하지 않습니다. |
| `[!CHECKPOINT]` | 스트림에서 재개 가능한 상태 경계를 표시합니다. |

명령 접두사는 설정 가능합니다: 정규식은 `[!`, `::`와 `@trunc:`도 허용됩니다.

### 계층별 마스킹(`redactor.js`)

- **local** 티어(기본값): OpenAI/GitHub/Google 키, `Bearer` 토큰, PEM 블록, `api_key=` 대입, 홈 경로 — 저장 또는 내보내기 전에 마스킹됩니다.
- **cloud** 티어: 기계를 벗어나는 모든 것에 PII와 네트워크 식별자(이메일, `.internal` / `.lan` / `.corp` 호스트)를 추가합니다.

### 하드웨어 프리셋

| 프리셋 | 예산 | 사용 사례 |
|---|---|---|
| RTX 4070 Ti | 4,096 토큰 | 로컬 12GB 워크호스 + 최전선 클라우드 아키텍트. |
| Pascal 6GB | 1,800 토큰 | 구형 GPU; 공격적인 압축을 강제합니다. |
| 🎮 Game Dev | 4,096 토큰 | Godot/Unity/Bevy — `gamedev=strict` GC + 모듈러 규칙을 `[!CONSTRAINTS]`에 주입. |
| Custom… | 256+(증분 256) | 모든 사양; 청커에 직접 공급. |

### 세션 도구

- **📸 Snap Tab** — 활성 탭을 한 단계로 체크포인트 초안에 캡처합니다.
- **Project Pills** — 프로젝트별 체크포인트 범위 지정 및 정렬(Newest / Project A-Z / Pinned); 최대 500개 체크포인트, 모두 마스킹됨.
- **🛑 킬 스위치**(`Alt+Shift+K`) — 자동 청크 전달을 멈추고 러너의 `TRUNCADOR_KILL`을 뒤집습니다(추적 중인 모든 프로세스 그룹에 SIGKILL).
- **🤖 Auto-AI Orchestrator** — 팝업 브리지 토글. 최신 Deep Save를 스냅샷하고, cwd 고정 세션을 러너에서 시작해, 슬래시 명령(`/new`, `/compact`, `/undo`, `/status`)으로 구동하며, 정지하거나 **Revert & Stop Now**를 누를 때 전/후 상태를 맞춤합니다.
- **Top Docked AI Override HUD** — AI 핸드오프가 저장된 기본값을 덮어쓸 때 표시되는 지속 배너(모달이 아님). 기준선을 스냅샷하고, 잠긴 축의 덮어쓰기를 막고, 완료 시 또는 크래시 후 재오픈 시 자동 복원하며, 다음 시작 시에 고아 상태의 재정의 상태를 복구합니다.

### 로컬 오케스트레이션 데몬

`runner/truncador-runner.mjs`는 **127.0.0.1에만** 바인딩합니다(포트 4815):

- `${ts}.${method}.${path}.${body}`에 대한 HMAC-SHA256 `X-Truncador-Sig`. ≤60초 리플레이 창과 `timingSafeEqual` 비교 포함.
- Append-only `audit.jsonl`(5 MB에서 로테이션; 최근 50개 이벤트는 RAM에).
- 직렬화된 FIFO 뮤텍스, `idempotencyKey`를 통한 멱등 디스패치, 20초 토큰 정체 워치독, kill/shutdown 시 프로세스 그룹 정리.
- **Sentinel 게이트**(`sentinel-gate.mjs`): 모든 QA 단계에서 Verifier → Sentinel → Architect. 실패는 ≤180토큰의 정밀한 FAIL 영수증을 만들며 TruncadorRedactor로 마스킹됩니다. 같은 `stepId+diffSignature`가 두 번 연속 실패하면 **2-Turn Escalation**이 발동: 실행은 세 번째 턴을 태우는 대신 `ESCALATION_REQUIRED`로 멈춥니다.

### 노드 클러스터(v0.3.0-dev)

`runner/node-registry.mjs`가 한 대의 머신을 플릿 뷰로 바꾼다: 피어는 `TRUNCADOR_NODES`(JSON 배열 또는 쉼표 구분 URL)나 `~/.config/truncador/nodes.json`에서 오며, 각 노드는 라이브 프로브된다(`GET /health` + llama-server `/props` → GPU 모델, VRAM MiB, 빈/총 슬롯).

- **`GET /nodes` / `POST /nodes`**(등록 · 하트비트 · 제거)는 러너에 있고 다른 모든 엔드포인트처럼 HMAC 서명된다; 변경은 SSE로 브로드캐스트된다(`event: nodes`).
- **🔒 Locked 및 🔄 Dynamic 역할 라우팅**: `selectNodeForRole()`는 결정적이다 — 고정된 전문가가 동적 폴백보다 우선하며, 동률은 빈 슬롯 수, 이어서 id로 결정한다. 팝업의 **Node Cluster** 패널(`extension/popup-nodes.js`, Pro → Bridge)에서 클릭 한 번으로 노드를 두 모드 간 전환할 수 있다.
- **Saboteur 샌드박스**(`runner/sandbox-runner.mjs`): 경계가 있는 테스트 배치는 일회성 rootless Podman 컨테이너(Docker 폴백)에서 실행된다 — 저장소는 읽기 전용 마운트, tmpfs 스테이징, `--network=none --memory=512m --cpus=1`, ≤30초 상한. 런타임이 없으면 → `sandbox_unavailable`; 샌드박스 없는 호스트로 절대 폴백하지 않는다.
- **Observer 시각 프로브**(`runner/observer-probe.mjs`): 스크린샷 1장(≤4 MB)이 ≤180 토큰의 `{pass, summary, issues[]}` 판정으로 변하며, `observer` 역할을 선언한 노드로 라우팅된다.
- **`node scripts/doctor.mjs`** — 원클릭 ✅/⚠️/❌ 스택 점검(러너, llama-server 빈 슬롯, GPU, 샌드박스 준비, 프로바이더 타임아웃), 약 1.5초; **`npm run bump -- <semver>`**는 다섯 개의 버전 파일을 동시에 전진시키고, 감사 게이트가 모든 릴리스에서 같은 동기화를 재확인한다.

### 분산 인디 스튜디오 플릿

중앙 서버 없음, 계정 없음, 클라우드 중개자 없음 — "스튜디오"란 초대 토큰으로 호스트 레지스트리에 참여하는 친구들의 머신들일 뿐이다:

```mermaid
flowchart LR
  subgraph Host["<b>당신 (호스트 레그)</b>"]
    H1["<b>Architect + Sentinel</b><br/><i>/nodes 레지스트리 · 해시 체인 감사</i>"]
  end
  subgraph Peers["<b>피어 레그 (초대 참여)</b>"]
    P1["<b>Workhorse</b> <i>(12GB 로컬 LLM)</i><br/><b>Verifier · Observer · Scout</b> <i>(여분 GPU 머신)</i>"]
  end
  Host <-->|"ZK handshake · HMAC 서명 POST /nodes<br/><i>SSE 이벤트 · Ed25519 TOFU 고정 · 위조 방지 체인</i>"| Peers
```

핫스왑 매뉴얼(세션 중 친구 머신을 교체해도 역할 오버라이드 손실 없음): [RECIPES.md](RECIPES.ko.md) § Hot-Swap Cluster.

### 강화 및 변조 증거(v0.4.0 Pass 2C)

- **HMAC 해시 체인 감사 로그**(`runner/audit-chain.mjs`) — `audit.jsonl`의 모든 줄이 `{ chain: { prev, mac } }`를 운반; 어느 줄이든 편집·삭제·복제·재배열하면 체인이 끊기고 `npm run audit:logs`가 첫 손상 파일 + 줄 번호를 보고한다. 전용 안정 0600 키로 서명(매 실행마다 바뀌는 러너 키 아님); 꼬리 절단은 외부 기록된 헤더 mac 대조로 탐지된다. 전체 시맨틱 + 한계: [SECURITY.md](SECURITY.ko.md).
- **노드 레지스트리 강화** — 피어 프로브 응답 본문은 하드 256 KB 상한으로 스트림 읽기(`readCappedJson`); 피어가 제공한 id/url/label/gpu의 ANSI 이스케이프 페이로드는 정규화 전 제거; Ed25519 **TOFU 키 핀**은 고정된 노드 공개키를 바꾸는 재등록을 거부한다(`POST /nodes`가 `400` 반환).
- **매니페스트 CSP + 감사 게이트 9–10** — 확장 페이지는 `'self'` 기본 CSP를 받는다(`unsafe-inline`/`unsafe-eval` 없음, 루프백 `connect-src`), 필수 호스트 권한은 정확한 사이트여야 하며, 와일드카드는 `optional_host_permissions`에서만 허용된다. 둘 다 모든 릴리스에서 `npm run audit`이 강제한다.
- **적대적 퍼징 스위트**(`tests/fuzz-hardening.test.js`) — 결정적 500회 반복: 프로토타입 오염 이벤트 페이로드, 체인 변조 조작(비트 뒤집기 / 줄 삭제 / 복제 / 재배열 / 쓰레기 삽입), 프로브 본문 오버플로, ANSI 주입, TOFU 키 교환 시퀀스.

### Game Dev 및 커뮤니티 컴퓨팅 풀링(v0.4.0)

- **`node scripts/tune.mjs`**(`npm run tune`) — `nvidia-smi`를 읽어 VRAM을 티어(scout / workhorse / architect)에 매핑하고, 당신의 GPU에 맞는 정확한 `llama-server` 명령을 출력하며, `--bench`로 실행 중인 서버의 실제 디코드 tok/s도 측정한다. 싱글 슬롯 친화적: `total_slots = 1` 기준으로 계획.
- **`node scripts/invite.mjs`**(`npm run invite`) — base64url 초대 토큰(호스트 URL, 노드 id, 새 ZK 키 쌍, 러너 키, 만료)을 발행한다. 친구는 출력된 한 줄 명령만 실행하면 되고, 참여 흐름은 zk-challenge → sign → verify → `POST /nodes` 등록이다. 만료되거나 변조된 토큰은 null로 해석된다.
- **`POST /project/init`**(`runner/project-init.mjs`) — git 없는 프로젝트 디렉터리를 부트스트랩: 엔진 자동 감지(godot/unity/unreal/bevy/web), 엔진별 `.gitignore`, GDD 템플릿, git이 있으면 `truncador-ai` 브랜치. 기존 파일을 절대 덮어쓰지 않는다.
- **Game Dev lint 게이트**(`runner/gamedev-gate.mjs`, `POST /gamedev/check` 경유도 가능) — 정적 검사: 모듈러(스크립트 >350 LOC), 고아 `.meta` 파일, 미해결 `res://` 참조, 핫 루프 GC 지터(`_process`, `Update(`, `tick()`… 안의 `new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate`). 🎮 프리셋이 `[!CONSTRAINTS]`에 주입하는 것과 동일한 규칙.

## 속도 vs. 엄격함 — 다이얼을 고르세요

| 다이얼 | 엄격함(기본값) | 빠른 프로토타이핑 |
|---|---|---|
| 파일 상한 | 파일당 ≤350 LOC, `scripts/audit.mjs`가 강제 | 스파이크를 위해 로컬에서 상한 완화; 병합 전 재감사 |
| QA 경로 | 모든 단계에 Sentinel 게이트: 느리지만 영수증이 깨끗하고 에스컬레이션은 자동 | `[!THINKING: off]` + 마지막에 한 번 수동 `node --test tests/` |
| 핸드오프 | Compact Send ≤180 토큰, Deep Save 스키마, 양쪽 티어 마스킹 | 원시 페이로드 미리보기, 붙여넣고 진행 |

경험 법칙: **엄격함은 세션이 두 개의 컨텍스트 창에 걸치는 순간 값을 합니다.** 그 기준 아래에서는 빠르게 출시하세요; 넘어서면 Sentinel 게이트와 체크포인트 규율에게 기억하게 하세요.

## 검증 및 로드(복사-붙여넣기)

```sh
# Tests + audit + both builds (from repo root)
node --test tests/
node scripts/audit.mjs
node scripts/build-chromium.mjs   # → dist-chromium/ + dist-releases/*.zip + SHA256SUMS.txt
node scripts/build-firefox.mjs    # → dist-firefox/ + .zip/.xpi

# Local orchestration daemon (prints TRUNCADOR_SECRET — keep it local)
node runner/truncador-runner.mjs  # listens on http://127.0.0.1:4815

# v0.4.0: hardware tuner + friend invite minting
npm run tune                      # tier recommendation + llama-server command (--bench to measure)
npm run invite                    # prints a join one-liner for a friend's machine
npm run setup                     # v0.5.0: tuner + doctor combo — one command to a ready stack

# Cross-OS mesh in one line: install Tailscale on every box (Windows/macOS/Linux),
# then `npm run invite` — peers join over the tailnet with an Ed25519 ZK handshake; no port forwarding.

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## 스케일링 비전(v0.2.3 → v0.6.0 출시)

- **v0.2.3-dev** — Away Mode: cwd 고정 stdin 어댑터, Auto-KV Reset, Diff-Hash Loop Breaker, 원자적 WIP 커밋, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, msmtp/webhook 승인.
- **v0.3.0-dev** — 🔒 Locked / 🔄 Dynamic 역할 라우팅과 팝업 Node Cluster 패널이 있는 멀티노드 클러스터 레지스트리; rootless `--network=none` Saboteur 샌드박스; Observer 시각 프로브; `doctor.mjs` + `bump-version.mjs`.
- **v0.3.1** — 팝업 출처 푸터(작성자 + 오픈소스 링크), 콘텐츠 스크립트와 팝업 양쪽의 Alt+Shift+K 일시정지/재개 토글 폴백, 수정된 ▶ Start Runner 클립보드 명령.
- **v0.4.0** — 하드웨어 튜너(`tune.mjs`), ZK 참가 핸드셰이크가 있는 친구 컴퓨팅 초대 토큰(`invite.mjs`), git 없는 프로젝트 이니셜라이저(`POST /project/init`), Game Dev 프리셋 + Scene/Meta/GC lint 게이트(`gamedev-gate.mjs`), Pass 2C 강화: 해시 체인 감사 로그, TOFU 노드 핀, 프로브 상한, 매니페스트 CSP 게이트.
- **v0.4.5** — 크로스 레얼리티 보이스 코디렉터(`[!SAY]` / `[!ASK_VOICE]`), 👑 Grand Ledger 체크포인트 머ージャー, 자기 치유형 Antibody 면역 메모리, UCB1 밴딧 라우터, `[!LEASE]` 팀메이트 리스, Sentinel PASS 타임랩스 원장 — 모든 모듈 구현·테스트 완료.
- **v0.5.0** — Pass 1: 웹 코크핏 PWA(`/deck` 라이브 SSE 스트림 + Time-Lapse), 영구 TOFU 핀, Discord 자동 덕킹. Pass 2: 2-of-2 쿼럼 게이트, 점진적 클라우드 레스큐, 적응형 VRAM 시프트 모드(`[!SHIFT_ROLE]`), 서명된 Skill Cartridge, `npm run setup`. 다음은 스쿼드 — 계층적 4–6 노드 연방, 역할 승격/재조정, 조건부 `[!RACE: n=2]`, 실시간 카운트다운 ETA가 있는 `DRAINING_NODE` ⏸ Finish & Leave — 여전히 청사진.
- **v0.6.0** *(현재)* — 단조적 역량 엔벨로프, 펜스 없는 `[!STAGE_HANDOFF]` + Raw Handoff Vault, 출력 가드 + `[!API_LOCK]`, 대조적 Top-2 증류와 서명된 cartridge 내보내기가 있는 무제한 Architect 아카이브, 크래시 재개 저널, 멀티탭 클라우드 라우팅, Selector Doctor, `/arena` 벤치마커, `/project/scan` + `/doctor/repair`, `invite --stream`. 다음: Shadow Architect 페일오버(서명된 `#shadow=` 초대), $0 P2P 시그널링, 2-of-2 ZK 영수증.

전체 설계: [ARCHITECTURE.md](ARCHITECTURE.ko.md) · 실습 설정:
[RECIPES.md](RECIPES.ko.md)

## 제약(협상 불가)

- 모든 파일 ≤350 LOC — 이 문서들을 포함해 `node scripts/audit.mjs`가 강제합니다. 깔끔한 세로 형식; 골프식 한 줄 금지.
- JS 소스 어디에도 동적 HTML 싱크(`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) 0. DOM은 `createElement` + `textContent`로 생성됩니다.
- 런타임 npm 의존성 0 — 확장과 러너 모두 같습니다.
