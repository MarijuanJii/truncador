> 🌐 [English](../ARCHITECTURE.md) · [README](README.zh-TW.md)

# Truncador — 架構

**v0.6.0** 設計參考。以下每個元件都遵守本程式碼庫的兩條硬約束：**每檔 ≤350 LOC**（由 `scripts/audit.mjs` 強制）與**執行期零 npm 相依**（僅用 Node 內建模組 + 瀏覽器 Web API）。Roadmap 章節是前瞻藍圖；v0.6.0 核心已完整實作並在 `tests/` 中通過測試。

## 1. 六角色自主堆疊

六份角色契約構成運轉核心——*角色契約*是指令包加上驗證義務，不是獨立程序。角色可以組合：同一個實體模型可以在不同回合裡身兼多職，但絕不在同一回合內兼任。各 VRAM 等級的最低與建議模型見 [RECIPES.md](RECIPES.zh-TW.md)。

| # | 角色 | 契約 |
|---|---|---|
| 1 | **Architect** | 總監／規劃者。負責規劃、拆解，發出 `[!STEP_CONFIG]` / `[!ROADMAP]`。絕不直接修改程式碼；掌管佇列順序。 |
| 2 | **Scout** | 程式碼庫地圖與 AST/記錄之眼。在任何人動手前先行盤點專案結構、測試執行器與執行環境；執行唯讀的起飛前偵測（§2）。 |
| 3 | **Workhorse** | 在自己的硬體預算內一次執行一個步驟。回報 `+ Added / ~ Changed / ! Gotchas`，絕不天馬行空。 |
| 4 | **Verifier** | Diff 與雙軸 `Severity × Intent` 安全審查員。只跑該步驟的指令、別無其他——不碰 DOM、不發表意見。透過注入的 `exec` 接縫輸出 `{ code, stdout, stderr }`，讓測試保持隔離（`runner/sentinel-gate.mjs`）。 |
| 5 | **Observer** | 瀏覽器 DOM 巡查與 `📸 Snap Tab` 視覺之眼。用 `[!VISUAL_ASSERT]` 驗證視覺狀態，而不是輕信關於算繪結果的文字說法。與 runner 可插拔的 reload/click「手」搭配進行 UI 自我測試（§7）。 |
| 6 | **Sentinel** | 正典裁判——決定性程式碼，絕不是提示詞。將 PASS 或外科手術式 FAIL 憑證摘要至 ≤180 token，並經 TruncadorRedactor 去識別化，確保秘密永不離開本機。掌管權威 `ISO-8601` 時鐘、X/X DAG 屏障、隔離辯論與 2-Turn Escalation（§7）。 |

輔助角色以相同的契約風格疊加在核心六角色之上：**Distiller**（把任何負載壓縮到 ≤180 token 且不遺失決策相關事實——Compact Send 背後的壓縮器）、**Saboteur**（混沌測試員：在 `--network=none` 沙箱中重播檢查點，證明離線時的優雅降級）、**Meta-Observer**（攔截模型的 `⟨think⟩` 串流；偵測器 FACT_PIN 與 THRASHING 只向 Dispatcher 標記，絕不在回合中間打斷），以及 **Scribe**（讓 README/ARCHITECTURE/RECIPES 與語言包同出貨行為保持一致；對稱性由稽核強制）。

## 2. 三步起飛前就緒握手（`truncador.qa.json`）

沒有任何執行會發生在不明的機台上。在一個工作階段的第一個 QA 步驟之前，Truncador 會跑三步握手：

1. **Scout 自動偵測** —— 唯讀掃描專案 + 執行環境：套件管理器、測試執行器、Node 版本、GPU/VRAM 等級、瀏覽器目標，以及存在哪些 QA 介面（Extension / Web / Desktop / CLI）。不寫入、不安裝。
2. **自動設定 `truncador.qa.json`** —— 偵測結果彙編成驅動程式比對：每個介面各得其驅動程式（Extension → `content.js` 注入；Web → 白名單主機 DOM 巡查；Desktop → runner 生成的測試框架；CLI → `node --test` + 稽核），外加各角色的 token 預算與沙箱旗標。此檔案是 Sentinel 閘道在每次分派時讀取的最終依據。
3. **一鍵範圍授權卡片** —— 使用者清楚看到偵測了什麼、將要跑什麼，並列出範圍；一鍵即武裝。🛑 Kill Switch（`Alt+Shift+K`）在第一執行之前就已上膛——隨時一個按鍵即可停止。

硬體或堆疊變更後重新執行握手既便宜又冪等；`truncador.qa.json` 的 diff 和其他負載一樣是 <10 KB 的 JSON。

## 3. Dispatcher：非搶佔式 tick + 加權佇列

Dispatcher 絕不中斷正在執行的步驟。它以 **tick** 推進——步驟之間有界的排程機會——並依四因子加權分數重排待處理佇列：

| 因子 | 含義 | 加權方向 |
|---|---|---|
| **Unblocks** | 這一步能解鎖多少待處理步驟（依賴扇出）。 | 解鎖越多 → 優先權越高。 |
| **Retry** | 同一 `stepId+diffSignature` 的連續失敗次數。 | 允許重試一次；第二次失敗觸發 2-Turn Escalation（`ESCALATION_REQUIRED`），該步驟離開佇列。 |
| **HardwareFit** | 預估 token 數與節點預算的匹配（RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / 自訂）。 | 能整步吃下的步驟勝過需要切塊的步驟。 |
| **Aging** | 距上次分派的時間。 | 防止低分數步驟飢餓。 |

Tick 語意：每個 tick，Dispatcher (a) 收攏已完成的步驟結果、(b) 重算分數、(c) 每個節點最多接納一個新步驟、(d) 立即服從 kill switch——`TRUNCADOR_KILL` 會 SIGKILL 被追蹤的程序群組，不管 tick 處於哪個階段。非搶佔是刻意設計：步驟中途搶佔只會產出套用一半的 diff，反正 Sentinel 還是得裁決。

## 4. 線路協定（`extension/protocol.js`）

- 指令首碼可設定——`[!` 為正典；同時接受 `::` 與 `@trunc:`。
- 正典標籤：裸開關（`[!ROADMAP]`）與冒號形式（`[!CADENCE:]`）。
- `[!STEP_CONFIG]` 解析三軸（上下文深度、輸出預算、工具存取），附**獨立軸鎖定**——被鎖定的軸在之後每次交接中都完好如初——以及值的封閉列舉驗證。
- 線路標籤一律為英文，與介面語言無關；i18n 只處理人看的標籤（`data-i18n` + 語言包）。
- 動態反引號圍欄淨化器在模型輸出被儲存或轉發前先正規化它，讓巢狀程式碼圍欄無法破壞檢查點結構描述。
- `[!THINKING: off|low|med|high|auto]` —— 推理力度旋鈕，附封閉列舉驗證（`formatThinking` / `parseThinkingLevel`）；未知等級直接拋錯。
- 每個 `[!CONSTRAINTS]` 負載都以 `style=extract_not_golf` 結尾：這是稽核反高爾夫規則的線路對應——任何一行在 `for (` 標頭之外不得塞進 3 個以上頂層陳述式。

## 5. 分層去識別化（`extension/redactor.js`）

| 等級 | 規則 | 套用時機 |
|---|---|---|
| **local**（預設） | API 金鑰（`sk-`、`ghp_`、`AIza…`）、`Bearer` token、PEM/OpenSSH/PGP 區塊、`api_key=` 賦值、家目錄路徑。 | 每次儲存與每次匯出——未經去識別化的內容絕不觸碰儲存體。 |
| **cloud** | 加上 PII + 網路識別碼：電子郵件、`.internal` / `.local` / `.lan` / `.corp` / `home.arpa` 主機。 | 任何離開本機的資料（交接副本、runner 分派）。 |

Sentinel 閘道在 FAIL 憑證上沿用同一個 redactor（`redactString`），並在去識別化後再設第二道硬上限，因為 `[REDACTED]` 標記會加長文字。Token 預估刻意便宜且一致：runner 用 `ceil(chars/4)`，chunker/彈出視窗預算路徑用 `ceil(chars/3.6)`。

## 6. 本機編排常駐程式（`runner/truncador-runner.mjs`）

- HTTP + SSE 伺服器，僅綁定 **127.0.0.1**，預設連接埠 **4815**（`TRUNCADOR_PORT` 可覆寫；測試使用臨時連接埠 0）。
- 驗證：以 HMAC-SHA256 對 `${ts}.${method}.${path}.${body}` 簽章的 `X-Truncador-Sig`，搭配 `X-Truncador-Timestamp`、≤60 秒重放視窗、`timingSafeEqual`。
- 稽核：僅追加（append-only）的 `audit.jsonl`，5 MB 時輪換為 `audit.1.jsonl`，最近 50 筆事件保留在 RAM 中以供 HUD 使用。
- 並發：Sentinel 閘道執行外围的序列化 FIFO 互斥鎖；透過 `idempotencyKey` 實現冪等分派；20 秒 token 停滯看門狗（AbortController）；detached spawn，並在 `TRUNCADOR_KILL`／關機時以 `process.kill(-pid)` 清理程序群組。
- **Sentinel 閘道管線**（`sentinel-gate.mjs`）：Verifier 執行步驟 → Sentinel 發出 `[PASS]` 或精準的 FAIL 憑證（僅失敗行、≤12 行、≤180 tokens、已去識別化）→ Architect 決定 `CONTINUE`、`RETRY_ALLOWED` 或 `ESCALATION_REQUIRED`。斷路器金鑰為 `${stepId}|${diffSignature}`：未變動的 diff 連續失敗兩次即終止該次執行。

## 7. Sentinel：確定性核心

Sentinel 是純 Node.js／擴充功能程式碼——`0` VRAM、`0` LLM tokens。它完全主導四項保證：

- **權威的 `ISO-8601` 時鐘。**每張憑證、每個稽核事件與每個檢查點戳記都使用 Sentinel 的時鐘；模型絕不自行標記日期。因此即使模型 hallucinate 出一個時間，`audit.jsonl` 中的時間戳排序仍然可信。
- **X/X DAG 屏障。**步驟置於依賴 DAG 中；下游步驟只有在 X of X 個前置條件全數回報後才解鎖。沒有部分解鎖、沒有搶跑的依賴者——屏障在每個 tick 重新檢查。
- **雙軸隔離辯論。**當 Verifier 或 Meta-Observer 標記可疑的 diff／輸出時，Sentinel 會在兩個獨立軸上召集辯論——**Severity**（若屬實的影響範圍）× **Malicious Intent**（惡意注入 vs. 無心之過）——同時可疑產物被隔離在 `--network=none --read-only --cap-drop=ALL` 沙箱中。兩軸都必須通過才能重新入列；任何一軸觸頂即啟動 2-Turn Escalation。
- **Soft-Skip UI QA 延後。**harness 錯誤屬於*未預見*的 UI 步驟（selector 漂移、預期外 modal、斷言中途 re-render）由 Soft-Skip Gate 延後：標記為 SKIPPED——不燒掉任何 turn、不升級——並彙入最終的 `[!TEST_WALKTHROUGH]` 清單供人眼檢視。確定性失敗（測試結束代碼、紅色 console）絕不 soft-skip。

**手＋眼**迴圈 rides on these guarantees：Observer（`content.js` DOM map + `📸 Snap Tab`）提供眼睛；`truncador-runner` 提供可插拔的 reload/click/type 手；Sentinel 透過上述閘道裁決這些快照。

## 8. AI Override HUD（`extension/popup-override-hud.js`）

一個持久性的**頂部停靠橫幅——絕非 modal**，在 AI 交接覆寫已儲存的基準預設（`[!STATELESS]`、`[!CONSTRAINTS]`、`[!AUTO_DECIDE]`、`[!STEP_CONFIG]`、`[!NEXT_TURN_CONFIG]`）時顯示。

- **基準快照**：在任何覆寫生效前從設定中擷取。
- **鎖定軸保護**：基準中已鎖定的軸絕不會被傳入的交接覆寫。
- **自動回滾**：任務完成或當機重開後，還原儲存的預設。
- **孤兒狀態恢復**：持久化於 `truncador_ai_override_state` 的狀態會在 popup 初始化時對帳，因此當機的工作階段不會讓 HUD 滯留。

## 9. Auto-AI Orchestrator 橋接與 session deck（v0.2.3-dev）

popup 的 🤖 **Auto-AI Orchestrator** 卡片（`extension/popup-bridge.js`）把擴充功能變成有邊界的分派主控台。將開關切到 ON 會把你最近的 Deep Save 快照為 `preAutoDeepSnapshot`、以 `{ autoDecide: true }` 武裝 Override HUD（§8），並顯示即時的橋接狀態膠囊。切到 OFF——或按下 **Revert & Stop Now**——會呼叫 `reconcileAutoRunCheckpoint()`（`extension/popup-deepsave.js`），把釘選的執行前目標與執行後已驗證狀態結合成新的 `ds-*-merge` 檢查點；若快照已不存在，它會乾淨地回滾而不寫入任何東西。

在 runner 端，`runner/session-deck.mjs` 掌管工作階段：

- **`POST /session/launch`** 以釘選的 `{ cwd }`（驗證其存在且為目錄）、確定性 `sess-NNN` id + PID、detached 程序群組 spawn `opencode`，並在共用 cwd 衝突時發出警告。
- **`POST /session/cmd`** 寫入 `/new`、`/compact`、`/undo` 或 `/status`——僅限目標工作階段的 stdin，別無其他。未知工作階段、重複 id 與不支援的命令都以 400 拒絕。
- popup 透過 `extension/runner-client.js`（瀏覽器中的 Web Crypto）以與 §6 相同的 HMAC-SHA256 方案為每個呼叫簽章（包括 `GET /health`）。

slash-command 列綁定作用中的 `sessionId`；橋接健康狀態每 5 秒輪詢一次。測試：`tests/bridge-session.test.js`。

## 10. 節點叢集與角色路由（v0.3.0-dev）

`runner/node-registry.mjs` 中的核心程式碼：一台機組成為艦隊視圖，而不假裝自己是一塊大 GPU。

- **Peer 探索**：`TRUNCADOR_NODES` 環境變數（JSON 陣列或逗號分隔 URL）與 `~/.config/truncador/nodes.json` 合併；`probeNode()` 探測每個 peer 的 `GET /health` 加上 llama-server `/props` → 狀態（`online`/`offline`）、GPU 型號、VRAM MiB、`slotsTotal`/`slotsIdle`。
- **端點**：runner 上的 `GET /nodes` 與 `POST /nodes`（註冊・心跳・移除）——與 §6 相同的 HMAC 方案；每個變更都透過 SSE 廣播（`event: nodes`）。
- **確定性角色路由器** `selectNodeForRole(role)`：在線且有空閒 slot 並提供該角色的節點；`roleMode: "locked"` 專家勝過 `"dynamic"` 備援，平手時以較多 `slotsIdle` 再看 id 決定——同一個艦隊永遠路由到同一處。`{ acquire: true }` 會保留一個 slot（`max_subagents = total_slots`，並感知單 slot llama-server）。
- **Popup 控制**：`extension/popup-nodes.js`（Pro → Bridge）渲染即時健康徽章、👑/🛰️ 層級徽章與溫度膠囊，一鍵在 🔒 Locked 與 🔄 Dynamic 之間切換節點——嚴格以 `createElement` + `textContent` 打造。
- **Host/Sidecar 層級與過熱容錯移轉（Pass 4）**：節點帶有 `tier: "host"|"sidecar"`（runner 自身的記錄即為 host；明確 tier 優先，錯誤 tier 會拋錯）以及從每個 peer `/health` 探測的 `gpuTempC`（本機透過快取、非阻塞的 nvidia-smi 讀取器）。`selectNodeForRole()` 偏好涼的節點；若所有候選都超過 82 °C，它仍會回傳 tagged `fallbackReason: "thermal_throttle"` 的最佳過熱節點——可用性優先，絕不靜默挨餓。Peer 註冊由 Ed25519 ZK 交握把關（`runner/zk-peer-auth.mjs`，原生 node:crypto）：`POST /nodes/zk-challenge` → 用戶端以私鑰簽章挑戰訊息 → `POST /nodes/zk-verify` 驗證簽章並核發 5 分鐘 token；nonce 為單次使用（重放防護），挑戰 60 秒後過期。

### Saboteur 沙箱與 Observer 探測

- **`runner/sandbox-runner.mjs`**：有邊界的測試批次在免持久的 rootless Podman 容器（Docker 備援）中執行——唯讀 repo 掛載、tmpfs scratch、`--network=none --memory=512m --cpus=1`、≤30s 牆鐘上限。沒有 runtime → `sandbox_unavailable`；絕無未沙箱化的 host fallback。
- **`runner/observer-probe.mjs`**：一張截圖（≤4 MB）成為 ≤180-token 的 `{pass, summary, issues[]}` 裁決，透過 `selectNodeForRole()` 路由到任何廣告 `observer` 角色的節點。
- **工具**：`scripts/doctor.mjs` 在 ~1.5s 內印出 ✅/⚠️/❌ 堆疊清單（runner、llama-server slot 餘裕、GPU、沙箱就緒度）；`scripts/bump-version.mjs` 讓全部五個版本化檔案同步推進，稽核程式在每次執行時重新檢查此同步。

## 11. 硬體擴充（v0.3.0）——混合多 GPU 機組

設計目標：異質 GPU（例如 x1/x4 礦機 riser 通道上的 RTX 4070 Ti + RTX 3060 + GTX 1080 8GB）加入同一個 Squad，**而無須**假裝自己是一塊大 GPU。

- **透過 `CUDA_VISIBLE_DEVICES` 的連接埠／角色釘選**：每個角色釘選到實體裝置索引；Workhorse 絕不在步驟中途遷移。
- **<10 KB JSON diff** 是唯一的節點間負載。不在 PCIe 上做張量切割——riser 通道上零管線並行，因為傳輸一份 4,096-token 檢查點 diff 比傳輸 KV-cache 分片更便宜。
- 預算維持角色各自獨立：每個節點保留自己的 `[!CONSTRAINTS]` token 上限與 chunker 行為；Dispatcher 的 HardwareFit 因素把步驟路由到能完整容納它們的節點。

## 12. Squad 與聯邦（v0.4.0）

- **階層式 4–6 節點 Squad**：每個 Squad 一位 Architect，Workhorse/Distiller 角色複寫，Sentinel 共用。失敗時的角色晉升、以及節點加入或離開時的重新平衡。
- **條件式 `[!RACE: n=2]`**：對於模糊的步驟，把同一步驟分派給兩個節點；Sentinel 裁決，只有勝出的 diff 進入佇列——競速是條件式的而非預設，因此成本保持有界。
- **`DRAINING_NODE` ⏳ Finish & Leave**：被要求離開的節點完成進行中的步驟，然後發布即時倒數 ETA，同時 Dispatcher 圍繞它重新計分佇列。無搶占、無孤兒步驟。

## 13. Shadow Architect（v0.4.0–v0.5.0）——當機容錯移轉

待命節點可以在不遺失 context 的情況下接手 Architect 工作階段：簽章的 `#shadow=` invite token（沒有 token，就沒有 shadow）；30 秒心跳租約（未重新簽章則狀態被回收）；增量加密 delta 同步（僅 <10 KB JSON diff，端對端——shadow 絕看不到原始 secrets）；主節點超過租約而靜默時的 **STANDBY_ARMED** 自動恢復；以及原 Architect 回來時的 **PRIMARY_ONLINE_RECLAIM** 優先交還（shadow 像任何 `DRAINING_NODE` 一樣排乾）。

## 14. 訊號與憑證（v0.5.0）

- **$0 訊號**：P2P 優先、Tailscale 備援、Cloudflare Worker 最後手段——協調絕不需要付費基礎設施。
- **2-of-2 ZK 憑證**：sender 與 receiver 節點都為每個分派的步驟產生可驗證憑證；Squad 可以在不信任任何單一節點之話語的情況下證明某步驟執行過。

## 15. 安全、審核與統一 PWA（`/deck` + `/arena`）

一個 PWA，兩個介面：**/deck**（Fleet Command Deck——操作你的 Squads）與 **/arena**（各角色排行榜與對戰檢視）。

### 房間政策 Manifest

每個房間事先宣告其規則：`minContextTokens`（低於門檻的加入者自動降級為觀眾）、`localOnly`（該房間無雲端層級出口），以及節點預算在工作階段中下降時的 `auto-downgrade` 行為。

### 審核階梯

- **Rookie Probation**：新成員在唯讀／限制分派的期間運行。
- **Freeze Dispatch**：管理員可立即凍結房間佇列（事件應變而不踢走任何人）。
- **Spectator** 模式、**Manual Kick**，以及基於門檻的 **Auto-Kick**（例如 Meta-Observer 反覆標記 THRASHING）。
- **Ed25519 + 指紋封禁**：綁定到裝置指紋而不僅是帳號——同一硬體上的新帳號無法洗白封禁。

### 選擇性加入的 INPUT_LEASE 遠端控制

房間主機可以授予輸入介面的暫時控制權：

- **PID focus lock**——租約綁定到程序 ID；失去焦點即結束。
- **Ghost cursor**——遠端輸入算繪為獨立游標，絕不冒充本機使用者。
- **HUMAN_PRIORITY_PAUSE**——任何本機按鍵／移動立即暫停遠端租約；批次化的 `[!REQUEST_ACCESS]` 提示加上具有 7 天 TTL 的 **Grants Manager**，意味著永遠沒有永久性遠端存取。

### /arena 排行榜

各角色排行榜（Architect / Scout / Workhorse / Verifier / Observer），每個角色的 **Apex 徽章上限為 250 / 500 / 2,500** 勝，外加 **MVP & Clutch Save ticker**。Sentinel 基於設計被排除在 MVP 計分之外：裁判不參賽。

## 16. v0.4.5 → v0.6.0 核心——director、ledger、租約、駕駛艙、法定人數、cartridge、對比式記憶

以下所有模組均已實作並通過測試（`tests/v045-*`、`tests/v050-*`）：

- **Voice Co-Director**（`extension/voice-director.js`）——從 AI 回覆解析 `[!SAY:]` / `[!ASK_VOICE:]`；發聲之前對每句話去識別化；runner 提供簽章的 `/audio/speak` + `/voice/note` 接縫。
- **Grand Ledger**（`extension/grand-ledger.js`）——把共享檢查點結合成 project → pinned-first 樹狀結構，並具有去重的 per-project roll-ups。
- **Antibody Store**（`extension/antibody-store.js`）——Sentinel 失敗特徵在重啟後存活；≥2 次失敗建議 heal，≥4 次隔離該步驟。
- **Bandit Router**（`extension/bandit-router.js`）——在有邊界的 telemetry log 上做 UCB1 模型選擇。
- **Lease Manager**（`runner/lease-manager.mjs`）——檔案範圍的多人大租約；衝突回應 `409 LEASE_CONFLICT`；預設 TTL 15m。
- **Time-Lapse Ledger**（`extension/timelapse-ledger.js`）——Sentinel PASS 裁決的有邊界視覺回放。
- **v0.5.0 Pass 1 新增**：持久 TOFU 釘選（`tofu-pins.mjs` → `known-peers.json`，0600，僅 CLI `--unpin`）、Discord 自動閃避（`audio-bridge.mjs`）與環回閘道的唯讀 Web 駕駛艙 PWA（`/deck`）。
- **v0.5.0 Pass 2 新增**：法定人數閘（`quorum-gate.mjs`，破壞性路徑絕不自動核准）、自適應換擋模式（`shift-scheduler.mjs`、`[!SHIFT_ROLE]`、0600 帳本 + 斷路器）、簽章 Skill Cartridge（`cartridge-loader.mjs` + `fence.js`）、目錄、`v050-routes.mjs`、`npm run setup`。
- **v0.6.0 新增**（`tests/v060-*`，全數通過）：單調能力封套；無圍欄 `[!STAGE_HANDOFF]` + `/deck` Raw Handoff Vault；Smart-Quote 與完整性輸出保衛；`[!API_LOCK]` 契約保衛；無上限 Architect archive（`architect-memory.mjs`）附對比式 top-2 `{antiPattern, fixPattern}` 潛能蒸餾與 Ed25519 簽章 cartridge 匯出（`POST /architect/cartridge/export`）；當機續跑步驟日誌（`step-journal.mjs`）；多分頁雲端 slot 路由 + DOM 接力（`tab-orchestrator.js`、`v060-routes.mjs`、`v060-pass2-routes.mjs`）；Selector Doctor；`/arena` 跑分器；`POST /project/scan`；`POST /doctor/repair`；`npm run invite --stream`。

## 17. 檔案地圖（v0.6.0）

```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director,
                      grand-ledger, antibody-store, bandit-router, timelapse-ledger,
                      popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generated 16/32/48/128 PNGs), triad.svg, logo-t.svg (README banner)
runner/               truncador-runner.mjs + sentinel-gate.mjs + session-deck.mjs
                      + node-registry.mjs + tofu-pins.mjs + zk-peer-auth.mjs
                      + sandbox-runner.mjs + lease-manager.mjs + deck-routes.mjs
                      + observer-probe.mjs + quorum-gate.mjs + shift-scheduler.mjs
                      + cartridge-loader.mjs + directory-client.mjs + v050-routes.mjs
                      + architect-memory.mjs + step-journal.mjs
                      + v060-routes.mjs + v060-pass2-routes.mjs (127.0.0.1:4815)
scripts/              audit.mjs, doctor.mjs, setup.mjs, tune.mjs, invite.mjs,
                      bump-version.mjs, build-chromium/firefox.mjs
tests/                31 test files — node --test tests/
README.md             user guide + cheat-sheet (this doc set)
ARCHITECTURE.md       this file
RECIPES.md            hands-on rig recipes
```
