> 🌐 [English](../SECURITY.md) · [README](README.ja.md)

# Truncador — セキュリティモデル(v0.6.2)

Truncador は、AI コンテキスト圧縮のためのローカルファースト・ゼロ依存のブラウザ拡張で、オプションのローカルランナーデーモンとマルチノードクラスタを伴います。本書はそのセキュリティ姿勢の監査対応サマリーです。

## 12 層の深層防御マップ(v0.6.0)

4 つの信頼ゾーン、12 の層 — 単一の層が侵害されても後続の防御は生き残る:

| 信頼ゾーン | 層 |
| --- | --- |
| 🟢 **ゾーン 1 — ブラウザ**(拡張ページとコンテンツスクリプト) | **L1** サイトホストの厳密な許可リスト + クリックで付与する任意 origin · **L2** 動的 HTML シンクゼロ + CSP `'self'`、inline/eval なし · **L3** 多層レダクター — 保存・クリップボード・エクスポートの前にシークレットを*除去* |
| 🔵 **ゾーン 2 — デーモンループバック**(`127.0.0.1:4815`) | **L4** ループバックバインド + Host ヘッダーゲート(`403 HOST_REJECTED`) · **L5** HMAC-SHA256 リクエスト署名、リプレイ窓 ≤60 秒、`timingSafeEqual` · **L6** ハッシュチェーン付き append-only 監査ログ(改ざんは*証明可能*) |
| 🟣 **ゾーン 3 — フリートメッシュ**(LAN / Tailscale ピア) | **L7** Ed25519 キーの TOFU ピン、`known-peers.json` 0600 に永続 · **L8** プローブボディ上限 256 KB + ピアメタデータの ANSI ストリップ · **L9** rootless Saboteur サンドボックス: `--network=none`、読み取り専用リポジトリ、512 MB / 1 CPU / 30 秒 |
| 🟠 **ゾーン 4 — 実行ゲートウェイ**(v0.5.0 → v0.6.0) | **L10** 2-of-2 クーラムゲート: 破壊的ルート(`.truncador/`、シークレット、auth)は自動承認绝不 · **L11** 署名付き Skill Cartridge: Ed25519 検証、`fence.js` が信頼できない指令を無効化、実行可能キーは dry-reject · **L12** オプトインのメタデータのみディレクトリ、Ed25519 署名ハートビート、https/loopback エンドポイントのみ |

横断不変条件: ランタイム npm 依存ゼロ(Node ネイティブモジュールのみ)、決定論的ハッシュリリース(`SHA256SUMS.txt`)、すべての spawn で `shell: false` — ゲート 1–10 は各リリースで `npm run audit` により要求される。

| 脅威 | 緩和策 |
| --- | --- |
| 拡張が任意のサイトを読む | `host_permissions` の厳格な AI サイト許可リスト(`chatgpt.com`、`claude.ai`、`gemini.google.com`、`chat.deepseek.com`)と `activeTab` のみ。それ以外には `optional_host_permissions`(`https://*/*`、`http://localhost/*`、`http://127.0.0.1/*`)経由の明示的なオリジンごとの付与と、"Enable on Current Site" のクリック承認フローが必要。 |
| シークレットがストレージ / クリップボード / エクスポートに漏れる | `redactor.js` が API キー、Bearer/JWT トークン、SSH & PGP 秘密鍵ブロック、汎用のシークレット代入、ホームディレクトリのユーザー名(`/home/<user>` → `/home/Guest`)を、ものが `chrome.storage.local` に永続化される *前に*、クリップボードにコピーされる前に、エクスポートされる前にスクラブする。すべての秘匿化は `{ redactedText, redactionCount, matchedRules }` を返すため、*Preview Raw Payload* インスペクターが正確な統計を表示できる。 |
| 注入された HTML による DOM XSS | `innerHTML` ゼロ方針:動的 UI(ポップアップとコンテンツスクリプト)はすべて `document.createElement` + `textContent` でのみ構築。これにより Trusted Types CSP ページ(例:Gemini)が注入をブロックことも防がれる。`extension/` 内に `outerHTML` も `insertAdjacentHTML` もどこにもない。 |
| ネストされたコードフェンスによるプロンプト/チェックポイント破損 | `protocol.js#wrapSafeMarkdownFence` がペイロード内の最長バックティック連続を計算し、1 段長いフェンス(`maxRun + 1`、最小 3)でラップするため、ネストされた ```` ブロックがチェックポイントのコピーバブルを壊さない。 |
| サプライチェーン / 改ざんされたリリース | ビルドは依存なしのスクリプト; リリースは決定論的にパッケージ化され、すべてのアーティファクトが検証用に `dist-releases/SHA256SUMS.txt`(SHA-256)へハッシュ化される。 |
| データの外部持ち出し | 拡張はそれ自身のネットワーク呼び出しを一切行わない。すべての状態は `chrome.storage.local` / `sessionStorage` にあり; バックアップはユーザー開始のファイルダウンロードのみ。 |

## 脅威モデル — ランナー & ノードクラスタ(v0.3.0 → v0.4.0 Pass 2C)

オプションのローカルランナー(`runner/truncador-runner.mjs`、デフォルト `127.0.0.1:4815`)は監査ログ、ノードレジストリ、セッショングルートを公開する。すべてのリクエストが敵対的であるかのように強化されている:

| 脅威 | 緩和策 |
| --- | --- |
| デーモンへの LAN / ドライブバイアクセス | デフォルトのループバックバインドに加え、Host ヘッダー許可リストゲート — それ以外はすべて `403 HOST_REJECTED`(監査済み)。Slowloris 型の停滞リクエストはアイドルタイムアウト上限で死亡する。 |
| 未署名またはリプレイされたリクエスト | すべての非 GET ルートが `X-Truncador-Sig` を要求: タイムスタンプ + メソッド + パス + ボディに対する HMAC-SHA256 で、永続的な 0600 シークレット(`~/.config/truncador/runner.secret`、`--rotate-secret` でのみ更新; アウトオブバンドで配布、招待ハンドシェイク)を鍵とする。≤60 秒ウィンドウ外のタイムスタンプは拒否; 比較は `timingSafeEqual`。失敗は `401 BAD_SIGNATURE` を返し、監査される。 |
| 偽造 / 過大サイズのピアプローブ応答 | `node-registry.mjs` はプローブボディをハードキャップ 256 KB(`MAX_PROBE_BODY_BYTES`)の `readCappedJson` でストリーム処理 — 無制限または敵対的な JSON ボディはメモリを枯渇させる代わりにプローブを中断する(ノードはオンラインのまま穏やかに劣化)。 |
| ノードメタデータ経由のターミナルエスケープ注入 | ピアが供給する `id`、`url`、`label`、`gpu` 文字列は正規化前に `stripAnsi()`(CSI/OSC/単独 ESC 除去、固定長)を通過するため、ANSI ペイロードが `/nodes` 出力やターミナルログに再出現することはない。 |
| ノード ID スワップ(MITM 再登録) | Ed25519 **TOFU キーピン留め**: ある id に対して最初に見られた `publicKey`(16 進 88 文字 = SPKI DER)をピン留め; 後続の異なるキーでの upsert はスローし、`POST /nodes` で `400` として表面化する。v0.5.0 以降ピンは `~/.config/truncador/known-peers.json`(0600、`TRUNCADOR_KNOWN_PEERS_PATH` で上書き可能)に永続化され、再起動でキー交換が洗い流されることはない; 除去は ops 操作(`invite.mjs --unpin <nodeId>`、アウトオブバンドのフィンガープリント検証後)— 意図的に **HTTP の unpin パスなし**。 |
| 監査ログの改ざん(編集 / 削除 / 重複 / 並べ替え) | すべての監査行は HMAC ハッシュチェーン: `{ chain: { prev, mac } }`、ここで `mac = HMAC-SHA256(auditKey, prev + "." + body)`(`runner/audit-chain.mjs`)。検証は 1 世代のローテーションまで追跡し、最初に壊れた行を報告する。以下の限界を参照 — これは改ざんの *証拠* であり、防止ではない。 |
| キーファイルの混同 | チェーン鍵は専用の安定シークレット(デフォルト `runner/audit/audit.key`、モード 0600、gitignore 済み; `TRUNCADOR_AUDIT_KEY` 環境変数が優先)— 意図的に **not** ランナーシークレット(`--rotate-secret` でローテーション可能なためチェーンの錨になれない)。破損した既存キーファイルは静かに新しいチェーンを開始する代わりにフェイルクローズ。 |

### 監査チェーンのセマンティクス(何を証明するかを正確に)

- **厳格**: 内部の `prev`/`mac` リンケージ。いかなる行の編集、削除、重複、並べ替え、挿入もチェーンを断裂し、検証は正確なファイル + 行 + 理由を報告する。チェーンは永続的な書き込みの後にのみ進むため、失敗した追記がギャップを残すことはない。
- **ソフトなジェネシス**: ローテーションは `<name>.1.jsonl` を上書きするため、2 回のローテーション後は生き残ったヘッドが正当に失われた歴史を継続する。これは削除されたアーカイブと区別がつかず、失敗する代わりに `fromGenesis:false`(CLI WARN)を報告する。完全なジェネシスカバーを回復するには `runner/audit/` をアーカイブすること。
- **アップグレード注意**: レガシーの非チェーン `audit.jsonl`(v0.4.0 以前)は、チェーニングが有効になると検証に失敗する — アップグレード時に 1 回削除かローテーションを行うこと。

## v0.5.0 追補 — クーラム、シフトモード、cartridge、ディレクトリ

- **2-of-2 クーラムゲート**(`runner/quorum-gate.mjs`): 破壊的作業は Architect + Sentinel の合意(PASS/FAIL/TIMEOUT)を要する; 破壊的パスパターン(`.truncador/`、シークレット、auth)は自動承認のために dry-reject される。
- **漸進クラウドレスキュー**: 失敗したローカルステップは Tier 1 ローカル → Tier 2 クラウド(秘匿化ペイロードのみ)→ Tier 3 人間へエスカレート; サイレントリトライなし。
- **適応 VRAM シフトモード**(`[!SHIFT_ROLE]`、`runner/shift-scheduler.mjs`): VRAM 圧下でノード間を Workhorse ↔ Architect がホットスワップ; セッション台帳 0600、2,400 トークン上限、ブレーカー付き。
- **署名付き Skill Cartridge**(`runner/cartridge-loader.mjs`): `truncador-pack.json` は Ed25519 検証後のみ読み込み; 信頼できない指令は `fence.js` が無効化し、実行可能キーは dry-reject。
- **永続 TOFU ピン + Discord 自動ダッキング + Web コックピット**: `known-peers.json`(0600)は再起動を越えて生存; ボイス中はメディア音量が自動で下がる; read-only `/deck` コックピットはループバック ゲート経由、シークレット ゼロ。

## v0.4.5 追補 — ボイス、リース & 免疫記憶

- **Voice Co-Director の秘匿化**: `[!SAY:]` / `[!ASK_VOICE:]` の発話は合成前にリダクターを通過; 生のシークレットがスピーカーや署名付き `/audio/speak` シーム(すべての非 GET ルートと同じ HMAC ゲート)に到達することはない。
- **ファイル所有権リース**(`runner/lease-manager.mjs`)は同時編集を静かな上書きの代わりに明示的な `409 LEASE_CONFLICT` に変える; TTL 制限付き(デフォルト 15 分、最大 60 分)なので死んだチームメイトが永遠にスコープをロックしない。
- **Antibody 隔離はフェイルクローズ**: ≥4 の失敗シグネチャに抵触したステップは、より多くのトークンを燃やすか秘匿化済み内容を再露出する前に隔離される。

## マニフェスト & パッケージゲート(`scripts/audit.mjs`、`npm run audit` で実行)

10 の自動ゲートがハード制約を強制; セキュリティ関連のもの:

- **ゲート 2** — extension/、runner/、scripts/ 内に動的 HTML シンク(`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`)ゼロ。
- **ゲート 8** — シャルエスケープハッチなし: runner/ または scripts/ のどこにも `shell: true` の spawn オプションゼロ、直接の子プロセス exec シンクゼロ。
- **ゲート 9** — マニフェスト CSP が `content_security_policy.extension_pages` 配下に存在し、`'self'` デフォルト、`'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'` なし、そしてループバックランナーへの到達を保つ `connect-src`(`127.0.0.1` + `localhost`)。
- **ゲート 10** — 必須の `host_permissions` は正確なサイトでなければならず、ホストパートのワイルドカード(`<all_urls>`、scheme://host-star)は `optional_host_permissions` 配下でのみ許可。

## 不変条件(レビュー + テストで強制)

1. **動的 HTML シンクなし。** `extension/` 内の `innerHTML`、`outerHTML`、`insertAdjacentHTML` の grep は何も返してはならない。
2. **永続化/表示の前に秘匿化。** すべてのストレージ書き込み、クリップボード書き込み、バックアップエクスポート、ペイロードプレビューが `TruncadorRedactor` を通過する。
3. **生のシークレットは決してログに記録されない。** ユーザーペイロードの `console.log` なし; ログに書いてよいのはカウントとルール名のみ。
4. **決定論的なパッケージング。** `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` は同一のファイルセットを生成し `SHA256SUMS.txt` を書き込む。
5. **実行時 npm 依存ゼロ。** リポジトリ全体で Node.js ビルトインのみ(`crypto`、`fs`、`path`、`http`)。

## データフロー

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

- `popup` ↔ `background`: 設定、スヌーズアラーム、チェックポイント要求。
- `background` ↔ `content`: キャプチャ/チェックポイント/insert-prompt メッセージ; コンテンツスクリプトは許可リスト済みオリジンでのみ実行される。
- `protocol.js` は正規のワイヤタグ(`[!FOCUS:]`、`[!CHECKPOINT]`、…)を定義し、これは UI 言語に関係なく **常に英語**; `i18n.js` は人間向けラベルのみをローカライズする。

## v0.6.0 追補 — Architect 記憶 & cartridge エクスポート

- **署名付き対照的 cartridge エクスポート**(`POST /architect/cartridge/export`): 対象となるのは `weight >= 0.65` の教訓のみで、エクスポートされる各パターンは *署名前に* ティアード レダクターを通過する — シークレットがパックに乗ることはない。Ed25519 秘密鍵は `TRUNCADOR_CARTRIDGE_PRIVKEY`(PEM または base64 シード)から取得; 未設定の場合、ルートはエフェメラルなキーペアを生成し公開側のみを返す。エクスポートはフェイルクローズ: 検証済み教訓のないアーカイブは、ほぼ空のパックを出荷する代わりに `424 NO_VERIFIED_LESSONS` で応答する。
- **Architect アーカイブのプライバシー**: JSONL アーカイブは `~/.config/truncador/architect-archive.jsonl`(モード 0600)に存在し、上記の検証済みエクスポート経由でしかマシン外に出ない; `[!POTENTIAL_PATTERN]` キャプチャが保存するのは秘匿化済みの anti/fix パターンペアであり、生トランスクリプトではない。
- **クラッシュ再開ステップジャーナル**も同様にローカル専用(ループバック デーモン)なので、セッション途中のクラッシュでもネットワークを越える状態なしにリプレイされる。

## 既知の限界(正直なリスト)

1. **外部アンカーがなければテール切り捨ては検出不可能。** 書き込みアクセスを持つ攻撃者は最後の行を削除し、何も再スタンプしない — チェーンは新しいテールまで引き続き検証される。`npm run audit:logs` がヘッド mac を表示する; 切り捨てを検出するにはマシン外に記録(または `audit.jsonl` を読み取り専用/マシン外で配布)すること。
2. **チェーン鍵はログと同じマシン上に存在する。** root レベルの攻撃者は両方を読み、偽造の歴史を再署名できる。チェーンは安易な改ざんのハードルを上げフォレンジック証拠を与える; リモートアテステーションシステムではない。
3. **TOFU ピンはホストの信頼ドメインを共有する。** v0.5.0 以降ピンは再起動を越えて永続化するが、ピンファイルは同じマシン上に存在する: root レベルの攻撃者は読み取って置換できる。高保証フリートにはアウトオブバンドのフィンガープリントチェックを組み合わせること。
4. **レガシーログは 1 回失敗する。** v0.4.0 以前からのアップグレード: 検証結果を信頼する前に、既存の非チェーン `audit.jsonl` を削除かローテーションを行うこと。

## 脆弱性の報告

セキュリティ問題に**公開 issue を開かない**こと。次のいずれかのチャネルで報告:

- ✉️ メール **marijuanjii@gmail.com**(推奨 — PGP は要請時に提供)、または
- 🐙 リポジトリの Security タブにある GitHub **Private Vulnerability Reporting**。

再現手順、影響を受けるバージョン(ポップアップ フッターまたは `package.json`)、インパクト評価を含めること。72 時間以内の確認を想定; フィックスは監査ゲートを通過して次のパッチと共に出荷 — 匿名を希望しない限りクレジットされる。
