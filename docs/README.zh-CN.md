> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

<p align="center">
  <img src="../extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

# Truncador — 自主 AI 工作流编排器与上下文压缩器

**v0.2.3-dev** —— 面向长时 AI 编程会话的本地优先上下文压缩、密钥脱敏与 QA 门控。运行时零 npm 依赖：runner 只用 Node 内置模块，扩展只用浏览器 Web API，别无其他。

Truncador 让上下文窗口的"死亡"不再致命。它把滚动的项目状态压缩成脱敏检查点，在 **Cloud Architect**（规划工作的 AI）与 **Local Workhorse**（执行工作的模型）之间生成一键交接，并让每个 QA 步骤都经过本地 Sentinel 裁判门控——任何失败回执都不允许再烧掉一个回合。

一切数据只留在 `chrome.storage.local` 和 `127.0.0.1` 上。没有服务器、没有遥测、没有依赖——连构建时也没有。

## 为什么大多数 AI 工具在 8GB–16GB 消费级 GPU 上失败

你不需要云端账单，也不需要 24GB 显卡来跑严肃的 AI 工作流。这套配置是**游戏本 + 一块吃灰的备用 GPU（GTX 1060 6GB）**再加一个**免费云端 Architect 档位**——而 Truncador 正是让这种混搭跑起来的关键：严格匿名化把密钥留在家中，脱敏检查点延续上下文窗口，本地 Sentinel 裁判约束小模型不偷懒。备用 GPU 跑 Workhorse；免费云档跑 Architect；其余一切永不离开 `127.0.0.1`。

## 六角色自主栈

六个角色契约构成运行核心——*角色契约*是指令包加验证义务，不是独立进程。一个物理模型可以在不同回合中身兼数职；Sentinel 从不兼任（它是代码，不是提示词）。按显存档位的模型搭配见：[RECIPES.md](../RECIPES.md)。

| # | 角色 | 职责 | 最低配置 | 推荐配置 |
|---|---|---|---|---|
| 1 | **Architect** | 总监/规划者——拆解工作、掌控队列顺序 | 本地 `12GB` `Qwen4-35B-A3B` + SearXNG 或免费云端聊天 | 云端前沿 `Gemini 2.5 Pro` / `Claude` / `GPT-5`，或 `70B–235B+` 开放权重模型 |
| 2 | **Scout** | 仓库地图与 AST/日志之眼——在任何人动手前先勘察地形 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`（`≤1,800` tok） | `8GB–12GB` `Qwen2.5-Coder-7B` 或 `Qwen4-35B-A3B`（`≤4,096` tok） |
| 3 | **Workhorse** | 代码执行者——在自己的预算内一次只做一步 | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL`（`≤4,096` tok） |
| 4 | **Verifier** | Diff 与双轴 `Severity × Intent` 安全评审员 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`（`≤1,800` tok） | `12GB+` `Qwen4-35B-A3B`，或 2-of-2 法定多数 |
| 5 | **Observer** | 浏览器 DOM 巡检与 `📸 Snap Tab` 视觉之眼 | `0` VRAM——`content.js` 启发式计量器 | `content.js` + 本地 `1.5B–3B` 分类器 / `Qwen-VL` |
| 6 | **Sentinel** | 确定性门控与权威 `ISO-8601` 时钟 | `0` VRAM、`0` LLM token——纯 Node.js/扩展代码 | 相同——确定性本身就是特性 |

每个会话都以 **3 步起飞前就绪握手**开场：Scout 自动探测项目/运行时 → 自动匹配的 `truncador.qa.json` 驱动（Extension / Web / Desktop / CLI）→ 一键授权卡片，🛑 Kill Switch（`Alt+Shift+K`）已上膛。完整规范见：[ARCHITECTURE.md](../ARCHITECTURE.md) §2。

### 六角色交互图

```
  Architect ──[!STEP_CONFIG]──▶ Scout ──repo/AST map──▶ Workhorse ──diff──▶ Verifier
   (plan)                    (code eyes)               (executes)         (two-axis QA)
     ▲                                                                             │
     │           PASS / FAIL receipt ≤180 tok · ISO-8601 stamped                  │ verdict
     └────────────────────────────── Sentinel ◀───────────────────────────────────┘
                                   deterministic gate · X/X DAG barrier
                                        ▲                ▲
                     Observer (eyes)    │                │    hands
        content.js DOM map + 📸 Snap Tab│                │  truncador-runner: pluggable
                                        │                │  reload / click / type drivers
                                        └──── UI steps from Workhorse ────────────┘
             Soft-Skip Gate: unforeseen UI harness errors → [!TEST_WALKTHROUGH]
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

## v0.2.3-dev 速查表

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

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## 扩展愿景（v0.2.3-dev → v0.5.0）

- **v0.2.3-dev** —— Away Mode：cwd 锁定的 stdin 适配器、Auto-KV Reset、Diff-Hash Loop Breaker、原子 WIP 提交、⏸ Pause & Shelve → ▶ Resume、VRAM Yield + Anti-Cheat Safe-Mode、msmtp/webhook 审批。
- **v0.3.0** —— 异构多 GPU 配置：经 `CUDA_VISIBLE_DEVICES` 做端口/角色绑定、<10 KB JSON diff、零 PCIe 张量切分。
- **v0.4.0** —— Squads：4–6 节点层级联邦、角色晋升/重平衡、条件 `[!RACE: n=2]`、`DRAINING_NODE` ⏸ Finish & Leave 带实时倒计时 ETA。
- **v0.5.0** —— Shadow Architect 故障切换（签名 `#shadow=` 邀请、30s 心跳租约、加密增量同步、STANDBY_ARMED 自动恢复）、$0 P2P 信令、2-of-2 ZK 回执。统一 PWA `/deck` + `/arena`，带房间策略、审核与分角色排行榜。

完整设计：[ARCHITECTURE.md](../ARCHITECTURE.md) · 实战搭建：
[RECIPES.md](../RECIPES.md)

## 约束（不可协商）

- 每个文件 ≤350 LOC——由 `node scripts/audit.mjs` 强制，包括这些文档。干净的纵向排版；不许高尔夫式单行。
- JS 源码中零动态 HTML 注入点（`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`）。DOM 一律用 `createElement` + `textContent` 构建。
- 运行时零 npm 依赖——扩展与 runner 皆然。
