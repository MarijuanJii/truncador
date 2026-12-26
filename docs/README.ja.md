> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

<p align="center">
  <img src="../extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

# Truncador — 自律 AI ワークフロー・オーケストレーター & コンテキスト圧縮器

**v0.2.3-dev** — 長い AI コーディング・セッションのための、ローカルファーストなコンテキスト圧縮、シークレット秘匿化、QA ゲーティング。実行時 npm 依存ゼロ: ランナーには Node ビルトイン、拡張にはブラウザ Web API のみ。

Truncador はコンテキスト窓の死を生き延びます。進行中のプロジェクト状態を秘匿化チェックポイントへ圧縮し、**Cloud Architect**(作業を計画する AI)と **Local Workhorse**(それを実行するモデル)の間のワンクリック引き継ぎを生成し、失敗レシートがもう 1 ターンを燃やす前に、すべての QA ステップをローカルの Sentinel 審判員でゲートします。

すべては `chrome.storage.local` と `127.0.0.1` の上に残ります。サーバーなし、テレメトリなし、依存なし — ビルド時さえも。

## なぜ大半の AI ツールは 8GB–16GB のコンシューマ GPU で失敗するのか

本気の AI ワークフローを回すのに、クラウド請求書も 24GB のカードも必要ではありません。この構成は **ゲーミングノート PC + 埃をかぶった予備 GPU(GTX 1060 6GB)** に **無料のクラウド Architect ティア** を加えたもの — そしてこの組み合わせを機能させるのが Truncador です: 厳格な匿名化がシークレットを手元に留め、秘匿化チェックポイントがコンテキスト窓を生かし、ローカルの Sentinel 審判員が小規模モデルに誠実さを保たせます。予備 GPU が Workhorse を動かし、無料クラウドティアが Architect を動かす; それ以外はすべて `127.0.0.1` の外には出ません。

## 6 ロールの自律スタック

6 つのロール契約が運用コアを形成します — *ロール契約* とは別プロセスではなく、ディレクティブのバンドルと検証義務の組み合わせです。1 つの物理モデルがターンをまたいで複数の帽子をかぶることができます; Sentinel はかぶりません(これはプロンプトではなくコードです)。VRAM クラス別のモデルペア: [RECIPES.md](../RECIPES.md)。

| # | ロール | 役割 | 最小構成 | 推奨 |
|---|---|---|---|---|
| 1 | **Architect** | ディレクター/プランナー — 作業を分解し、キュー順序を管理 | ローカル `12GB` `Qwen4-35B-A3B` + SearXNG または無料クラウドチャット | クラウドフロンティア `Gemini 2.5 Pro` / `Claude` / `GPT-5`、またはオープンウェイト `70B–235B+` |
| 2 | **Scout** | リポジトーマッパー & AST/ログの目 — 誰かが編集する前に地形を把握 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`(`≤1,800` トークン) | `8GB–12GB` `Qwen2.5-Coder-7B` または `Qwen4-35B-A3B`(`≤4,096` トークン) |
| 3 | **Workhorse** | コード実行者 — 予算内で一度に 1 ステップ | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL`(`≤4,096` トークン) |
| 4 | **Verifier** | 差分 & 2 軸 `Severity × Intent` セキュリティ批評家 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`(`≤1,800` トークン) | `12GB+` `Qwen4-35B-A3B`、または 2-of-2 クーラム |
| 5 | **Observer** | ブラウザ DOM スクラブ & `📸 Snap Tab` ビジュアルの目 | VRAM `0` — `content.js` ヒューリスティックメーター | `content.js` + ローカル `1.5B–3B` クラシファイア / `Qwen-VL` |
| 6 | **Sentinel** | 決定論的ゲート & 権威ある `ISO-8601` クロック | VRAM `0`、LLM トークン `0` — 純粋な Node.js/拡張コード | 同じ — 決定論こそが機能 |

すべてのセッションは **3 ステップのプレフライト準備ハンドシェイク** で始まります: Scout のプロジェクト/ランタイム自動プローブ → 自動設定された `truncador.qa.json` ドライバー一致(Extension / Web / Desktop / CLI)→ 🛑 キルスイッチ(`Alt+Shift+K`)が構えられたスコープ付きワンクリック同意カード。完全な仕様: [ARCHITECTURE.md](../ARCHITECTURE.md) §2。

### 6 ロールの相互作用マップ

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

### 手 + 目: 自動 UI セルフテスト

**Observer** は目です(`content.js` DOM マップ + `📸 Snap Tab` 視覚キャプチャ — 最小構成で VRAM ゼロ); **truncador-runner** は手です(プラグ可能な reload/click/type ドライバー)。この 2 つにより、Architect と Workhorse は人間の介在なしに UI ビルドを検証できます:

1. **セルフテストループ** — Workhorse がパネルをパッチ; Observer が前後の DOM をスクラブし、その間ランナーがリロードし、フローをクリックで辿り、コンソールエラーをキャプチャ。Sentinel が 2 つの DOM マップ + スナップショットを差分; 両軸ともクリーン → PASS、キューが自動的に進行。
2. **Soft-Skip ゲート** — リファクタがハーネスのセレクターをブロックする予期しないモーダルを出した場合: これは製品障害ではなく *予期しない* UI ハーネスエラーです。ステップは SKIPPED としてマークされ(ターンを燃やさず、エスカレーションもなし)、ウォークスルー時に人間の目向けに最終的な `[!TEST_WALKTHROUGH]` チェックリストに追記されます。

## 4 つのコアアクション(Simple モード)

Simple モードは 1 画面です: **Target AI**、**Checkpoint Depth**、**Project Scratchpad**、そして引き継ぎボタン。重要な 4 つのワークフローは Pro モードの 1 タブ先にありますが、常に Simple からワンクリックで届きます:

| アクション | 場所 | 機能 |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | GPU バジェットを選択(RTX 4070 Ti = 4,096 トークン / Pascal 6GB = 1,800 トークン / Custom)、`[!CONSTRAINTS]` を書き込み、チャンカーバジェットを構える。`[!AUTO_DECIDE]` は分割を AI に選ばせます。 |
| **Compact Send** | Pro → Checkpoints | ≤180 トークンの秘匿化チェックポイントをコピー — 窓がほぼ満杯になるときの外科的な引き継ぎ。 |
| **Deep Save** | Pro → Checkpoints | 完全な構造化 Deep Save スキーマ(≤1,200 トークン、秘匿化済み): 変更ファイル、最後のコマンド、未コミット差分、テスト状況、次のステップ。 |
| **Chunk & Send** | Pro → Bridge / chunker | バジェット超過のペイロードをラベル付き `[CHUNK i/N]` 片に分割 — `manual`(1 ステップずつ)か `auto`(遅延 + キルスイッチ取消フック付きの順次送信)。 |

## v0.2.3-dev チートシート

### ワイヤディレクティブ(常に英語、UI はどの言語でも)

| ディレクティブ | 目的 |
|---|---|
| `[!STEP_CONFIG]` | 3 軸ステップ設定: コンテキスト深度、出力バジェット、ツールアクセス — 独立した軸ロックと閉じた列挙の検証付き。 |
| `[!CRITIQUE: stance=...]` | コデザイン批評家: Supportive Hardening / Balanced Critic / Devil's Advocate をすべての引き継ぎに添付。 |
| `[!ROADMAP]` | Roadmap Architect プロンプト — AI に修正だけでなく拡張を依頼します。 |
| `[!CADENCE:]` | 作業スタイルカード(≤90 トークン): ペーシング、ターン長、チェックインのリズム。 |
| `[!STATELESS]` | ゼロからの再読み込みを強制; 記憶されたファイル内容への依存なし。 |
| `[!CONSTRAINTS]` | 硬い境界: トークンバジェット、ハードウェア上限、禁止アクション — plus すべての引き継ぎに `style=extract_not_golf`(クリーンな縦方向コード; ゴルフした一行書き禁止)。 |
| `[!AUTO_DECIDE]` | 分割の決定を AI に委譲(`⚡ Pick Recommended` チップ付き)。 |
| `[!THINKING]` | 推論ノリのダイヤル: `off / low / med / high / auto`。閉じた列挙 — 未知のレベルは拒否され、決して推測されません。 |
| `[!CHECKPOINT]` | ストリーム内に再開可能な状態境界を示します。 |

コマンド接頭辞は設定可能です: 正準は `[!`、`::` と `@trunc:` も受け付けます。

### ティア別秘匿化(`redactor.js`)

- **local** ティア(デフォルト): OpenAI/GitHub/Google キー、`Bearer` トークン、PEM ブロック、`api_key=` 代入、ホームパス — 保存やエクスポート前にマスクされます。
- **cloud** ティア: マシンから出ていくものすべてに PII とネットワーク識別子(メール、`.internal` / `.lan` / `.corp` ホスト)を追加します。

### ハードウェアプリセット

| プリセット | バジェット | ユースケース |
|---|---|---|
| RTX 4070 Ti | 4,096 トークン | ローカル 12GB ワークホース + フロンティアクラウドアーキテクト。 |
| Pascal 6GB | 1,800 トークン | 古い GPU; 積極的な圧縮を強制します。 |
| Custom… | 256+(刻み 256) | あらゆる構成; チャンカーへ直接供給。 |

### セッショントゥール

- **📸 Snap Tab** — アクティブなタブを 1 ステップでチェックポイント草案にキャプチャします。
- **Project Pills** — プロジェクトごとのチェックポイントのスコープ指定と並べ替え(Newest / Project A-Z / Pinned); 最大 500 チェックポイント、すべて秘匿化済み。
- **🛑 キルスイッチ**(`Alt+Shift+K`)— 自動チャンク配信を停止し、ランナーの `TRUNCADOR_KILL` を切り替えます(追跡中の全プロセスグループへの SIGKILL)。
- **🤖 Auto-AI Orchestrator** — ポップアップブリッジトグル。最新の Deep Save をスナップショットし、cwd 固定セッションをランナー上で起動し、スラッシュコマンド(`/new`、`/compact`、`/undo`、`/status`)で駆動し、停止時または **Revert & Stop Now** 押下時に前後の状態を整合させます。
- **Top Docked AI Override HUD** — AI 引き継ぎが保存されたベースラインのデフォルトを上書きするときの永続バナー(モーダルではありません)。ベースラインのスナップショットを取得し、ロック済み軸の上書きを防ぎ、完了時やクラッシュ後の再オープン時に自動で元に戻し、次回起動時に孤立した上書き状態を回復します。

### ローカルオーケストレーションデーモン

`runner/truncador-runner.mjs` は **127.0.0.1 のみに** バインドします(ポート 4815):

- `${ts}.${method}.${path}.${body}` への HMAC-SHA256 `X-Truncador-Sig`。≤60 秒のリプレイ窓と `timingSafeEqual` 比較付き。
- Append-only `audit.jsonl`(5 MB でローテーション; 直近 50 イベントは RAM に)。
- シリアライズされた FIFO ミューテックス、`idempotencyKey` による冪等ディスパッチ、20 秒のトークン停滞ウォッチドッグ、kill/shutdown 時のプロセスグループクリーンアップ。
- **Sentinel ゲート**(`sentinel-gate.mjs`): すべての QA ステップで Verifier → Sentinel → Architect。失敗は ≤180 トークンの外科的な FAIL レシートを生成し、TruncadorRedactor で秘匿化されます。同じ `stepId+diffSignature` が連続して 2 回失敗すると **2-Turn Escalation** が作動: ランは 3 ターン目を燃やす代わりに `ESCALATION_REQUIRED` で停止します。

## スピード vs. 厳密さ — ダイヤルを選ぼう

| ダイヤル | 厳密(デフォルト) |高速プロトタイピング |
|---|---|---|
| ファイル上限 | ファイルあたり ≤350 LOC、`scripts/audit.mjs` が強制 |スパイクのためローカルで上限を緩和; マージ前に再監査 |
| QA パス | すべてのステップで Sentinel ゲート: 遅いがレシートはクリーンでエスカレーションは自動 | `[!THINKING: off]` + 最後の 1 回だけ手動の `node --test tests/` |
| 引き継ぎ | Compact Send ≤180 トークン、Deep Save スキーマ、両ティア秘匿化 | 生のペイロードプレビュー、貼って進む |

経験則: **厳密さはセッションが 2 つのコンテキスト窓にまたがった瞬間に元が取れます。** その基準未満なら速く出荷; 超えるなら Sentinel ゲートとチェックポイント規律に記憶させましょう。

## 検証と読み込み(コピペ)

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

## スケーリングのビジョン(v0.2.3-dev → v0.5.0)

- **v0.2.3-dev** — Away Mode: cwd ロックされた stdin アダプター、Auto-KV Reset、Diff-Hash Loop Breaker、アトミックな WIP コミット、⏸ Pause & Shelve → ▶ Resume、VRAM Yield + Anti-Cheat Safe-Mode、msmtp/webhook 承認。
- **v0.3.0** — 非対称 multi-GPU 構成: `CUDA_VISIBLE_DEVICES` によるポート/ロール固定、<10 KB の JSON 差分、ゼロ PCIe テンソル分割。
- **v0.4.0** — スクワッド: 階層的な 4–6 ノード連合、ロール昇格/再配分、条件付き `[!RACE: n=2]`、ライブカウントダウン ETA 付き `DRAINING_NODE` ⏸ Finish & Leave。
- **v0.5.0** — Shadow Architect フェイルオーバー(署名済み `#shadow=` 招待、30 秒ハートビートリース、暗号化されたデルタ同期、STANDBY_ARMED 自動再開)、$0 の P2P シグナリング、2-of-2 ZK レシート。ルームポリシー、モデレーション、ロール別リーダーボードを備えた統合 PWA `/deck` + `/arena`。

完全な設計: [ARCHITECTURE.md](../ARCHITECTURE.md) · 実践セットアップ:
[RECIPES.md](../RECIPES.md)

## 制約(交渉の余地なし)

- すべてのファイル ≤350 LOC — これらのドキュメントも含め `node scripts/audit.mjs` が強制します。クリーンな縦方向フォーマット; ゴルフした一行書き禁止。
- JS ソース全体で動的 HTML シンク(`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`)ゼロ。DOM は `createElement` + `textContent` で構築されます。
- 実行時 npm 依存ゼロ — 拡張もランナーも同じです。
