> 🌐 [English](../RECIPES.md) · [README](README.zh-TW.md)

# Truncador — Recipes

從單人書桌到好友群運算小隊（compute squad）的實作設定——已上線的部分如實標記，路線圖尾部指向 [ARCHITECTURE.md](ARCHITECTURE.zh-TW.md)。

---

## 硬體 → 模型配對（直接複製貼上）

三個經過驗證的 VRAM 等級對應到堆疊角色。每個伺服器都綁定 `127.0.0.1`；Sentinel 閘道將提示詞上限設在每個角色的預設預算。

| VRAM | 機組 | 堆疊角色 | 模型 | 預算 |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` 或 `Qwen3-4B`（Q4） | ≤1,800 tok 預設 |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`；推薦 `Qwen4-35B-A3B` `UD-Q4_K_XL` | ≤4,096 tok 預設 |
| 24 GB | 2× RTX 3060 | 本機 Architect + 平行 Workhorses | `Qwen4-35B-A3B` `UD-Q4_K_XL` 拆分到兩張卡；Workhorses `Qwen2.5-Coder-14B` ×2 | 8,192 ctx / ≤4,096 tok |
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

### Host / Sidecar 層級與過熱容錯移轉（v0.3.0 Pass 4）

三個擴充層級、一個艦隊視圖——👑 **Host** 是運行 runner 的機器（127.0.0.1:4815）；🛰️ **Sidecars** 是你 LAN/Tailscale 網狀網路上的 peer 機器，透過 Ed25519 ZK 交握註冊（原生 node:crypto；`POST /nodes/zk-challenge` → 簽章 → `POST /nodes/zk-verify` → 5 分鐘 token）。

| 層級 | 機組 | 執行內容 |
|---|---|---|
| 👑 Host | Ryzen 7 5800X3D + RTX 4070 Ti 12GB 桌上型 | Runner 常駐程式 + llama-server（Architect / Workhorse） |
| 🛰️ Sidecar | GTX 1080 8GB LAN/Tailscale 機器 | `TRUNCADOR_NODES` peer；Verifier / Scout 角色 |
| 🛰️ Fleet | 2+ sidecars | `selectNodeForRole()` 扇出；單 slot 機器保持序列執行 |

- **過熱看門狗**：任何回報 `gpuTempC` 超過 82 °C 的節點都會被自動繞開路由（`fallbackReason: "thermal_throttle"`）；doctor/popup 以 ⚠️ 標記過熱節點。

---

### v0.5.0 → v0.6.0 —— 一條命令到就緒堆疊

`npm run setup` 一次性跑完硬體調校器與堆疊體檢（GPU 档位、llama-server 計劃、
`/deck` URL）；隨後 `http://127.0.0.1:4815/deck` 開啟 Web 駕駛艙——SSE
Sentinel/Antibody 即時串流、租約板、Time-Lapse 拖曳條、Topology/Briefing 檢視。

- **自適應換擋模式**（`[!SHIFT_ROLE]`）在 VRAM 壓力下熱交換 Workhorse ↔
  Architect——0600 工作階段帳本、2,400-token 上限、斷路器。
- **法定人數與漸進式雲端救援**：破壞性步驟需 2-of-2 法定人數；失敗按
  本機 → 雲端（去識別化）→ 人工升級，絕不靜默重試。
- **v0.6.0**：當機續跑步驟日誌、`/arena` 跑分器、對比式 Top-2 教訓蒸餾 +
  簽章 cartridge 匯出（`POST /architect/cartridge/export`）。

---

## Recipe 1 — 單人：RTX 4070 Ti 12GB + 前沿雲端 Architect

**今日已上線。**參考設定：RTX 4070 Ti 上的本機 Workhorse、前沿雲端模型作為 Architect，由 Truncador 將兩者黏合。

### 硬體與角色

| 角色 | 模型 | 位置 | 預算 |
|---|---|---|---|
| Architect | 前沿雲端（規劃） | Cloud | n/a——僅規劃 |
| Workhorse | 本機 12GB 模型 | RTX 4070 Ti | 4,096 tokens 預設 |

### 精確的測試與建置工作流程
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

### 工作階段迴圈

1. 開啟 popup（`Alt+T`）。Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`。這會寫入 `[!CONSTRAINTS]` 並武裝 chunker 預算。
2. 把雲端 Architect 的計畫貼進 Workhorse 分頁。若超過 4,096 tokens，**Chunk & Send** 會將其拆成 `[CHUNK i/N]`（自動模式延遲 1.5s；🛑 或 `Alt+Shift+K` 可在串流中途取消）。
3. 每個 QA 步驟都經過 runner 上的 Sentinel 閘道：PASS 保持靜默，FAIL 產生 ≤180-token 的已去識別化憑證。同一 `stepId+diffSignature` 連續失敗兩次 → `ESCALATION_REQUIRED`（3-Strike 規則）。
4. 關閉工作階段前：**Deep Save**（≤1,200-token 結構化 schema）或 **Compact Send**（≤180 tokens）。隔天把交接貼進新的 context——`[!STATELESS]` 讓模型重新閱讀而非信任記憶。
5. 若 AI 交接覆寫了你儲存的預設，頂部停靠的 **AI Override HUD** 會出現在；鎖定的軸受到保護，且一切都會自動回滾。

---

## Recipe 2 — 混合多 GPU 機組（mining-riser 友善）

**已上線核心 + 路線圖尾部。**節點註冊表、🔒 Locked / 🔄 Dynamic 角色路由與 `--network=none` Saboteur 沙箱均已上線（ARCHITECTURE.md §10）；透過 `CUDA_VISIBLE_DEVICES` 的連接埠／角色釘選（§11）是剩餘的路線圖——聯邦黏合劑尚未出貨。

**機組：**RTX 4070 Ti 12GB（x16）+ RTX 3060 12GB（x4 riser）+ GTX 1080 8GB（x1 riser）。三種不同的 VRAM 等級、三種 PCIe 通道寬度——重點在於 Truncador 將它們視為*三個節點*，而不是一塊 GPU。

### 已上線的節點叢集

Peers 來自 `TRUNCADOR_NODES`（JSON 陣列或逗號分隔 URL）或 `~/.config/truncador/nodes.json`，透過線路探測（`GET /health` + llama-server `/props`），並由 runner 在 `GET /nodes` 上提供：
```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

`selectNodeForRole()` 隨後確定性路由：在線且有空閒 slot 並提供該角色的節點、locked 專家先於 dynamic 備援，平手時以較多空閒 slot 再看 id 決定。在 popup 的 **Node Cluster** 面板（Pro → Bridge）中將任何節點在 🔒 Locked 與 🔄 Dynamic 之間切換，透過 HMAC 簽章的 `POST /nodes` 註冊／移除 peers，並用 `node scripts/doctor.mjs` 對堆疊做健康檢查。

### 透過 `CUDA_VISIBLE_DEVICES` 的角色釘選
```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

讓混合硬體得以運作的規則：

- **不在 PCIe 上做張量切割。**唯一的節點間負載是 <10 KB JSON diff（檢查點、憑證、步驟結果）。riser 通道的延遲絕不觸碰模型權重。
- **預算維持角色各自獨立。**Turing 節點保留 1,800-token 預設並積極切塊；Dispatcher 的 HardwareFit 因素只把大步驟路由到 4070 Ti。
- **Verifier 放在最弱的卡上沒問題**——QA 步驟是命令執行，不是生成。把 Saboteur（`--network=none` 混沌重播）留在 1080 上：它只需要證明離線劣化，如此而已。
- **無管線並行。**一份 4,096-token 檢查點 diff 只花數 KB；跨 x1 通道的 KV-cache 分片則永遠每 token 多花數毫秒。

---

## Recipe 3 — 夜間 Away Mode 與 Saboteur → Audit → Modularize

**已上線（v0.2.3+）。**你離開；Squad 在邊界內持續工作，只在需要決定時才通知你。

### Away Mode 機制

- **cwd 鎖定的 stdin 介面**：每個 spawn 的工作階段都釘選到其工作目錄（`POST /session/launch`），並透過 stdin slash commands 供料——沒有任何步驟可以闖進另一個專案的樹。
- **Auto-KV Reset**：當節點的 context 超過其預算時，它從最後一次 Deep Save 硬性重設，而非靜默劣化。
- **Diff-Hash Loop Breaker**：雜湊每個提議的 diff；步驟內的雜湊重複即為自動失敗（這就是已上線 2-Turn Escalation 斷路器的 `diffSignature` 那一半——Away Mode 只是讓它無人值守）。
- **Atomic WIP Commits**：每個被接受的步驟都以自己的 commit 落地，因此夜間當機最多只損失一個步驟。
- **⏸ Pause & Shelve → ▶ Resume**：把整個佇列暫存到磁碟；早上從最後一個檢查點恢復。
- **VRAM Yield + Anti-Cheat Safe-Mode**：在讓出 VRAM 之前，節點會檢查點並驗證自己的狀態雜湊；`yieldOnApps`（遊戲啟動器、算繪任務）自動暫停合成輸入＋擷取——反作弊系統看到的是閒置的瀏覽器。

### 你不在時的核准流程
```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

在核准之前什麼都不執行；佇列凍結（Freeze Dispatch）而非靠猜測。

### Saboteur → Audit → Modularize 迴圈

1. **Saboteur** 在 `--network=none` 沙箱中重播昨晚的檢查點，並記錄每一次當機、卡死與靜默劣化。
2. **Audit**：分類憑證——每一張已經 ≤180 tokens 且已去識別化，所以稽核是閱讀練習，不是考古挖掘。
3. **Modularize**：任何在破壞下失敗兩次的模組都被拆分，直到每一塊都符合 ≤350 LOC 上限*且*能乾淨通過一次 saboteur 重播。小檔案就是解方；上限強制實踐它。

### 敵對實驗的一次性沙箱

- **Saboteur 重播**在 `--network=none` 容器*與*一次性 `git worktree`（`git worktree add --detach /tmp/sab-replay HEAD`）中執行：重播得到自己的 checkout，而 `git worktree remove --force` 將其銷毀——被破壞的樹絕不觸碰你的工作副本。
- **`[!LANG_ADVISOR]` PoC 基準**：語言／函式庫決策由隔離的 `/tmp/truncador-poc-*` 目錄中免持久概念驗證（proof-of-concept）定案；只有數字回到佇列，repo 絕不被寫入。

---

## Recipe 4 — 好友群運算小隊與 spot 租用池化

**已上線邀請流程 + v0.6.0 閘道。**四個朋友、四台機組（外加偶爾租用的 spot GPU），一個有公平記帳的 Squad。

### 今日已上線：鑄造邀請，朋友一行命令加入
```sh
# Host: mints a base64url token (host URL, node id, ZK keypair, runner secret,
# expiry) + prints the join line; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Squad formation

- 階層式 4–6 節點 Squad（ARCHITECTURE.md §12）：一位 Architect（誰有前沿訂閱誰來）、跨機組複寫的 Workhorse/Distiller、一個共用的 Sentinel。節點失敗時的角色晉升：乾淨的 Distiller 在該工作階段被晉升為 Workhorse。
- 訊號是 $0：P2P 優先、Tailscale 備援、Worker 最後手段。

### Spot 租用 GPU 池化——讓借來的硬體變安全

租用的 spot GPU 預設不受信任。兩種機制約束它們：

- **Blind Receipt**：renter 節點執行步驟，只回傳已去識別化的憑證（≤180 tokens，cloud 層級）加上一個 diff 雜湊——去識別化在任何東西越過線路之前就剝除金鑰、PII 與網路識別碼。
- **`idleShutdownMinutes`**：每個池化節點在佇列靜默 N 分鐘後自動釋放，因此被遺忘的 spot 執行個體計費的是分鐘而非夜。釋放是 `DRAINING_NODE` ⏳ Finish & Leave：進行中的步驟完成、倒數 ETA 發布、佇列圍繞它重新計分。

### Shadow Architect 當機容錯移轉（v0.5.0）

工作階段中，Architect 的機器掛了。待命者零重新輸入地接手（ARCHITECTURE.md §13）：

1. 待命者持有簽章的 `#shadow=` invite，以 30 秒心跳租約同步 <10 KB 加密 JSON delta。
2. 主節點超過租約而靜默 → 待命者從最後同步的檢查點自我晉升（**STANDBY_ARMED** 自動恢復）。
3. 主節點回來時，**PRIMARY_ONLINE_RECLAIM** 優先交還控制權；前主節點像任何離開中的節點一樣排乾。
4. 在 v0.5.0，雙邊為每個分派的步驟產生 **2-of-2 ZK 憑證**，因此 Squad 可以在不信任任何單一成員之話語的情況下證明什麼執行過——以及在哪裡（哪種硬體）執行。

### Hot-Swap Cluster Playbook（v0.4.0 Pass 2C）

工作階段中替換 peer 機組——硬體故障、spot 回收、升級——而不遺失角色覆蓋：

1. **Drain the leaver。**HMAC 簽章的 `POST /nodes`，內容為 `{"action":"remove","id":"rig-3060"}`（簽章工具：`scripts/invite.mjs`）。`selectNodeForRole()` 立即重新計分——dynamic 備援覆蓋該角色；進行中的步驟完成或改道。
2. **Stand up the replacement。**啟動它的 runner，然後用鑄造的 invite 加入：`node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815`（zk 交握 → 註冊）。SSE `event: nodes` 在每個 observer 上確認。
3. **Identity swap = TOFU rejection。**以不同的 Ed25519 金鑰重用已知 id 會讓 `POST /nodes` 失敗 → `400 … Ed25519 key mismatch (TOFU pin)`。透過頻外（out-of-band）驗證新指紋，然後透過 registry API `unpin(id)`，或重啟 runner 取得新 pins——基於設計不存在 HTTP unpin 路由。
4. **Verify & prove。**`node scripts/doctor.mjs` + 簽章的 `GET /nodes?probe=0`（角色／slot，不重新探測）；`npm run audit:logs` 驗證每次 register/remove/reject 的鏈式軌跡——把 head mac 記錄到機組之外（SECURITY.md）。

---

## Recipe 5 — AI Game Dev + 本機 Audio/SFX Worker 與 $5 Co-op 伺服器

**已上線工具（v0.4.0）+ 路線圖 v0.3.0。**與 Squad 一起出貨一個小型 co-op 遊戲：程式碼保持模組化、每個素材都通過確定性閘道，而唯一租用的硬體是一台承載權威對戰的 $5/月 VPS。

### 今日已上線：tune、bootstrap 與 Game Dev lint 閘道
```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

🎮 **Game Dev** popup 預設（Pro → Hardware Auto-Configure）把相同的規則注入 `[!CONSTRAINTS]`：`gamedev=strict no_per_frame_alloc one_system_per_file`。

### 模組化實體腳本（每個 ≤350 LOC）

遊戲邏輯以一個檔案一個 entity/system 存放——`player.gd`、`enemy_spawner.gd`、`net_sync.gd`——每個都在全 repo 的 350 LOC 上限之下，因此 Cartographer 絕不標記巨石檔案，且每次 Saboteur 重播都保持便宜。Godot `.gd` 檔案像其他所有檔案一樣被掃描。

### Observer 影格 QA + Saboteur 模糊測試

- **Observer**（`[!VISUAL_ASSERT]`）：在每個被接受的步驟之後抓取影格並斷言不變量——玩家在地面上、沒有穿牆、HUD 已算繪、沒有黑框。失敗的斷言是 ≤180-token 的已去識別化憑證，與任何其他 QA 步驟相同。
- **Saboteur** 在 `--network=none` 沙箱中重播輸入／物理混沌：載入期間的按鍵 spam、10× dt 尖峰、注入 netcode 模擬的封包遺失。離線劣化必須被*證明*，而非假設（Recipe 3 的迴圈）。

### Audio/Asset Worker + 確定性 Sentinel 閘道

一個專屬的 Audio/Asset Worker 節點算繪 SFX 並 bake 素材；Sentinel 閘道在非確定性輸出進入 repo 之前就拒絕它。檢查是純數學——沒有模型呼叫、位元組穩定的輸入：

- 每個片段類別的 RMS 在 −24…−6 dBFS 之間（SFX 比環境音更響）。
- LUFS-I 在類型目標的 ±1 LU 之內；true-peak ≤ −1 dBTP。
- 時長在規格 ±5% 之內；`.wav`/`.ogg` 容器＋編解碼器已驗證。

使 RMS 偏移 0.1 dB 的重算繪會通不過閘道——這意味著*生成器*是非確定性的。修好 seed，而不是素材。

### Co-op 伺服器：$5/月 VPS 或每場對戰的臨時執行個體

唯一租用的部分是一台輕量的**確定性**權威伺服器（tick 鎖定、seed 驗證狀態），跑在 $5/月 droplet 級 VPS 上。朋友透過 Tailscale 或直連連接埠加入；伺服器絕不持有 secrets——Blind Receipt 語義適用於每個池化節點。對於以對戰為主的玩法，臨時 spawn 它，並在最後一位玩家離開時拆掉（`idleShutdownMinutes` 風格）：按小時計費，而非按月。
