> 🌐 [English](../ARCHITECTURE.md) · [README](README.ko.md)

# Truncador — 아키텍처

**v0.6.0** 설계 참조 문서. 아래의 모든 컴포넌트는 이 코드베이스의 두 가지 엄격한 제약
을 따릅니다: **파일당 ≤350 LOC**(`scripts/audit.mjs`가 강제) 그리고 **런타임 npm
의존성 0**(Node 내장 모듈 + 브라우저 Web API만 사용). 로드맵 섹션은 미래 지향적인
청사진이며, v0.6.0(Pass 1–2)은 `tests/`에서 완전히 구현되고 테스트되었습니다.

## 1. 6역할 자율 스택

6개의 역할 계약이 운영 핵심을 이룹니다 — *역할 계약*은 별도의 프로세스가 아니라
디렉티브 묶음과 검증 의무입니다. 역할은 조합됩니다: 하나의 물리 모델이 턴에 걸쳐
여러 모자를 쓸 수 있지만, 같은 턴 안에서는 절대 그렇지 않습니다. VRAM 등급별 최소/권장
모델은 [RECIPES.ko.md](RECIPES.ko.md)에 있습니다.

| # | 역할 | 계약 |
|---|---|---|
| 1 | **Architect** | 디렉터/플래너. 계획하고, 분해하고, `[!STEP_CONFIG]` / `[!ROADMAP]`을 방출합니다. 코드를 직접 편집하지 않으며 큐 순서를 관리합니다. |
| 2 | **Scout** | 리포지토리 매퍼 & AST/로그 눈. 어떤 편집 전에라도 프로젝트 구조, 테스트 러너, 런타임을 파악하며 읽기 전용 사전 준비 프로브(§2)를 실행합니다. |
| 3 | **Workhorse** | 하드웨어 예산 안에서 한 번에 한 단계씩 실행합니다. `+ Added / ~ Changed / ! Gotchas`를 보고하지, 자유롭게 연상하지 않습니다. |
| 4 | **Verifier** | Diff & 2축 `Severity × Intent` 보안 비평가. 단계 명령만 실행하고 아무것도 더 하지 않습니다 — DOM도, 의견도 없습니다. 주입된 `exec` 심(seam)을 통해 `{ code, stdout, stderr }`를 방출하여 테스트가 격리 상태를 유지합니다(`runner/sentinel-gate.mjs`). |
| 5 | **Observer** | 브라우저 DOM 스크럽 & `📸 Snap Tab` 시각 눈. 렌더링된 출력에 대한 텍스트 주장을 신뢰하는 대신 `[!VISUAL_ASSERT]`로 시각 상태를 검증합니다. 러너의 플러gable reload/click "손"과 짝을 이뤄 UI 자체 테스트를 수행합니다(§7). |
| 6 | **Sentinel** | 공식 심판 — 결정론적 코드이며 절대 프롬프트가 아닙니다. PASS 요약 또는 외과적으로 정밀한 FAIL 영수증을 ≤180 토큰으로, TruncadorRedactor를 통과한 마스킹 상태로 정리하여 시크릿이 기계를 벗어나지 못하게 합니다. 권위 있는 `ISO-8601` 시계, X/X DAG 배리어, 격리 토론, 2-Turn Escalation(§7)을 관리합니다. |

보조 페르소나도 같은 계약 스타일로 코어 6역할에 겹쳐집니다:
**Distiller**(의사결정 관련 사실을 잃지 않고 어떤 페이로드든 ≤180 토큰으로 압축 —
Compact Send 뒤의 압축기), **Saboteur**(카오스 테스터: `--network=none` 샌드박스에서
체크포인트를 재생하여 우아한 오프라인 저하를 증명), **Meta-Observer**(모델의
`⟨think⟩` 스트림에 탭; 감지기 FACT_PIN과 THRASHING은 디스패처에 플래그를 달지만
턴 중에는 절대 아닙니다), 그리고 **Scribe**(README/ARCHITECTURE/RECIPES와 로케일
번들을 릴리스된 동작과 일치하게 유지; 패리티는 감사로 강제됩니다).

## 2. 3단계 사전 준비 핸드셰이크(`truncador.qa.json`)

알 수 없는 랙에는 아무것도 실행하지 않습니다. 세션의 첫 QA 단계 전에 Truncador는
3단계 핸드셰이크를 실행합니다:

1. **Scout 자동 프로브** — 프로젝트 + 런타임 읽기 전용 스캔: 패키지 매니저, 테스트
   러너, Node 버전, GPU/VRAM 등급, 브라우저 타깃, 그리고 어떤 QA 서피스가 있는지
   (Extension / Web / Desktop / CLI). 쓰기 없음, 설치 없음.
2. **`truncador.qa.json` 자동 구성** — 프로브 결과가 드라이버 매칭으로 컴파일됩니다:
   각 서피스에는 자기 자신의 드라이버가 할당됩니다(Extension → `content.js` 주입; Web →
   허용 목록 호스트 DOM 스크럽; Desktop → 러너가 생성한 하네스; CLI → `node --test`
   + 감사), 여기에 역할별 토큰 예산과 샌드박스 플래그가 추가됩니다. 이 파일은
   Sentinel 게이트가 모든 디스패치에서 읽는 단일 진실 공급원입니다.
3. **원클릭 범위 지정 동의 카드** — 사용자는 무엇이 프로브되었고 무엇이 실행될지
   범위를 나열된 그대로 정확히 보며, 클릭 한 번으로 무장됩니다. 🛑 킬 스위치
   (`Alt+Shift+K`)는 첫 단계가 실행되기 *전에* 무장되어 있습니다 — 정지는 항상
   키 한 번 거리입니다.

하드웨어나 스택 변경 후 핸드셰이크 재실행은 저렴하고 멱등적입니다; `truncador.qa.json`
diff는 다른 모든 페이로드와 마찬가지로 <10 KB JSON입니다.

## 3. 디스패처: 비선점 틱 + 가중 큐

디스패처는 실행 중인 단계를 절대 중단하지 않습니다. **틱** — 단계 사이의 유한한
스케줄링 기회 — 으로 전진하며, 4요인 가중 점수로 대기 큐를 재정렬합니다:

| 요인 | 의미 | 가중 방향 |
|---|---|---|
| **Unblocks** | 이 단계가 해제하는 대기 단계 수(의존성 팬아웃). | 더 많이 해제 → 더 높은 우선순위. |
| **Retry** | 같은 `stepId+diffSignature`에 대한 연속 실패 횟수. | 재시도 1회 허용; 두 번째 실패는 2-Turn Escalation(`ESCALATION_REQUIRED`)을 발생시키고 단계는 큐를 떠납니다. |
| **HardwareFit** | 노드 예산 대비 예상 토큰(RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / custom). | 통째로 맞는 단계가 청킹이 필요한 단계보다 이깁니다. |
| **Aging** | 마지막 디스패치 이후 경과 시간. | 낮은 점수 단계의 기아를 방지합니다. |

틱 시맨틱: 각 틱에서 디스패처는 (a) 완료된 단계 결과를 비우고, (b) 점수를 다시
계산하고, (c) 노드당 최대 하나의 새 단계를 받아들이고, (d) 킬 스위치를 즉시
반영합니다 — `TRUNCADOR_KILL`은 틱 위상과 무관하게 추적 중인 프로세스 그룹에
SIGKILL을 보냅니다. 비선점은 의도된 설계입니다: 단계 중간 선점이야말로 반쪽만
적용된 diff를 만들어내며, 어차피 Sentinel이 심판할 것이기 때문입니다.

## 4. 와이어 프로토콜(`extension/protocol.js`)

- 설정 가능한 명령 접두사 — `[!`가 정규식; `::`와 `@trunc:`도 허용됩니다.
- 정규 태그: 베어 스위치(`[!ROADMAP]`)와 콜론 형식(`[!CADENCE:]`).
- `[!STEP_CONFIG]`는 3개 축(컨텍스트 깊이, 출력 예산, 도구 접근)을 **독립 축
  잠금**과 함께 파싱합니다 — 잠긴 축은 이후의 모든 핸드오프에서 손대임 없이
  살아남습니다 — 그리고 값의 닫힌 열거 검증도 수행합니다.
- 와이어 태그는 UI 언어와 무관하게 항상 영어입니다; i18n은 사람 대상 라벨에만
  영향을 줍니다(`data-i18n` + 로케일 번들).
- 동적 백틱 펜스 새니타이저가 모델 출력을 저장 또는 전달 전에 정규화하여, 중첩된
  코드 펜스가 체크포인트 스키마를 오염시키지 못하게 합니다.
- `[!THINKING: off|low|med|high|auto]` — 닫힌 열거 검증이 있는 추론 강도 다이얼
  (`formatThinking` / `parseThinkingLevel`); 알 수 없는 수준은 예외를 던집니다.
- 모든 `[!CONSTRAINTS]` 페이로드는 `style=extract_not_golf`로 끝납니다: 감사의
  안티 골프 규칙의 와이어 대응물 — `for (` 헤더 밖에서는 어떤 줄도 최상위 문장
  3개 이상을 밀어넣으면 안 됩니다.

## 5. 마스킹 계층(`extension/redactor.js`)

| 계층 | 규칙 | 적용 시점 |
|---|---|---|
| **local**(기본값) | API 키(`sk-`, `ghp_`, `AIza…`), `Bearer` 토큰, PEM/OpenSSH/PGP 블록, `api_key=` 대입, 홈 경로. | 모든 저장과 모든 내보내기 — 마스킹되지 않은 것은 절대 스토리지에 닿지 않습니다. |
| **cloud** | PII + 네트워크 식별자 추가: 이메일, `.internal` / `.local` / `.lan` / `.corp` / `home.arpa` 호스트. | 기계를 벗어나는 모든 것(핸드오프 사본, 러너 디스패치). |

Sentinel 게이트는 FAIL 영수증에도 같은 마스커를 재사용합니다(`redactString`);
`[REDACTED]` 마커가 텍스트를 길게 만들기 때문에 마스킹 후 두 번째 하드 캡이
따릅니다. 토큰 추정치는 의도적으로 저렴하고 일관됩니다: 러너에서는
`ceil(chars/4)`, 청커/팝업 예산 경로에서는 `ceil(chars/3.6)`입니다.

## 6. 로컬 오케스트레이션 데몬(`runner/truncador-runner.mjs`)

- HTTP + SSE 서버, **127.0.0.1에만** 바인딩, 기본 포트 **4815**
  (`TRUNCADOR_PORT`로 재정의; 테스트는 임시 포트 0 사용).
- 인증: `${ts}.${method}.${path}.${body}`에 대한 HMAC-SHA256 `X-Truncador-Sig`,
  `X-Truncador-Timestamp`, ≤60초 리플레이 창, `timingSafeEqual`.
- 감사: append-only `audit.jsonl`, 5 MB에서 로테이션 → `audit.1.jsonl`, 최근 50개
  이벤트는 HUD용으로 RAM에 보관.
- 동시성: Sentinel 게이트 실행을 감싼 직렬화 FIFO 뮤텍스; `idempotencyKey`를 통한
  멱등 디스패치; 20초 토큰 정체 워치독(AbortController); 분리된 스폰 +
  `TRUNCADOR_KILL` / 종료 시 `process.kill(-pid)` 프로세스 그룹 정리.
- **Sentinel 게이트 파이프라인**(`sentinel-gate.mjs`): Verifier가 단계를 실행 →
  Sentinel이 `[PASS]` 또는 외과적으로 정밀한 FAIL 영수증(실패한 줄만, ≤12줄,
  ≤180 토큰, 마스킹됨)을 방출 → Architect가 `CONTINUE`, `RETRY_ALLOWED`,
  `ESCALATION_REQUIRED` 중 결정. 서킷 브레이커 키는 `${stepId}|${diffSignature}`:
  변하지 않은 diff가 두 번 실패하면 실행이 멈춥니다.

## 7. Sentinel: 결정론적 코어

Sentinel은 순수 Node.js/확장 코드입니다 — VRAM `0`, LLM 토큰 `0`. Sentinel이 직접 가지는
네 가지 보장:

- **권위 있는 `ISO-8601` 시계.** 모든 영수증, 감사 이벤트, 체크포인트 스탬프는
  Sentinel의 시계를 사용합니다; 모델은 스스로 날짜를 매기지 않습니다. 따라서
  모델이 하나를 환각하더라도 `audit.jsonl`의 타임스탬프 정렬은 신뢰할 수 있습니다.
- **X/X DAG 배리어.** 단계들은 의존성 DAG 위에 배치되며, 하류 단계는 X개 전제 조건
  전체가 보고해야만 잠금이 풀립니다. 부분 해제 없음, 경쟁하는 의존성 없음 — 배리어는
  모든 틱에서 다시 확인됩니다.
- **2축 격리 토론.** Verifier나 Meta-Observer가 의심스러운 diff/출력을 플래그하면
  Sentinel은 두 개의 독립적인 축에서 토론을 소집합니다 — **Severity**(실제일 경우의
  폭발 반경) × **Malicious Intent**(적대적 주입 vs. 정직한 실수) — 동안 용의자는
  `--network=none --read-only --cap-drop=ALL` 샌드박스에 격리됩니다. 재큐에 넣으려면
  두 축 모두 클리어해야 하며, 하나라도 과열되면 2-Turn Escalation이 즉시 발동합니다.
- **Soft-Skip UI QA 지연.** 하네스 오류가 *예상치 못한* UI 단계(셀렉터 드리프트,
  예상치 못한 모달, 어서션 중 재렌더링)는 Soft-Skip 게이트가 지연시킵니다: SKIPPED로
  표시 — 턴을 태우지 않고 에스컬레이션도 없음 — 그리고 최종 `[!TEST_WALKTHROUGH]`
  체크리스트에 추가되어 사람이 확인합니다. 결정론적 실패(테스트 종료 코드, 빨간
  콘솔)는 절대 soft-skip되지 않습니다.

**손 + 눈** 루프는 이 보장들 위에 탑니다: Observer(`content.js` DOM 맵 + `📸 Snap Tab`)가
눈을 제공하고; `truncador-runner`가 플러gable reload/click/type 손을 제공하며; Sentinel이
위 게이트를 통해 스냅샷을 심판합니다.

## 8. AI Override HUD(`extension/popup-override-hud.js`)

AI 핸드오프가 저장된 기본값을 덮어쓸 때 표시되는 지속 **상단 도킹 배너 — 모달이
아님**입니다(`[!STATELESS]`, `[!CONSTRAINTS]`, `[!AUTO_DECIDE]`, `[!STEP_CONFIG]`,
`[!NEXT_TURN_CONFIG]`).

- **기준선 스냅샷**: 어떤 덮어쓰기가 적용되기 전에 설정에서 캡처됩니다.
- **잠긴 축 보호**: 기준선에서 잠긴 축은 수신 중인 핸드오프에 의해 절대
  덮어쓰이지 않습니다.
- **자동 복원**: 작업 완료 또는 크래시 후 재오픈 시 저장된 기본값이 돌아옵니다.
- **고아 복구**: `truncador_ai_override_state`에 지속된 상태는 팝업 초기화 때
  정렬되어, 크래시한 세션이 HUD를 방치할 수 없습니다.

## 9. Auto-AI Orchestrator 브리지 & 세션 덱(v0.2.3-dev)

팝업의 🤖 **Auto-AI Orchestrator** 카드(`extension/popup-bridge.js`)는 확장을
경계가 있는 디스패치 콘솔로 바꿉니다. 토글을 ON으로 켜면 최신 Deep Save가
`preAutoDeepSnapshot`으로 스냅샷되고, Override HUD(§8)가 `{ autoDecide: true }`로
무장되며, 라이브 브리지 상태 필이 표시됩니다. OFF로 바꾸거나 **Revert & Stop Now**를
누르면 `reconcileAutoRunCheckpoint()`(`extension/popup-deepsave.js`)가 고정된
실행 전 목표와 실행 후 검증된 상태를 새로운 `ds-*-merge` 체크포인트로 병합합니다;
스냅샷이 사라졌다면 아무것도 쓰지 않고 깔끔하게 롤백합니다.

러너 측에서는 `runner/session-deck.mjs`가 세션을 관리합니다:

- **`POST /session/launch`**는 `{ cwd }`를 고정(존재하며 디렉터리임을 검증)한
  채 `opencode`를 스폰하고, 결정론적인 `sess-NNN` id + PID, 분리된 프로세스
  그룹, 공유 cwd 충돌 시 경고를 제공합니다.
- **`POST /session/cmd`**는 `/new`, `/compact`, `/undo`, `/status`를 씁니다 —
  엄격하게 대상 세션의 stdin으로만, 다른 것에는 어떤 것도 쓰지 않습니다. 알 수 없는
  세션, 중복 id, 지원되지 않는 명령은 400으로 거부됩니다.
- 팝업은 모든 호출(`GET /health` 포함)을 §6과 동일한 HMAC-SHA256 방식으로
  `extension/runner-client.js`를 통해 서명합니다(브라우저에서 Web Crypto 사용).

슬래시 명령 바는 활성 `sessionId`에 바인딩됩니다; 브리지 상태는 5초마다 폴링됩니다.
테스트: `tests/bridge-session.test.js`.

## 10. 노드 클러스터 & 역할 라우팅(v0.3.0-dev)

`runner/node-registry.mjs`의 라이브 코어: 한 대의 랙이 하나의 거대한 GPU인 척하지
않으면서 플릿 뷰가 됩니다.

- **피어 디스커버리**: `TRUNCADOR_NODES` 환경 변수(JSON 배열 또는 쉼표 구분 URL)를
  `~/.config/truncador/nodes.json`과 병합; `probeNode()`가 각 피어의 `GET /health`와
  llama-server `/props`에 접근 → 상태(`online`/`offline`), GPU 모델, VRAM MiB,
  `slotsTotal`/`slotsIdle`.
- **엔드포인트**: 러너의 `GET /nodes`와 `POST /nodes`(등록 · 하트비트 · 제거) —
  §6과 동일한 HMAC 방식; 모든 변경은 SSE로 브로드캐스트됩니다(`event: nodes`).
- **결정론적 역할 라우터** `selectNodeForRole(role)`: 해당 역할을 제공하고 빈 슬롯이
  있는 온라인 노드; `roleMode: "locked"` 전문가가 `"dynamic"` 폴백보다 이기며, 동률은
  `slotsIdle`이 많은 쪽, 이어서 id로 결정 — 같은 플릿은 항상 같은ভাবে 라우팅됩니다.
  `{ acquire: true }`는 슬롯을 예약합니다(`max_subagents = total_slots`, 싱글 슬롯
  llama-server 인식).
- **팝업 컨트롤**: `extension/popup-nodes.js`(Pro → Bridge)가 라이브 상태 배지,
  👑/🛰️ 티어 배지, 온도 필을 렌더링하고, 노드를 클릭 한 번으로 🔒 Locked와 🔄 Dynamic
  사이에서 전환합니다 — 엄격하게 `createElement` + `textContent`로만 구축.
- **호스트/사이드카 티어 & 온도 페일오버(Pass 4)**: 노드는 `tier: "host"|"sidecar"`를
  가집니다(러너 자체 레코드가 호스트; 명시적 티어가 우선, 잘못된 티어는 예외); 각 피어의
  `/health`에서 프로브한 `gpuTempC`(로컬 머신은 캐시된 논블로킹 nvidia-smi 리더를 경유)도
  가집니다. `selectNodeForRole()`는 시원한 노드를 선호하며, 모든 후보가 82 °C를
  초과해도 여전히 최고로 뜨거운 노드를 `fallbackReason: "thermal_throttle"` 태그와 함께
  반환합니다 — 가용성 우선, 침묵하는 기아는 절대 없음. 피어 등록은 Ed25519 ZK
  핸드셰이크로 게이트됩니다(`runner/zk-peer-auth.mjs`, 네이티브 node:crypto):
  `POST /nodes/zk-challenge` → 클라이언트가 개인 키로 챌린지 메시지 서명 →
  `POST /nodes/zk-verify`가 서명을 확인하고 5분 토큰을 발급; 논스는 일회용(리플레이
  가드), 챌린지는 60초 후 만료됩니다.

### Saboteur 샌드박스 & Observer 프로브

- **`runner/sandbox-runner.mjs`**: 경계가 있는 테스트 배치는 일회성 rootless Podman
  컨테이너(Docker 폴백)에서 실행됩니다 — 읽기 전용 리포지토리 마운트, tmpfs 스크래치,
  `--network=none --memory=512m --cpus=1`, ≤30초 워컬럭 캡. 런타임이 없으면 →
  `sandbox_unavailable`; 샌드박스 없는 호스트 폴백은 절대 없습니다.
- **`runner/observer-probe.mjs`**: 스크린샷 1장(≤4 MB)이 ≤180 토큰의
  `{pass, summary, issues[]}` 판정이 되고, `selectNodeForRole()`를 통해 `observer`
  역할을 광고하는 노드로 라우팅됩니다.
- **도구**: `scripts/doctor.mjs`가 ✅/⚠️/❌ 스택 체크리스트(러너, llama-server 슬롯
  여유, GPU, 샌드박스 준비)를 약 1.5초에 출력; `scripts/bump-version.mjs`는 버전이
  붙은 다섯 개 파일을 동시에 전진시키고, 감사가 모든 실행에서 같은 동기화를
  재확인합니다.

## 11. 하드웨어 스케일링(v0.3.0) — 이기종 멀티 GPU 랙

설계 목표: 이기종 GPU(예: x1/x4 마이닝 라이저 레인 위의 RTX 4070 Ti + RTX 3060 +
GTX 1080 8GB)가 하나의 거대한 GPU인 척하지 *않으면서* 하나의 스쿼드에 참여합니다.

- **`CUDA_VISIBLE_DEVICES`를 통한 포트/역할 고정**: 각 역할은 물리적 디바이스 인덱스에
  고정됩니다; Workhorse는 단계 중간에 마이그레이션하지 않습니다.
- **<10 KB JSON diff**가 유일한 노드 간 페이로드입니다. PCIe를 넘는 텐서 분할 없음 —
  라이저 레인을 통한 파이프라인 병렬화 0, 왜냐하면 4,096 토큰 체크포인트 diff를
  보내는 편이 KV-cache 샤드보다 저렴하기 때문입니다.
- 예산은 역할별로 유지됩니다: 각 노드는 자신의 `[!CONSTRAINTS]` 토큰 상한과 청커
  동작을 유지하고; 디스패처의 HardwareFit 요인이 단계를 통째로 맞는 노드로
  라우팅합니다.

## 12. 스쿼드 & 연방(v0.4.0)

- **계층적 4–6 노드 스쿼드**: 스쿼드당 Architect 하나, Workhorse/Distiller 역할은
  복제, Sentinel은 공유. 실패 시 역할 승격과 노드 합류/이탈에 따른 재조정.
- **조건부 `[!RACE: n=2]`**: 모호한 단계는 같은 단계를 두 노드에 디스패치; Sentinel이
  심판하고 이기는 diff만 큐에 들어갑니다 — 레이스는 조건부이며 기본이 아니므로
  비용이 유한하게 유지됩니다.
- **`DRAINING_NODE` ⏳ Finish & Leave**: 떠나라는 요청을 받은 노드는 진행 중인 단계를
  완료한 뒤 라이브 카운트다운 ETA를 게시하고, 디스패처는 그 주위로 큐를 재점수화합니다.
  선점 없음, 고아 단계 없음.

## 13. Shadow Architect(v0.4.0–v0.5.0) — 크래시 페일오버

대기 노드는 컨텍스트를 잃지 않고 Architect 세션을 인수할 수 있습니다: 서명된
`#shadow=` 초대 토큰(토큰 없으면 섀도도 없음); 30초 하트비트 리스(재서명하지 않으면
상태 회수); 증분 암호화 델타 동기화(<10 KB JSON diff만, 종단 간 — 섀도는 원시 시크릿을
절대 보지 않음); 기본 노드가 리스 기간을 넘겨 조용해지면 **STANDBY_ARMED** 자동 재개;
그리고 원래 Architect가 돌아오면 **PRIMARY_ONLINE_RECLAIM** 우선순위 반환(섀도는 모든
`DRAINING_NODE`처럼 드레인됩니다).

## 14. 시그널링 & 영수증(v0.5.0)

- **$0 시그널링**: P2P 우선, Tailscale 폴백, Cloudflare Worker는 최후의 수단 —
  조정에는 절대 유료 인프라가 필요하지 않습니다.
- **2-of-2 ZK 영수증**: 발신 노드와 수신 노드 모두 디스패치된 모든 단계에 대해
  검증 가능한 영수증을 생성; 스쿼드는 어떤 단일 노드의 말도 신뢰하지 않고도 단계를
  실행했음을 증명할 수 있습니다.

## 15. 보안, 중재 & 통합 PWA(`/deck` + `/arena`)

하나의 PWA, 두 개의 서피스: **/deck**(Fleet Command Deck — 스쿼드 운영)과
**/arena**(역할별 리더보드 및 매치 뷰).

### 룸 정책 매니페스트

모든 룸은 규칙을 미리 선언합니다: `minContextTokens`(기준 미만 참여자는 자동으로
관전자로 강등), `localOnly`(그 룸에서의 클라우드 티어 외부 통신 없음), 그리고 노드
예산이 세션 중간에 떨어질 때의 자동 강등 동작.

### 중재 사다리

- **Rookie Probation**: 신규 멤버는 읽기 전용/제한된 디스패치 기간에 운영됩니다.
- **Freeze Dispatch**: 관리자는 룸의 큐를 즉시 동결할 수 있습니다(아무도 추방하지
  않는 인시던트 대응).
- **Spectator** 모드, **Manual Kick**, 그리고 임계값 기반 **Auto-Kick**(예: Meta-Observer의
  반복적인 THRASHING 플래그).
- **Ed25519 + 지문 차단**: 계정이 아니라 기기 지문에 연결됩니다 — 같은 하드웨어에서의
  새 계정은 차단을 씻어내지 못합니다.

### 옵트인 INPUT_LEASE 원격 제어

룸 호스트는 입력 서피스의 임시 제어를 부여할 수 있습니다:

- **PID 포커스 락** — 리스는 프로세스 ID에 바인딩됩니다; 포커스 손실로 종료됩니다.
- **고스트 커서** — 원격 입력은 구별되는 커서로 렌더링되며 로컬 사용자를 절대
  사칭하지 않습니다.
- **HUMAN_PRIORITY_PAUSE** — 로컬 키보드/마우스 입력이 있으면 원격 리스가 즉시
  일시정지됩니다; 일괄 처리된 `[!REQUEST_ACCESS]` 프롬프트 + 7일 TTL의 **Grants Manager**
  때문에 영구적 원격 접근은 절대 없습니다.

### /arena 리더보드

역할별 리더보드(Architect / Scout / Workhorse / Verifier / Observer)로, 역할당
**Apex 배지 상한 250 / 500 / 2,500**승과 **MVP & Clutch Save 티커**가 있습니다.
Sentinel은 설계상 MVP 점수에서 제외됩니다: 심판은 경쟁하지 않습니다.

## 16. v0.4.5 → v0.6.0 코어 — 디렉터, 원장, 리스, 코크핏, 쿼럼, cartridge, 대조적 메모리

아래 모든 모듈은 구현되고 테스트되었습니다(`tests/v045-*`, `tests/v050-*`):

- **Voice Co-Director**(`extension/voice-director.js`) — AI 응답에서 `[!SAY:]` /
  `[!ASK_VOICE:]`를 파싱; 발화하기 전에 모든 발화를 마스킹; 러너는 서명된
  `/audio/speak` + `/voice/note` 심을 노출합니다.
- **Grand Ledger**(`extension/grand-ledger.js`) — 공유 체크포인트를 프로젝트 →
  고정 우선 트리로 병합하고, 프로젝트별 중복 제거 롤업을 제공합니다.
- **Antibody Store**(`extension/antibody-store.js`) — Sentinel 실패 서명이 재시작 후에도
  살아남습니다; ≥2회 실패는 치유를 제안하고, ≥4회는 단계를 격리합니다.
- **Bandit Router**(`extension/bandit-router.js`) — 유한한 텔레메트리 로그 위의 UCB1
  모델 선택.
- **Lease Manager**(`runner/lease-manager.mjs`) — 파일 범위 멀티플레이어 리스; 충돌은
  `409 LEASE_CONFLICT`로 응답; 기본 TTL 15분.
- **Time-Lapse Ledger**(`extension/timelapse-ledger.js`) — Sentinel PASS 판정의 유한한
  시각적 재생.
- **v0.5.0 Pass 1 신규**: 영구 TOFU 핀(`tofu-pins.mjs` → `known-peers.json`, 0600, CLI `--unpin`만), Discord 자동 덕킹(`audio-bridge.mjs`), 루프백 게이트가 있는 read-only PWA 웹 코크핏(`/deck`).
- **v0.5.0 Pass 2 신규**: 쿼럼 게이트(`quorum-gate.mjs`, 파괴적 경로는 자동 승인 절대 없음), 적응 시프트 모드(`shift-scheduler.mjs`, `[!SHIFT_ROLE]`, 원장 0600 + 서킷 브레이커), 서명된 Skill Cartridge(`cartridge-loader.mjs` + `fence.js`), 디렉터리, `v050-routes.mjs`, `npm run setup`.
- **v0.6.0 추가**(`tests/v060-*`, 모두 green): 단조적 역량 엔벨로프; 펜스 없는 `[!STAGE_HANDOFF]` + `/deck` Raw Handoff Vault; Smart-Quote·Completeness 출력 가드; `[!API_LOCK]` 계약 가드; 대조적 top-2 `{antiPattern, fixPattern}` 잠재 패턴 증류와 Ed25519 서명 cartridge 내보내기(`POST /architect/cartridge/export`)가 있는 무제한 Architect 아카이브(`architect-memory.mjs`); 크래시 재개 스텝 저널(`step-journal.mjs`); 멀티탭 클라우드 슬롯 라우팅 + DOM 롤오버(`tab-orchestrator.js`, `v060-routes.mjs`, `v060-pass2-routes.mjs`); Selector Doctor; `/arena` 벤치마커; `POST /project/scan`; `POST /doctor/repair`; `npm run invite --stream`.

## 17. 파일 맵(v0.6.0)

```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director, grand-ledger, antibody-store, bandit-router, timelapse-ledger, popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generated 16/32/48/128 PNGs), triad.svg, logo-t.svg (README banner)
runner/               truncador-runner.mjs + sentinel-gate.mjs + session-deck.mjs + node-registry.mjs + tofu-pins.mjs + zk-peer-auth.mjs + sandbox-runner.mjs + lease-manager.mjs + deck-routes.mjs + observer-probe.mjs + quorum-gate.mjs + shift-scheduler.mjs + cartridge-loader.mjs + directory-client.mjs + v050-routes.mjs + architect-memory.mjs + step-journal.mjs + v060-routes.mjs + v060-pass2-routes.mjs (127.0.0.1:4815)
scripts/              audit.mjs, doctor.mjs, setup.mjs, tune.mjs, invite.mjs, bump-version.mjs, build-chromium/firefox.mjs · tests/ 31 test files (node --test tests/)
README.md             user guide + cheat-sheet · ARCHITECTURE.md this file · RECIPES.md hands-on rig recipes
```
