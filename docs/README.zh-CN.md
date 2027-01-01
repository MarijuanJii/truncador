> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![从 Chrome 网上应用店安装](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![从 Firefox 插件商店安装](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.0-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

<p align="center">
  <img src="../extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

# Truncador — 确定性多 AI Agent Harness 与上下文压缩器

**v0.6.2：** `/deck` 驾驶舱全面 i18n 支持 10 种语言、🔔 Notification Bay、Bridge 与 Runner 头部标签——基于 v0.6.0 核心。

**v0.6.0** —— 面向长时间 AI 编程会话的本地优先上下文压缩、密钥脱敏与 QA 门控——现已加入**对比式 Top-2 突破记忆**、Ed25519 签名 cartridge 导出、崩溃恢复步骤日志、多标签页云端路由、Selector Doctor 与 `/arena` 基准测试器。运行时零 npm 依赖：runner 只用 Node 内置模块，扩展只用浏览器 Web API，别无其他。

Truncador 让上下文窗口的"死亡"不再致命。它把滚动的项目状态压缩成脱敏检查点，在 **Cloud Architect**（规划工作的 AI）与 **Local Workhorse**（执行工作的模型）之间生成一键交接，并让每个 QA 步骤都经过本地 Sentinel 裁判门控——任何失败回执都不允许再烧掉一个回合。

一切数据只留在 `chrome.storage.local` 和 `127.0.0.1` 上。没有服务器、没有遥测、没有依赖——连构建时也没有。

## 神经系统一览

| 器官 | 组件 | 作用 |
|---|---|---|
| 👀 **眼与手** | Observer（`content.js` + 📸 Snap Tab）· runner 驱动器 | 看见 DOM、重载/点击/输入——无需人工介入即可自检 UI。 |
| 👄 **口与耳** | Voice Co-Director（`[!SAY]` / `[!ASK_VOICE]`） | 本地 TTS 朗读脱敏文本；STT 聆听一条口头回答。 |
| 🧠 **工作记忆** | 检查点、Deep Save、崩溃恢复步骤日志 | ≤180/≤1,200-token 状态，既扛得住上下文窗口之死*也*扛得住进程崩溃。 |
| 📚 **长期记忆** | Architect archive（教训 + `[!POTENTIAL_PATTERN]`）、👑 Grand Ledger | 加权教训与对比式突破，可导出为签名 cartridge。 |
| 🛡️ **免疫系统** | 自愈抗体 + Sentinel 门 | 从每一张 FAIL 回执中学习；确定性裁判绝不烧掉第三回合。 |
| 🦴 **脊柱与反射弧** | 上下文预算脊柱（`context-budget.mjs`）+ 语法模式 | 动态 `[!ENV_BUDGET]`、事前验尸不变量、U 形目标锚点与新鲜上下文交接让长时运行自动在轨，无需人工盯守。 |

## v0.6.0 新功能

- 📈 **单调能力包络** —— 角色预算在执行中途只向上棘轮；降级需要显式 `[!LESSON_OVERRIDE]`，绝不静默重置。
- 🔁 **无围栏阶段交接** —— `[!STAGE_HANDOFF]...[/STAGE_HANDOFF]` 在阶段间搬运原始工作，零围栏逃逸；`/deck` 保留 Raw Handoff Vault。
- 🛡️ **输出守卫 + 契约锁** —— Smart-Quote 与完整性守卫拦截截断回答；`[!API_LOCK]` 为整轮运行冻结 API 契约。
- 🧬 **对比式记忆** —— Architect archive 无界，蒸馏 `{ antiPattern, fixPattern }` 突破（Sentinel FAIL 上 top-2 召回），把已验证教训（`weight ≥ 0.65`）导出为 Ed25519 签名 cartridge 包。
- 📓 **崩溃恢复步骤日志** —— 每一步都记入日志；死掉的 runner 从停下的地方精确续跑，`[!LEASE]` 作用域完好。
- 🗂️ **多标签页云端路由** —— 云端槽位跨标签页路由，到达标签页上限时自动 DOM 滚动；一键 **Selector Doctor** 修复损坏的 harness 选择器。
- 🏟️ **`/arena` 基准测试器 + Project & Doctor API** —— UCB1 驱动的正面交锋排行榜；`POST /project/scan` 按你的技术栈匹配 cartridge，`POST /doctor/repair` 应用安全修复，`npm run invite --stream` 为每张邀请附上经校验的 StreamSync 房间链接。

*（v0.5.0 的一切——`/deck` PWA、TOFU 固定、法定人数门、云端救援、`[!SHIFT_ROLE]`、cartridge 加载、`npm run setup`——保持现行；见下方变更日志。）*

## 为什么大多数 AI 工具在 8GB–16GB 消费级 GPU 上失败

你不需要云端账单，也不需要 24GB 显卡来跑严肃的 AI 工作流。这套配置是一台**台式机（AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB），外加一台挂在自有局域网/Tailscale 网上的 GTX 1080 8GB sidecar**，再加一个**免费云端 Architect 档位**——而 Truncador 正是让这种混搭跑起来的关键：严格匿名化把密钥留在家中，脱敏检查点延续上下文窗口，本地 Sentinel 裁判约束小模型不偷懒。4070 Ti 跑 Workhorse，1080 sidecar 担起 Verifier 的活；其余一切永不离开你自己的网络。

## 六角色自主栈

六个角色契约构成运行核心——*角色契约*是指令包加验证义务，不是独立进程。一个物理模型可以在不同回合中身兼数职；Sentinel 从不兼任（它是代码，不是提示词）。按显存档位的模型搭配见：[RECIPES.md](RECIPES.zh-CN.md)。

| # | 角色 | 职责 | 最低配置 | 推荐配置 |
|---|---|---|---|---|
| 1 | **Architect** | 总监/规划者——拆解工作、掌控队列顺序 | 本地 `12GB` `Qwen4-35B-A3B` + SearXNG 或免费云端聊天 | 云端前沿 `Gemini 2.5 Pro` / `Claude` / `GPT-5`，或 `70B–235B+` 开放权重模型 |
| 2 | **Scout** | 仓库地图与 AST/日志之眼——在任何人动手前先勘察地形 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`（`≤1,800` tok） | `8GB–12GB` `Qwen2.5-Coder-7B` 或 `Qwen4-35B-A3B`（`≤4,096` tok） |
| 3 | **Workhorse** | 代码执行者——在自己的预算内一次只做一步 | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL`（`≤4,096` tok） |
| 4 | **Verifier** | Diff 与双轴 `Severity × Intent` 安全评审员 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`（`≤1,800` tok） | `12GB+` `Qwen4-35B-A3B`，或 2-of-2 法定多数 |
| 5 | **Observer** | 浏览器 DOM 巡检与 `📸 Snap Tab` 视觉之眼 | `0` VRAM——`content.js` 启发式计量器 | `content.js` + 本地 `1.5B–3B` 分类器 / `Qwen-VL` |
| 6 | **Sentinel** | 确定性门控与权威 `ISO-8601` 时钟 | `0` VRAM、`0` LLM token——纯 Node.js/扩展代码 | 相同——确定性本身就是特性 |

每个会话都以 **3 步起飞前就绪握手**开场：Scout 自动探测项目/运行时 → 自动匹配的 `truncador.qa.json` 驱动（Extension / Web / Desktop / CLI）→ 一键授权卡片，🛑 Kill Switch（`Alt+Shift+K`）已上膛。完整规范见：[ARCHITECTURE.md](ARCHITECTURE.zh-CN.md) §2。

### 六角色交互图

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>规划</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>代码之眼</i>"]
  S -->|"repo/AST 地图"| W["<b>Workhorse</b><br/><i>执行</i>"]
  W -->|"diff"| V["<b>Verifier</b><br/><i>双轴 QA</i>"]
  V -->|"裁决"| G["<b>Sentinel</b><br/><i>确定性门控 · X/X DAG 屏障</i>"]
  G -->|"PASS / FAIL 回执 ≤180 tok"| A
  O["<b>Observer</b><br/><i>DOM 地图 + 📸 Snap Tab</i>"] -->|"UI diff"| G
  H["<b>Hands</b><br/><i>可插拔 reload / click / type 驱动</i>"] -->|"DOM 状态"| O
  W -.->|"UI 步骤"| H
  H -.->|"Soft-Skip Gate → [!TEST_WALKTHROUGH]"| G
```

### 手 + 眼：自动 UI 自测

**Observer** 是眼睛（`content.js` DOM 地图 + `📸 Snap Tab` 视觉捕获——最低零 VRAM）；**truncador-runner** 是手（可插拔的 reload/click/type 驱动）。它们让 Architect 和 Workhorse 无需人工介入即可验证 UI 构建：

1. **自测循环** —— Workhorse 修补一个面板；Observer 在修改前后巡检 DOM，runner 同时重载页面、点击走完流程并捕获控制台错误。Sentinel 对比两份 DOM 地图 + 快照；双轴都干净 → PASS，队列自动前进。
2. **Soft-Skip Gate** —— 一次重构弹出了挡住测试选择器的意外模态框：这是*不可预见的* UI 测试装置错误，不是产品缺陷。该步骤标记为 SKIPPED（不烧回合、不上报升级），并追加到最终的 `[!TEST_WALKTHROUGH]` 清单，供人工走查时查看。

## 四个核心动作（Simple 模式）

Simple 模式只有一个屏幕：**Target AI**、**Checkpoint Depth**、**Project Scratchpad** 和交接按钮。真正重要的四个工作流住在 Pro 模式的另一个标签页里，但永远离 Simple 只差一次点击：

| 动作 | 所在位置 | 作用 |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | 选择 GPU 预算（RTX 4070 Ti = 4,096 tok / Pascal 6GB = 1,800 tok / Custom），写入 `[!CONSTRAINTS]`，并给分块器上膛。`[!AUTO_DECIDE]` 则让 AI 自己选择切分方式。 |
| **Compact Send** | Pro → Checkpoints | 复制一份 ≤180 token 的脱敏检查点——窗口快满时的外科手术式交接。 |
| **Deep Save** | Pro → Checkpoints | 完整的结构化 Deep Save 模式（≤1,200 token，已脱敏）：改动文件、最后一条命令、未提交 diff、测试状态、下一步。 |
| **Chunk & Send** | Pro → Bridge / chunker | 把超预算负载切成带标签的 `[CHUNK i/N]` 片段——`manual`（逐步发送）或 `auto`（按序发送，带延迟 + kill-switch 取消钩子）。 |

## 速查表

### 线路指令（始终英文，任何 UI 语言）

| 指令 | 用途 |
|---|---|
| `[!STEP_CONFIG]` | 三轴步骤配置：上下文深度、输出预算、工具访问——带独立轴锁定与封闭枚举校验。 |
| `[!CRITIQUE: stance=...]` | 协同设计评审员：Supportive Hardening / Balanced Critic / Devil's Advocate，附在每次交接上。 |
| `[!ROADMAP]` | Roadmap Architect 提示词——要求 AI 扩展而不只是修复。 |
| `[!CADENCE:]` | 工作风格卡（≤90 token）：节奏、回合长度、检查频率。 |
| `[!STATELESS]` | 强制从零重读；不依赖记忆中的文件内容。 |
| `[!CONSTRAINTS]` | 硬边界：token 预算、硬件上限、禁止动作——外加每次交接都带 `style=extract_not_golf`（干净的纵向代码；不许高尔夫式单行）。 |
| `[!AUTO_DECIDE]` | 把切分决定委托给 AI（配 `⚡ Pick Recommended` 芯片）。 |
| `[!THINKING]` | 推理力度旋钮：`off / low / med / high / auto`。封闭枚举——未知档位一律拒绝，绝不猜测。 |
| `[!CHECKPOINT]` | 在流中标记一个可恢复的状态边界。 |

命令前缀可配置：规范为 `[!`，同时接受 `::` 和 `@trunc:`。

### 分层脱敏（`redactor.js`）

- **local** 档（默认）：OpenAI/GitHub/Google 密钥、`Bearer` token、PEM 块、`api_key=` 赋值、家目录路径——在保存或导出前打码。
- **cloud** 档：为一切离开本机的数据追加 PII 与网络标识符（邮箱、`.internal` / `.lan` / `.corp` 主机名）。

### 硬件预设

| 预设 | 预算 | 适用场景 |
|---|---|---|
| RTX 4070 Ti | 4,096 token | 本地 12GB workhorse + 云端前沿 architect。 |
| Pascal 6GB | 1,800 token | 较旧的 GPU；强制激进压缩。 |
| 🎮 Game Dev | 4,096 token | Godot/Unity/Bevy——向 `[!CONSTRAINTS]` 注入 `gamedev=strict` GC + 模块化规则。 |
| Custom… | 256+（步进 256） | 任意配置；直接喂给分块器。 |

### 会话工具

- **📸 Snap Tab** —— 一步把当前标签页捕获为检查点草稿。
- **Project Pills** —— 按项目限定检查点范围，支持排序（Newest / Project A-Z / Pinned）；最多 500 个检查点，全部脱敏。
- **🛑 Kill Switch**（`Alt+Shift+K`）—— 停止自动分块投递，并翻转 runner 的 `TRUNCADOR_KILL`（对每个被跟踪的进程组发 SIGKILL）。
- **🤖 Auto-AI Orchestrator** —— 弹出式桥接开关：快照你最近的 Deep Save，在 runner 上启动 cwd 锁定的会话，用斜杠命令（`/new`、`/compact`、`/undo`、`/status`）驱动它，并在你停止或点击 **Revert & Stop Now** 时核对前后状态。
- **Top Docked AI Override HUD** —— 当 AI 交接覆盖已保存的基线默认值时显示常驻横幅（永不用模态框）。快照你的基线、保护被锁定的轴不被覆盖、在完成或崩溃重开时自动回滚，并在下次启动时恢复孤儿覆盖状态。

### 本地编排守护进程

`runner/truncador-runner.mjs` **仅绑定 127.0.0.1**（端口 4815）：

- HMAC-SHA256 `X-Truncador-Sig`，签名对象为 `${ts}.${method}.${path}.${body}`，重放窗口 ≤60s，使用 `timingSafeEqual` 比较。
- 仅追加的 `audit.jsonl`（5 MB 轮转；最近 50 条事件驻留内存）。
- 串行 FIFO 互斥锁、经 `idempotencyKey` 幂等分发、20s token 停滞看门狗、kill/shutdown 时清理进程组。
- **Sentinel gate**（`sentinel-gate.mjs`）：每个 QA 步骤走 Verifier → Sentinel → Architect。失败生成 ≤180 token 的外科手术式 FAIL 回执，经 TruncadorRedactor 脱敏。同一 `stepId+diffSignature` 连续失败两次触发 **2-Turn Escalation**：运行以 `ESCALATION_REQUIRED` 停止，而不是烧掉第三个回合。

### 节点集群（v0.3.0-dev）

`runner/node-registry.mjs` 把一台机器变成舰队视图：对等节点来自 `TRUNCADOR_NODES`（JSON 数组或逗号分隔的 URL）或 `~/.config/truncador/nodes.json`，每个节点都经线路探测（`GET /health` + llama-server `/props` → GPU 型号、VRAM MiB、空闲/总槽位）。

- **`GET /nodes` / `POST /nodes`**（注册 · 心跳 · 移除）位于 runner 上，像其他所有端点一样经 HMAC 签名；变更通过 SSE 广播（`event: nodes`）。
- **🔒 Locked 与 🔄 Dynamic 角色路由**：`selectNodeForRole()` 是确定性的——锁定的专家优先于动态回退，平局按空闲槽位多者、再按 id 决胜。弹窗 **Node Cluster** 面板（`extension/popup-nodes.js`，Pro → Bridge）里一次点击即可在两种模式间切换节点。
- **Saboteur 沙箱**（`runner/sandbox-runner.mjs`）：有界测试批次运行在一次性 rootless Podman 容器（Docker 回退）中——仓库只读挂载、tmpfs 暂存、`--network=none --memory=512m --cpus=1`、≤30s 上限。没有运行时 → `sandbox_unavailable`；绝不回退到无沙箱宿主机。
- **Observer 视觉探针**（`runner/observer-probe.mjs`）：一张截图（≤4 MB）变成 ≤180 token 的 `{pass, summary, issues[]}` 裁决，路由给宣告 `observer` 角色的节点。
- **`node scripts/doctor.mjs`** —— 一键 ✅/⚠️/❌ 堆栈检查（runner、llama-server 槽位余量、GPU、沙箱就绪、提供方超时），约 1.5s；**`npm run bump -- <semver>`** 让五个版本文件同步前进，审计在每次发布时复查同一同步性。

### 去中心化独立工作室舰队

没有中央服务器、没有账号、没有云端中介——一个"工作室"只是用邀请令牌加入某台主机注册表的朋友们机器：

```mermaid
flowchart LR
  subgraph Host["<b>你（主机 rig）</b>"]
    H1["<b>Architect + Sentinel</b><br/><i>/nodes 注册表 · 哈希链审计</i>"]
  end
  subgraph Peers["<b>对等 rig（邀请加入）</b>"]
    P1["<b>Workhorse</b> <i>(12GB 本地 LLM)</i><br/><b>Verifier · Observer · Scout</b> <i>(备用 GPU 机器)</i>"]
  end
  Host <-->|"ZK handshake · HMAC 签名 POST /nodes<br/><i>SSE 事件 · Ed25519 TOFU 固定 · 防篡改链</i>"| Peers
```

热插拔手册（会话中途换入/换出朋友的机器而不丢失角色覆盖）：[RECIPES.md](RECIPES.zh-CN.md) § Hot-Swap Cluster。

### 加固与防篡改证据（v0.4.0 Pass 2C）

- **HMAC 哈希链审计日志**（`runner/audit-chain.mjs`）——每条 `audit.jsonl` 行都带 `{ chain: { prev, mac } }`；编辑、删除、复制或重排任何一行都会断链，`npm run audit:logs` 报告第一个损坏的文件 + 行号。由专用稳定 0600 密钥签名（不是每次启动的 runner 密钥）；尾部截断可对照外部记录的头 mac 检测。完整语义 + 局限：[SECURITY.md](SECURITY.zh-CN.md)。
- **节点注册表加固** —— 对等探测响应体经硬 256 KB 上限流式读取（`readCappedJson`）；对端提供的 id/url/label/gpu 中的 ANSI 转义载荷在规范化前被剥离；Ed25519 **TOFU 密钥固定**拒绝交换已固定节点公钥的再注册（`POST /nodes` 返回 `400`）。
- **清单 CSP + 审计门控 9–10** —— 扩展页面获得 `'self'` 默认 CSP（无 `unsafe-inline`/`unsafe-eval`，环回 `connect-src`），必需主机权限必须是精确站点；通配符只允许出现在 `optional_host_permissions` 下。两者每次发布都由 `npm run audit` 强制。
- **对抗性模糊测试套件**（`tests/fuzz-hardening.test.js`）—— 500 次确定性迭代：原型污染事件载荷、链篡改操作（字节翻转 / 删行 / 复制 / 重排 / 插入垃圾）、探测体溢出、ANSI 注入与 TOFU 密钥交换序列。

### Game Dev 与社区算力聚合（v0.4.0）

- **`node scripts/tune.mjs`**（`npm run tune`）—— 读取 `nvidia-smi`，把 VRAM 映射到档位（scout / workhorse / architect），打印适合你显卡的确切 `llama-server` 命令，加 `--bench` 可对运行中的服务器实测解码 tok/s。单槽友好：按 `total_slots = 1` 规划。
- **`node scripts/invite.mjs`**（`npm run invite`）—— 铸造 base64url 邀请令牌（主机 URL、节点 id、全新 ZK 密钥对、runner 密钥、过期时间）。好友运行打印的一行命令；加入流程为 zk-challenge → sign → verify → `POST /nodes` 注册。过期或被篡改的令牌解析为 null。
- **`POST /project/init`**（`runner/project-init.mjs`）—— 引导零 git 项目目录：引擎自动检测（godot/unity/unreal/bevy/web）、引擎匹配的 `.gitignore`、GDD 模板，以及存在 git 时的 `truncador-ai` 分支。绝不覆盖已有文件。
- **Game Dev lint 门控**（`runner/gamedev-gate.mjs`，也可经 `POST /gamedev/check`）—— 静态检查：模块化（脚本 >350 LOC）、孤儿 `.meta` 文件、未解析的 `res://` 引用，以及热循环 GC 抖动（`_process`、`Update(`、`tick()`… 内的 `new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate`）。与 🎮 预设注入 `[!CONSTRAINTS]` 的规则相同。

## 速度与严谨——选你的旋钮

| 旋钮 | 严谨（默认） | 快速原型 |
|---|---|---|
| 文件上限 | 每文件 ≤350 LOC，由 `scripts/audit.mjs` 强制 | 为冲刺在本地放宽上限；合并前重新审计 |
| QA 路径 | 每步过 Sentinel gate：慢一些，但回执干净、升级自动 | `[!THINKING: off]` + 最后手动跑一次 `node --test tests/` |
| 交接 | Compact Send ≤180 tok、Deep Save 模式、双档脱敏 | 原始负载预览，粘贴就走 |

经验法则：**只要一个会话跨越两个上下文窗口，严谨就开始回本。**低于这条线就快速出货；越过它就让 Sentinel gate 和检查点纪律替你记忆。

## 验证与加载（复制粘贴）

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

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## 扩展愿景（v0.2.3 → v0.6.0 已交付）

- **v0.2.3-dev** —— Away Mode：cwd 锁定的 stdin 适配器、Auto-KV Reset、Diff-Hash Loop Breaker、原子 WIP 提交、⏸ Pause & Shelve → ▶ Resume、VRAM Yield + Anti-Cheat Safe-Mode、msmtp/webhook 审批。
- **v0.3.0-dev** —— 多节点集群注册表，带 🔒 Locked / 🔄 Dynamic 角色路由与弹出式 Node Cluster 面板；rootless `--network=none` Saboteur 沙箱；Observer 视觉探针；`doctor.mjs` + `bump-version.mjs`。
- **v0.3.1** —— 弹出页署名页脚（作者 + 开源链接）、内容脚本与弹窗中的 Alt+Shift+K 暂停/恢复切换回退，以及修复后的 ▶ Start Runner 剪贴板命令。
- **v0.4.0** —— 硬件调优器（`tune.mjs`）、带 ZK 加入握手的好友算力邀请令牌（`invite.mjs`）、零 git 项目引导器（`POST /project/init`）、Game Dev 预设 + Scene/Meta/GC lint 门控（`gamedev-gate.mjs`），以及 Pass 2C 加固：哈希链审计日志、TOFU 节点固定、探针上限、清单 CSP 门控。
- **v0.5.0** —— Web 驾驶舱 PWA（`/deck`，SSE 实时流 + Time-Lapse）、持久 TOFU 固定、Discord 自动闪避；2-of-2 法定人数门、渐进式云端救援、自适应 VRAM 换挡模式（`[!SHIFT_ROLE]`）、签名 Skill Cartridge 与 `npm run setup`。下一步：squads——4–6 节点层级联邦、角色晋升/重平衡、条件 `[!RACE: n=2]`、带实时倒计时 ETA 的 `DRAINING_NODE` ⏸ Finish & Leave；Shadow Architect 故障切换与 `$0` P2P 信令仍在蓝图。
- **v0.6.0** *（当前）* —— 单调能力包络、无围栏 `[!STAGE_HANDOFF]` + Raw Handoff Vault、输出守卫与 `[!API_LOCK]`、带对比式 top-2 蒸馏与签名 cartridge 导出的无界 Architect archive、崩溃恢复日志、多标签页云端路由、Selector Doctor、`/arena` 基准测试器、`/project/scan` + `/doctor/repair`、`invite --stream`。下一步：Shadow Architect 故障切换（签名 `#shadow=` 邀请）、$0 P2P 信令、2-of-2 ZK 回执。

完整设计：[ARCHITECTURE.md](ARCHITECTURE.zh-CN.md) · 实战搭建：
[RECIPES.md](RECIPES.zh-CN.md)

## 约束（不可协商）

- 每个文件 ≤350 LOC——由 `node scripts/audit.mjs` 强制，包括这些文档。干净的纵向排版；不许高尔夫式单行。
- JS 源码中零动态 HTML 注入点（`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`）。DOM 一律用 `createElement` + `textContent` 构建。
- 运行时零 npm 依赖——扩展与 runner 皆然。
