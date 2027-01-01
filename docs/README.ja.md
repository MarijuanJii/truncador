> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![Chrome ウェブストアで入手](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![Firefox Add-ons で入手](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.0-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

<p align="center">
  <img src="../extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

# Truncador — 決定論的マルチAIエージェントハーネス & コンテキスト圧縮器

**v0.6.2:** `/deck` コックピットが10言語に完全多言語化、🔔 Notification Bay、Bridge & Runner ピル — v0.6.0コアの上に。

**v0.6.0** — 長い AI コーディング・セッションのための、ローカルファーストなコンテキスト圧縮、シークレット秘匿化、QA ゲーティング——今度は **対照的 top-2 ブレークスルー記憶**、Ed25519 署名付き cartridge エクスポート、クラッシュ再開ステップジャーナル、マルチタッドクラウドルーティング、Selector Doctor、`/arena` ベンチマーカーを添えて。実行時 npm 依存ゼロ: ランナーには Node ビルトイン、拡張にはブラウザ Web API のみ。

Truncador はコンテキスト窓の死を生き延びます。進行中のプロジェクト状態を秘匿化チェックポイントへ圧縮し、**Cloud Architect**(作業を計画する AI)と **Local Workhorse**(それを実行するモデル)の間のワンクリック引き継ぎを生成し、失敗レシートがもう 1 ターンを燃やす前に、すべての QA ステップをローカルの Sentinel 審判員でゲートします。

すべては `chrome.storage.local` と `127.0.0.1` の上に残ります。サーバーなし、テレメトリなし、依存なし — ビルド時さえも。**Chrome Web Store** で入手可能、またはリポジトリのビルドを展開して読み込めます(下記 *検証と読み込み* 参照)。

## 神経系を一目で

| 臓器 | コンポーネント | 役割 |
|---|---|---|
| 👀 **目と手** | Observer(`content.js` + 📸 Snap Tab)· ランナーのドライバー | DOM を見て、リロード/クリック/入力 — ヒューマン・イン・ザ・ループなしで UI を自己テスト。 |
| 👄 **口と耳** | ボイス・コディレクター(`[!SAY]` / `[!ASK_VOICE]`) | ローカル TTS が秘匿化済みテキストを読み上げ; STT が 1 つの音声回答を聴く。 |
| 🧠 **作業記憶** | チェックポイント、Deep Save、クラッシュ再開ステップジャーナル | コンテキスト窓の死 *と* プロジェクト クラッシュの両方を生き延びる ≤180/≤1,200 トークンの状態。 |
| 📚 **長期記憶** | Architect アーカイブ(教訓 + `[!POTENTIAL_PATTERN]`)、👑 Grand Ledger | 重み付きの教訓と対照的ブレークスルー; 署名済み cartridge としてエクスポート可能。 |
| 🛡️ **免疫系** | 自己修復型 Antibody + Sentinel ゲート | 全ての FAIL レシートから学習; 決定論的主審は 3 ターン目を決して燃やさない。 |
| 🦴 **脊椎と反射弧** | コンテキストバジェット背骨（`context-budget.mjs`）+ グラマースキーマ | 動的 `[!ENV_BUDGET]`、プレモーテム不変条件、Uカーブ目標アンカー、フレッシュコンテキスト引き継ぎで長時間実行を人の介添えなしに軌道へ。 |

## v0.6.0 の新機能

- 📈 **単調な能力エンベロープ** — ロールの予算は実行中は上方へのラチェットのみ; ダウングレードには明示的な `[!LESSON_OVERRIDE]` が必要で、サイレント リセットは绝不。
- 🔁 **フェンスなしステージ引き継ぎ** — `[!STAGE_HANDOFF]...[/STAGE_HANDOFF]` が生作業をステージ間でフェンスのエスケープ ゼロで移動; `/deck` は Raw Handoff Vault を保持。
- 🛡️ **出力ガード + コントラクト ロック** — Smart-Quote と Completeness ガードが途中切れの回答を阻止; `[!API_LOCK]` が API コントラクトを実行全体に固定。
- 🧬 **対照的記憶** — Architect アーカイブは無制限化され、`{ antiPattern, fixPattern }` ブレークスルー(Sentinel FAIL 時の top-2 リコール)を蒸留; 検証済み教訓(`weight ≥ 0.65`)を Ed25519 署名付き cartridge パックとしてエクスポート。
- 📓 **クラッシュ再開ステップジャーナル** — 全ステップがジャーナルに記録され、死んだランナーは `[!LEASE]` スコープをそのままに停止位置から正確に再開。
- 🗂️ **マルチタッド クラウドルーティング** — クラウド スロットはタブ間にルーティングされ、タブ上限では自動 DOM ロールオーバー; ワンクリックの **Selector Doctor** が壊れたハーネス セレクターを修復。
- 🏟️ **`/arena` ベンチマーカー + プロジェクト & ドクター API** — UCB1 供給の総当たりリーダーボード; `POST /project/scan` が cartridge をあなたのスタックにマッチング、`POST /doctor/repair` が安全な修正を適用、`npm run invite --stream` が検証済み StreamSync ルーム リンクを全招待に追加。

*(v0.5.0 のすべて — `/deck` PWA、TOFU ピン、クーラム ゲート、クラウドレスキュー、`[!SHIFT_ROLE]`、cartridge 読み込み、`npm run setup` — はそのまま現役; 下記チェンジログ参照。)*

## v0.5.0 の新機能

**Pass 2 — 決定論的実行とフリート スケーリング:**

- 🧭 **2-of-2 クーラムゲート**(`runner/quorum-gate.mjs`)— 破壊的作業は Architect + Sentinel の合意(PASS/FAIL/TIMEOUT)を要する; 破壊的パスパターン(`.truncador/`、シークレット、auth)は自動承認のために dry-reject。
- ☁️ **漸進クラウドレスキュー** — 失敗したローカルステップは Tier 1 ローカル → Tier 2 クラウド(秘匿化ペイロードのみ)→ Tier 3 人間へエスカレート; サイレントリトライなし。
- 🔀 **適応 VRAM シフトモード**(`[!SHIFT_ROLE]`、`runner/shift-scheduler.mjs`)— VRAM 圧下でノード間を Workhorse ↔ Architect がホットスワップ; セッション台帳 0600、2,400 トークン上限、ブレーカー付き。
- 📦 **署名付き Skill Cartridge**(`runner/cartridge-loader.mjs`)— `truncador-pack.json` は Ed25519 検証後のみ読み込み; 信頼できない指令は `fence.js` が無効化、実行可能キーは dry-reject。
- 🗺️ **公開フェデレーション ディレクトリなし** — ノード検出は明示的にペアリングしたピア間のみ(`npm run invite`、`known-peers.json` の TOFU ピン); 公開レジストリもリレーもインターネット公開エンドポイントもない。
- 🛠️ **`npm run setup`**(`scripts/setup.mjs`)— ハードウェア チューナー + スタック チェックを 1 コマンドで: GPU ティア検出、llama-server プラン、`/deck` URL。

**Pass 1 — コックピットとボイス:**

- 🖥️ **PWA Web コックピット** — インストール可能なワークスペース `GET /deck`: Sentinel PASS/FAIL + Antibody のライブ SSE ストリーム、`[!LEASE]` 所有ボード、ドラッグ対応 Time-Lapse バー、サンドボックス化された StreamSync ドロワー(ループバック ゲート、シークレット ゼロ)。
- 🔐 **永続 TOFU ピン** — ピアの Ed25519 キーは `~/.config/truncador/known-peers.json`(0600)経由で再起動を越えて生存; `invite.mjs --unpin` でローテーション。設計上 HTTP の unpin パスなし。
- 🎙️ **Discord 自動ダッキング** — 任意のダッキングは Discord ボイス中にメディア sink-input を 35% 下げ、なめらかに復帰; Win/macOS では no-op。

## v0.4.5 の新機能

- 🎙️ **Cross-Reality ボイス・コディレクター** — `[!SAY:]` / `[!ASK_VOICE:]` ディレクティブを AI の返信から解析し、まず秘匿化してからブラウザの Web Speech API で読み上げ。ランナーは署名付き `/audio/speak` + `/voice/note` シームを公開。
- 👑 **Grand Ledger** — 階層型チェックポイント マージャー: 全チェックポイントをプロジェクト → ピン留め優先のツリーに畳み込み、プロジェクトごとに重複除去されたロールアップ生成。
- 🧬 **自己修復型 Antibody 免疫メモリ** — Sentinel の失敗シグネチャは再起動を越えて生存: 2 回以上の失敗で修復を提案、4 回でそのステップを隔離し、それ以上トークンを燃烧する前に止める。
- 🎰 **UCB1 バンディット ルーター** — 上限 500 件のテレメトリログ上の自己校正型モデルルーティング。
- 🤝 **ファイル所有リース**(`[!LEASE]`)— スコープ付きチームメイト リース(TTL 15 分)。競合する編集は上書きではなく `409 LEASE_CONFLICT` を受け取る。
- ⏱️ **Time-Lapse レジャー** — Sentinel PASS 判定の上限 200 フレームのビジュアル再生。キューが自愈する様子を眺められる。

## なぜ大半の AI ツールは 8GB–16GB のコンシューマ GPU で失敗するのか

本気の AI ワークフローを回すのに、クラウド請求書も 24GB のカードも必要ではありません。この構成は **デスクトップ PC（AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB）に、LAN/Tailscale メッシュへつなぐ GTX 1080 8GB のサイドカーを加え**、さらに **無料のクラウド Architect ティア** を足したもの — そしてこの組み合わせを機能させるのが Truncador です: 厳格な匿名化がシークレットを手元に留め、秘匿化チェックポイントがコンテキスト窓を生かし、ローカルの Sentinel 審判員が小規模モデルに誠実さを保たせます。4070 Ti が Workhorse を動かし、1080 サイドカーが Verifier を担当します; それ以外はすべて自分のネットワークの外には出ません。

## 6 ロールの自律スタック

6 つのロール契約が運用コアを形成します — *ロール契約* とは別プロセスではなく、ディレクティブのバンドルと検証義務の組み合わせです。1 つの物理モデルがターンをまたいで複数の帽子をかぶることができます; Sentinel はかぶりません(これはプロンプトではなくコードです)。VRAM クラス別のモデルペア: [RECIPES.md](RECIPES.ja.md)。

| # | ロール | 役割 | 最小構成 | 推奨 |
|---|---|---|---|---|
| 1 | **Architect** | ディレクター/プランナー — 作業を分解し、キュー順序を管理 | ローカル `12GB` `Qwen4-35B-A3B` + SearXNG または無料クラウドチャット | クラウドフロンティア `Gemini 2.5 Pro` / `Claude` / `GPT-5`、またはオープンウェイト `70B–235B+` |
| 2 | **Scout** | リポジトーマッパー & AST/ログの目 — 誰かが編集する前に地形を把握 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`(`≤1,800` トークン) | `8GB–12GB` `Qwen2.5-Coder-7B` または `Qwen4-35B-A3B`(`≤4,096` トークン) |
| 3 | **Workhorse** | コード実行者 — 予算内で一度に 1 ステップ | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL`(`≤4,096` トークン) |
| 4 | **Verifier** | 差分 & 2 軸 `Severity × Intent` セキュリティ批評家 | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B`(`≤1,800` トークン) | `12GB+` `Qwen4-35B-A3B`、または 2-of-2 クーラム |
| 5 | **Observer** | ブラウザ DOM スクラブ & `📸 Snap Tab` ビジュアルの目 | VRAM `0` — `content.js` ヒューリスティックメーター | `content.js` + ローカル `1.5B–3B` クラシファイア / `Qwen-VL` |
| 6 | **Sentinel** | 決定論的ゲート & 権威ある `ISO-8601` クロック | VRAM `0`、LLM トークン `0` — 純粋な Node.js/拡張コード | 同じ — 決定論こそが機能 |

すべてのセッションは **3 ステップのプレフライト準備ハンドシェイク** で始まります: Scout のプロジェクト/ランタイム自動プローブ → 自動設定された `truncador.qa.json` ドライバー一致(Extension / Web / Desktop / CLI)→ 🛑 キルスイッチ(`Alt+Shift+K`)が構えられたスコープ付きワンクリック同意カード。完全な仕様: [ARCHITECTURE.md](ARCHITECTURE.ja.md) §2。

### 6 ロールの相互作用マップ

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>計画</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>コードの目</i>"]
  S -->|"repo/AST マップ"| W["<b>Workhorse</b><br/><i>実行</i>"]
  W -->|"diff"| V["<b>Verifier</b><br/><i>2 軸 QA</i>"]
  V -->|"判定"| G["<b>Sentinel</b><br/><i>決定論的ゲート · X/X DAG バリア</i>"]
  G -->|"PASS / FAIL 領収書 ≤180 tok"| A
  O["<b>Observer</b><br/><i>DOM マップ + 📸 Snap Tab</i>"] -->|"UI diff"| G
  H["<b>Hands</b><br/><i>プラガブルな reload / click / type ドライバー</i>"] -->|"DOM 状態"| O
  W -.->|"UI ステップ"| H
  H -.->|"Soft-Skip Gate → [!TEST_WALKTHROUGH]"| G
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

## チートシート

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
| 🎮 Game Dev | 4,096 トークン | Godot/Unity/Bevy — `gamedev=strict` GC + モジュール性ルールを `[!CONSTRAINTS]` に注入。 |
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

### ノードクラスター(v0.3.0-dev)

`runner/node-registry.mjs` が 1 台のマシンをフリートビューに変える: ピアは `TRUNCADOR_NODES`(JSON 配列またはカンマ区切り URL)または `~/.config/truncador/nodes.json` から取得され、各ノードはライブプローブされる(`GET /health` + llama-server `/props` → GPU モデル、VRAM MiB、空き/総スロット)。

- **`GET /nodes` / `POST /nodes`**(登録 · ハートビート · 削除)はランナー上にあり、他の全エンドポイントと同様に HMAC 署名; 変更は SSE でブロードキャストされる(`event: nodes`)。
- **🔒 Locked と 🔄 Dynamic のロールルーティング**: `selectNodeForRole()` は決定論的 — ロックされた専門家が動的フォールバックに優先し、同点は空きスロット数、次に id で決する。ポップアップの **Node Cluster** パネル(`extension/popup-nodes.js`、Pro → Bridge)で 1 クリックによりノードを 2 モード間で切り替えられる。
- **Saboteur サンドボックス**(`runner/sandbox-runner.mjs`): 境界付きテストバッチは使い捨ての rootless Podman コンテナ(Docker フォールバック)で実行 — リポジトリは読み取り専用マウント、tmpfs ステージング、`--network=none --memory=512m --cpus=1`、≤30s 上限。ランタイムなし → `sandbox_unavailable`; サンドボックスなしのホストへのフォールバックは絶対にしない。
- **Observer 視覚プローブ**(`runner/observer-probe.mjs`): スクリーンショット 1 枚(≤4 MB)が ≤180 トークンの `{pass, summary, issues[]}` 判定になり、`observer` ロールを宣言したノードへルーティングされる。
- **`node scripts/doctor.mjs`** — ワンクリックの ✅/⚠️/❌ スタックチェック(ランナー、llama-server の空きスロット、GPU、サンドボックス準備、プロバイダータイムアウト)、約 1.5s;**`npm run bump -- <semver>`** は 5 つのバージョンファイルを同期して進め、監査が各リリースで同じ同期を再検査する。

### 分散型インディー・フリート

中央サーバーなし、アカウントなし、クラウド仲介なし — 「スタジオ」とは招待トークンでホストのレジストリに加わる友人のマシンのことだけ:

```mermaid
flowchart LR
  subgraph Host["<b>あなた（ホスト rig）</b>"]
    H1["<b>Architect + Sentinel</b><br/><i>/nodes レジストリ · ハッシュチェーン監査</i>"]
  end
  subgraph Peers["<b>ピア rig（招待参加）</b>"]
    P1["<b>Workhorse</b> <i>(12GB ローカル LLM)</i><br/><b>Verifier · Observer · Scout</b> <i>(余剰 GPU 機)</i>"]
  end
  Host <-->|"ZK handshake · HMAC 署名 POST /nodes<br/><i>SSE イベント · Ed25519 TOFU ピニング · 改ざん検知チェーン</i>"| Peers
```

ホットスワップマニュアル(セッション途中で友人のマシンを入れ替えてもロール上書きを失わない): [RECIPES.md](RECIPES.ja.md) § Hot-Swap Cluster。

### ハーデニングと改ざん検知可能な証拠(v0.4.0 Pass 2C)

- **HMAC ハッシュチェーン監査ログ**(`runner/audit-chain.mjs`)— `audit.jsonl` の各行が `{ chain: { prev, mac } }` を持つ; いずれかの行の編集・削除・複製・並べ替えはチェーンを断ち、`npm run audit:logs` が最初の破損ファイル + 行番号を報告する。専用安定 0600 キーで署名(起動ごとのランナーキーではない); 末尾切り詰めは外部記録されたヘッダー mac との照合で検出。完全なセマンティクス + 限界: [SECURITY.md](SECURITY.ja.md)。
- **ノードレジストリのハーデニング** — ピアのプローブ応答本文はハード 256 KB 上限でストリーム読み取り(`readCappedJson`); ピア提供の id/url/label/gpu 内の ANSI エスケープペイロードは正規化前に除去; Ed25519 **TOFU キーピン**はピン済みノード公開鍵を差し替える再登録を拒否する(`POST /nodes` は `400` を返す)。
- **マニフェスト CSP + 監査ゲート 9–10** — 拡張ページは `'self'` デフォルト CSP を取得(`unsafe-inline`/`unsafe-eval` なし、ループバック `connect-src`)、必須ホスト権限は正確なサイトでなければならない; ワイルドカードは `optional_host_permissions` 下でのみ許可。どちらも各リリースで `npm run audit` が強制する。
- **敵対的ファジングスイート**(`tests/fuzz-hardening.test.js`)— 500 回の決定論的イテレーション: プロトタイプ汚染イベントペイロード、チェーン改ざん操作(ビット反転 / 行削除 / 複製 / 並べ替え / ガース注入)、プローブ本文溢れ、ANSI 注入、TOFU キー交換シーケンス。

### Game Dev とコミュニティ計算プール(v0.4.0)

- **`node scripts/tune.mjs`**(`npm run tune`)— `nvidia-smi` を読み、VRAM をティア(scout / workhorse / architect)にマッピングし、あなたの GPU に最適な正確な `llama-server` コマンドを出力。`--bench` で稼働中サーバーの実デコード tok/s も計測。シングルスロット対応: `total_slots = 1` で計画。
- **`node scripts/invite.mjs`**(`npm run invite`)— base64url 招待トークン(ホスト URL、ノード id、新規 ZK キーペア、ランナーキー、有効期限)を発行。友人は出力された 1 行コマンドを実行するだけ; 参加フローは zk-challenge → sign → verify → `POST /nodes` 登録。期限切れまたは改ざんされたトークンは null に解決される。
- **`POST /project/init`**(`runner/project-init.mjs`)— git レスのプロジェクトディレクトリを初期化: エンジン自動検出(godot/unity/unreal/bevy/web)、エンジン対応の `.gitignore`、GDD テンプレート、git がある場合は `truncador-ai` ブランチ。既存ファイルを絶対に上書きしない。
- **Game Dev lint ゲート**(`runner/gamedev-gate.mjs`、`POST /gamedev/check` 経由也可)— 静的チェック: モジュール性(スクリプト >350 LOC)、孤児 `.meta` ファイル、未解決の `res://` 参照、ホットループ GC ジッター(`_process`、`Update(`、`tick()`… 内の `new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate`)。🎮 プリセットが `[!CONSTRAINTS]` に注入するのと同じルール。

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

# v0.4.0: hardware tuner + friend invite minting
npm run tune                      # tier recommendation + llama-server command (--bench to measure)
npm run invite                    # prints a join one-liner for a friend's machine
npm run setup                     # v0.5.0: tuner + doctor combo — one command to a ready stack

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## スケーリングのビジョン(v0.2.3 → v0.6.0 shipped)

- **v0.2.3-dev** — Away Mode: cwd ロックされた stdin アダプター、Auto-KV Reset、Diff-Hash Loop Breaker、アトミックな WIP コミット、⏸ Pause & Shelve → ▶ Resume、VRAM Yield + Anti-Cheat Safe-Mode、msmtp/webhook 承認。
- **v0.3.0-dev** — 🔒 Locked / 🔄 Dynamic ロールルーティングとポップアップの Node Cluster パネルを備えたマルチノード・クラスター登録; rootless `--network=none` Saboteur サンドボックス; Observer 視覚プローブ; `doctor.mjs` + `bump-version.mjs`。
- **v0.3.1** — ポップアップの帰属フッター(作者 + オープンソースリンク)、content script とポップアップ両方の Alt+Shift+K 一時停止/再開トグルのフォールバック、修正された ▶ Start Runner クリップボードコマンド。
- **v0.4.0** — ハードウェアチューナー(`tune.mjs`)、ZK 参加ハンドシェイク付きの友人招待トークン(`invite.mjs`)、git レスプロジェクト初期化(`POST /project/init`)、Game Dev プリセット + Scene/Meta/GC lint ゲート(`gamedev-gate.mjs`)、そして Pass 2C ハーデニング: ハッシュチェーン監査ログ、TOFU ノードピン、プローブ上限、マニフェスト CSP ゲート。
- **v0.4.5** — Cross-Reality ボイス・コディレクター(`[!SAY]` / `[!ASK_VOICE]`)、👑 Grand Ledger チェックポイント マージャー、自己修復型 Antibody 免疫メモリ、UCB1 バンディット ルーター、`[!LEASE]` チームメイト リース、Sentinel PASS タイムラプス レジャー — すべてのモジュール実装・テスト済み。
- **v0.5.0** — Pass 1: Web コックピット PWA(`/deck` ライブ SSE ストリーム + Time-Lapse)、永続 TOFU ピン、Discord 自動ダッキング。Pass 2: 2-of-2 クーラム ゲート、漸進クラウド レスキュー、適応 VRAM シフト モード(`[!SHIFT_ROLE]`)、署名付き Skill Cartridge、`npm run setup`。
- **v0.6.0** *(現在)* — 単調な能力エンベロープ、フェンスなし `[!STAGE_HANDOFF]` + Raw Handoff Vault、出力ガード + `[!API_LOCK]`、対照的 top-2 蒸留と署名済み cartridge エクスポートを備えた無制限の Architect アーカイブ、クラッシュ再開ジャーナル、マルチタッド クラウドルーティング、Selector Doctor、`/arena` ベンチマーカー、`/project/scan` + `/doctor/repair`、`invite --stream`。次は Shadow Architect フェイルオーバー(署名付き `#shadow=` 招待)、$0 P2P シグナリング、2-of-2 ZK レシート。

完全な設計: [ARCHITECTURE.md](ARCHITECTURE.ja.md) · 実践セットアップ:
[RECIPES.md](RECIPES.ja.md)

## 制約(交渉の余地なし)

- すべてのファイル ≤350 LOC — これらのドキュメントも含め `node scripts/audit.mjs` が強制します。クリーンな縦方向フォーマット; ゴルフした一行書き禁止。
- JS ソース全体で動的 HTML シンク(`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`)ゼロ。DOM は `createElement` + `textContent` で構築されます。
- 実行時 npm 依存ゼロ — 拡張もランナーも同じです。
