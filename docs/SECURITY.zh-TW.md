> 🌐 [English](../SECURITY.md) · [README](README.zh-TW.md)

# Truncador — 安全模型（v0.6.0）

Truncador 是一個本機優先、零依賴的瀏覽器擴充功能，用於 AI context 壓縮，外加一個選擇性的本機 runner 常駐程式與多節點叢集。本文件是其安全態勢的可稽核摘要。

## 12 層縱深防御安全地圖（v0.6.0）

四個信任區、十二個層級——任何單層被突破，其後的防線依然屹立：

| 信任區 | 層級 |
| --- | --- |
| 🟢 **區 1 — 瀏覽器**（擴充頁面與內容腳本） | **L1** 精確站点主機白名單 + 點擊授權的可選來源 · **L2** 零動態 HTML sink + `'self'` CSP，無 inline/eval · **L3** 分層去識別化器在儲存、剪貼簿或匯出*之前*清洗金鑰 |
| 🔵 **區 2 — 環失常駐程式**（`127.0.0.1:4815`） | **L4** 環回綁定 + Host 標頭閘道（`403 HOST_REJECTED`） · **L5** HMAC-SHA256 請求簽章、≤60s 重放視窗、`timingSafeEqual` · **L6** 雜湊鏈附加式稽核日誌（篡改*可證*） |
| 🟣 **區 3 — 艦隊網格**（LAN / Tailscale peers） | **L7** Ed25519 TOFU 金鑰釘選，持久化 0600 `known-peers.json` · **L8** 256 KB 探測體上限 + peer 後設資料 ANSI 剝離 · **L9** Rootless Saboteur 沙箱：`--network=none`、唯讀倉庫、512 MB / 1 CPU / 30s |
| 🟠 **區 4 — 執行閘道**（v0.5.0 → v0.6.0） | **L10** 2-of-2 法定人數閘：破壞性路徑（`.truncador/`、金鑰、認證）絕不自動核准 · **L11** 簽章 Skill Cartridge：Ed25519 驗證，`fence.js` 中和不可信指令，可執行鍵硬性拒絕 · **L12** 可選加入的目錄僅存後設資料，Ed25519 簽章心跳，僅限 https/環回端點 |

橫切不變量：執行期零 npm 依賴（僅 Node 內建模組）、確定性雜湊發布（`SHA256SUMS.txt`），以及每次 spawn 都 `shell: false`——由 `npm run audit` 閘道 1–10 在每次發布時強制。

## 威脅模型——擴充功能

| 威脅 | 緩解措施 |
| --- | --- |
| 擴充功能讀取任意網站 | `host_permissions` 中的嚴格 AI 網站白名單（`chatgpt.com`、`claude.ai`、`gemini.google.com`、`chat.deepseek.com`）加上 `activeTab`。其他任何網站都需透過 `optional_host_permissions`（`https://*/*`、`http://localhost/*`、`http://127.0.0.1/*`）的明確 per-origin 授權，以及 "Enable on Current Site" click-to-grant 流程。 |
| Secrets 外洩至儲存體／剪貼簿／匯出 | `redactor.js` 在任何內容被持久化到 `chrome.storage.local`、複製到剪貼簿或匯出**之前**，即去除 API keys、Bearer/JWT tokens、SSH 與 PGP 私鑰區塊、通用 secret 賦值，以及家目錄使用者名稱（`/home/<user>` → `/home/Guest`）。每次去識別化都回傳 `{ redactedText, redactionCount, matchedRules }`，因此 *Preview Raw Payload* 檢視器會顯示精確統計。 |
| 注入 HTML 造成的 DOM XSS | 零 `innerHTML` 政策：所有動態 UI（popup 與 content script）僅以 `document.createElement` + `textContent` 建構。這也讓 Trusted Types CSP 頁面（例如 Gemini）不會封鎖注入。`extension/` 中任何地方都沒有 `outerHTML`、沒有 `insertAdjacentHTML`。 |
| 巢狀 code fences 造成的提示詞／檢查點損壞 | `protocol.js#wrapSafeMarkdownFence` 計算負載中最長的反引號序列，並以最長序列多一個 tick 的 fence 包裹它（`maxRun + 1`，最小 3），因此巢狀 ```` 區塊絕不破壞檢查點複製氣泡。 |
| 供應鏈／遭篡改的 release | 建置是無依賴腳本；release 以確定性方式打包，且每個 artifact 都經雜湊寫入 `dist-releases/SHA256SUMS.txt`（SHA-256）以供驗證。 |
| 資料外洩 | 擴充功能自身不發任何網路呼叫。所有狀態存放在 `chrome.storage.local` / `sessionStorage`；備份僅為使用者啟動的檔案下載。 |

## 威脅模型——runner 與節點叢集（v0.3.0 → v0.4.0 Pass 2C）

選擇性的本機 runner（`runner/truncador-runner.mjs`，預設 `127.0.0.1:4815`）暴露稽核日誌、節點註冊表與工作階段路由。它按「每個請求都敵對」的方式加固：

| 威脅 | 緩解措施 |
| --- | --- |
| 對 daemon 的 LAN / drive-by 存取 | 預設僅綁定 loopback，加上 Host-header 白名單閘道——其他一律得到 `403 HOST_REJECTED`（並受稽核）。Slowloris 式的停滯請求會在 idle timeout 上限處死亡。 |
| 未簽章或重放的請求 | 每個非 GET 路由都要求 `X-Truncador-Sig`：以 timestamp + method + path + body 計算的 HMAC-SHA256，金鑰為持久 0600 secret（`~/.config/truncador/runner.secret`，僅經 `--rotate-secret` 更新），經頻外分發（invite 交握）。超出 ≤60 s 視窗的 timestamp 被拒絕；比較採 `timingSafeEqual`。失敗回傳 `401 BAD_SIGNATURE` 並受稽核。 |
| 偽造／超載的 peer 探測回應 | `node-registry.mjs` 透過 `readCappedJson` 串流處理探測內文，並設 256 KB 硬上限（`MAX_PROBE_BODY_BYTES`）——無邊界或敵對的 JSON 內文會中止該次探測（節點從容降級、保持在線），而非耗盡記憶體。 |
| 透過節點後設資料的終端機逃脫注入 | Peer 提供的 `id`、`url`、`label` 與 `gpu` 字串在正規化之前經過 `stripAnsi()`（CSI/OSC/孤立 ESC 移除、定點運算），因此 ANSI 負載絕不可能在 `/nodes` 輸出或終端機日誌中再現。 |
| 節點身分置換（MITM 重新註冊） | Ed25519 **TOFU 金鑰釘選**：某個 id 首次見到的 `publicKey`（88 個 hex 字元 = SPKI DER）被釘選；之後以不同金鑰的 upsert 會拋錯，並在 `POST /nodes` 上浮現為 `400`。自 v0.5.0 起釘選持久化到 `~/.config/truncador/known-peers.json`（0600，路徑可用 `TRUNCADOR_KNOWN_PEERS_PATH` 覆蓋），重啟無法洗白金鑰交換；移除僅是運維動作（頻外指紋驗證後 `invite.mjs --unpin <nodeId>`）——刻意**沒有 HTTP unpin 路由**。 |
| 稽核日誌篡改（編輯／刪除／重複／重排） | 每行稽核記錄都以 HMAC 雜湊鏈結：`{ chain: { prev, mac } }`，其中 `mac = HMAC-SHA256(auditKey, prev + "." + body)`（`runner/audit-chain.mjs`）。驗證會沿著一個輪換世代檢查，並回報第一條斷掉的行。見下方限制——這是篡改*證據*，而非預防。 |
| 金鑰檔案混淆 | 鏈金鑰是專屬的穩定 secret（預設 `runner/audit/audit.key`，權限 0600、gitignored；`TRUNCADOR_AUDIT_KEY` 環境變數優先）——刻意**不同於** runner secret，後者可輪換（`--rotate-secret`）而無法錨定一條鏈。現有的金鑰檔案損壞時 fail closed，而非靜默開一條新鏈。 |

### 稽核鏈語義（對它能證明什麼務求精確）

- **嚴格**：內部的 `prev`/`mac` 連結。編輯、刪除、重複、重排或插入任何一行都會斷鏈，驗證會回報精確的檔案＋行號＋原因。鏈只在持久化寫入之後才推進，因此失敗的 append 絕不留下缺口。
- **軟創世（Soft genesis）**：輪換會覆寫 `<name>.1.jsonl`，因此經過兩次輪換後，存活的 head 合法地接續一段已遺失的歷史。這與被刪除的歸檔無法區分，並回報 `fromGenesis:false`（CLI WARN）而非失敗。歸檔 `runner/audit/` 可恢復完整的創世覆蓋。
- **升級注意事項**：legacy 未鏈結的 `audit.jsonl`（pre-v0.4.0）在啟用鏈結後會驗證失敗——升級時刪除或輪換它一次。

## v0.5.0 附錄——法定人數、換擋、彈藥盒與目錄

- **2-of-2 法定人數閘**（`runner/quorum-gate.mjs`）：破壞性工作需 Architect + Sentinel 一致（PASS/FAIL/TIMEOUT）；破壞性路徑模式（`.truncador/`、金鑰、認證）從自動核准中硬性拒絕。
- **漸進式雲端救援**：失敗的本機步驟按 Tier 1 本機 → Tier 2 雲端（僅去識別化負載）→ Tier 3 人工升級，絕不靜默重試。
- **自適應 VRAM 換擋模式**（`[!SHIFT_ROLE]`、`runner/shift-scheduler.mjs`）：VRAM 壓力下在節點間熱交換 Workhorse ↔ Architect，附 0600 工作階段帳本、2,400-token 上限與斷路器。
- **簽章 Skill Cartridge**（`runner/cartridge-loader.mjs`）：`truncador-pack.json` 僅在 Ed25519 驗證通過後載入；不可信指令被 `fence.js` 中和，可執行鍵硬性拒絕。
- **持久 TOFU 釘選 + Discord 自動閃避 + Web Cockpit**：`known-peers.json`（0600）跨重啟存活；語音期間自動壓低媒體音量；`/deck` 唯讀駕駛艙經環回閘道、零金鑰。

## v0.4.5 附錄——語音、租約與免疫記憶

- **Voice Co-Director 去識別化**：`[!SAY:]` / `[!ASK_VOICE:]` 話語在合成之前經過 redactor；原始 secrets 絕不能觸及揚聲器或簽章的 `/audio/speak` 接縫（像每個非 GET 路由一樣受 HMAC 閘道保護）。
- **檔案所有權租約**（`runner/lease-manager.mjs`）把併發編輯變成明確的 `409 LEASE_CONFLICT`，而非靜默輾寫；TTL 有界（預設 15m、最大 60m），因此過世的隊友絕不永遠鎖住某個範圍。
- **抗體隔離是 fail-closed**：觸發 ≥4 個失敗特徵的步驟在其可能燒掉更多 tokens 或再次暴露已去識別化內容之前就被隔離。

## Manifest 與打包閘道（`scripts/audit.mjs`，透過 `npm run audit` 執行）

十道自動化閘道強制執行硬約束；與安全相關的是：

- **Gate 2**——extension/、runner/ 與 scripts/ 中零動態 HTML sinks（`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`）。
- **Gate 8**——無 shell 逃生門：runner/ 或 scripts/ 任何地方都零 `shell: true` spawn 選項、零直接子行程 exec sinks。
- **Gate 9**——manifest CSP 存在於 `content_security_policy.extension_pages` 之下，預設為 `'self'`，無 `'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'`，且 `connect-src` 讓 loopback runner 保持可達（`127.0.0.1` + `localhost`）。
- **Gate 10**——必要的 `host_permissions` 必須是精確網站；host-part 萬用字元（`<all_urls>`、scheme://host-star）僅允許出現在 `optional_host_permissions` 之下。

## 不變量（由審查＋測試強制執行）

1. **無動態 HTML sinks。**在 `extension/` 內 grep `innerHTML`、`outerHTML`、`insertAdjacentHTML` 必須回傳空。
2. **先去了識別化再持久化／顯示。**每次儲存體寫入、剪貼簿寫入、備份匯出與負載預覽都經過 `TruncadorRedactor`。
3. **原始 secrets 絕不記錄日誌。**不對使用者負載做 `console.log`；僅允許記錄計數與規則名稱。
4. **確定性打包。**`scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` 產生相同的檔案集合並寫入 `SHA256SUMS.txt`。
5. **零 runtime npm 依賴。**全 repo 僅用 Node.js 內建模組（`crypto`、`fs`、`path`、`http`）。

## 資料流
```
  popup.html/popup.js ──messages──▶ background.js (service worker / event page)
        │                              │
        │ redactor.js (save/export)    │ commands: Alt+Shift+C / Alt+Shift+S
        ▼                              ▼ tabs.sendMessage (+ scripting fallback)
 chrome.storage.local ◀──────── content.js (AI hosts only)
                                    │      │
                          selectors.js   protocol.js / i18n.js
                          (DOM finders)  (tags, fences, labels)
```

- `popup` ↔ `background`：設定、貪睡鈴聲、檢查點請求。
- `background` ↔ `content`：capture/checkpoint/insert-prompt 訊息；content script 永遠只在白名單 origins 上執行。
- `protocol.js` 定義正典線路標籤（`[!FOCUS:]`、`[!CHECKPOINT]`、……），**永遠是英文**，與 UI 語言無關；`i18n.js` 只在地化人眼可見的標籤。

## v0.6.0 附錄——Architect memory & cartridge export

- **簽章對比式 cartridge 匯出**（`POST /architect/cartridge/export`）：僅 `weight >= 0.65` 的教訓符合資格，且每個匯出的模式在簽章*之前*都經過分層去識別化器——秘密絕不能搭包。Ed25519 私鑰來自 `TRUNCADOR_CARTRIDGE_PRIVKEY`（PEM 或 base64 seed）；若未設定，該路由會鑄造臨時金鑰對並只回傳公開的一半。匯出是 fail-closed：沒有已驗證教訓的 archive 回應 `424 NO_VERIFIED_LESSONS`，而非出貨幾乎空白的包。
- **Architect archive 隱私**：JSONL archive 住在 `~/.config/truncador/architect-archive.jsonl`，權限 `0600`，除了透過上述已驗證匯出之外絕不離開機器；`[!POTENTIAL_PATTERN]` 擷取儲存的是已去識別化的 anti/fix 模式對，而非原始記錄。
- **當機續跑步驟日誌**同樣僅限本機（loopback daemon），因此工作階段中途當機的重播不會有任何狀態越過網路。

## 已知限制（誠實清單）

1. **沒有外部錨點就偵測不到尾部截斷。**具有寫入存取權限的攻擊者可以丟掉最後幾行且不重新蓋章——鏈驗證到新尾部為止仍然通過。`npm run audit:logs` 會印出 head mac；把它記錄到機組之外（或以唯讀／離機方式提供 `audit.jsonl`）即可偵測截斷。
2. **鏈金鑰與日誌存放在同一台主機上。**root 層級的攻擊者可以兩者都讀走，並為偽造的歷史重新簽章。鏈提高了隨意篡改的門檻並提供法醫證據；它不是一套遠端 attestation 系統。
3. **TOFU pins 共用主機的信任域。**釘選自 v0.5.0 起跨重啟持久，但釘選檔案住在同一台機器上：root 級攻擊者可以讀取並替換它。對高保證艦隊請搭配頻外指紋檢查。
4. **Legacy 日誌會失敗一次。**從 pre-v0.4.0 升級：在信任驗證結果之前，刪除或輪換既有的未鏈結 `audit.jsonl`。

## 回報漏洞

安全問題請**不要**開公開 issue。經以下任一通路回報：

- ✉️ 電子郵件 **marijuanjii@gmail.com**（首選——可應要求提供 PGP），或
- 🐙 倉庫 Security 索引標籤的 GitHub **Private Vulnerability Reporting**。

請附上重現步驟、受影響版本（popup 頁尾或 `package.json`）與影響評估。預計 72 小時內確認；修復經稽核閘道落地，隨下一個修補版本發布——除非你偏好匿名，否則給予署名。
