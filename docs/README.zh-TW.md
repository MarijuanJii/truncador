> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![從 Chrome 線上應用商店安裝](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![從 Firefox 附加元件商店安裝](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.0-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

<p align="center">
  <img src="../extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

# Truncador — 確定性多 AI Agent Harness 與上下文壓縮器

**v0.6.2：** `/deck` 駕駛艙全面 i18n 支援 10 種語言、🔔 Notification Bay、Bridge 與 Runner 頂部標籤——基於 v0.6.0 核心。

**v0.6.0** —— 為長時間 AI 程式開發會話打造的本端優先上下文壓縮、金鑰去識別化與 QA 閘道——現在加入**對比式 top-2 突破記憶**、Ed25519 簽章 cartridge 匯出、當機續跑步驟日誌、多分頁雲端路由、Selector Doctor 與 `/arena` 跑分器。執行期零 npm 相依：runner 只用 Node 內建模組，擴充功能只用瀏覽器 Web API，別無其他。

Truncador 讓上下文視窗的「死亡」不再是絕症。它把滾動更新的專案狀態壓縮成去識別化的檢查點，在 **Cloud Architect**（規劃工作的 AI）與 **Local Workhorse**（執行工作的模型）之間產出一鍵交接，並且讓每個 QA 步驟都通過本地 Sentinel 裁判閘道——任何失敗憑證都不准再燒掉一個回合。

所有資料只留在 `chrome.storage.local` 與 `127.0.0.1` 上。沒有伺服器、沒有遙測、沒有相依套件——連建置時也沒有。

已上架 **Chrome 線上應用商店**，或以未封裝方式載入本組建（見下方*驗證與載入*）。

## 神經系統一覽

| 器官 | 元件 | 作用 |
|---|---|---|
| 👀 **眼睛與手** | Observer（`content.js` + 📸 Snap Tab）· runner 驅動程式 | 看見 DOM、重載/點擊/輸入——無需人工介入即可自我測試 UI。 |
| 👄 **嘴巴與耳朵** | Voice Co-Director（`[!SAY]` / `[!ASK_VOICE]`） | 本機 TTS 朗讀已去識別化的文字；STT 聆聽一則口頭回答。 |
| 🧠 **工作記憶** | Checkpoint、Deep Save、當機續跑步驟日誌 | ≤180/≤1,200-token 狀態，撐過上下文視窗之死*與*程序當機。 |
| 📚 **長期記憶** | Architect archive（教訓 + `[!POTENTIAL_PATTERN]`）、👑 Grand Ledger | 加權教訓與對比式突破，可匯出為簽章 cartridge。 |
| 🛡️ **免疫系統** | Self-Healing Antibodies + Sentinel gate | 從每個 FAIL 憑證學習；決定性裁判絕不燒掉第三個回合。 |
| 🦴 **脊柱與反射弧** | 上下文預算脊柱（`context-budget.mjs`）+ 語法模式 | 動態 `[!ENV_BUDGET]`、事前驗屍不變量、U 形目標錨點與新鮮上下文交接讓長時執行自動在軌，無需人工盯守。 |

## v0.6.0 新功能

- 📈 **單調能力封套（Monotonic Capability Envelopes）** —— 角色預算在執行中只向上棘輪；降級需要明確的 `[!LESSON_OVERRIDE]`，絕不靜默重設。
- 🔁 **無圍欄階段交接** —— `[!STAGE_HANDOFF]...[/STAGE_HANDOFF]` 在各階段間搬運原始工作，零圍欄逸出；`/deck` 保有 Raw Handoff Vault。
- 🛡️ **輸出保衛 + 契約鎖定** —— Smart-Quote 與完整性保衛擋下截斷的回答；`[!API_LOCK]` 為整個執行凍結 API 契約。
- 🧬 **對比式記憶** —— Architect archive 無上限，並蒸餾 `{ antiPattern, fixPattern }` 突破（Sentinel FAIL 時 top-2 召回），將已驗證教訓（`weight ≥ 0.65`）匯出為 Ed25519 簽章 cartridge 包。
- 📓 **當機續跑步驟日誌** —— 每個步驟都寫入日誌；死掉的 runner 從停止處精確恢復，`[!LEASE]` 範圍完好如初。
- 🗂️ **多分頁雲端路由** —— 雲端 slot 跨分頁路由，到達分頁上限時自動 DOM 接力；一鍵 **Selector Doctor** 修復損壞的測試框架選擇器。
- 🏟️ **`/arena` 跑分器 + 專案與 Doctor API** —— UCB1 餵入的排行榜供對戰執行；`POST /project/scan` 將 cartridge 對應到你的堆疊，`POST /doctor/repair` 套用安全修復，`npm run invite --stream` 為每張邀請加上已驗證的 StreamSync 房間連結。

*（v0.5.0 的一切——`/deck` PWA、TOFU 釘定、法定人數閘、雲端救援、`[!SHIFT_ROLE]`、cartridge 載入、`npm run setup`——維持現行；見下方變更記錄。）*

## v0.5.0 新功能

**Pass 2 —— 確定性執行與艦隊擴展：**

- 🧭 **2-of-2 法定人數閘**（`runner/quorum-gate.mjs`）—— 破壞性工作需 Architect + Sentinel 一致（PASS/FAIL/TIMEOUT）；破壞性路徑模式（`.truncador/`、金鑰、認證）硬性拒絕自動核准。
- ☁️ **漸進式雲端救援** —— 失敗的本端步驟按 Tier 1 本端 → Tier 2 雲端（僅去識別化負載）→ Tier 3 人工升級，絕不靜默重試。
- 🔀 **自適應 VRAM 換擋模式**（`[!SHIFT_ROLE]`、`runner/shift-scheduler.mjs`）—— VRAM 壓力下在節點間熱交換 Workhorse ↔ Architect，附 0600 工作階段帳本、2,400-token 上限與斷路器。
- 📦 **簽章 Skill Cartridge**（`runner/cartridge-loader.mjs`）—— `truncador-pack.json` 僅在 Ed25519 驗證通過後載入；不可信指令被 `fence.js` 中和，可執行鍵硬性拒絕。
- 🗺️ **無公開目錄服務** —— 節點僅在明確配對的 peer 之間發現（`npm run invite`、`known-peers.json` 的 TOFU 釘選）；沒有公開 registry、relay 或網路暴露端點。
- 🛠️ **`npm run setup`**（`scripts/setup.mjs`）—— 硬體調校器 + 堆疊體檢一條命令：GPU 档位偵測、llama-server 計劃、`/deck` URL。

**Pass 1 —— 駕駛艙與語音：**

- 🖥️ **Web 駕駛艙 PWA** —— 可安裝的 `GET /deck` 工作台：SSE Sentinel PASS/FAIL + Antibody 即時串流、`[!LEASE]` 所有權板、Time-Lapse 拖曳條與沙箱化 StreamSync 抽屜（環回閘道、零金鑰）。
- 🔐 **持久 TOFU 釘選** —— peer Ed25519 金鑰經 `~/.config/truncador/known-peers.json`（0600）跨重啟存活；用 `invite.mjs --unpin` 輪換。按設計沒有 HTTP unpin 路由。
- 🎙️ **Discord 語音自動閃避** —— 可選閃避在 Discord 語音期間把媒體 sink-input 壓低 35%，平滑恢復；Win/macOS 上為空操作。

## 為什麼多數 AI 工具在 8GB–16GB 消費級 GPU 上踢到鐵板

你不需要雲端帳單，也不需要 24GB 顯卡就能跑認真的 AI 工作流。這套組合是一台**桌上型電腦（AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB），外加一台掛在自有區域網路/Tailscale 网上的 GTX 1080 8GB sidecar**，再加上**免費雲端 Architect 等級**——而 Truncador 正是讓這種混搭動起來的關鍵：嚴格匿名化把金鑰留在家裡，去識別化檢查點延續上下文視窗，本地 Sentinel 裁判約束小模型不偷懶。4070 Ti 跑 Workhorse，1080 sidecar 擔起 Verifier 的活；其餘一切永不離開你自己的網路。

## 六角色自主堆疊

六份角色契約構成運轉核心——*角色契約*是指令包加上驗證義務，不是獨立程序。同一個實體模型可以在不同回合裡身兼多職；Sentinel 永遠不兼任（它是程式碼，不是提示詞）。各顯存等級的模型搭配請見：[RECIPES.md](RECIPES.zh-TW.md)。

| # | 角色 | 任務 | 最低配備 | 建議配備 |
|---|---|---|---|---|
| 1 | **Architect** | 總監／規劃者——拆解工作、掌控佇列順序 | 本機 `12GB` `Qwen4-35B-A3B` + SearXNG 或免費雲端聊天 | 雲端前沿 `Gemini 2.5 Pro` / `Claude` / `GPT-5`，或 `70B–235B+` 開放權重模型 |
| 2 | **Scout** | 程式碼庫地圖與 AST/記錄之眼——在任何人動手前先把地形摸清 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`（`≤1,800` tok） | `8GB–12GB` `Qwen2.5-Coder-7B` 或 `Qwen4-35B-A3B`（`≤4,096` tok） |
| 3 | **Workhorse** | 程式碼執行者——在自己的預算內一次只走一步 | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL`（`≤4,096` tok） |
| 4 | **Verifier** | Diff 與雙軸 `Severity × Intent` 安全審查員 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`（`≤1,800` tok） | `12GB+` `Qwen4-35B-A3B`，或 2-of-2 法定多數 |
| 5 | **Observer** | 瀏覽器 DOM 巡查與 `📸 Snap Tab` 視覺之眼 | `0` VRAM——`content.js` 啟發式計量器 | `content.js` + 本機 `1.5B–3B` 分類器 / `Qwen-VL` |
| 6 | **Sentinel** | 決定性閘道與權威 `ISO-8601` 時鐘 | `0` VRAM、`0` LLM token——純 Node.js/擴充功能程式碼 | 相同——決定性就是它的強項 |

每個 session 都以 **3 步起飛前就緒握手**開場：Scout 自動偵測專案/執行環境 → 自動比對的 `truncador.qa.json` 驅動程式（Extension / Web / Desktop / CLI）→ 一鍵授權卡片，🛑 Kill Switch（`Alt+Shift+K`）已上膛。完整規格見：[ARCHITECTURE.md](ARCHITECTURE.zh-TW.md) §2。

### 六角色互動圖

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>規劃</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>程式碼之眼</i>"]
  S -->|"repo/AST 地圖"| W["<b>Workhorse</b><br/><i>執行</i>"]
  W -->|"diff"| V["<b>Verifier</b><br/><i>雙軸 QA</i>"]
  V -->|"裁決"| G["<b>Sentinel</b><br/><i>確定性閘道 · X/X DAG 屏障</i>"]
  G -->|"PASS / FAIL 憑證 ≤180 tok"| A
  O["<b>Observer</b><br/><i>DOM 地圖 + 📸 Snap Tab</i>"] -->|"UI diff"| G
  H["<b>Hands</b><br/><i>可插拔 reload / click / type 驅動</i>"] -->|"DOM 狀態"| O
  W -.->|"UI 步驟"| H
  H -.->|"Soft-Skip Gate → [!TEST_WALKTHROUGH]"| G
```

### 手 + 眼：自動 UI 自我測試

**Observer** 是眼睛（`content.js` DOM 地圖 + `📸 Snap Tab` 視覺擷取——最低零 VRAM）；**truncador-runner** 是手（可插拔的 reload/click/type 驅動程式）。它們讓 Architect 和 Workhorse 完全不用人工介入就能驗證 UI 建置：

1. **自我測試迴圈** —— Workhorse 修補一個面板；Observer 在修改前後巡查 DOM，runner 同時重載頁面、點擊走完流程、擷取主控台錯誤。Sentinel 比對兩份 DOM 地圖 + 快照；雙軸都乾淨 → PASS，佇列自動往前推進。
2. **Soft-Skip Gate** —— 某次重構彈出一個擋住測試選擇器的意外模態框：這是*無法預期的* UI 測試框架錯誤，不是產品缺陷。該步驟標記為 SKIPPED（不燒回合、不上報升級），並加入最終的 `[!TEST_WALKTHROUGH]` 清單，供人工走查時查閱。

## 四個核心動作（Simple 模式）

Simple 模式只有一個畫面：**Target AI**、**Checkpoint Depth**、**Project Scratchpad** 與交接按鈕。真正重要的四個工作流住在 Pro 模式的另一個分頁，但永遠離 Simple 只差一次點擊：

| 動作 | 位置 | 作用 |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | 選擇 GPU 預算（RTX 4070 Ti = 4,096 tok / Pascal 6GB = 1,800 tok / Custom），寫入 `[!CONSTRAINTS]`，並為切塊器上膛。`[!AUTO_DECIDE]` 則讓 AI 自己決定切分方式。 |
| **Compact Send** | Pro → Checkpoints | 複製一份 ≤180 token 的去識別化檢查點——視窗快滿時的外科手術式交接。 |
| **Deep Save** | Pro → Checkpoints | 完整的結構化 Deep Save 格式（≤1,200 token，已去識別化）：改動的檔案、最後一道指令、未提交的 diff、測試狀態、下一步。 |
| **Chunk & Send** | Pro → Bridge / chunker | 把超預算的負載切成帶標籤的 `[CHUNK i/N]` 片段——`manual`（逐步發送）或 `auto`（依序發送，附延遲 + kill-switch 取消鉤子）。 |

## 快速參考

### 線路指令（一律英文，任何介面語言）

| 指令 | 用途 |
|---|---|
| `[!STEP_CONFIG]` | 三軸步驟設定：上下文深度、輸出預算、工具存取——附獨立軸鎖定與封閉列舉驗證。 |
| `[!CRITIQUE: stance=...]` | 共同設計審查員：Supportive Hardening / Balanced Critic / Devil's Advocate，掛在每次交接上。 |
| `[!ROADMAP]` | Roadmap Architect 提示詞——要求 AI 向前擴展，不只修補。 |
| `[!CADENCE:]` | 工作風格卡（≤90 token）：節奏、回合長度、回報頻率。 |
| `[!STATELESS]` | 強制從零重讀；不依賴記憶中的檔案內容。 |
| `[!CONSTRAINTS]` | 硬邊界：token 預算、硬體上限、禁止動作——外加每次交接都帶 `style=extract_not_golf`（乾淨的縱向程式碼；不准高爾夫式單行）。 |
| `[!AUTO_DECIDE]` | 把切分決定交給 AI（搭配 `⚡ Pick Recommended` 標籤）。 |
| `[!THINKING]` | 推理力度旋鈕：`off / low / med / high / auto`。封閉列舉——未知的等級一律拒絕，絕不猜測。 |
| `[!CHECKPOINT]` | 在串流中標記一個可恢復的狀態邊界。 |

指令首碼可設定：正規為 `[!`，同時接受 `::` 與 `@trunc:`。

### 分層去識別化（`redactor.js`）

- **local** 等級（預設）：OpenAI/GitHub/Google 金鑰、`Bearer` token、PEM 區塊、`api_key=` 賦值、家目錄路徑——在儲存或匯出前遮罩。
- **cloud** 等級：為一切離開本機的資料加上 PII 與網路識別碼（電子郵件、`.internal` / `.lan` / `.corp` 主機名）。

### 硬體預設

| 預設 | 預算 | 適用情境 |
|---|---|---|
| RTX 4070 Ti | 4,096 token | 本機 12GB workhorse + 雲端前沿 architect。 |
| Pascal 6GB | 1,800 token | 較舊的 GPU；強制積極壓縮。 |
| 🎮 Game Dev | 4,096 token | Godot/Unity/Bevy——向 `[!CONSTRAINTS]` 注入 `gamedev=strict` GC + 模組化規則。 |
| Custom… | 256+（步進 256） | 任何配備；直接餵給切塊器。 |

### Session 工具

- **📸 Snap Tab** —— 一步把目前分頁擷取成檢查點草稿。
- **Project Pills** —— 依專案界定檢查點範圍，支援排序（Newest / Project A-Z / Pinned）；最多 500 個檢查點，全部去識別化。
- **🛑 Kill Switch**（`Alt+Shift+K`）—— 停止自動切塊投遞，並翻轉 runner 的 `TRUNCADOR_KILL`（對每個被追蹤的程序群組發 SIGKILL）。
- **🤖 Auto-AI Orchestrator** —— 彈出式橋接開關：快照你最近的 Deep Save，在 runner 上啟動 cwd 鎖定的 session，用斜線指令（`/new`、`/compact`、`/undo`、`/status`）驅動它，並在你停止或按下 **Revert & Stop Now** 時核對前後狀態。
- **Top Docked AI Override HUD** —— 當 AI 交接覆寫已儲存的基線預設值時顯示常駐橫幅（永不使用模態框）。快照你的基線、保護被鎖定的軸不被覆寫、在完成或當機重開時自動回復，並在下次啟動時還原殘留的孤兒覆寫狀態。

### 本端編排常駐程式

`runner/truncador-runner.mjs` **只綁定 127.0.0.1**（連接埠 4815）：

- HMAC-SHA256 `X-Truncador-Sig`，簽章對象為 `${ts}.${method}.${path}.${body}`，重播視窗 ≤60s，使用 `timingSafeEqual` 比較。
- 僅附加的 `audit.jsonl`（5 MB 輪替；最近 50 筆事件常駐記憶體）。
- 序列化 FIFO 互斥鎖、經 `idempotencyKey` 冪等分派、20s token 停滯看門狗、kill/shutdown 時清理程序群組。
- **Sentinel gate**（`sentinel-gate.mjs`）：每個 QA 步驟走 Verifier → Sentinel → Architect。失敗產出 ≤180 token 的外科手術式 FAIL 憑證，經 TruncadorRedactor 去識別化。同一 `stepId+diffSignature` 連續失敗兩次即觸發 **2-Turn Escalation**：執行以 `ESCALATION_REQUIRED` 停止，而不是燒掉第三個回合。

### 節點叢集（v0.3.0-dev）

`runner/node-registry.mjs` 把一台機器變成艦隊視圖：對等節點來自 `TRUNCADOR_NODES`（JSON 陣列或逗號分隔的 URL）或 `~/.config/truncador/nodes.json`，每個節點都經線路探測（`GET /health` + llama-server `/props` → GPU 型號、VRAM MiB、閒置/總槽位）。

- **`GET /nodes` / `POST /nodes`**（註冊 · 心跳 · 移除）位於 runner 上，像其他所有端點一樣經 HMAC 簽章；變更透過 SSE 廣播（`event: nodes`）。
- **🔒 Locked 與 🔄 Dynamic 角色路由**：`selectNodeForRole()` 是決定性的——鎖定的專家優先於動態備援，平手時依閒置槽位多寡、再依 id 決勝。彈出視窗 **Node Cluster** 面板（`extension/popup-nodes.js`，Pro → Bridge）裡一次點擊即可在兩種模式間切換節點。
- **Saboteur 沙箱**（`runner/sandbox-runner.mjs`）：有界測試批次執行在一次性的 rootless Podman 容器（Docker 備援）中——倉儲唯讀掛載、tmpfs 暫存、`--network=none --memory=512m --cpus=1`、≤30s 上限。沒有執行環境 → `sandbox_unavailable`；絕不回退到無沙箱主機。
- **Observer 視覺探測**（`runner/observer-probe.mjs`）：一張截圖（≤4 MB）變成 ≤180 token 的 `{pass, summary, issues[]}` 裁定，路由給宣告 `observer` 角色的節點。
- **`node scripts/doctor.mjs`** —— 一鍵 ✅/⚠️/❌ 堆疊檢查（runner、llama-server 槽位餘裕、GPU、沙箱就緒、供應商逾時），約 1.5s；**`npm run bump -- <semver>`** 讓五個版本檔案同步推進，稽核在每次發布時複查同一同步性。

### 去中心化獨立工作室艦隊

沒有中央伺服器、沒有帳號、沒有雲端中介——一個「工作室」只是用邀請權杖加入某台主機註冊表的朋友們的機器：

```mermaid
flowchart LR
  subgraph Host["<b>你（主機 rig）</b>"]
    H1["<b>Architect + Sentinel</b><br/><i>/nodes 註冊表 · 雜湊鏈稽核</i>"]
  end
  subgraph Peers["<b>對等 rig（邀請加入）</b>"]
    P1["<b>Workhorse</b> <i>(12GB 本地 LLM)</i><br/><b>Verifier · Observer · Scout</b> <i>(備用 GPU 機器)</i>"]
  end
  Host <-->|"ZK handshake · HMAC 簽章 POST /nodes<br/><i>SSE 事件 · Ed25519 TOFU 釘定 · 防篡改鏈</i>"| Peers
```

熱插拔手冊（工作階段中途換入/換出朋友的機器而不遺失角色覆蓋）：[RECIPES.md](RECIPES.zh-TW.md) § Hot-Swap Cluster。

### 加固與防篡改證據（v0.4.0 Pass 2C）

- **HMAC 雜湊鏈稽核日誌**（`runner/audit-chain.mjs`）——每條 `audit.jsonl` 行都帶 `{ chain: { prev, mac } }`；編輯、刪除、複製或重排任何一行都會斷鏈，`npm run audit:logs` 回報第一個損壞的檔案 + 行號。由專用穩定 0600 金鑰簽章（不是每次啟動的 runner 密鑰）；尾部截斷可相較外部記錄的標頭 mac 偵測。完整語意 + 限制：[SECURITY.md](SECURITY.zh-TW.md)。
- **節點註冊表加固** —— 對等探測回應體經硬 256 KB 上限串流讀取（`readCappedJson`）；對端提供的 id/url/label/gpu 中的 ANSI 逸出負載在正規化前被剝離；Ed25519 **TOFU 金鑰釘定**拒絕交換已釘定節點公開金鑰的重新註冊（`POST /nodes` 回應 `400`）。
- **Manifest CSP + 稽核閘道 9–10** —— 擴充頁面取得 `'self'` 預設 CSP（無 `unsafe-inline`/`unsafe-eval`，迴圈 `connect-src`），必要主機權限必須是精確網站；萬用字元只允許出現在 `optional_host_permissions` 下。兩者每次發布都由 `npm run audit` 強制。
- **對抗性模糊測試套件**（`tests/fuzz-hardening.test.js`）—— 500 次決定性迭代：原型污染事件負載、鏈篡改操作（位元翻轉 / 刪行 / 複製 / 重排 / 插入垃圾）、探測體溢出、ANSI 注入與 TOFU 金鑰交換序列。

### Game Dev 與社群算力彙聚（v0.4.0）

- **`node scripts/tune.mjs`**（`npm run tune`）—— 讀取 `nvidia-smi`，把 VRAM 對應到等級（scout / workhorse / architect），印出適合你顯示卡的確切 `llama-server` 指令，加 `--bench` 可對執行中的伺服器實測解碼 tok/s。單槽友善：依 `total_slots = 1` 規劃。
- **`node scripts/invite.mjs`**（`npm run invite`）—— 鑄造 base64url 邀請權杖（主機 URL、節點 id、全新 ZK 金鑰對、runner 密鑰、過期時間）。好友執行印出的一行指令；加入流程為 zk-challenge → sign → verify → `POST /nodes` 註冊。過期或被篡改的權杖解析為 null。
- **`POST /project/init`**（`runner/project-init.mjs`）—— 引導零 git 專案目錄：引擎自動偵測（godot/unity/unreal/bevy/web）、引擎對應的 `.gitignore`、GDD 範本，以及存在 git 時的 `truncador-ai` 分支。絕不覆寫既有檔案。
- **Game Dev lint 閘道**（`runner/gamedev-gate.mjs`，也可經 `POST /gamedev/check`）—— 靜態檢查：模組化（腳本 >350 LOC）、孤兒 `.meta` 檔案、未解析的 `res://` 參照，以及熱迴圈 GC 抖動（`_process`、`Update(`、`tick()`… 內的 `new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate`）。與 🎮 預設注入 `[!CONSTRAINTS]` 的規則相同。

## 速度與嚴謹——轉出你的旋鈕

| 旋鈕 | 嚴謹（預設） | 快速原型 |
|---|---|---|
| 檔案上限 | 每檔 ≤350 LOC，由 `scripts/audit.mjs` 強制 | 為衝刺在本機放寬上限；合併前重新稽核 |
| QA 路徑 | 每一步都過 Sentinel gate：慢一些，但憑證乾淨、升級自動化 | `[!THINKING: off]` + 最後手動跑一次 `node --test tests/` |
| 交接 | Compact Send ≤180 tok、Deep Save 格式、雙等級去識別化 | 原始負載預覽，貼上就走 |

經驗法則：**只要一個 session 橫跨兩個上下文視窗，嚴謹就開始回本。**低於這條線就快速出貨；越過它就讓 Sentinel gate 和檢查點紀律替你記憶。

## 驗證與載入（複製貼上）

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
npm run setup                     # v0.5.0：tuner + doctor 組合——一條命令到就緒堆疊

# 一行跨作業系統網格：每台機器裝 Tailscale（Windows/macOS/Linux），
# 然後 `npm run invite` —— peer 經 tailnet 以 Ed25519 ZK 握手加入；無需連接埠轉發。

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## 擴展藍圖（v0.2.3 → v0.6.0 已出貨）

- **v0.2.3-dev** —— Away Mode：cwd 鎖定的 stdin 介面卡、Auto-KV Reset、Diff-Hash Loop Breaker、原子 WIP 提交、⏸ Pause & Shelve → ▶ Resume、VRAM Yield + Anti-Cheat Safe-Mode、msmtp/webhook 核准。
- **v0.3.0-dev** —— 多節點叢集註冊表，附 🔒 Locked / 🔄 Dynamic 角色路由與彈出式 Node Cluster 面板；rootless `--network=none` Saboteur 沙箱；Observer 視覺探測；`doctor.mjs` + `bump-version.mjs`。
- **v0.3.1** —— 彈出頁署名頁腳（作者 + 開源連結）、內容腳本與彈出視窗中的 Alt+Shift+K 暫停/恢復切換備援，以及修正後的 ▶ Start Runner 剪貼簿指令。
- **v0.4.0** —— 硬體調校器（`tune.mjs`）、附 ZK 加入握手的好友算力邀請權杖（`invite.mjs`）、零 git 專案引導器（`POST /project/init`）、Game Dev 預設 + Scene/Meta/GC lint 閘道（`gamedev-gate.mjs`），以及 Pass 2C 加固：雜湊鏈稽核日誌、TOFU 節點釘定、探測上限、manifest CSP 閘道。
- **v0.4.5** —— Voice Co-Director（`[!SAY]` / `[!ASK_VOICE]`）、👑 Grand Ledger 檢查點合併器、Self-Healing Antibody 免疫記憶、UCB1 bandit 路由、`[!LEASE]` 隊友租約與 Sentinel PASS timelapse 帳本。
- **v0.5.0** —— Web 駕駛艙 PWA（`/deck`，SSE 即時串流 + Time-Lapse）、持久 TOFU 釘選、Discord 自動閃避；2-of-2 法定人數閘、漸進式雲端救援、自適應 VRAM 換擋模式（`[!SHIFT_ROLE]`）、簽章 Skill Cartridge 與 `npm run setup`。
- **v0.6.0** *（目前）* —— 單調能力封套、無圍欄 `[!STAGE_HANDOFF]` + Raw Handoff Vault、輸出保衛 + `[!API_LOCK]`、無上限 Architect archive 附對比式 top-2 蒸餾與簽章 cartridge 匯出、當機續跑步驟日誌、多分頁雲端路由、Selector Doctor、`/arena` 跑分器、`/project/scan` + `/doctor/repair`、`invite --stream`。下一步：Shadow Architect 故障轉移（簽章 `#shadow=` 邀請）、`$0` P2P 訊號傳遞、2-of-2 ZK 收據。

完整設計：[ARCHITECTURE.md](ARCHITECTURE.zh-TW.md) · 實戰搭建：
[RECIPES.md](RECIPES.zh-TW.md)

## 約束（不可妥協）

- 每個檔案 ≤350 LOC——由 `node scripts/audit.mjs` 強制，包括這些文件。乾淨的縱向排版；不准高爾夫式單行。
- JS 原始碼中零動態 HTML 注入點（`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`）。DOM 一律用 `createElement` + `textContent` 建立。
- 執行期零 npm 相依——擴充功能與 runner 皆然。
