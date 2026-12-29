> 🌐 [English](../RECIPES.md) · [README](README.ja.md)

# Truncador — レシピ

ソロのデスクから友人グループの計算スワッドまで — ライブの部品はそう明示し、ロードマップの尾部は [ARCHITECTURE.md](ARCHITECTURE.ja.md) へ指し示す。

---

## ハードウェア → モデルのペアリング(コピペ用)

実証済みの 3 つの VRAM クラスをスタックロールにマッピング。すべてのサーバーは `127.0.0.1` にバインド; Sentinel ゲートがプロンプトを各ロールのプリセットバジェットで上限抑止する。

| VRAM | マシン | スタックロール | モデル | バジェット |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` または `Qwen3-4B`(Q4) | ≤1,800 tok プリセット |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`; 推奨 `Qwen4-35B-A3B` `UD-Q4_K_XL` | ≤4,096 tok プリセット |
| 24 GB | 2× RTX 3060 | ローカル Architect + 並列 Workhorse | `Qwen4-35B-A3B` `UD-Q4_K_XL` を両カードに分割; Workhorse は `Qwen2.5-Coder-14B` ×2 | 8,192 ctx / ≤4,096 tok |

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

### Host / サイドカーティア & サーマルフェイルオーバー(v0.3.0 Pass 4)

3 つのスケーリングティア、1 つのフリートビュー — 👑 **Host** はランナーを動かすマシン(127.0.0.1:4815); 🛰️ **サイドカー** は LAN/Tailscale メッシュ上のピアマシンで、Ed25519 ZK ハンドシェイク(ネイティブ node:crypto; `POST /nodes/zk-challenge` → 署名 → `POST /nodes/zk-verify` → 5 分トークン)を介して登録される。

| ティアー | マシン | 何を動かすか |
|---|---|---|
| 👑 Host | Ryzen 7 5800X3D + RTX 4070 Ti 12GB デスクトップ | ランナーデーモン + llama-server(Architect / Workhorse) |
| 🛰️ Sidecar | GTX 1080 8GB の LAN/Tailscale マシン | `TRUNCADOR_NODES` ピア; Verifier / Scout ロール |
| 🛰️ Fleet | サイドカー 2+ | `selectNodeForRole()` がファンアウト; シングルスキルマシンは逐次処理のまま |

- **サーマルウォッチドッグ**: `gpuTempC` が 82 °C を超えて報告されるノードには自動的に迂回ルーティングされる(`fallbackReason: "thermal_throttle"`); doctor/ポップアップは高温ノードを ⚠️ でフラグする。

---

### v0.5.0 → v0.6.0 — コマンドから完成スタックへ

`npm run setup` はハードウェア チューナーとスタック チェックを一度に実行する(GPU ティア、llama-server プラン、`/deck` URL); その後 `http://127.0.0.1:4815/deck` を開いて Web コックピットへ — Sentinel/Antibody のライブ SSE ストリーム、リース ボード、ドラッグ対応 Time-Lapse バー、Topology/Briefing ビュー。

- **適応シフト モード**(`[!SHIFT_ROLE]`)は VRAM 圧下で Workhorse ↔ Architect をホットスワップ — セッション台帳 0600、2,400 トークン上限、ブレーカー。
- **クーラムと漸進クラウド レスキュー**: 破壊的ステップは 2-of-2 クーラムを要する; 失敗は ローカル → クラウド(秘匿化)→ 人間 へエスカレート、サイレント リトライなし。
- **v0.6.0**: クラッシュ再開ステップジャーナル、`/arena` ベンチマーカー、対照的 Top-2 教訓蒸留 + 署名済み cartridge エクスポート(`POST /architect/cartridge/export`)。

---

## レシピ 1 — ソロ: RTX 4070 Ti 12GB + フロンティアクラウド Architect

**今日から稼働。** リファレンス構成: RTX 4070 Ti 上のローカル Workhorse、Architect にはフロンティアクラウドモデル、そして両者をつなぐ Truncador。

### ハードウェア & ロール

| ロール | モデル | 場所 | バジェット |
|---|---|---|---|
| Architect | フロンティアクラウド(計画) | クラウド | n/a — 計画のみ |
| Workhorse | ローカル 12GB モデル | RTX 4070 Ti | 4,096 トークンプリセット |

### 正確なテスト & ビルドワークフロー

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

### セッショングループ

1. ポップアップを開く(`Alt+T`)。Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`。これにより `[!CONSTRAINTS]` が書き込まれ、チャンカーバジェットが構えられる。
2. クラウド Architect の計画を Workhorse タブに貼り付ける。4,096 トークンを超える場合、**Chunk & Send** が `[CHUNK i/N]` に分割する(自動モードは 1.5 秒遅延; 🛑 または `Alt+Shift+K` でストリーム途中取り消し)。
3. すべての QA ステップはランナー上の Sentinel ゲートを通る: PASS は無音、FAIL は ≤180 トークンの秘匿化レシートを生成。同じ `stepId+diffSignature` での連続 2 回の失敗 → `ESCALATION_REQUIRED`(3 ストライク規則)。
4. セッションを閉じる前に: **Deep Save**(≤1,200 トークンの構造化スキーマ)または **Compact Send**(≤180 トークン)。翌日、引き継ぎを新しいコンテキストに貼り付ける — `[!STATELESS]` がモデルに記憶を信頼せず再読させる。
5. AI 引き継ぎが保存済みデフォルトを上書きした場合、トップドックの **AI Override HUD** が表示される; ロックされた軸は保護され、すべて自動的に元へ戻る。

---

## レシピ 2 — 異種マルチ GPU ラグ(マイニングライザー対応)

**ライブ コア + ブループリント尾部。** ノードレジストリ、🔒 Locked / 🔄 Dynamic ロールルーティング、`--network=none` Saboteur サンドボックスは稼働中(ARCHITECTURE.md §10); `CUDA_VISIBLE_DEVICES` によるポート/ロールピン留め(§11)が未だブループリントのまま — フェデレーションの接着部はまだ出荷されていない。

**ラグ:** RTX 4070 Ti 12GB(x16)+ RTX 3060 12GB(x4 ライザー)+ GTX 1080 8GB(x1 ライザー)。VRAM クラスが 3 種、PCIe レーン幅も 3 種 — 要点は、Truncador がこれを *1 つの GPU ではなく 3 つのノード* として扱うことだ。

### ライブのノードクラスタ

ピアは `TRUNCADOR_NODES`(JSON 配列またはカンマ区切り URL)または `~/.config/truncador/nodes.json` から取得され、ワイヤ上でプローブされる(`GET /health` + llama-server `/props`)。ランナーが `GET /nodes` で配信する:

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

`selectNodeForRole()` はその後決定論的にルーティングする: ロールを提示しアイドルスロットを持つオンラインノード、locked の専門家が dynamic フォールバックに勝つ、同点はアイドルスロットの多い順次に id で決める。どのノードもポップアップの **Node Cluster** パネル(Pro → Bridge)で 🔒 Locked と 🔄 Dynamic の間を切り替えでき、HMAC 署名付き `POST /nodes` でピアを登録/削除し、`node scripts/doctor.mjs` でスタックの健全性を確認する。

### `CUDA_VISIBLE_DEVICES` によるロールピン留め

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

異種ハードウェアを機能させる規則:

- **PCIe を介したテンソル分割はしない。** ノード間の唯一のペイロードは <10 KB の JSON 差分(チェックポイント、レシート、ステップ結果)。ライザーレーンのレイテンシがモデルの重みに触れることはない。
- **バジェットはロールごとに保持される。** Turing ノードは 1,800 トークンプリセットを維持し積極的にチャンキングする; Dispatcher の HardwareFit 要素は大きなステップを単に 4070 Ti へルーティングするだけだ。
- **最弱カードでの Verifier も問題ない** — QA ステップはコマンド実行であり、生成ではない。Saboteur(`--network=none` のカオス再生)は 1080 に置いておく: オフライン時の劣化を実証することしか必要としない。
- **パイプライン並列性なし。** 4,096 トークンのチェックポイント差分はキロバイトコスト; x1 レーン上の KV キャッシュシャードは永久にトークンあたりミリ秒のコストだ。

---

## レシピ 3 — 夜間の Away Mode と Saboteur → Audit → Modularize

**ライブ(v0.2.3+)。** あなたが離席しても、Squad は境界内で作業を続け、決定が必要になったときだけ連絡してくる。

### Away Mode の仕組み

- **cwd ロック済み stdin アダプター**: 起動される各セッションは作業ディレクトリにピン留めされ(`POST /session/launch`)、stdin スラッシュコマンドで駆動される — いずれのステップも別のプロジェクトの木へ迷い込むことはない。
- **Auto-KV Reset**: ノードのコンテキストがバジェットを越えると、静かに劣化するのではなく最後の Deep Save からハードリセットする。
- **Diff-Hash ループブレーカー**: 提案された各差分をハッシュ化; ステップ内でハッシュの重複は自動失敗(これはライブの 2-Turn Escalation ブレーカーの `diffSignature` 側 — Away Mode はそれを無監視にするだけ)。
- **アトミックな WIP コミット**: 承認された各ステップは自身のコミットとして着地するため、夜間のクラッシュの損失は高々 1 ステップだ。
- **⏸ Pause & Shelve → ▶ Resume**: キュー全体をディスクに退避; 朝に最後のチェックポイントから再開する。
- **VRAM Yield + アンチチート安全モード**: VRAM を譲る前にノードはチェックポイントを保存し自身の状態ハッシュを検証; `yieldOnApps`(ゲームランチャー、レンダリングジョブ)は合成入力とキャプチャを自動一時停止 — アンチチートにはアイドルのブラウザに見える。

### 離席中の承認フロー

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

承認されるまで何も実行されない; キューは推測するのではなくフリーズする(Freeze Dispatch)。

### Saboteur → Audit → Modularize ループ

1. **Saboteur** が昨夜のチェックポイントを `--network=none` サンドボックスで再生し、すべてのクラッシュ、ハング、静かな劣化を記録する。
2. **Audit**: レシートをトリアージする — 各レシートは既に ≤180 トークンで秘匿化済みなので、監査は考古学の発掘ではなく読解の作業だ。
3. **Modularize**: サボタージュで 2 回失敗したモジュールは、各ピースが ≤350 LOC の上限に収まり *かつ* 1 回のサボタージュ再生を無傷で生き延びるまで分割する。小さなファイルこそが修正であり、上限がそれを強制する。

### 敵対的実験のための使い捨てサンドボックス

- **Saboteur 再生** は `--network=none` コンテナ *と* 使い捨ての `git worktree`(`git worktree add --detach /tmp/sab-replay HEAD`)で実行される: 再生は自身のチェックアウトを得て、`git worktree remove --force` がそれを破壊する — サボタージュされた木があなたの作業コピーに触れることはない。
- **`[!LANG_ADVISOR]` PoC ベンチマーク**: 言語/ライブラリの決定は隔離された `/tmp/truncador-poc-*` ディレクトリでの使い捨ての概念実証で決着する; キューに戻る数は数値だけで、リポジトリへの書き込みは決してない。

---

## レシピ 4 — 友人グループの計算スワッド & スポットレンタルプール

**ライブの招待フロー + v0.6.0 ゲート。** 4 人の友人、4 台のラグ(時々レンタルのスポット GPU 加えて)、公正な会計を伴う 1 つの Squad。

### 今日から稼働: 招待を発行し、友人は 1 コマンドで参加

```sh
# Host: mints a base64url token (host URL, node id, ZK keypair, runner secret,
# expiry) + prints the join line; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Squad 編成

- 階層型 4–6 ノード Squad(ARCHITECTURE.md §12): Architect 1 名(フロンティスのサブスクリプションを持つ人)、Workhorse/Distiller はラグ間に複製、共有 Sentinel 1基。ノード失敗時のロール昇格: クリーンの Distiller がそのセッションで Workhorse に昇格する。
- シグナリングは $0: P2P ファースト、Tailscale フォールバック、最後の手段が Worker。

### スポットレンタル GPU プーリング — 借用ハードウェアを安全に

レンタルのスポット GPU はデフォルトで信頼されない。2 つの仕組みがそれを収める:

- **Blind Receipt**: レンタルノードがステップを実行し、返すのは秘匿化レシート(cloud ティアー、≤180 トークン)と差分ハッシュのみ — 秘匿化はワイヤを越える前にキー、PII、ネットワーク識別子を剥ぎ取る。
- **`idleShutdownMinutes`**: プールされた各ノードはキューが N 分静まると自動解放されるため、忘れたスポットインスタンスの課金は夜ではなく分数だ。解放は `DRAINING_NODE` ⏳ Finish & Leave: 実行中ステップが完了し、カウントダウン ETA が公開され、キューはその周囲で再スコアリングされる。

### Shadow Architect クラッシュフェイルオーバー(v0.5.0)

セッション途中で Architect のマシンが死ぬ。スタンバイは再入力ゼロで引き継ぐ(ARCHITECTURE.md §13):

1. スタンバイは署名付き `#shadow=` 招待を保持し、30 秒ハートビートリースで <10 KB の暗号化 JSON デルタを同期する。
2. プライマリーがリースを過ぎても静かになると → スタンバイが最後の同期済みチェックポイントから自らを昇格させる(**STANDBY_ARMED** 自動再開)。
3. プライマリーが戻ると、**PRIMARY_ONLINE_RECLAIM** が優先度付きで制御を返す; 元プライマリーは他の離脱ノードと同様にドレインする。
4. v0.5.0 では両側がディスパッチされた各ステップについて **2-of-2 ZK レシート** を生成するため、Squad はどの単一メンバーの言葉も信頼せずに何がどのハードウェアで実行されたかを証明できる。

### Hot-Swap Cluster プレイブック(v0.4.0 Pass 2C)

セッション途中でピアラグをswapする — ハードウェア故障、スポット回収、アップグレード — ロールカバーを失わずに:

1. **退出ノードをドレインする。** HMAC 署名付き `POST /nodes` に `{"action":"remove","id":"rig-3060"}`(署名ヘルパー: `scripts/invite.mjs`)。`selectNodeForRole()` は即座に再スコアリング — dynamic フォールバックがロールをカバー; 実行中ステップは完了か迂回。
2. **後継を立てる。** ランナーを起動し、発行済み招待で参加: `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815`(zk ハンドシェイク → 登録)。SSE `event: nodes` がすべてのオブザーバーに確認する。
3. **ID スワップ = TOFU 拒否。** 既知の id に異なる Ed25519 キーを再利用すると `POST /nodes` が失敗する → `400 … Ed25519 key mismatch (TOFU pin)`。新しいフィンガープリントをアウトオブバンドで検証し、その後レジストリ API 経由で `unpin(id)` かランナーを再起動して新しいピンを得る — HTTP の unpin ルートは設計上存在しない。
4. **検証 & 証明。** `node scripts/doctor.mjs` + 署名付き `GET /nodes?probe=0`(ロール/スロット、再プローブなし); `npm run audit:logs` が登録/削除/拒否の各チェーン付きトレイルを検証する — ヘッド mac をマシン外に記録(SECURITY.md)。

---

## レシピ 5 — AI ゲーム開発 + ローカル Audio/SFX ワーカー & `$5` Co-op サーバー

**ライブツール(v0.4.0)+ ブループリント v0.3.0。** Squad と一緒に小規模な co-op ゲームを出荷する: コードはモジュールのまま、すべてのアセットは決定論的なゲートを通過し、レンタルするハードウェアは権威あるマッチをホストする $5/月 VPS だけだ。

### 今日から稼働: tune、ブートストラップ、Game Dev lint ゲート

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

🎮 **Game Dev** ポップアッププリセット(Pro → Hardware Auto-Configure)は同じ規則を `[!CONSTRAINTS]` に注入する: `gamedev=strict no_per_frame_alloc one_system_per_file`。

### モジュール化されたエンティティスクリプト(各 ≤350 LOC)

ゲームロジックはエンティティ/システムあたり 1 ファイル — `player.gd`、`enemy_spawner.gd`、`net_sync.gd` — それぞれリポジトリ全体の 350 LOC 上限未満なので、Cartographer はモンスターリスをフラグせず、すべての Saboteur 再生は安値のまま保たれる。Godot の `.gd` ファイルも他のすべてと同じくスキャンされる。

### Observer フレーム QA + Saboteur ファジング

- **Observer**(`[!VISUAL_ASSERT]`): 承認された各ステップ後にフレームを捕捉し不変条件をアサートする — プレイヤーは地面に、壁へのめり込みなし、HUD 描画あり、黒フレームなし。失敗したアサーションも他の QA ステップと同じく ≤180 トークンの秘匿化レシートだ。
- **Saboteur** は `--network=none` サンドボックスで入力/物理のカオスを再生する: ロード中のキー連打、10× の dt スパイク、ネットコードシミュレーションへのパケットロス注入。オフライン時の劣化は仮定ではなく *証明* されなければならない(レシピ 3 のループ)。

### Audio/Asset ワーカー + 決定論的な Sentinel ゲート

専用の Audio/Asset ワーカーノードが SFX をレンダリングしアセットをベイクする; Sentinel ゲートは非決定論的な出力がリポジトリに入る前に拒否する。チェックは純粋な数学 — モデル呼び出しなし、バイト安定入力:

- クリップクラスごとの RMS が −24…−6 dBFS の範囲内(SFX はアンビエンスより大きい)。
- LUFS-I がジャンルターゲットの ±1 LU 以内; true-peak ≤ −1 dBTP。
- 長さが仕様 ±5% 以内; `.wav`/`.ogg` のコンテナ + コーデックを検証。

RMS が 0.1 dB ずれる再レンダリングはゲートを失敗する — つまり *ジェネレーター* が非決定論的だということだ。アセットではなくシードを直せ。

### Co-op サーバー: $5/月 VPS またはマッチごとのエフェメラル

唯一のレンタル部品は、$5/月 のドロップレットクラス VPS 上の軽量な **決定論的な** 権威サーバー(ティックロック、シード検証済み状態)だ。友人は Tailscale または直接ポートで参加; サーバーはシークレットを一切保持しない — Blind Receipt のセマンティクスがすべてのプールノードに適用される。マッチベースのプレイでは、エフェメラルに起動し最後のプレイヤーが離脱したら破棄する(`idleShutdownMinutes` スタイル): 課金は月ではなく時間単位だ。
