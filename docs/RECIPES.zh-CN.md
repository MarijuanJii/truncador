> 🌐 [English](../RECIPES.md) · [README](README.zh-CN.md)

# Truncador — 实战配方

从单人书桌到好友算力小队的实战配置——已实装部分如此标注，Roadmap 尾部指向 [ARCHITECTURE.md](ARCHITECTURE.zh-CN.md)。

---

## 硬件 → 模型搭配（复制粘贴）

三个经实战验证的显存档位映射到栈内角色。每个服务器都绑定 `127.0.0.1`；Sentinel gate 按各角色的预设预算给提示词封顶。

| VRAM | 主机 | 栈内角色 | 模型 | 预算 |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` 或 `Qwen3-4B`（Q4） | ≤1,800 tok 预设 |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`；推荐 `Qwen4-35B-A3B` `UD-Q4_K_XL` | ≤4,096 tok 预设 |
| 24 GB | 2× RTX 3060 | 本地 Architect + 并行 Workhorses | `Qwen4-35B-A3B` `UD-Q4_K_XL` 跨双卡切分；Workhorses `Qwen2.5-Coder-14B` ×2 | 8,192 ctx / ≤4,096 tok |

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

### Host / Sidecar 层级与热故障转移（v0.3.0 Pass 4）

三个扩展层级，一个舰队视图——👑 **Host** 是运行 runner 的那台机器（127.0.0.1:4815）；🛰️ **Sidecars** 是你局域网/Tailscale 网格上的对端机器，经 Ed25519 ZK 握手注册（原生 node:crypto；`POST /nodes/zk-challenge` → 签名 → `POST /nodes/zk-verify` → 5 分钟 token）。

| 层级 | 主机 | 运行内容 |
|---|---|---|
| 👑 Host | Ryzen 7 5800X3D + RTX 4070 Ti 12GB 台式机 | Runner 守护进程 + llama-server（Architect / Workhorse） |
| 🛰️ Sidecar | GTX 1080 8GB 局域网/Tailscale 机器 | `TRUNCADOR_NODES` 对等节点；Verifier / Scout 角色 |
| 🛰️ Fleet | 2+ 台 sidecar | `selectNodeForRole()` 扇出；单槽机器保持串行 |

- **热看门狗**：任何上报 `gpuTempC` 超过 82 °C 的节点都会被自动绕开（`fallbackReason: "thermal_throttle"`）；doctor/弹窗给过热节点打 ⚠️ 标记。

### v0.5.0 → v0.6.0 —— 一条命令到就绪栈

`npm run setup` 一次性跑完硬件调优器与栈体检（GPU 档位、llama-server 计划、
`/deck` URL）；随后 `http://127.0.0.1:4815/deck` 打开 Web 驾驶舱——SSE
Sentinel/Antibody 实时流、租约板、Time-Lapse 拖拽条、Topology/Briefing 视图。

- **自适应换挡模式**（`[!SHIFT_ROLE]`）在 VRAM 压力下热交换 Workhorse ↔
  Architect——0600 会话账本、2,400-token 上限、断路器。
- **法定人数与渐进式云端救援**：破坏性步骤需 2-of-2 法定人数；失败按
  本地 → 云端（脱敏）→ 人工升级，绝不静默重试。
- **v0.6.0**：崩溃恢复步骤日志、`/arena` 基准测试器、对比式 Top-2 教训蒸馏
  + 签名 cartridge 导出（`POST /architect/cartridge/export`）。

---

## 配方 1 —— 单人：RTX 4070 Ti 12GB + 前沿云端 Architect

**今日实装。** 参考配置：RTX 4070 Ti 上的本地 Workhorse，前沿云端模型当 Architect，Truncador 把两者粘起来。

### 硬件与角色

| 角色 | 模型 | 位置 | 预算 |
|---|---|---|---|
| Architect | 前沿云端（规划） | 云端 | n/a——只做规划 |
| Workhorse | 本地 12GB 模型 | RTX 4070 Ti | 4,096 token 预设 |

### 精确的测试与构建工作流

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

### 会话循环

1. 打开弹窗（`Alt+T`）。Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`。这会写入 `[!CONSTRAINTS]` 并给分块器预算上膛。
2. 把云端 Architect 的计划粘贴进 Workhorse 标签页。若超过 4,096 token，**Chunk & Send** 会把它切成 `[CHUNK i/N]`（auto 模式带 1.5s 延迟；🛑 或 `Alt+Shift+K` 可在流中途取消）。
3. 每个 QA 步骤都过 runner 上的 Sentinel gate：PASS 静默通过，FAIL 产出 ≤180 token 的脱敏回执。同一 `stepId+diffSignature` 连续失败两次 → `ESCALATION_REQUIRED`（三振规则）。
4. 关闭会话前：**Deep Save**（≤1,200 token 结构化 schema）或 **Compact Send**（≤180 token）。第二天把交接粘贴进全新上下文——`[!STATELESS]` 让模型重新阅读，而不是依赖记忆。
5. 若 AI 交接覆盖了你保存的默认值，顶部停靠的 **AI Override HUD** 会出现；锁定的轴受保护，一切自动回滚。

---

## 配方 2 —— 异构多 GPU 主机（挖矿延长线友好）

**实装核心 + 蓝图尾部。** 节点注册表、🔒 Locked / 🔄 Dynamic 角色路由与 `--network=none` Saboteur 沙箱已实装（ARCHITECTURE.md §10）；经 `CUDA_VISIBLE_DEVICES` 的端口/角色钉扎（§11）仍是蓝图——联邦胶水尚未发布。

**主机：**RTX 4070 Ti 12GB（x16）+ RTX 3060 12GB（x4 延长线）+ GTX 1080 8GB（x1 延长线）。三种不同显存档位、三种 PCIe 通道宽度——重点在于 Truncador 把它们当作*三个节点*，而不是一块 GPU。

### 实装节点集群

对等节点来自 `TRUNCADOR_NODES`（JSON 数组或逗号分隔 URL）或 `~/.config/truncador/nodes.json`，经线路探测（`GET /health` + llama-server `/props`），由 runner 通过 `GET /nodes` 提供：

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

随后 `selectNodeForRole()` 确定性路由：提供该角色且有空闲槽位的在线节点，锁定专家优先于动态回退，平局按空闲槽位多者、再按 id 决胜。在弹窗 **Node Cluster** 面板（Pro → Bridge）里一次点击即可在 🔒 Locked 与 🔄 Dynamic 之间切换任意节点，经 HMAC 签名的 `POST /nodes` 注册/移除对等节点，并用 `node scripts/doctor.mjs` 对堆栈做健康检查。

### 经 `CUDA_VISIBLE_DEVICES` 的角色钉扎

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

让异构硬件跑起来的规则：

- **不做跨 PCIe 的张量切分。** 唯一的节点间负载是 <10 KB JSON diff（检查点、回执、步骤结果）。延长线通道的延迟永远碰不到模型权重。
- **预算保持按角色。** Turing 节点保留 1,800-token 预设并积极切块；Dispatcher 的 HardwareFit 因子只是把大步骤路由给 4070 Ti。
- **Verifier 放在最弱的卡上也没问题**——QA 步骤是命令运行，不是生成。把 Saboteur（`--network=none` 混沌重放）留在 1080 上：它只需证明离线降级，别无他求。
- **不做流水线并行。** 一份 4,096 token 的检查点 diff 只花几 KB；跨 x1 通道的 KV-cache 分片则永远每 token 多花几毫秒。

---

## 配方 3 —— 过夜离开模式与 Saboteur → Audit → Modularize

**已实装（v0.2.3+）。** 你离开；Squad 在边界内继续干活，只在需要决策时"打电话"给你。

### Away Mode 机制

- **cwd 锁定的 stdin 适配器**：每个拉起的会话都钉在自己的工作目录上（`POST /session/launch`），经 stdin 斜杠命令喂入——任何步骤都闯不进别的项目树。
- **Auto-KV Reset**：节点上下文越过预算时，从最近的 Deep Save 硬重置，而不是静默劣化。
- **Diff-Hash 循环断路器**：对每个提出的 diff 做哈希；同一步骤内哈希重复即自动失败（这就是已实装的 2-Turn Escalation 断路器中 `diffSignature` 那一半——Away Mode 只是让它无人值守）。
- **原子 WIP 提交**：每个被接受的步骤落成独立 commit，过夜崩溃最多损失一步。
- **⏸ Pause & Shelve → ▶ Resume**：把整个队列搁置到磁盘；早上从最后一个检查点恢复。
- **VRAM 让渡 + 反作弊安全模式**：让渡 VRAM 前节点先做检查点并校验自身状态哈希；`yieldOnApps`（游戏启动器、渲染任务）自动挂起合成输入 + 捕获——反作弊看到的是一个空闲浏览器。

### 你不在时的审批流

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

批准之前什么都不执行；队列冻结（Freeze Dispatch）而不是靠猜。

### Saboteur → Audit → Modularize 循环

1. **Saboteur** 在 `--network=none` 沙箱中重放昨晚的检查点，记录每一次崩溃、挂起与静默降级。
2. **Audit**：分诊回执——每条已经 ≤180 token 且已脱敏，所以审计只是阅读练习，不是考古挖掘。
3. **Modularize**：任何在破坏测试下失败两次的模块都被拆分，直到每一块既符合 ≤350 LOC 上限*又*能干净通过一次破坏重放。小文件就是解法；上限强制如此。

### 面向敌意实验的一次性沙箱

- **Saboteur 重放**运行在 `--network=none` 容器*和*一次性 `git worktree`（`git worktree add --detach /tmp/sab-replay HEAD`）中：重放有自己的检出，`git worktree remove --force` 将其销毁——被破坏的树永远碰不到你的工作副本。
- **`[!LANG_ADVISOR]` PoC 基准**：语言/库决策由隔离在 `/tmp/truncador-poc-*` 目录中的一次性概念验证拍板；只有数字回到队列，仓库绝不写入。

---

## 配方 4 —— 好友算力小队与 spot 租赁聚合

**实装邀请流程 + v0.6.0 门控。** 四位好友、四台主机（偶尔加租的 spot GPU）、一个账目公平的小队。

### 今日实装：铸造邀请，好友一条命令加入

```sh
# Host: mints a base64url token (host URL, node id, fresh ZK keypair, runner secret,
# expiry) and prints the exact join line to send your friend; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Squad 组建

- 层级式 4–6 节点 Squad（ARCHITECTURE.md §12）：一个 Architect（谁有前沿订阅谁来当），Workhorse/Distiller 跨主机复制，一个共享 Sentinel。节点故障时角色晋升：干净的 Distiller 在本会话内晋升为 Workhorse。
- 信令 $0：P2P 优先，Tailscale 回退，Worker 最后兜底。

### Spot 租赁 GPU 聚合——让借来的硬件变安全

租来的 spot GPU 默认不受信任。两个机制把它们关住：

- **Blind Receipt**：租赁节点执行步骤，只返回脱敏回执（≤180 token，cloud 档）加一个 diff 哈希——脱敏在任何东西过线之前剥掉密钥、PII 与网络标识符。
- **`idleShutdownMinutes`**：每个聚合节点在队列安静 N 分钟后自动释放，忘记关掉的 spot 实例按分钟计费而不是按夜。释放就是一次 `DRAINING_NODE` ⏳ Finish & Leave：在途步骤完成、倒计时 ETA 发布、队列围绕它重算分数。

### Shadow Architect 崩溃故障转移（v0.5.0）

会话中途，Architect 的机器挂了。备用方零重打接管（ARCHITECTURE.md §13）：

1. 备用方持有签名的 `#shadow=` 邀请，以 30s 心跳租约同步 <10 KB 加密 JSON delta。
2. 主节点安静超过租约 → 备用方从最后同步的检查点自我晋升（**STANDBY_ARMED** 自动接管）。
3. 主节点归来时，**PRIMARY_ONLINE_RECLAIM** 优先交还控制权；前主节点像任何离开的节点一样排空。
4. 到 v0.5.0，双方为每个分发步骤生成 **2-of-2 ZK 回执**，小队无需信任任何单一成员的一面之词即可证明运行了什么——以及在哪些硬件上。

### 热插拔集群手册（v0.4.0 Pass 2C）

会话中途换入/换出对端主机——硬件故障、spot 被回收、升级——而不丢失角色覆盖：

1. **排空离开者。** HMAC 签名的 `POST /nodes`，携带 `{"action":"remove","id":"rig-3060"}`（签名工具：`scripts/invite.mjs`）。`selectNodeForRole()` 立即重算分数——动态回退顶住该角色；在途步骤完成或改道。
2. **拉起替代者。** 启动它的 runner，然后用铸造的邀请加入：`node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815`（zk 握手 → 注册）。SSE `event: nodes` 在每个观察者上确认。
3. **身份交换 = TOFU 拒绝。** 用已知 id 配不同的 Ed25519 密钥会让 `POST /nodes` 失败 → `400 … Ed25519 key mismatch (TOFU pin)`。经带外渠道核验新指纹，然后通过注册表 API `unpin(id)` 或重启 runner 获取全新固定——按设计不存在 HTTP unpin 路由。
4. **验证并证明。** `node scripts/doctor.mjs` + 签名的 `GET /nodes?probe=0`（角色/槽位，不重新探测）；`npm run audit:logs` 校验每一次注册/移除/拒绝的链式轨迹——把头部 mac 记录到本机之外（SECURITY.md）。

---

## 配方 5 —— AI Game Dev + 本地音频/音效 Worker 与 $5 联机服务器

**实装工具链（v0.4.0）+ 蓝图 v0.3.0。** 和小队一起发布一款小型联机游戏：代码保持模块化，每个资产都过确定性门控，唯一租用的硬件是一台 $5/月 VPS，托管权威对局。

### 今日实装：tune、引导与 Game Dev lint 门控

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

🎮 **Game Dev** 弹窗预设（Pro → Hardware Auto-Configure）把同样的规则注入 `[!CONSTRAINTS]`：`gamedev=strict no_per_frame_alloc one_system_per_file`。

### 模块化实体脚本（每个 ≤350 LOC）

游戏逻辑一个实体/系统一个文件——`player.gd`、`enemy_spawner.gd`、`net_sync.gd`——每个都在全仓库 350 LOC 上限之下，Cartographer 永远不会标记巨石文件，每次 Saboteur 重放都很便宜。Godot `.gd` 文件与其他一切一样被扫描。

### Observer 帧级 QA + Saboteur 模糊测试

- **Observer**（`[!VISUAL_ASSERT]`）：每个被接受的步骤后抓帧并断言不变量——玩家在地面上、不穿墙、HUD 已绘制、无黑帧。断言失败产出 ≤180 token 的脱敏回执，与任何其他 QA 步骤相同。
- **Saboteur** 在 `--network=none` 沙箱中重放输入/物理混沌：加载期按键 spam、10× dt 尖峰、向网络代码模拟注入丢包。离线降级必须被*证明*，而不是假设（配方 3 的循环）。

### 音频/资产 Worker + 确定性 Sentinel gate

专门的音频/资产 Worker 节点渲染音效并烘焙资产；Sentinel gate 在输出进入仓库前拒绝非确定性结果。检查是纯数学——不调模型，输入字节稳定：

- 每类音频的 RMS 在 −24…−6 dBFS 内（音效比环境音更响）。
- LUFS-I 在流派目标 ±1 LU 内；真峰值 ≤ −1 dBTP。
- 时长在规格 ±5% 内；`.wav`/`.ogg` 容器 + 编码经校验。

一次重渲染若让 RMS 偏移 0.1 dB 就会过不了门控——这意味着*生成器*是非确定性的。修种子，别修资产。

### 联机服务器：$5/月 VPS 或按局临时创建

唯一租用的部件是一台轻量**确定性**权威服务器（tick 锁定、种子校验状态），跑在 $5/月 droplet 级 VPS 上。好友经 Tailscale 或直连端口加入；服务器从不持有密钥——Blind Receipt 语义适用于每个聚合节点。按局游玩时临时拉起、最后一名玩家离开即拆除（`idleShutdownMinutes` 风格）：按小时计费，而不是按月。
