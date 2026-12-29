> 🌐 [English](../ARCHITECTURE.md) · [README](README.zh-CN.md)

# Truncador — 架构

**v0.6.0** 设计参考。下文每个组件都遵守本代码库的两条硬约束：**每文件 ≤350 LOC**（由 `scripts/audit.mjs` 强制）与**运行时零 npm 依赖**（只用 Node 内置模块 + 浏览器 Web API）。Roadmap 章节是前瞻性蓝图；v0.6.0（Passes 1–2）已完整实现并在 `tests/` 中通过测试。

## 1. 六角色自主栈

六个角色契约构成运行核心——*角色契约*是指令包加验证义务，不是独立进程。角色可以组合：一个物理模型可以在不同回合间身兼数职，但同一回合内绝不兼任。各显存档位的最低与推荐模型见 [RECIPES.zh-CN.md](RECIPES.zh-CN.md)。

| # | 角色 | 契约 |
|---|---|---|
| 1 | **Architect** | 总监/规划者。负责规划、拆解，发出 `[!STEP_CONFIG]` / `[!ROADMAP]`。从不直接改代码；掌控队列顺序。 |
| 2 | **Scout** | 仓库地图与 AST/日志之眼。在任何改动之前先勘察项目结构、测试运行器与运行时；执行只读的起飞前探测（§2）。 |
| 3 | **Workhorse** | 在自己的硬件预算内一次执行一步。汇报 `+ Added / ~ Changed / ! Gotchas`，绝不自由联想。 |
| 4 | **Verifier** | Diff 与双轴 `Severity × Intent` 安全评审员。只运行步骤命令，别无其他——不碰 DOM、不带观点。通过注入的 `exec` seam 输出 `{ code, stdout, stderr }`，让测试保持封闭（`runner/sentinel-gate.mjs`）。 |
| 5 | **Observer** | 浏览器 DOM 巡检与 `📸 Snap Tab` 视觉之眼。用 `[!VISUAL_ASSERT]` 断言视觉状态，而不是轻信关于渲染输出的文字描述。与 runner 可插拔的 reload/click "手"配对完成 UI 自测（§7）。 |
| 6 | **Sentinel** | 权威裁判——确定性代码，绝不是提示词。把结果总结为 PASS 或 ≤180 token 的外科手术式 FAIL 回执，经 TruncadorRedactor 脱敏，密钥永不离开本机。掌握权威 `ISO-8601` 时钟、X/X DAG 屏障、隔离辩论与 2-Turn Escalation（§7）。 |

辅助人格以同样的契约风格叠加在核心六角色之上：**Distiller**（把任意负载压缩到 ≤180 token 而不丢失决策相关事实——Compact Send 背后的压缩机）、**Saboteur**（混沌测试员：在 `--network=none` 沙箱中重放检查点，证明优雅的离线降级）、**Meta-Observer**（监听模型的 `⟨think⟩` 流；FACT_PIN 与 THRASHING 检测器只向 Dispatcher 报告，绝不在回合中途打断），以及 **Scribe**（保持 README/ARCHITECTURE/RECIPES 与语言包同已发布行为一致；一致性由审计强制）。

## 2. 三步起飞前就绪握手（`truncador.qa.json`）

任何执行都不会对着未知的主机进行。会话的第一个 QA 步骤之前，Truncador 先跑三步握手：

1. **Scout 自动探测** —— 只读扫描项目 + 运行时：包管理器、测试运行器、Node 版本、GPU/VRAM 档位、浏览器目标，以及存在哪些 QA 界面（Extension / Web / Desktop / CLI）。不写入、不安装。
2. **自动配置 `truncador.qa.json`** —— 探测结果编译成驱动匹配：每个界面获得自己的驱动（Extension → `content.js` 注入；Web → 白名单主机 DOM 巡检；Desktop → runner 拉起的测试装置；CLI → `node --test` + audit），外加各角色 token 预算与沙箱标志。该文件是 Sentinel gate 每次分发时读取的唯一事实来源。
3. **一键范围授权卡片** —— 用户能确切看到探测了什么、将要运行什么，并列出各项范围；一次点击即武装。🛑 Kill Switch（`Alt+Shift+K`）在第一步执行*之前*就已上膛——随时一个按键即可停止。

硬件或技术栈变更后重跑握手成本很低且幂等；`truncador.qa.json` 的 diff 和其他负载一样是 <10 KB 的 JSON。

## 3. Dispatcher：非抢占式 tick + 加权队列

Dispatcher 从不打断正在运行的步骤。它以 **tick** 推进——步骤之间有界的调度机会——并按四因子加权分数重排待处理队列：

| 因子 | 含义 | 权重方向 |
|---|---|---|
| **Unblocks** | 这一步能解锁多少待处理步骤（依赖扇出）。 | 解锁越多 → 优先级越高。 |
| **Retry** | 同一 `stepId+diffSignature` 的连续失败次数。 | 允许一次重试；第二次失败触发 2-Turn Escalation（`ESCALATION_REQUIRED`），该步离开队列。 |
| **HardwareFit** | 预估 token 数与节点预算之比（RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / custom）。 | 能整体放下的步骤胜过需要切块的步骤。 |
| **Aging** | 距上次分发的时间。 | 防止低分步骤饿死。 |

Tick 语义：每个 tick，Dispatcher (a) 收割已完成的步骤结果，(b) 重算分数，(c) 每个节点最多接纳一个新步骤，(d) 立即响应 kill switch——`TRUNCADOR_KILL` 会 SIGKILL 被跟踪的进程组，不论 tick 处于哪个阶段。非抢占是有意为之：步骤中途抢占正是产生半成品 diff 的根源，而那种 diff 横竖都要 Sentinel 来裁判。

## 4. 线路协议（`extension/protocol.js`）

- 可配置命令前缀——`[!` 为规范形式；同时接受 `::` 与 `@trunc:`。
- 规范标签：裸开关（`[!ROADMAP]`）与冒号形式（`[!CADENCE:]`）。
- `[!STEP_CONFIG]` 解析 3 个轴（上下文深度、输出预算、工具访问），带**独立轴锁定**——被锁定的轴在之后每次交接中原样保留——并对值做封闭枚举校验。
- 线路标签永远是英文，与 UI 语言无关；i18n 只触及面向人的标签（`data-i18n` + 语言包）。
- 动态反引号围栏消毒器在存储或转发之前规范化模型输出，嵌套代码围栏无法破坏检查点 schema。
- `[!THINKING: off|low|med|high|auto]` —— 推理力度旋钮，封闭枚举校验（`formatThinking` / `parseThinkingLevel`）；未知档位一律抛错。
- 每个 `[!CONSTRAINTS]` 负载都以 `style=extract_not_golf` 结尾：审计反高尔夫规则在线路上的对应物——除 `for (` 头部外，任何一行不得塞入 3 条以上顶层语句。

## 5. 分层脱敏（`extension/redactor.js`）

| 档位 | 规则 | 应用时机 |
|---|---|---|
| **local**（默认） | API 密钥（`sk-`、`ghp_`、`AIza…`）、`Bearer` token、PEM/OpenSSH/PGP 块、`api_key=` 赋值、家目录路径。 | 每次保存与每次导出——未脱敏的内容绝不触碰存储。 |
| **cloud** | 追加 PII + 网络标识符：邮箱、`.internal` / `.local` / `.lan` / `.corp` / `home.arpa` 主机。 | 一切离开本机的数据（交接副本、runner 分发）。 |

Sentinel gate 对 FAIL 回执复用同一个脱敏器（`redactString`），并在脱敏后施加第二道硬上限，因为 `[REDACTED]` 标记会拉长文本。Token 估算刻意便宜且一致：runner 用 `ceil(chars/4)`，chunker/popup 预算路径用 `ceil(chars/3.6)`。

## 6. 本地编排守护进程（`runner/truncador-runner.mjs`）

- HTTP + SSE 服务器**仅绑定 127.0.0.1**，默认端口 **4815**（`TRUNCADOR_PORT` 可覆盖；测试用临时端口 0）。
- 认证：HMAC-SHA256 `X-Truncador-Sig`，签名对象为 `${ts}.${method}.${path}.${body}`，配 `X-Truncador-Timestamp`，重放窗口 ≤60s，`timingSafeEqual` 比较。
- 审计：仅追加的 `audit.jsonl`，5 MB 轮转 → `audit.1.jsonl`，最近 50 条事件驻留内存供 HUD 使用。
- 并发：Sentinel gate 运行外裹串行 FIFO 互斥锁；经 `idempotencyKey` 幂等分发；20s token 停滞看门狗（AbortController）；detached spawn + `process.kill(-pid)` 在 `TRUNCADOR_KILL` / 关机时清理进程组。
- **Sentinel gate 流水线**（`sentinel-gate.mjs`）：Verifier 运行步骤 → Sentinel 发出 `[PASS]` 或外科手术式 FAIL 回执（只含失败行，≤12 行、≤180 token、已脱敏）→ Architect 决定 `CONTINUE`、`RETRY_ALLOWED` 或 `ESCALATION_REQUIRED`。熔断键为 `${stepId}|${diffSignature}`：同一 diff 未变却失败两次即停止运行。

## 7. Sentinel：确定性核心

Sentinel 是纯 Node.js/扩展代码——`0` VRAM、`0` LLM token。它独占四项保证：

- **权威 `ISO-8601` 时钟。** 每条回执、审计事件与检查点戳都使用 Sentinel 的时钟；模型从不自行标注日期。因此即使某个模型幻觉出一个时间戳，`audit.jsonl` 中的时序依然可信。
- **X/X DAG 屏障。** 步骤位于依赖 DAG 中；下游步骤只有在全部 X 个前置条件都上报后才解锁。没有部分解锁、没有抢跑的依赖者——每个 tick 都重新检查屏障。
- **双轴隔离辩论。** 当 Verifier 或 Meta-Observer 标记可疑 diff/输出时，Sentinel 在两个独立轴上召集辩论——**Severity**（若为真的爆炸半径）× **Malicious Intent**（对抗性注入还是诚实失误）——同时嫌疑产物被隔离在 `--network=none --read-only --cap-drop=ALL` 沙箱中。两轴都清白才能重新入队；任何一轴过热即触发 2-Turn Escalation。
- **Soft-Skip UI QA 延期。** 测试装置错误属于*不可预见*的 UI 步骤（选择器漂移、意外模态框、断言中途重渲染）由 Soft-Skip Gate 延期：标记 SKIPPED——不烧回合、不上报升级——并追加到最终的 `[!TEST_WALKTHROUGH]` 清单供人工查看。确定性失败（测试退出码、控制台飘红）绝不 soft-skip。

**手 + 眼**循环骑在这四项保证之上：Observer（`content.js` DOM 地图 + `📸 Snap Tab`）提供眼睛；`truncador-runner` 提供可插拔的 reload/click/type 手；Sentinel 通过上述门控裁判快照。

## 8. AI Override HUD（`extension/popup-override-hud.js`）

当 AI 交接覆盖已保存的基线默认值（`[!STATELESS]`、`[!CONSTRAINTS]`、`[!AUTO_DECIDE]`、`[!STEP_CONFIG]`、`[!NEXT_TURN_CONFIG]`）时，显示一条常驻**顶部停靠横幅——绝不是模态框**。

- **基线快照**：在任何覆盖生效前从设置中捕获。
- **锁定轴保护**：基线中被锁定的轴绝不会被传入的交接覆盖。
- **自动回滚**：任务完成或崩溃重开时，恢复已保存的默认值。
- **孤儿恢复**：持久化在 `truncador_ai_override_state` 下的状态在弹窗初始化时核对，崩溃的会话不会让 HUD 搁浅。

## 9. Auto-AI Orchestrator 桥接与会话甲板（v0.2.3-dev）

弹窗中的 🤖 **Auto-AI Orchestrator** 卡片（`extension/popup-bridge.js`）把扩展变成有界的分发控制台。打开开关会把你最近的 Deep Save 快照为 `preAutoDeepSnapshot`，以 `{ autoDecide: true }` 武装 Override HUD（§8），并显示实时桥接状态药丸。关闭开关——或点击 **Revert & Stop Now**——会调用 `reconcileAutoRunCheckpoint()`（`extension/popup-deepsave.js`），把钉住的运行前目标与运行后已验证状态合并成新的 `ds-*-merge` 检查点；若快照已不在，则干净回滚而不写入任何东西。

runner 一侧由 `runner/session-deck.mjs` 掌管会话：

- **`POST /session/launch`** 以钉住的 `{ cwd }`（校验其存在且为目录）、确定性的 `sess-NNN` id + PID、detached 进程组拉起 `opencode`，并在共享 cwd 冲突时给出警告。
- **`POST /session/cmd`** 写入 `/new`、`/compact`、`/undo` 或 `/status`——严格只写目标会话的 stdin，别无其他。未知会话、重复 id 与不支持的命令一律以 400 拒绝。
- 弹窗对每个调用（包括 `GET /health`）都经 `extension/runner-client.js`（浏览器内 Web Crypto）用与 §6 相同的 HMAC-SHA256 方案签名。

斜杠命令栏绑定到活动 `sessionId`；桥接健康每 5s 轮询一次。测试：`tests/bridge-session.test.js`。

## 10. 节点集群与角色路由（v0.3.0-dev）

`runner/node-registry.mjs` 中的实装核心：一台主机变成舰队视图，而不假装自己是一块大 GPU。

- **对等发现**：`TRUNCADOR_NODES` 环境变量（JSON 数组或逗号分隔 URL）与 `~/.config/truncador/nodes.json` 合并；`probeNode()` 探测每个对端的 `GET /health` 加 llama-server `/props` → 状态（`online`/`offline`）、GPU 型号、VRAM MiB、`slotsTotal`/`slotsIdle`。
- **端点**：runner 上的 `GET /nodes` 与 `POST /nodes`（注册 · 心跳 · 移除）——与 §6 相同的 HMAC 方案；每次变更经 SSE 广播（`event: nodes`）。
- **确定性角色路由器** `selectNodeForRole(role)`：在提供该角色且有空闲槽位的在线节点中选择；`roleMode: "locked"` 专家胜过 `"dynamic"` 回退，平局按 `slotsIdle` 多者、再按 id 决胜——同一舰队永远路由一致。`{ acquire: true }` 会预留一个槽位（`max_subagents = total_slots`，感知单槽 llama-server）。
- **弹窗控制**：`extension/popup-nodes.js`（Pro → Bridge）渲染实时健康徽章、👑/🛰️ 层级徽章与温度药丸，一次点击即可在 🔒 Locked 与 🔄 Dynamic 之间切换节点——严格用 `createElement` + `textContent` 构建。
- **Host/Sidecar 层级与热故障转移（Pass 4）**：节点携带 `tier: "host"|"sidecar"`（runner 自身的记录即 host；显式 tier 优先，非法 tier 抛错）以及从每个对端 `/health` 探测的 `gpuTempC`（本机通过缓存的、非阻塞 nvidia-smi 读取器）。`selectNodeForRole()` 偏好凉爽节点；若所有候选都超过 82 °C，仍返回最凉快的热节点并打上 `fallbackReason: "thermal_throttle"` 标签——可用性优先，绝不静默饿死。对等注册由 Ed25519 ZK 握手把关（`runner/zk-peer-auth.mjs`，原生 node:crypto）：`POST /nodes/zk-challenge` → 客户端用私钥签名挑战消息 → `POST /nodes/zk-verify` 校验签名并发放 5 分钟 token；nonce 一次性使用（防重放），挑战 60s 后过期。

### Saboteur 沙箱与 Observer 探针

- **`runner/sandbox-runner.mjs`**：有界测试批次运行在一次性 rootless Podman 容器（Docker 回退）中——仓库只读挂载、tmpfs 暂存、`--network=none --memory=512m --cpus=1`、≤30s 墙钟上限。没有运行时 → `sandbox_unavailable`；绝不回退到无沙箱宿主机。
- **`runner/observer-probe.mjs`**：一张截图（≤4 MB）变成 ≤180 token 的 `{pass, summary, issues[]}` 裁决，经 `selectNodeForRole()` 路由给宣告 `observer` 角色的节点。
- **工具链**：`scripts/doctor.mjs` 约 1.5s 打印 ✅/⚠️/❌ 堆栈检查清单（runner、llama-server 槽位余量、GPU、沙箱就绪）；`scripts/bump-version.mjs` 让五个版本文件同步前进，审计每次运行都复查这一同步性。

## 11. 硬件扩展（v0.3.0）——异构多 GPU 主机

设计目标：异构 GPU（例如 RTX 4070 Ti + RTX 3060 + GTX 1080 8GB 挂在 x1/x4 挖矿延长线通道上）组成一个 Squad，**而不**假装自己是一块大 GPU。

- **经 `CUDA_VISIBLE_DEVICES` 的端口/角色钉扎**：每个角色钉在物理设备索引上；Workhorse 绝不在步骤中途迁移。
- **<10 KB JSON diff** 是唯一的节点间负载。不做跨 PCIe 的张量切分——延长线通道上零流水线并行，因为发送一份 4,096 token 的检查点 diff 比发送一个 KV-cache 分片便宜得多。
- 预算保持按角色：每个节点保留自己的 `[!CONSTRAINTS]` token 上限与 chunker 行为；Dispatcher 的 HardwareFit 因子把步骤路由到能整体容纳它们的节点。

## 12. Squad 与联邦（v0.4.0）

- **层级式 4–6 节点 Squad**：每个 Squad 一个 Architect，Workhorse/Distiller 角色复制多份，Sentinel 共享。故障时角色晋升，节点加入或离开时重新平衡。
- **条件式 `[!RACE: n=2]`**：对含糊的步骤，把同一步骤分发给两个节点；Sentinel 裁判，只有获胜的 diff 进入队列——竞赛是条件性的而非默认，成本有界。
- **`DRAINING_NODE` ⏳ Finish & Leave**：被要求离开的节点先完成在途步骤，然后发布实时倒计时 ETA，Dispatcher 围绕它重算队列分数。无抢占、无孤儿步骤。

## 13. Shadow Architect（v0.4.0–v0.5.0）——崩溃故障转移

备用节点可以在不丢失上下文的情况下接管 Architect 会话：签名的 `#shadow=` 邀请令牌（无令牌即无影子）；30s 心跳租约（须重新签名，否则状态被回收）；增量加密 delta 同步（只有 <10 KB JSON diff，端到端——影子从来看不到原始密钥）；主节点安静超过租约时 **STANDBY_ARMED** 自动接管；原 Architect 归来时 **PRIMARY_ONLINE_RECLAIM** 优先交还（影子像任何 `DRAINING_NODE` 一样排空退出）。

## 14. 信令与回执（v0.5.0）

- **$0 信令**：P2P 优先，Tailscale 回退，Cloudflare Worker 最后兜底——协调永远不需要付费基础设施。
- **2-of-2 ZK 回执**：发送方与接收节点为每个分发步骤生成可验证回执；Squad 无需信任任何单个节点的一面之词即可证明某步运行过。

## 15. 安全、审核与统一 PWA（`/deck` + `/arena`）

一个 PWA，两个界面：**/deck**（Fleet Command Deck——操作你的 Squad）与 **/arena**（按角色的排行榜与对局视图）。

### 房间策略清单

每个房间预先声明自己的规则：`minContextTokens`（低于门槛的加入者自动降级为观众）、`localOnly`（该房间禁止云端档位出网），以及节点预算在会话中途下降时的 `auto-downgrade` 行为。

### 审核阶梯

- **Rookie Probation**：新成员在只读/有限分发观察期内运行。
- **Freeze Dispatch**：管理员可即时冻结房间队列（无需踢人的事故响应）。
- **Spectator** 模式、**Manual Kick**，以及基于阈值的 **Auto-Kick**（例如 Meta-Observer 反复标记 THRASHING）。
- **Ed25519 + 指纹封禁**：绑定设备指纹而不只是账号——同一硬件上的新账号洗不掉封禁。

### 可选加入的 INPUT_LEASE 远程控制

房间主机可授予某个输入界面的临时控制权：

- **PID 焦点锁** —— 租约绑定进程 ID；失去焦点即结束。
- **Ghost cursor** —— 远程输入渲染为独立光标，绝不冒充本地用户。
- **HUMAN_PRIORITY_PAUSE** —— 任何本地按键/移动立即暂停远程租约；批量的 `[!REQUEST_ACCESS]` 提示 + 带 7 天 TTL 的 **Grants Manager** 意味着永不存在永久远程访问。

### /arena 排行榜

按角色的排行榜（Architect / Scout / Workhorse / Verifier / Observer），每角色 **Apex 徽章上限 250 / 500 / 2,500** 胜，外加 **MVP & Clutch Save ticker**。Sentinel 按设计不参与 MVP 评分：裁判不上场比赛。

## 16. v0.4.5 → v0.6.0 核心——director、ledger、租约、驾驶舱、法定人数、cartridge、对比式记忆

以下模块全部实现并通过测试（`tests/v045-*`、`tests/v050-*`）：

- **Voice Co-Director**（`extension/voice-director.js`）—— 从 AI 回复中解析 `[!SAY:]` / `[!ASK_VOICE:]`；每条语音在朗读前脱敏；runner 暴露签名的 `/audio/speak` + `/voice/note` seam。
- **Grand Ledger**（`extension/grand-ledger.js`）—— 把共享检查点合并为项目 → 钉住优先的树，各项目汇总去重。
- **Antibody Store**（`extension/antibody-store.js`）—— Sentinel 失败签名在重启后存活；≥2 次失败建议修复，≥4 次隔离该步骤。
- **Bandit Router**（`extension/bandit-router.js`）—— 在有界遥测日志上做 UCB1 模型选择。
- **Lease Manager**（`runner/lease-manager.mjs`）—— 文件范围的多用户租约；冲突应答 `409 LEASE_CONFLICT`；默认 TTL 15m。
- **Time-Lapse Ledger**（`extension/timelapse-ledger.js`）—— Sentinel PASS 裁决的有界视觉回放。
- **v0.5.0 新增**：持久 TOFU 固定（`tofu-pins.mjs` → `known-peers.json`，0600，仅 CLI `--unpin`）、Discord 自动闪避（`audio-bridge.mjs`）、环回门控的 Web 驾驶舱 PWA（`/deck`）、法定人数门、自适应换挡模式（`shift-scheduler.mjs`）、签名 Skill Cartridge（`cartridge-loader.mjs` + `fence.js`）、目录与 `npm run setup`。
- **v0.6.0 新增**（`tests/v060-*`，全绿）：单调能力包络；无围栏 `[!STAGE_HANDOFF]` + `/deck` Raw Handoff Vault；Smart-Quote 与完整性输出守卫；`[!API_LOCK]` 契约守卫；无界 Architect archive（`architect-memory.mjs`），带对比式 top-2 `{antiPattern, fixPattern}` 潜在模式蒸馏与 Ed25519 签名 cartridge 导出（`POST /architect/cartridge/export`）；崩溃恢复步骤日志（`step-journal.mjs`）；多标签页云端槽位路由 + DOM 滚动（`tab-orchestrator.js`、`v060-routes.mjs`、`v060-pass2-routes.mjs`）；Selector Doctor；`/arena` 基准测试器；`POST /project/scan`；`POST /doctor/repair`；`npm run invite --stream`。

## 17. 文件地图（v0.6.0）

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
                      + architect-memory.mjs + step-journal.mjs + v060-routes.mjs
                      + v060-pass2-routes.mjs (127.0.0.1:4815)
scripts/              audit.mjs, doctor.mjs, setup.mjs, tune.mjs, invite.mjs,
                      bump-version.mjs, build-chromium/firefox.mjs
tests/                31 test files — node --test tests/
README.md             user guide + cheat-sheet (this doc set)
ARCHITECTURE.md       this file
RECIPES.md            hands-on rig recipes
```
