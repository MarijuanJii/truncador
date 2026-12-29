> 🌐 [English](../RECIPES.md) · [README](README.ko.md)

# Truncador — 레시피

혼자 쓰는 책상 설정부터 친구 그룹 컴퓨팅 스쿼드까지의 실습 구성 — 라이브인 부분은
그렇게 표시하고, 로드맵 꼬리 부분은 [ARCHITECTURE.ko.md](ARCHITECTURE.ko.md)를 가리킵니다.

---

## 하드웨어 → 모델 조합(복사-붙여넣기)

검증된 세 가지 VRAM 등급을 스택 역할에 매핑했습니다. 모든 서버는 `127.0.0.1`에
바인딩되며, Sentinel 게이트가 각 역할의 프리셋 예산에서 프롬프트를 제한합니다.

| VRAM | 랙 | 스택 역할 | 모델 | 예산 |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` 또는 `Qwen3-4B`(Q4) | ≤1,800 tok 프리셋 |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`; 권장 `Qwen4-35B-A3B` `UD-Q4_K_XL` | ≤4,096 tok 프리셋 |
| 24 GB | 2× RTX 3060 | 로컬 Architect + 병렬 Workhorse | `Qwen4-35B-A3B` `UD-Q4_K_XL`을 두 카드에 분할; Workhorse는 `Qwen2.5-Coder-14B` ×2 | 8,192 ctx / ≤4,096 tok |

```sh
# --- 8 GB Turing GTX 1080 → Verifier / Scout ----------------------------
llama-server -m Qwen2.5-Coder-3B-Instruct-Q4_K_M.gguf \
  -c 2048 --host 127.0.0.1 --port 4811   # gate caps prompts at 1,800 tok

# --- 12 GB RTX 4070 Ti / 3060 → Workhorse --------------------------------
llama-server -m Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf \
  -c 4096 --host 127.0.0.1 --port 4812
# Rec upgrade: Qwen4-35B-A3B UD-Q4_K_XL (~21 GB) — MoE with 3B active params,
# so offload experts to RAM (--n-cpu-moe) and decode stays fast on 12 GB.

# --- 24 GB 2× RTX 3060 → Local Architect + parallel Workhorses ----------
# Mode A — Local Architect: Qwen4-35B-A3B UD-Q4_K_XL layer-split across cards
llama-server -m Qwen4-35B-A3B-UD-Q4_K_XL.gguf \
  --tensor-split 1,1 -c 8192 --host 127.0.0.1 --port 4820
# Mode B — parallel Workhorses: one Qwen2.5-Coder-14B per card (~9 GB each),
# serving split queues or conditional [!RACE: n=2] dispatch:
CUDA_VISIBLE_DEVICES=0 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4821
CUDA_VISIBLE_DEVICES=1 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4822
```

### 호스트 / 사이드카 티어 & 온도 페일오버(v0.3.0 Pass 4)

세 개의 스케일링 티어, 하나의 플릿 뷰 — 👑 **Host**는 러너를 실행하는 머신
(127.0.0.1:4815)이고; 🛰️ **Sidecar**는 LAN/Tailscale 메시의 피어 머신으로 Ed25519
ZK 핸드셰이크로 등록됩니다(네이티브 node:crypto; `POST /nodes/zk-challenge` → 서명
→ `POST /nodes/zk-verify` → 5분 토큰).

| 티어 | 랙 | 실행되는 것 |
|---|---|---|
| 👑 Host | Ryzen 7 5800X3D + RTX 4070 Ti 12GB 데스크톱 | 러너 데몬 + llama-server(Architect / Workhorse) |
| 🛰️ Sidecar | GTX 1080 8GB LAN/Tailscale 머신 | `TRUNCADOR_NODES` 피어; Verifier / Scout 역할 |
| 🛰️ Fleet | 사이드카 2대 이상 | `selectNodeForRole()`가 팬아웃; 싱글 슬롯 머신은 순차 유지 |

- **온도 워치독**: `gpuTempC`가 82 °C를 넘는 노드는 자동으로 라우팅에서 제외됩니다(`fallbackReason: "thermal_throttle"`); doctor/팝업이 뜨거운 노드에 ⚠️를 붙입니다.

---

### v0.5.0 → v0.6.0 — 커맨드에서 준비된 스택으로

`npm run setup`은 튜너와 스택 검진을 한 번에 실행합니다(GPU 티어, llama-server 플랜, `/deck` URL); 이어서 `http://127.0.0.1:4815/deck`을 열어 웹 코크핏으로 — Sentinel/Antibody 라이브 SSE 스트림, 리스 보드, 드래그 지원 Time-Lapse 바, Topology/Briefing 뷰. 적응 시프트 모드(`[!SHIFT_ROLE]`)는 VRAM 압력 하에서 Workhorse ↔ Architect를 핫스왑하고(세션 원장 0600, 2,400 토큰 상한, 서킷 브레이커), 파괴적 스텝은 2-of-2 쿼럼이 필요하며, 실패는 로컬 → 클라우드(마스킹) → 인간으로 에스컬레이션됩니다 — 조용한 재시도 없음.

- **v0.6.0**: 크래시 재개 스텝 저널, `/arena` 벤치마커, 대조적 Top-2 교훈 증류 + 서명된 cartridge 내보내기(`POST /architect/cartridge/export`).

---

## 레시피 1 — 솔로: RTX 4070 Ti 12GB + 최전선 클라우드 Architect

**오늘 기준 라이브.** 참조 설정: RTX 4070 Ti 위의 로컬 Workhorse, Architect 역할의 최전선 클라우드 모델, 그리고 둘을 붙이는 Truncador.

### 하드웨어 & 역할

| 역할 | 모델 | 위치 | 예산 |
|---|---|---|---|
| Architect | 최전선 클라우드(계획) | 클라우드 | 해당 없음 — 계획만 |
| Workhorse | 로컬 12GB 모델 | RTX 4070 Ti | 4,096 토큰 프리셋 |

### 정확한 테스트 & 빌드 워크플로

```sh
# 1. Clone and verify the repo is green before touching anything
cd truncador
node --test tests/          # full suite: redactor, protocol, chunker, i18n, runner, nodes, sandbox…
node scripts/audit.mjs      # LOC ceiling, no dynamic HTML sinks, locale parity, icon wiring

# 2. Build both browser targets
node scripts/build-chromium.mjs   # → dist-chromium/ + dist-releases/truncador-*.zip + SHA256SUMS.txt
node scripts/build-firefox.mjs    # → dist-firefox/ + .zip/.xpi

# 3. Start the local daemon (keep TRUNCADOR_SECRET on this machine only)
node runner/truncador-runner.mjs
# → listening on http://127.0.0.1:4815, prints TRUNCADOR_SECRET=...

# 4. Load unpacked
#    Brave/Chrome: brave://extensions → Developer mode → Load unpacked → dist-chromium/
#    Firefox:      about:debugging#/runtime/this-firefox → Load Temporary Add-on → dist-firefox/manifest.json
```

### 세션 루프

1. 팝업을 엽니다(`Alt+T`). Pro → Presets → **Hardware Auto-Configure** →
   `RTX 4070 Ti — 4,096 tokens`. 이 작업이 `[!CONSTRAINTS]`를 작성하고 청커 예산을
   무장합니다.
2. 클라우드 Architect의 계획을 Workhorse 탭에 붙여넣습니다. 4,096 토큰을 초과하면
   **Chunk & Send**가 `[CHUNK i/N]`으로 분할합니다(auto 모드는 1.5초 지연; 🛑 또는
   `Alt+Shift+K`로 스트림 중간에 취소 가능).
3. 모든 QA 단계는 러너의 Sentinel 게이트를 통과합니다: PASS는 조용하고, FAIL은
   ≤180 토큰 마스킹 영수증을 만듭니다. 같은 `stepId+diffSignature`에서 두 번 연속
   실패 → `ESCALATION_REQUIRED`(3-Strike 규칙).
4. 세션을 닫기 전에: **Deep Save**(≤1,200 토큰 구조화 스키마) 또는 **Compact Send**
   (≤180 토큰). 다음 날, 핸드오프를 새 컨텍스트에 붙여넣습니다 — `[!STATELESS]`가
   모델이 기억을 신뢰하는 대신 다시 읽게 만듭니다.
5. AI 핸드오프가 저장된 기본값을 덮어쓰면 상단 도킹 **AI Override HUD**가 나타나며,
   잠긴 축은 보호되고 모든 것은 자동 복원됩니다.

---

## 레시피 2 — 이기종 멀티 GPU 랙(마이닝 라이저 친화적)

**라이브 코어 + 청사진 꼬리.** 노드 레지스트리, 🔒 Locked / 🔄 Dynamic
역할 라우팅, `--network=none` Saboteur 샌드박스는 라이브입니다(ARCHITECTURE.md §10);
`CUDA_VISIBLE_DEVICES`를 통한 포트/역할 고정(§11)은 남은 청사진 — 연방 글루는 아직
출시되지 않았습니다.

**랙:** RTX 4070 Ti 12GB(x16) + RTX 3060 12GB(x4 라이저) + GTX 1080 8GB(x1 라이저).
서로 다른 VRAM 등급 세 가지, PCIe 레인 폭 세 가지 — 핵심은 Truncador가 이것들을
*하나의 GPU가 아니라 세 개의 노드*로 다룬다는 것입니다.

### 라이브 노드 클러스터

피어는 `TRUNCADOR_NODES`(JSON 배열 또는 쉼표 구분 URL)나
`~/.config/truncador/nodes.json`에서 오고, 와이어 위에서 프로브되며(`GET /health` +
llama-server `/props`), 러너가 `GET /nodes`로 서빙합니다:

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

이어서 `selectNodeForRole()`가 결정론적으로 라우팅합니다: 해당 역할을 제공하고 빈
슬롯이 있는 온라인 노드, 동적 폴백보다 고정 전문가 우선, 동률은 빈 슬롯 수 이어서
id로 결정. 팝업의 **Node Cluster** 패널(Pro → Bridge)에서 어떤 노드든 🔒 Locked와
🔄 Dynamic 사이를 전환하고, HMAC 서명된 `POST /nodes`로 피어를 등록/제거하며,
`node scripts/doctor.mjs`로 스택을 점검합니다.

### `CUDA_VISIBLE_DEVICES`를 통한 역할 고정

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

이기종 하드웨어를 작동시키는 규칙들:

- **PCIe를 넘는 텐서 분할 없음.** 유일한 노드 간 페이로드는 <10 KB JSON diff
  (체크포인트, 영수증, 단계 결과)입니다. 라이저 레인의 지연이 모델 가중리에 절대
  닿지 않습니다.
- **예산은 역할별로 유지.** Turing 노드는 1,800 토큰 프리셋을 유지하고 공격적으로
  청킹합니다; 디스패처의 HardwareFit 요인이 큰 단계를 그냥 4070 Ti로 라우팅할 뿐입니다.
- **가장 약한 카드에서의 Verifier도 충분합니다** — QA 단계는 생성이 아니라 명령 실행입니다.
  Saboteur(`--network=none` 카오스 재생)는 1080에 두세요: 오프라인 저하를 증명하는
  것 외에는 아무것도 필요하지 않습니다.
- **파이프라인 병렬화 없음.** 4,096 토큰 체크포인트 diff는 킬로바이트 비용; x1 레인을
  넘는 KV-cache 샤드는 영원적으로 토큰당 밀리초 비용을 냅니다.

---

## 레시피 3 — 야간 Away Mode & Saboteur → Audit → Modularize

**라이브(v0.2.3+).** 여러분이 떠나도 스쿼드가 경계 안에서 계속 일하고, 결정이 필요할 때만 전화합니다.

### Away Mode 메커니즘

- **cwd 고정 stdin 어댑터**: 스폰된 모든 세션은 작업
  디렉터리에 고정되고(`POST /session/launch`) stdin 슬래시 명령으로 구동됩니다 —
  어떤 단계도 다른 프로젝트 트리로는 헤매지 않습니다.
- **Auto-KV Reset**: 노드의 컨텍스트가 예산을 넘으면 조용히 저하되는 대신 마지막
  Deep Save에서 하드 리셋합니다.
- **Diff-Hash Loop Breaker**: 제안된 각 diff를 해시; 한 단계 안에서 같은 해시가
  반복되면 자동 실패(이는 라이브 2-Turn Escalation 브레이커의 `diffSignature`
  절반 — Away Mode는 이를 무인으로 만들 뿐).
- **원자적 WIP 커밋**: 승인된 모든 단계는 각자의 커밋으로 반영되므로, 야간 크래시의
  손실은 많아야 한 단계입니다.
- **⏸ Pause & Shelve → ▶ Resume**: 큐 전체를 디스크에 치워두었다가 아침에 마지막
  체크포인트부터 재개합니다.
- **VRAM Yield + Anti-Cheat Safe-Mode**: VRAM을 양보하기 전에 노드는 자기 상태를
  체크포인트하고 해시로 검증합니다; `yieldOnApps`(게임 런처, 렌더 잡)는 합성 입력 +
  캡처를 자동 일시정지 — 안티 치트는 한가한 브라우저만 봅니다.

### 부재 중 승인 흐름

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

승인 전에는 아무것도 실행되지 않습니다; 큐는 추측하는 대신 동결됩니다(Freeze Dispatch).

### Saboteur → Audit → Modularize 루프

1. **Saboteur**가 어젯밤 체크포인트를 `--network=none` 샌드박스에서 재생하며 모든
   크래시, 행, 조용한 저하를 기록합니다.
2. **Audit**: 영수증을 트리아지 — 각 영수증은 이미 ≤180 토큰이고 마스킹되어 있으므로
   감사는 발굴이 아니라 읽기 작업입니다.
3. **Modularize**: 사보타주에서 두 번 실패한 모듈은 각 조각이 ≤350 LOC 상수에
   맞고 *그리고* 사보타주 재생 하나를 깨끗하게 통과할 때까지 분할합니다. 작은 파일이
   해법이고, 상한이 이를 강제합니다.

### 적대적 실험을 위한 일회성 샌드박스

- **Saboteur 재생**은 `--network=none` 컨테이너 *그리고* 일회성 `git worktree`
  (`git worktree add --detach /tmp/sab-replay HEAD`)에서 실행됩니다: 재생은 자신의
  체크아웃을 갖고, `git worktree remove --force`가 그것을 파괴합니다 — 사보타주된
  트리가 작업 사본에 절대 닿지 않습니다.
- **`[!LANG_ADVISOR]` PoC 벤치마크**: 언어/라이브러리 결정은 격리된
  `/tmp/truncador-poc-*` 디렉터리에서의 일회성 개념 증명으로 결론을 냅니다; 큐로
  되돌아가는 것은 숫자뿐이고 리포지토리에는 절대 쓰지 않습니다.

---

## 레시피 4 — 친구 그룹 컴퓨팅 스쿼드 & 스팟 임대 풀링

**라이브 초대 흐름 + v0.6.0 게이트.** 친구 네 명, 랙 네 대(가끔 임대한 스팟 GPU 추가), 공정한 계정이 있는 하나의 스쿼드.

### 오늘 기준 라이브: 초대 발행, 친구는 명령 한 번으로 참여

```sh
# Host: mints a base64url token (host URL, node id, fresh ZK keypair, runner secret,
# expiry) + prints the join line; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### 스쿼드 편성

- 계층적 4–6 노드 스쿼드(ARCHITECTURE.md §12): Architect 하나(최전선 구독 보유자),
  Workhorse/Distiller는 랙 전반에 복제, Sentinel 공유. 노드 실패 시 역할 승격:
  깨끗한 Distiller가 그 세션 동안 Workhorse로 승격됩니다.
- 시그널링은 $0: P2P 우선, Tailscale 폴백, Worker 최후 수단.

### 스팟 임대 GPU 풀링 — 빌린 하드웨어를 안전하게

임대한 스팟 GPU는 기본적으로 신뢰할 수 없습니다. 두 가지 메커니즘이 이를 격리합니다:

- **Blind Receipt**: 임대한 노드가 단계를 실행하고 반환하는 것은 마스킹된 영수증
  (≤180 토큰, 클라우드 티어)과 diff 해시뿐 — 마스킹이 와이어를 넘는 것 전에 키, PII,
  네트워크 식별자를 모두 제거합니다.
- **`idleShutdownMinutes`**: 풀에 참여한 모든 노드는 N분간의 큐 침묵 후 자동으로
  해제되어, 잊어버린 스팟 인스턴스는 밤이 아니라 분 단위로 청구됩니다. 해제는
  `DRAINING_NODE` ⏳ Finish & Leave입니다: 진행 중 단계 완료, 카운트다운 ETA 게시,
  큐가 그 주위로 재점수화.

### Shadow Architect 크래시 페일오버(v0.5.0)

세션 중간에 Architect의 머신이 죽습니다. 대기 노드가 재입력 없이 인계받습니다(ARCHITECTURE.md §13):

1. 대기가 서명된 `#shadow=` 초대를 보유하고, 30초 하트비트 리스로 <10 KB 암호화
   JSON 델타를 동기화합니다.
2. 기본 노드가 리스를 넘겨 조용해지면 → 대기가 마지막 동기화된 체크포인트에서
   스스로 승격됩니다(**STANDBY_ARMED** 자동 재개).
3. 기본 노드가 돌아오면 **PRIMARY_ONLINE_RECLAIM**이 우선순위로 제어를 반환합니다;
   이전 기본 노드는 떠나는 노드처럼 드레인됩니다.
4. v0.5.0에서는 양쪽이 디스패치된 단계마다 **2-of-2 ZK 영수증**을 생성하므로,
   스쿼드는 어떤 단일 멤버의 말도 신뢰하지 않고도 무엇이 — 그리고 어떤 하드웨어에서
   — 실행되었는지 증명할 수 있습니다.

### 핫스왑 클러스터 플레이북(v0.4.0 Pass 2C)

세션 중간에 피어 랙을 교체합니다 — 하드웨어 고장, 스팟 회수, 업그레이드 — 역할
오버라이드를 잃지 않고:

1. **떠나는 노드를 드레인.** HMAC 서명된 `POST /nodes`에
   `{"action":"remove","id":"rig-3060"}`(서명 헬퍼: `scripts/invite.mjs`).
   `selectNodeForRole()`가 즉시 재점수화 — 동적 폴백이 역할을 커버; 진행 중 단계는
   완료되거나 우회됩니다.
2. **대체기를 세웁니다.** 러너를 시작한 뒤 발행된 초대로 참여:
   `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815`
   (zk 핸드셰이크 → 등록). SSE `event: nodes`가 모든 옵저버에서 확인을 보냅니다.
3. **정체성 교체 = TOFU 거부.** 알려진 id에 다른 Ed25519 키를 재사용하면
   `POST /nodes`가 실패 → `400 … Ed25519 key mismatch (TOFU pin)`. 새 지문을
   아웃오브밴드로 확인한 다음 레지스트리 API로 `unpin(id)`을 호출하거나 러너를
   재시작해 새 핀을 갱신합니다 —설계상 HTTP unpin 라우는 없습니다.
4. **검증 & 증명.** `node scripts/doctor.mjs` + 서명된 `GET /nodes?probe=0`
   (역할/슬롯, 재프로브 없음); `npm run audit:logs`가 모든 register/remove/reject의
   체이닝된 추적자를 검증합니다 — 헤드 mac을 머신 밖 기록(SECURITY.md).

---

## 레시피 5 — AI 게임 개발 + 로컬 오디오/SFX 워커 & Coop `$5` 서버

**라이브 도구(v0.4.0) + 청사진 v0.3.0.** 스쿼드와 함께 작은 coop 게임을 출시합니다:
코드는 모듈러하게 유지되고, 모든 에셋이 결정론적 게이트를 통과하며, 임대한
하드웨어는 권위 있는 매치를 호스트하는 월 $5 VPS 하나뿐입니다.

### 오늘 기준 라이브: 튼, 부트스트랩, Game Dev lint 게이트

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

🎮 **Game Dev** 팝업 프리셋(Pro → Hardware Auto-Configure)이 동일한 규칙을
`[!CONSTRAINTS]`에 주입합니다: `gamedev=strict no_per_frame_alloc one_system_per_file`.

### 모듈러 엔티티 스크립트(각 ≤350 LOC)

게임 로직은 엔티티/시스템당 파일 하나 — `player.gd`, `enemy_spawner.gd`,
`net_sync.gd` — 각각 리포지토리 전체 350 LOC 상한 아래에 있어 Cartographer가
모놀리시를 플래그하지 않고 모든 Saboteur 재생이 저렴하게 유지됩니다. Godot `.gd`
파일도 다른 모든 것과 동일하게 스캔됩니다.

### Observer 프레임 QA + Saboteur 퍼징

- **Observer**(`[!VISUAL_ASSERT]`): 승인된 단계마다 프레임을 가져와 불변식을
  검증합니다 — 플레이어는 지면 위, 벽 클리핑 없음, HUD 렌더됨, 검은 프레임 없음.
  실패한 어서션도 다른 모든 QA 단계와 마찬가지로 ≤180 토큰 마스킹 영수증입니다.
- **Saboteur**은 `--network=none` 샌드박스에서 입력/물리 카오스를 재생합니다: 로드 중
  키 스팸, 10× dt 스파이크, 넷코드 시뮬레이션에 패킷 손실 주입. 오프라인 저하는
  *증명*되어야 하며 가정해서는 안 됩니다(레시피 3의 루프).

### 오디오/에셋 워커 + 결정론적 Sentinel 게이트

전용 Audio/Asset Worker 노드가 SFX를 렌더링하고 에셋을 베이크합니다; Sentinel
게이트는 비결정론적 출력이 리포지토리에 들어가기 전에 거부합니다. 체크는 순수
수학입니다 — 모델 호출 없음, 바이트 안정 입력:

- 클립 등급별 RMS −24…−6 dBFS 이내(SFX가 앰비언스보다 더 큼).
- LUFS-I가 장르 목표 대비 ±1 LU 이내; true-peak ≤ −1 dBTP.
- 길이는 사양 ±5% 이내; `.wav`/`.ogg` 컨테이너 + 코덱 검증됨.

RMS를 0.1 dB 움직이는 재렌더는 게이트를 실패시킵니다 — 즉 *생성기*가
비결정론적이라는 뜻입니다. 에셋이 아니라 시드를 고치세요.

### coop 서버: 월 $5 VPS 또는 매치별 임시 서버

임대의 유일한 부분은 $5/월 드로플릿급 VPS 위의 가벼운 **결정론적** 권위 있는 서버
(틱 고정, 시드 검증 상태)입니다. 친구들은 Tailscale 또는 직접 포트로 참여하며,
서버는 시크릿을 절대 보관하지 않습니다 — Blind Receipt 시맨틱이 풀의 모든 노드에
적용됩니다. 매치 기반 플레이에서는 임시로 스폰하고 마지막 플레이어가 떠나면
철거합니다(`idleShutdownMinutes` 방식): 월이 아니라 시간 단위로 청구됩니다.
