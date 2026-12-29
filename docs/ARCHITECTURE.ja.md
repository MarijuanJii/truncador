> 🌐 [English](../ARCHITECTURE.md) · [README](README.ja.md)

# Truncador — アーキテクチャ

**v0.6.0** の設計リファレンス。以下のすべてのコンポーネントは、このコードベースの 2 つの厳格な制約に従います: **ファイルあたり ≤350 LOC**(`scripts/audit.mjs` が強制)と **実行時 npm 依存ゼロ**(Node ビルトイン + ブラウザ Web API のみ)。ロードマップ節は未来を見据えた設計図です; v0.6.0(Pass 1–2)は完全に実装され `tests/` でテスト済みです。

## 1. 6 ロールの自律スタック

6 つのロール契約が運用コアを形成します — *ロール契約* とは別プロセスではなく、ディレクティブのバンドルと検証義務の組み合わせです。ロールは合成されます: 1 つの物理モデルがターンをまたいで複数の帽子をかぶることができますが、同一ターン内では決してできません。VRAM クラス別の最小構成と推奨モデルは [RECIPES.md](RECIPES.ja.md) にあります。

| # | ロール | 契約 |
|---|---|---|
| 1 | **Architect** | ディレクター/プランナー。計画し、分解し、`[!STEP_CONFIG]` / `[!ROADMAP]` を発行する。コードを直接編集しない; キュー順序を所有する。 |
| 2 | **Scout** | リポジトーマッパー & AST/ログの目。編集前にプロジェクト構造・テストランナー・ランタイムをマッピングし、読み取り専用のプレフライトプローブ(§2)を実行する。 |
| 3 | **Workhorse** | ハードウェア予算内で一度に 1 ステップを実行する。`+ Added / ~ Changed / ! Gotchas` を報告し、自由連想はしない。 |
| 4 | **Verifier** | 差分 & 2 軸 `Severity × Intent` のセキュリティ批評家。ステップのコマンドのみを実行 — DOM なし、意見なし。注入された `exec` シーム経由で `{ code, stdout, stderr }` を発行し、テストをハーメティックに保つ(`runner/sentinel-gate.mjs`)。 |
| 5 | **Observer** | ブラウザ DOM スクラブ & `📸 Snap Tab` ビジュアルの目。レンダリング結果に関するテキスト上の主張を信頼する代わりに `[!VISUAL_ASSERT]` で視覚状態をアサートする。ランナーのプラグ可能な reload/click の「手」と組み合わせて UI セルフテストを行う(§7)。 |
| 6 | **Sentinel** | 権威ある審判員 — 決定論的なコードであり、プロンプトではない。PASS か外科的な FAIL レシートを ≤180 トークンで要約し、TruncadorRedactor で秘匿化してシークレットがマシンから出ることを防ぐ。権威ある `ISO-8601` クロック、X/X DAG バリア、隔離討論、2-Turn Escalation(§7)を所有する。 |

補助的なペルソナが同じ契約スタイルでコア 6 ロールに重ねられます: **Distiller**(決定に関係する事実を失わずに任意のペイロードを ≤180 トークンへ圧縮 — Compact Send の裏側にあるコンプレッサー)、**Saboteur**(カオステスター: `--network=none` サンドボックスでチェックポイントを再生し、オフライン時の穏やかな劣化を実証する)、**Meta-Observer**(モデルの `⟨think⟩` ストリームにタップ; 検出器 FACT_PIN と THRASHING は Dispatcher にフラグを立て、ターン途中では立てない)、そして **Scribe**(README/ARCHITECTURE/RECIPES とロケールバンドルを出荷時の挙動と整合させる; パリティは監査で強制)。

## 2. 3 ステップのプレフライト準備ハンドシェイク(`truncador.qa.json`)

未知のマシンに対しては何も実行しません。セッションの最初の QA ステップの前に、Truncador は 3 ステップのハンドシェイクを実行します:

1. **Scout 自動プローブ** — プロジェクト + ランタイムの読み取り専用スキャン: パッケージマネージャー、テストランナー、Node バージョン、GPU/VRAM クラス、ブラウザターゲット、利用可能な QA サーフェス(Extension / Web / Desktop / CLI)。書き込みなし、インストールなし。
2. **`truncador.qa.json` の自動設定** — プローブ結果がドライバ一致にコンパイルされる: 各サーフェスがドライバを取得(Extension → `content.js` 注入; Web → 許可リスト済みホストの DOM スクラブ; Desktop → ランナー起動のハーネス; CLI → `node --test` + 監査)、加えてロール別トークンバジェットとサンドボックスフラグ。このファイルは Sentinel ゲートがディスパッチごとに読む唯一の信頼できる情報源です。
3. **ワンクリックのスコープ付き同意カード** — ユーザーは何をプローブし何を実行するかがスコープ付きで正確に見え、1 クリックで構えます。🛑 キルスイッチ(`Alt+Shift+K`)は最初のステップが実行される *前に* 構えられる — 停止は常にワンキーボードストロークの距離にあります。

ハードウェアやスタックの変更後にハンドシェイクを再実行するのは低コストで冪等です; `truncador.qa.json` の差分は他のすべてのペイロードと同様に <10 KB の JSON です。

## 3. Dispatcher: プリエンプションなしのティック + 重み付きキュー

Dispatcher は実行中のステップを中断しません。**ティック** — ステップ間の境界付きスケジューリング機会 — で前進し、保留中キューを 4 要素の重み付きスコアで並べ替えます:

| 要素 | 意味 | 重みの方向 |
|---|---|---|
| **Unblocks** | このステップが解放する保留ステップ数(依存のファンアウト)。 | 解放される多い → 優先度が高い。 |
| **Retry** | 同じ `stepId+diffSignature` の連続失敗回数。 | リトライは 1 回まで; 2 回目の失敗で 2-Turn Escalation(`ESCALATION_REQUIRED`)が発動し、ステップはキューを離れる。 |
| **HardwareFit** | ノードの予算に対する推定トークン数(RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / カスタム)。 | 丸ごと収まるステップがチャンキングが必要なステップに勝つ。 |
| **Aging** | 最終ディスパッチからの経過時間。 | スコアの低いステップの飢餓を防ぐ。 |

ティックのセマンティクス: 各ティックで Dispatcher は (a) 完了したステップ結果を排水し、(b) スコアを再計算し、(c) ノードあたり最大 1 つの新しいステップを受け入れ、(d) キルスイッチに即座に従う — `TRUNCADOR_KILL` はティックの位相に関係なく追跡プロセスグループに SIGKILL を送る。プリエンプションなしは意図的です: ステップ途中のプリエンプションこそが半端に適用された差分を生み、それは結局 Sentinel が審判することになります。

## 4. ワイヤプロトコル(`extension/protocol.js`)

- 設定可能なコマンド接頭辞 — `[!` が標準; `::` と `@trunc:` も受け入れられます。
- 標準タグ: ベアスイッチ(`[!ROADMAP]`)とコロン形式(`[!CADENCE:]`)。
- `[!STEP_CONFIG]` は 3 軸(コンテキスト深度、出力バジェット、ツールアクセス)を **独立した軸ロック** 付きで解析します — ロックされた軸は後続の引き継ぎすべてを無傷で越えます — および値の閉じた列挙検証。
- ワイヤタグは UI 言語に関係なく常に英語; i18n は人間向けラベル(`data-i18n` + ロケールバンドル)にのみ触れます。
- 動的バックティックフェンスサニタイザーが、モデル出力を保存または転送する前に正規化するため、ネストされたコードフェンスがチェックポイントスキーマを破損できません。
- `[!THINKING: off|low|med|high|auto]` — 閉じた列挙検証付きの推論努力ダイヤル(`formatThinking` / `parseThinkingLevel`); 未知のレベルは例外をスローします。
- すべての `[!CONSTRAINTS]` ペイロードは `style=extract_not_golf` で終わります: 監査のアンチゴルフ規則のワイヤ版 — `for (` ヘッダーの外で 1 行に 3 つ以上のトップレベル文を詰め込むことはできません。

## 5. 秘匿化ティアー(`extension/redactor.js`)

| ティアー | 規則 | 適用時期 |
|---|---|---|
| **local**(デフォルト) | API キー(`sk-`、`ghp_`、`AIza…`)、`Bearer` トークン、PEM/OpenSSH/PGP ブロック、`api_key=` 代入、ホームパス。 | すべての保存とすべてのエクスポート — 未秘匿化のものがストレージに触れることはない。 |
| **cloud** | PII + ネットワーク識別子を追加: メールアドレス、`.internal` / `.local` / `.lan` / `.corp` / `home.arpa` ホスト。 | マシンから出るものすべて(引き継ぎコピー、ランナーディスパッチ)。 |

Sentinel ゲートは FAIL レシートにも同じリダクターを再利用します(`redactString`)。`[REDACTED]` マーカーがテキストを長くするため、秘匿化後に第 2 のハードキャップを設けます。トークン推定は意図的に安価で統一されています: ランナーでは `ceil(chars/4)`、チャンカー/ポップアップのバジェット経路では `ceil(chars/3.6)`。

## 6. ローカルオーケストレーションデーモン(`runner/truncador-runner.mjs`)

- **127.0.0.1 のみ** にバインドされる HTTP + SSE サーバー、デフォルトポート **4815**(`TRUNCADOR_PORT` で上書き可; テストはエフェメラルポート 0 を使用)。
- 認証: `${ts}.${method}.${path}.${body}` に対する HMAC-SHA256 の `X-Truncador-Sig`(`X-Truncador-Timestamp` 付き)、≤60 秒のリプレイウィンドウ、`timingSafeEqual`。
- 監査: 追記専用 `audit.jsonl`、5 MB でローテーション → `audit.1.jsonl`、HUD 用に直近 50 イベントを RAM に保持。
- 並行性: Sentinel ゲート実行を囲むシリアライズ済み FIFO ミューテックス; `idempotencyKey` による冪等ディスパッチ; 20 秒トークン停滞ウォッチドッグ(AbortController); デタッチド spawn + `TRUNCADOR_KILL` / シャットダウン時の `process.kill(-pid)` プロセ スグループクリーンアップ。
- **Sentinel ゲートパイプライン**(`sentinel-gate.mjs`): Verifier がステップを実行 → Sentinel が `[PASS]` か外科的な FAIL レシート(失敗行のみ、≤12 行、≤180 トークン、秘匿化済み)を発行 → Architect が `CONTINUE`、`RETRY_ALLOWED`、`ESCALATION_REQUIRED` を判定。ブレーカーキーは `${stepId}|${diffSignature}`: 変化しない差分が 2 回失敗すると実行が停止する。

## 7. Sentinel: 決定論的なコア

Sentinel は純粋な Node.js/拡張コードです — VRAM `0`、LLM トークン `0`。完全に所有する 4 つの保証:

- **権威ある `ISO-8601` クロック。** すべてのレシート、監査イベント、チェックポイントのスタンプは Sentinel のクロックを使用します; モデルが自分で日付を作ることはありません。したがってモデルがタイムスタンプを捏造しても `audit.jsonl` の順序付けは信頼できます。
- **X/X DAG バリア。** ステップは依存 DAG の上にあり、下流のステップは X 個の前提すべてが報告して初めて解放されます。部分解放も競合する依存子もなし — バリアは各ティックで再確認されます。
- **2 軸隔離討論。** Verifier または Meta-Observer が疑わしい差分/出力をフラグしたとき、Sentinel は 2 つの独立した軸 — **Severity**(本物だった場合の爆発半径)× **Malicious Intent**(敵対的注入 vs. 正直なミス)— で討論を招集し、その間疑わしい成果物は `--network=none --read-only --cap-drop=ALL` サンドボックスに隔離されます。再キューには両軸のクリアが必要; いずれかでも高温なら 2-Turn Escalation が発動します。
- **Soft-Skip UI QA 延期。** ハーネスエラーが *予期しない* もの(セレクタードリフト、想定外モーダル、アサート途中の再レンダリング)である UI ステップは Soft-Skip ゲートで延期されます: SKIPPED としてマーク — ターンを燃やさず、エスカレーションもなし — し、人間の目向けの最終 `[!TEST_WALKTHROUGH]` チェックリストに追記されます。決定論的な失敗(テスト終了コード、赤いコンソール)は決して soft-skip されません。

**手 + 目** ループはこの保証の上に乗ります: Observer(`content.js` DOM マップ + `📸 Snap Tab`)が目の役割; `truncador-runner` がプラグ可能な reload/click/type の手を供給; Sentinel が上記のゲートでスナップショットを審判します。

## 8. AI Override HUD(`extension/popup-override-hud.js`)

AI 引き継ぎが保存されたベースラインデフォルト(`[!STATELESS]`、`[!CONSTRAINTS]`、`[!AUTO_DECIDE]`、`[!STEP_CONFIG]`、`[!NEXT_TURN_CONFIG]`)を上書きするときに表示される、永続的な **トップドックバナー — モーダル決してなし**。

- **ベースラインスナップショット**: 上書きが適用される前に設定からキャプチャ。
- **ロック軸保護**: ベースラインでロックされた軸は、受信した引き継ぎによって決して上書きされない。
- **自動元戻し**: タスク完了またはクラッシュ後の再表示時に、保存されたデフォルトが戻る。
- **孤児回復**: `truncador_ai_override_state` に永続化された状態はポップアップ初期化時に整合されるため、クラッシュしたセッションが HUD を置き去りにできない。

## 9. Auto-AI Orchestrator ブリッジ & セッションデッキ(v0.2.3-dev)

ポップアップの 🤖 **Auto-AI Orchestrator** カード(`extension/popup-bridge.js`)は拡張を境界付きディスパッチコンソールに変えます。トグルを ON にすると、最新の Deep Save が `preAutoDeepSnapshot` としてスナップショットされ、Override HUD(§8)が `{ autoDecide: true }` で構えられ、ライブのブリッジステータスピルが表示されます。OFF にする — または **Revert & Stop Now** を押す — と `reconcileAutoRunCheckpoint()`(`extension/popup-deepsave.js`)が呼ばれ、ピン留めされた実行前ゴールと実行後の検証済み状態を新しい `ds-*-merge` チェックポイントにマージします; スナップショットが消えていれば、何も書き込まずにクリーンにロールバックします。

ランナー側では `runner/session-deck.mjs` がセッションを管理します:

- **`POST /session/launch`** は `{ cwd }` をピン留め(存在しディレクトリであることを検証)して `opencode` を起動する。決定論的な `sess-NNN` id + PID、デタッチドプロセスグループ、共有 cwd 衝突時の警告付き。
- **`POST /session/cmd`** は `/new`、`/compact`、`/undo`、`/status` を書き込む — 厳密にターゲットセッションの stdin へ、他には何も。未知のセッション、重複 id、未対応コマンドは 400 で拒否される。
- ポップアップはすべての呼び出し(`GET /health` も含む)を `extension/runner-client.js`(ブラウザでは Web Crypto)経由で §6 と同じ HMAC-SHA256 方式で署名します。

スラッシュコマンドバーはアクティブな `sessionId` にバインドされ、ブリッジの健全性は 5 秒ごとにポーリングされます。テスト: `tests/bridge-session.test.js`。

## 10. ノードクラスタ & ロールルーティング(v0.3.0-dev)

`runner/node-registry.mjs` のライブコア: 1 台のマシンが、巨大な 1 つの GPU を装うことなくフリートビューになる。

- **ピア検出**: `TRUNCADOR_NODES` 環境変数(JSON 配列またはカンマ区切り URL)を `~/.config/truncador/nodes.json` とマージ; `probeNode()` が各ピアの `GET /health` と llama-server の `/props` にアクセス → ステータス(`online`/`offline`)、GPU モデル、VRAM MiB、`slotsTotal`/`slotsIdle`。
- **エンドポイント**: ランナー上の `GET /nodes` と `POST /nodes`(登録 · ハートビート · 削除)— §6 と同じ HMAC 方式; すべての変更が SSE(`event: nodes`)でブロードキャストされる。
- **決定論的ロールルーター** `selectNodeForRole(role)`: そのロールを提示しアイドルスロットを持つオンラインノード; `roleMode: "locked"` の専門家が `"dynamic"` フォールバックに勝つ。同点は `slotsIdle` の多い順、次に id で決める — 同じフリートは常に同じルーティングをする。`{ acquire: true }` はスロットを予約する(`max_subagents = total_slots`、シングルスキル llama-server 対応)。
- **ポップアップ制御**: `extension/popup-nodes.js`(Pro → Bridge)がライブのヘルスバッジ、👑/🛰️ ティアバッジ、サーマルピルを描画し、ノードを 🔒 Locked と 🔄 Dynamic の間でワンクリックで切り替える — 厳密に `createElement` + `textContent` で構築。
- **Host/サイドカーティア & サーマルフェイルオーバー(Pass 4)**: ノードは `tier: "host"|"sidecar"` を持つ(ランナー自身のレコードが host; 明示的なティアが勝ち、不正なティアは例外をスロー)。各ピアの `/health` からプローブされた `gpuTempC`(ローカルマシンはキャッシュ付きの非ブロッキング nvidia-smi リーダー経由)。`selectNodeForRole()` は冷却されたノードを優先; すべての候補が 82 °C を超えていても、`fallbackReason: "thermal_throttle"` タグ付きの最良の高温ノードを返す — 可用性第一で、静かな飢餓は決してない。ピア登録は Ed25519 ZK ハンドシェイク(`runner/zk-peer-auth.mjs`、ネイティブ node:crypto)でゲートされる: `POST /nodes/zk-challenge` → クライアントが秘密鍵でチャレンジメッセージに署名 → `POST /nodes/zk-verify` が署名を検査し 5 分トークンを発行; ノンスは使い捨て(リプレイガード)、チャレンジは 60 秒で失効する。

### Saboteur サンドボックス & Observer プローブ

- **`runner/sandbox-runner.mjs`**: 境界付きテストバッチは使い捨ての rootless Podman コンテナ(Docker フォールバック)で実行 — 読み取り専用リポジトリマウント、tmpfs スクラッチ、`--network=none --memory=512m --cpus=1`、≤30 秒のウォールキャップ。ランタイムがない → `sandbox_unavailable`; サンドボックスなしのホストフォールバックは決して存在しない。
- **`runner/observer-probe.mjs`**: スクリーンショット(≤4 MB)が ≤180 トークンの `{pass, summary, issues[]}` 判定になり、`selectNodeForRole()` 経由で `observer` ロールを提示するノードへルーティングされる。
- **ツール類**: `scripts/doctor.mjs` が ✅/⚠️/❌ のスタックチェックリスト(ランナー、llama-server スロット余裕、GPU、サンドボックス準備)を約 1.5 秒で表示; `scripts/bump-version.mjs` がバージョン付き 5 ファイルを同期して進め、監査が実行ごとにその同期を再検査する。

## 11. ハードウェアスケーリング(v0.3.0)— 非対称マルチ GPU ラグ

設計目標: 異種 GPU(例: x1/x4 マイニングライザーレーン上の RTX 4070 Ti + RTX 3060 + GTX 1080 8GB)が、巨大な 1 つの GPU を装うことなく 1 つの Squad に参加する。

- **`CUDA_VISIBLE_DEVICES` によるポート/ロールピン留め**: 各ロールは物理デバイスインデックスにピン留めされ、Workhorse はステップ途中で移行しない。
- **<10 KB の JSON 差分** が唯一のノード間ペイロード。PCIe を介したテンソル分割はしない — ライザーレーンをまたぐパイプライン並列性はゼロ。4,096 トークンのチェックポイント差分は KV キャッシュシャードを送るより安上がりだからだ。
- バジェットはロールごとに保持される: 各ノードは自身の `[!CONSTRAINTS]` トークン上限とチャンカー挙動を維持; Dispatcher の HardwareFit 要素がステップを丸ごと収まるノードへルーティングする。

## 12. Squad & フェデレーション(v0.4.0)

- **階層型 4–6 ノード Squad**: Squad ごとの Architect 1 名、Workhorse/Distiller ロールは複製、Sentinel は共有。失敗時のロール昇格と、ノードの参加/離脱に伴う再均衡。
- **条件付き `[!RACE: n=2]`**: 曖昧なステップでは同じステップを 2 つのノードにディスパッチ; Sentinel が審判し、勝った差分のみがキューに入る — レースは条件付きでありデフォルトではないため、コストは境界内にとどまる。
- **`DRAINING_NODE` ⏳ Finish & Leave**: 離脱を求められたノードは実行中のステップを完了し、その後ライブのカウントダウン ETA を公開する間、Dispatcher がその周囲でキューを再スコアリングする。プリエンプションなし、孤児ステップなし。

## 13. Shadow Architect(v0.4.0–v0.5.0)— クラッシュフェイルオーバー

スタンバイノードはコンテキストを失わずに Architect セッションを引き継げる: 署名付き `#shadow=` 招待トークン(トークンなければシャドウなし); 30 秒ハートビートリース(再署名しなければ状態は回収される); 増分暗号化デルタ同期(<10 KB の JSON 差分のみ、エンドツーエンド — シャドウは生シークレットを決して見ない); プライマリーがリースを過ぎても静かになったときの **STANDBY_ARMED** 自動再開; そして元の Architect が戻ったときの **PRIMARY_ONLINE_RECLAIM** 優先ハンドバック(シャドウは他の `DRAINING_NODE` と同様にドレインする)。

## 14. シグナリング & レシート(v0.5.0)

- **$0 シグナリング**: P2P ファースト、Tailscale フォールバック、Cloudflare Worker が最後の手段 — 調整に有料インフラは決して必要としない。
- **2-of-2 ZK レシート**: 送信ノードと受信ノードの両方が、ディスパッチされたすべてのステップについて検証可能なレシートを生成; Squad はどの単一ノードの言葉も信頼せずにステップが実行されたことを証明できる。

## 15. セキュリティ、モデレーション、統合 PWA(`/deck` + `/arena`)

1 つの PWA、2 つのサーフェス: **/deck**(Fleet Command Deck — Squad を運用)と **/arena**(ロール別リーダーボードとマッチビュー)。

### ルームポリシーマニフェスト

すべてのルームが最初にルールを宣言する: `minContextTokens`(基準未満の参加者は自動的に観戦者へ降格)、`localOnly`(そのルームからのクラウドティアへの送出なし)、そしてセッション中にノードのバジェットが下がったときの `auto-downgrade` 挙動。

### モデレーションラダー

- **ルーキー猶予期間**: 新メンバーは読み取り専用/制限ディスパッチ期間中に運用される。
- **ディスパッチ凍結**: 管理者はルームのキューを即座に凍結できる(誰もキックせずにインシデント対応)。
- **観戦者** モード、**手動キック**、しきい値ベースの **自動キック**(例: Meta-Observer からの THRASHING フラグの反復)。
- **Ed25519 + フィンガープリント BAN**: アカウントだけでなくデバイスフィンガープリントにキー付け — 同じハードウェアでの新規アカウントでも BAN は洗浄されない。

### オプトインの INPUT_LEASE リモート制御

ルームホストは入力サーフェスの一時的な制御を付与できる:

- **PID フォーカルック** — リースはプロセス ID にバインドされ、フォーカス喪失で終了する。
- **ゴーストカーソル** — リモート入力は別のカーソルとして描画され、ローカルユーザーになりすますことはない。
- **HUMAN_PRIORITY_PAUSE** — ローカルのキーボード入力/移動があれば即座にリモートリースが一時停止; バッチ化された `[!REQUEST_ACCESS]` プロンプト + 7 日 TTL の **Grants Manager** により、恒久的なリモートアクセスは決して存在しない。

### /arena リーダーボード

ロール別リーダーボード(Architect / Scout / Workhorse / Verifier / Observer)で、ロールごとの **Apex バッジ上限が勝利数 250 / 500 / 2,500**、さらに **MVP & Clutch Save ティッカー**。Sentinel は設計上 MVP スコアリングから除外される: 審判員は競争しない。

## 16. v0.4.5 → v0.6.0 コア — ディレクター、元帳、リース、コックピット、クーラム、cartridge、対照的記憶

以下のすべてのモジュールが実装・テスト済み(`tests/v045-*`、`tests/v050-*`):

- **Voice Co-Director**(`extension/voice-director.js`)— AI の返信から `[!SAY:]` / `[!ASK_VOICE:]` を解析; 読み上げ前にすべての発話を秘匿化; ランナーは署名付き `/audio/speak` + `/voice/note` シームを公開。
- **Grand Ledger**(`extension/grand-ledger.js`)— 共有チェックポイントをプロジェクト → ピン留め優先のツリーにマージし、プロジェクトごとに重複除去されたロールアップを生成。
- **Antibody ストア**(`extension/antibody-store.js`)— Sentinel の失敗シグネチャは再起動を越えて生存; ≥2 回の失敗で修復を提案、≥4 回でステップを隔離。
- **バンディットルーター**(`extension/bandit-router.js`)— 上限付きテレメトリログ上の UCB1 モデル選択。
- **リースマネージャー**(`runner/lease-manager.mjs`)— ファイルスコープのマルチプレイヤーリース; 競合は `409 LEASE_CONFLICT` で応答; デフォルト TTL 15 分。
- **タイムラプスレジャー**(`extension/timelapse-ledger.js`)— Sentinel PASS 判定の上限付きビジュアル再生。
- **v0.5.0 の追加**: 永続 TOFU ピン(`tofu-pins.mjs` → `known-peers.json`、0600、CLI `--unpin` のみ)、Discord 自動ダッキング(`audio-bridge.mjs`)、ループバック ゲート付き read-only PWA Web コックピット(`/deck`)、クーラム ゲート(`quorum-gate.mjs`、破壊的パスは自動承認绝不)、適応シフト モード(`shift-scheduler.mjs`、`[!SHIFT_ROLE]`)、署名付き Skill Cartridge(`cartridge-loader.mjs` + `fence.js`)、ディレクトリ、`npm run setup`。
- **v0.6.0 の追加**(`tests/v060-*`、すべてグリーン): 単調な能力エンベロープ; フェンスなし `[!STAGE_HANDOFF]` + `/deck` Raw Handoff Vault; Smart-Quote と Completeness の出力ガード; `[!API_LOCK]` コントラクト ガード; 対照的 top-2 `{antiPattern, fixPattern}` ポテンシャル蒸留と Ed25519 署名付き cartridge エクスポート(`POST /architect/cartridge/export`)を備えた無制限の Architect アーカイブ(`architect-memory.mjs`); クラッシュ再開ステップジャーナル(`step-journal.mjs`); マルチタッド クラウド スロットルーティング + DOM ロールオーバー(`tab-orchestrator.js`、`v060-routes.mjs`、`v060-pass2-routes.mjs`); Selector Doctor; `/arena` ベンチマーカー; `POST /project/scan`; `POST /doctor/repair`; `npm run invite --stream`。

## 17. ファイルマップ(v0.6.0)

```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director, grand-ledger, antibody-store, bandit-router, timelapse-ledger, popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generated 16/32/48/128 PNGs), triad.svg, logo-t.svg (README banner)
runner/               truncador-runner.mjs + sentinel-gate.mjs + session-deck.mjs + node-registry.mjs + tofu-pins.mjs + zk-peer-auth.mjs + sandbox-runner.mjs + lease-manager.mjs + deck-routes.mjs + observer-probe.mjs + quorum-gate.mjs + shift-scheduler.mjs + cartridge-loader.mjs + directory-client.mjs + v050-routes.mjs + architect-memory.mjs + step-journal.mjs + v060-routes.mjs + v060-pass2-routes.mjs (127.0.0.1:4815)
scripts/              audit.mjs, doctor.mjs, setup.mjs, tune.mjs, invite.mjs, bump-version.mjs, build-chromium/firefox.mjs · tests/ 31 test files (node --test tests/)
README.md             user guide + cheat-sheet · ARCHITECTURE.md this file · RECIPES.md hands-on rig recipes
```
