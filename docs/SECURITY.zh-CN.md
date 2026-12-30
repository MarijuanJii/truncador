> 🌐 [English](../SECURITY.md) · [README](README.zh-CN.md)

# Truncador — 安全模型（v0.6.2）

Truncador 是一个本地优先、零依赖的浏览器扩展，用于 AI 上下文压缩，另附一个可选的本地 runner 守护进程与多节点集群。本文是其安全态势的审计就绪摘要。

## 12 层纵深防御安全地图（v0.6.0）

四个信任区、十二个层级——任何单层被突破，其后的防线依然屹立：

| 信任区 | 层级 |
| --- | --- |
| 🟢 **区 1 — 浏览器**（扩展页面与内容脚本） | **L1** 精确站点主机白名单 + 点击授权的可选来源 · **L2** 零动态 HTML sink + `'self'` CSP，无 inline/eval · **L3** 分层脱敏器在存储、剪贴板或导出*之前*清洗密钥 |
| 🔵 **区 2 — 环回守护进程**（`127.0.0.1:4815`） | **L4** 环回绑定 + Host 头门控（`403 HOST_REJECTED`） · **L5** HMAC-SHA256 请求签名、≤60s 重放窗口、`timingSafeEqual` · **L6** 哈希链追加式审计日志（篡改*可证*） |
| 🟣 **区 3 — 舰队网格**（LAN / Tailscale 对端） | **L7** Ed25519 TOFU 密钥固定，持久化 0600 `known-peers.json` · **L8** 256 KB 探测体上限 + 对端元数据 ANSI 剥离 · **L9** Rootless Saboteur 沙箱：`--network=none`、只读仓库、512 MB / 1 CPU / 30s |
| 🟠 **区 4 — 执行门控**（v0.5.0 → v0.6.0） | **L10** 2-of-2 法定人数门：破坏性路径（`.truncador/`、密钥、认证）绝不自动批准 · **L11** 签名 Skill Cartridge：Ed25519 校验，`fence.js` 中和不可信指令，可执行键硬性拒绝 · **L12** 可选加入的目录仅存元数据，Ed25519 签名心跳，仅限 https/环回端点 |

横切不变量：运行时零 npm 依赖（仅 Node 内置模块）、确定性哈希发布（`SHA256SUMS.txt`），以及每次 spawn 都 `shell: false`——由 `npm run audit` 门控 1–10 在每次发布时强制。

## 威胁模型 —— 扩展

| 威胁 | 缓解措施 |
| --- | --- |
| 扩展读取任意站点 | `host_permissions` 中的严格 AI 站点白名单（`chatgpt.com`、`claude.ai`、`gemini.google.com`、`chat.deepseek.com`）加 `activeTab`。其他一切都需要经 `optional_host_permissions`（`https://*/*`、`http://localhost/*`、`http://127.0.0.1/*`）的显式按来源授权，以及"Enable on Current Site"点击授权流程。 |
| 密钥泄漏进存储/剪贴板/导出 | `redactor.js` 在*任何*内容被持久化到 `chrome.storage.local`、复制到剪贴板或导出**之前**，就清洗 API 密钥、Bearer/JWT token、SSH 与 PGP 私钥块、通用密钥赋值以及家目录用户名（`/home/<user>` → `/home/Guest`）。每次脱敏都返回 `{ redactedText, redactionCount, matchedRules }`，因此 *Preview Raw Payload* 检查器能显示精确统计。 |
| 经注入 HTML 的 DOM XSS | 零 `innerHTML` 策略：所有动态 UI（popup 与 content script）一律用 `document.createElement` + `textContent` 构建。这也让 Trusted Types CSP 页面（如 Gemini）不会拦截注入。整个 `extension/` 中没有 `outerHTML`、没有 `insertAdjacentHTML`。 |
| 嵌套代码围栏破坏提示词/检查点 | `protocol.js#wrapSafeMarkdownFence` 计算负载中最长的反引号串，并用比它多一个 tick 的围栏包裹（`maxRun + 1`，最小 3），因此嵌套的 ```` 块永远无法破坏检查点复制气泡。 |
| 供应链/被篡改的发布版本 | 构建是无依赖脚本；发布确定性地打包，每个产物都哈希进 `dist-releases/SHA256SUMS.txt`（SHA-256）以供校验。 |
| 数据外泄 | 扩展自身不发起任何网络调用。所有状态存放在 `chrome.storage.local` / `sessionStorage`；备份仅为用户主动发起的文件下载。 |

## 威胁模型 —— runner 与节点集群（v0.3.0 → v0.4.0 Pass 2C）

可选的本地 runner（`runner/truncador-runner.mjs`，默认 `127.0.0.1:4815`）暴露审计日志、节点注册表与会话路由。它按"每个请求都是敌意的"标准加固：

| 威胁 | 缓解措施 |
| --- | --- |
| 局域网/路过式访问守护进程 | 默认回环绑定，外加 Host 头白名单门——其他一律 `403 HOST_REJECTED`（记入审计）。Slowloris 式的停滞请求会被空闲超时上限处死。 |
| 未签名或被重放的请求 | 每个非 GET 路由都要求 `X-Truncador-Sig`：对时间戳 + 方法 + 路径 + 体的 HMAC-SHA256，密钥为持久 0600 密钥（`~/.config/truncador/runner.secret`，仅通过 `--rotate-secret` 刷新），经带外渠道分发（邀请握手）。超出 ≤60s 窗口的时间戳被拒绝；比较用 `timingSafeEqual`。失败返回 `401 BAD_SIGNATURE` 并记入审计。 |
| 伪造/超大的对端探测响应 | `node-registry.mjs` 经 `readCappedJson` 流式读取探测体，硬上限 256 KB（`MAX_PROBE_BODY_BYTES`）——无界或恶意的 JSON 体会中止该次探测（节点优雅降级、保持在线），而不是耗尽内存。 |
| 经节点元数据注入终端逃逸 | 对端提供的 `id`、`url`、`label`、`gpu` 字符串在规范化之前先过 `stripAnsi()`（CSI/OSC/孤立 ESC 清除，定点迭代），因此 ANSI 负载永远不会在 `/nodes` 输出或终端日志中重新现身。 |
| 节点身份交换（MITM 重注册） | Ed25519 **TOFU 密钥固定**：某个 id 首次出现的 `publicKey`（88 个十六进制字符 = SPKI DER）被固定；之后用不同密钥的 upsert 会抛错并在 `POST /nodes` 上表现为 `400`。自 v0.5.0 起固定持久化到 `~/.config/truncador/known-peers.json`（0600，路径可用 `TRUNCADOR_KNOWN_PEERS_PATH` 覆盖），重启无法洗白密钥交换；移除仅是运维动作（带外核验指纹后 `invite.mjs --unpin <nodeId>`）——刻意**没有 HTTP unpin 路由**。 |
| 审计日志篡改（编辑/删除/重复/重排） | 每条审计行都经 HMAC 哈希链：`{ chain: { prev, mac } }`，其中 `mac = HMAC-SHA256(auditKey, prev + "." + body)`（`runner/audit-chain.mjs`）。校验追溯一个轮转代际并报告第一条断掉的行。见下文局限——这是篡改*证据*，不是预防。 |
| 密钥文件混淆 | 链密钥是专用的稳定密钥（默认 `runner/audit/audit.key`，权限 0600，已 gitignore；`TRUNCADOR_AUDIT_KEY` 环境变量优先）——刻意**不**用 runner 密钥，后者可轮换（`--rotate-secret`）、无法锚定链。已损坏的现有密钥文件会 fail closed，而不是静默另起一条链。 |

### 审计链语义（精确说明它能证明什么）

- **严格的部分**：内部 `prev`/`mac` 链接。编辑、删除、重复、重排或插入任何一行都会断链，校验会报告确切文件 + 行号 + 原因。链只在持久写入之后才前进，因此失败的追加绝不会留下空洞。
- **软起点（soft genesis）**：轮转会覆写 `<name>.1.jsonl`，所以经过两次轮转后幸存的头合法地接续一段已丢失的历史。这与被删除的归档无法区分，报告 `fromGenesis:false`（CLI WARN）而不是失败。归档 `runner/audit/` 可恢复完整的起点覆盖。
- **升级说明**：遗留的未链接 `audit.jsonl`（v0.4.0 之前）在开启链接后校验会失败——升级时删除或轮转它一次即可。

## v0.5.0 增补 —— 法定人数、换挡、弹药盒与目录

- **2-of-2 法定人数门**（`runner/quorum-gate.mjs`）：破坏性工作需 Architect + Sentinel 一致（PASS/FAIL/TIMEOUT）；破坏性路径模式（`.truncador/`、密钥、认证）从自动批准中硬性拒绝。
- **渐进式云端救援**：失败的本地步骤按 Tier 1 本地 → Tier 2 云端（仅脱敏负载）→ Tier 3 人工升级，绝不静默重试。
- **自适应 VRAM 换挡模式**（`[!SHIFT_ROLE]`、`runner/shift-scheduler.mjs`）：VRAM 压力下在节点间热交换 Workhorse ↔ Architect，带 0600 会话账本、2,400-token 上限与断路器。
- **签名 Skill Cartridge**（`runner/cartridge-loader.mjs`）：`truncador-pack.json` 仅在 Ed25519 校验通过后加载；不可信指令被 `fence.js` 中和，可执行键硬性拒绝。
- **持久 TOFU 固定 + Discord 自动闪避 + Web Cockpit**：`known-peers.json`（0600）跨重启存活；语音期间自动压低媒体音量；`/deck` 只读驾驶舱经环回门控、零密钥。

## v0.4.5 增补 —— 语音、租约与免疫记忆

- **Voice Co-Director 脱敏**：`[!SAY:]` / `[!ASK_VOICE:]` 语句在合成之前先过脱敏器；原始密钥永远到不了扬声器或签名的 `/audio/speak` seam（像每个非 GET 路由一样经 HMAC 门控）。
- **文件所有权租约**（`runner/lease-manager.mjs`）把并发编辑变成显式的 `409 LEASE_CONFLICT`，而不是静默互相覆盖；TTL 有界（默认 15m，最长 60m），死掉的队友永远不会永久锁住某个范围。
- **抗体隔离是 fail-closed**：触发 ≥4 条失败签名的步骤会在它烧掉更多 token 或再次暴露已脱敏内容之前被隔离。

## Manifest 与打包门控（`scripts/audit.mjs`，经 `npm run audit` 运行）

十道自动门控强制执行硬约束；其中与安全相关的：

- **Gate 2** —— extension/、runner/ 与 scripts/ 中零动态 HTML sink（`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`）。
- **Gate 8** —— 无 shell 逃逸口：runner/ 或 scripts/ 中任何地方都零 `shell: true` spawn 选项、零直接子进程 exec sink。
- **Gate 9** —— manifest CSP 存在于 `content_security_policy.extension_pages` 之下，默认 `'self'`，无 `'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'`，且 `connect-src` 保持回环 runner 可达（`127.0.0.1` + `localhost`）。
- **Gate 10** —— 必需的 `host_permissions` 必须是精确站点；主机部分通配符（`<all_urls>`、scheme://host-star）只允许出现在 `optional_host_permissions` 之下。

## 不变量（由评审 + 测试强制）

1. **无动态 HTML sink。** 在 `extension/` 内 grep `innerHTML`、`outerHTML`、`insertAdjacentHTML` 必须一无所获。
2. **先脱敏再持久化/显示。** 每次存储写入、剪贴板写入、备份导出与负载预览都经过 `TruncadorRedactor`。
3. **原始密钥绝不记录日志。** 不对用户负载 `console.log`；只允许记录计数与规则名。
4. **确定性打包。** `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` 产出完全相同的文件集，并写入 `SHA256SUMS.txt`。
5. **运行时零 npm 依赖。** 全仓库只用 Node.js 内置模块（`crypto`、`fs`、`path`、`http`）。

## 数据流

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

- `popup` ↔ `background`：设置、暂停闹钟、检查点请求。
- `background` ↔ `content`：capture/checkpoint/insert-prompt 消息；content script 只在白名单来源上运行。
- `protocol.js` 定义规范线路标签（`[!FOCUS:]`、`[!CHECKPOINT]` 等），无论 UI 语言如何**永远是英文**；`i18n.js` 只本地化面向人的标签。

## v0.6.0 附录 —— Architect 记忆与 cartridge 导出

- **签名对比式 cartridge 导出**（`POST /architect/cartridge/export`）：仅 `weight >= 0.65` 的教训有资格导出，且每个导出的模式在签名*之前*都先过分层脱敏器——密钥永远搭不上车。Ed25519 私钥来自 `TRUNCADOR_CARTRIDGE_PRIVKEY`（PEM 或 base64 seed）；未设置时该路由铸造临时密钥对、只返回公钥半（`publicKeyPem`，可用 `TRUNCADOR_CARTRIDGE_PUBKEY` 核验）。导出是 fail-closed 的：没有已验证教训的 archive 应答 `424 NO_VERIFIED_LESSONS`，而不是发一个近乎空的包。
- **Architect archive 隐私**：JSONL archive 位于 `~/.config/truncador/architect-archive.jsonl`（模式 0600），除上述经校验的导出外绝不离开本机；`[!POTENTIAL_PATTERN]` 捕获存储的是脱敏后的 anti/fix 模式对，不是原始转录。
- **崩溃恢复步骤日志**同样仅本地（环回守护进程），因此会话中途崩溃后的重放不会有任何状态越过网络。

## 已知局限（诚实清单）

1. **尾部截断没有外部锚点就无法检测。** 有写权限的攻击者可以丢掉最后几行且什么都不重签——链校验到新的尾部为止依然通过。`npm run audit:logs` 打印头部 mac；把它记录到本机之外（或以只读/离机方式运送 `audit.jsonl`）才能检测截断。
2. **链密钥与日志住在同一台主机上。** root 级攻击者两者都能读，并重新签造一段伪造历史。链抬高了随手篡改的门槛并提供取证证据；它不是远程证明系统。
3. **TOFU 固定共享主机的信任域。** 固定在 v0.5.0 起跨重启持久，但固定文件住在同一台机器上：有写权限的 root 级攻击者可改写 `known-peers.json` 为被调包的密钥背书。高保障舰队请配合带外指纹核验。
4. **遗留日志会失败一次。** 从 v0.4.0 之前升级：在信任校验结果之前，先删除或轮转现有的未链接 `audit.jsonl`。

## 报告漏洞

安全问题请**不要**开公开 issue。经以下任一渠道报告：

- ✉️ 邮箱 **marijuanjii@gmail.com**（首选——可应要求提供 PGP），或
- 🐙 仓库 Security 标签页的 GitHub **Private Vulnerability Reporting**。

请附上复现步骤、受影响版本（popup 页脚或 `package.json`）与影响评估。预计 72 小时内确认；修复经审计门控落地，随下一个补丁版本发布——除非你偏好匿名，否则给予署名。
