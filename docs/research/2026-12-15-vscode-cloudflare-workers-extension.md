# VS Code 拡張機能 cloudflare.cloudflare-workers-bindings-extension の調査

- **Date:** 2026-12-15
- **Need:** VS Code 上で wrangler.jsonc の binding を確認・追加できるか、また本リポジトリ（package.json なし、KV binding `QUOTA`、assets binding `ASSETS`、vars）で使えるかを確かめる。
- **Project constraints:** Plain JavaScript ES modules, no build step, Workers `compatibility_date` 2025-02-01, React 18 UMD and `htm`. 依存関係は owner が決める。このリポジトリは package.json を持たない。

## Recommendation

採用は推奨しない。拡張機能の開発元の maintainer が、GitHub issue で「Workers 拡張機能は実験であり、進めない方針に決めた。Marketplace から外すことを提案する」と回答している。一次情報で今も保守されていることを確認できなかった。binding の確認は `wrangler.jsonc` を直接読む方法で足りる。KV の本番値の確認は `npx wrangler@4 kv key get --binding QUOTA --remote`（main session が実行）で行える。

## Comparison

| Criterion                   | 拡張機能なし（wrangler.jsonc を直接編集、CLI で確認） | cloudflare.cloudflare-workers-bindings-extension |
| --------------------------- | ----------------------------------------------------- | ------------------------------------------------ |
| Meets the need              | 目的を満たす。binding の追加も確認も手作業だが可能    | binding の一覧表示（0.0.8 で確認）。追加 UI は 0.0.8 の changelog にあるが、書き込み先は未確認 |
| Version and release date    | N/A                                                   | Marketplace 上は 0.0.10。公開は「almost 2 years ago」と表示。2026-12 時点の版は未確認 |
| Runs in Worker or browser   | N/A（ローカルの VS Code 操作）                        | VS Code 拡張（Worker / ブラウザ用ではない）       |
| Deploys by committing alone | はい                                                  | 拡張機能はリポジトリに入らないため影響なし。ただし maintainer の「実験」回答が懸念 |
| Download size               | N/A                                                   | 未確認（Marketplace 上の 172KB の .vsix 表示は確認できたが、中身は読めず） |
| Direct dependencies         | N/A                                                   | 未確認（package.json を取得できず）               |
| License                     | N/A                                                   | 未確認。リポジトリ `cloudflare/workers-sdk` は Apache-2.0 と MIT の両方（ただし拡張機能の package 単位は未確認） |
| Red flags                   | N/A                                                   | 下記参照                                         |

## 5 項目への回答

### 1. 正式名称と機能一覧

- Marketplace の ID は `cloudflare.cloudflare-workers-bindings-extension`。発行者は Cloudflare。
- 表示名はページごとに食い違う。Marketplace の見出しは「Cloudflare Workers」、本文の見出しは「Cloudflare Workers Extension」、Open VSX（第三者の一覧）は「Cloudflare Workers Bindings」。正式名称は未確認。
- Marketplace の説明文: 「Manage your Cloudflare Worker's bindings」。
- 確認できた機能: wrangler の設定ファイル（wrangler.toml / wrangler.json / wrangler.jsonc）から binding を読み、KV・D1・R2 の binding を一覧する「bindings view」（0.0.8 の changelog）。0.0.8 にはさらに「binding を追加する UI」が含まれる（changelog に PR #7591 の記載）。
- 確認できなかった機能: 型生成（`wrangler types` 相当）、ログイン、その他のコマンド。すべて未確認。
- Marketplace の値: インストール数は 11,759（Marketplace 本体）/ 11.57k（別の表示）と表示ごとに違う。

### 2. サインイン方法

- 拡張機能側のサインイン方法は未確認。Marketplace の説明にも changelog にもログインの記述はなかった。
- Wrangler 側の仕組みは公式ドキュメントで確認できた。`wrangler login` は OAuth でブラウザを開き、トークンを平文の TOML ファイルに保存する（`--use-keyring` で OS のキーチェーンに保存する選択肢もある）。`CLOUDFLARE_API_TOKEN` 環境変数があれば、OAuth より優先される。
- 拡張機能が wrangler のトークンを共有するかどうかは未確認。

### 3. wrangler.jsonc を読むだけか、書き換えるか

- 読むことは確認済み（bindings view）。
- 書き換えは未確認。0.0.8 の「add a binding via the extension」の UI が wrangler.jsonc を書き換えるかは、changelog からは判断できなかった。
- コマンドパレットの具体的なコマンド名は未確認。Marketplace の導入コマンドも表示されなかった。
- 本番リソースの作成: 拡張機能の作成機能は未確認。ただし wrangler の `kv namespace create` は `--update-config`（設定に追加）と `--use-remote` を持つ。これは wrangler 側の話で、拡張機能が同じことをするかは未確認。実行前に必ず差分を見ること。

### 4. このリポジトリでの前提条件

- 拡張機能の README と package.json を取得できなかったため、前提条件は未確認。
- 確認できたのは「wrangler.jsonc を検出して表示する」という点だけ（第三者の Open VSX 掲載情報、および changelog の「bindings view reads wrangler config」）。
- 未確認: ローカルの wrangler の要否、package.json の要否、node_modules の要否。
- このリポジトリの条件から言えること: `wrangler.jsonc` は `kv_namespaces`（QUOTA）、`assets`（ASSETS）、`vars` を持つ。拡張機能が `assets` や `vars` を表示するかは未確認。

### 5. wrangler の KV コマンドとログのオプション（Wrangler 4）

- **既定の対象（確認済み）:** Wrangler 4 では KV のコマンドは既定でローカルを対象にする。`--remote` を付けて初めて本番の API を読む。公式の v3→v4 移行ガイドに「`wrangler kv key get` queries locally unless `--remote` is specified.」とある。対象になるのは `kv key get / put / delete / list` と `kv bulk put / delete`。
- **`--binding` と `--namespace-id`（確認済み）:** `kv key get` と `kv key list` は `--binding`、`--namespace-id`、`--preview`（既定 false）、`--local`、`--remote` を持つ。`--binding` の説明は「The binding name to the namespace to get from」だけで、wrangler.jsonc の id を使うかは公式ページに記載がなく未確認。ただし移行ガイドの例は `wrangler kv key get --binding MY_KV "my-key" --remote` である。
- **`wrangler tail`（確認済み）:** `--format`（`"json" | "pretty"`）、`--status`（`"ok" | "error" | "canceled"`）、`--method`、`--search`（console.log の文字列一致）、`--sampling-rate`（数値）、`--header`、`--ip`（`"self"` で自分の IP）、`--version-id` がある。`--format` の既定値は未確認。`--debug` と `--name` は `wrangler tail` の項目には見当たらなかった（`--name` の代わりに位置引数 `[WORKER]`）。

## Red flags

- **maintainer の回答（重要）:** workers-sdk の issue #10973（2025-10-14 に作成、同日 "not planned" で閉じられた）で、maintainer の penalosa が「The Workers extension was an experiment that we've since decided not to move forward on」と回答し、Marketplace から外すことを提案している。公式の保守方針としては継続していないと読める。
- 0.0.8 以降の changelog を除き、新しいリリースを確認できなかった。Marketplace の表示は「almost 2 years ago」で、2026-12 時点で最新かは未確認。
- 発行者の検証（verified publisher）は未済。issue #10973 の提案は閉じられた。
- ダウンロード数が少ない（数千〜1万台）。
- .vsix（172KB）の中身（package.json、README、LICENSE）は取得・展開できなかった。
- 書き込み系の機能（bindings の追加）があり、`wrangler.jsonc` の意図しない変更や、本番リソースの作成につながる可能性がある。
- 認証の扱いが不明。wrangler のトークンを読むのか、独自のサインインなのか未確認。

## Usage

このリポジトリの binding 確認は、まず `wrangler.jsonc` を直接読む。本番の KV の値を見る場合は、main session が次のように実行する（`npx wrangler@4`、既定はローカルなので `--remote` が必要）。

```sh
npx wrangler@4 kv key list --binding QUOTA --remote
npx wrangler@4 kv key get --binding QUOTA --remote "<key>"
```

CLAUDE.md により `npx wrangler@4` は main session が実行する。`wrangler deploy` は実行しない。

## Unverified

- 拡張機能の正式名称（表示が 3 種類あり、Marketplace の正式表示を確定できなかった）
- 2026-12 時点の最新版と最終更新日
- 拡張機能の README、package.json、CHANGELOG の全文（GitHub の該当パスは 404、.vsix は展開できず）
- コマンドパレットのコマンド名（追加、型生成、ログイン等）
- サインイン方法（wrangler のトークン共有の有無）
- wrangler.jsonc への書き込みの有無、本番リソース作成の有無
- 必要な前提（wrangler のローカル導入、package.json、node_modules）
- ライセンス（拡張機能の package 単位）
- `--binding` が wrangler.jsonc の id を使うかの公式な記述
- `wrangler tail --format` の既定値
- Open VSX の掲載情報（socket.dev は 403、open-vsx.org の API は 404 で取得できず）

## Sources

- <https://marketplace.visualstudio.com/items?itemName=cloudflare.cloudflare-workers-bindings-extension>: 表示名「Cloudflare Workers」、発行者 Cloudflare、0.0.10、説明文、インストール数、リポジトリ欄（github.com/cloudflare/workers-sdk）。changelog・機能一覧・コマンドは無し
- <https://newreleases.io/project/github/cloudflare/workers-sdk/release/cloudflare-workers-bindings-extension@0.0.8>: 0.0.8 の changelog（bindings view の追加、binding 追加 UI の PR #7591、wrangler.toml / wrangler.jsonc を読むこと）。日付は「24 months ago」のみ
- <https://github.com/cloudflare/workers-sdk/issues/10973>: 発行者検証の issue。2025-10-14 に "not planned" で閉じられ、maintainer が「実験で、進めない方針」と回答
- <https://developers.cloudflare.com/workers/wrangler/migration/update-v3-to-v4/>: Wrangler v4 の KV コマンドが既定でローカルになり、`--remote` が必要という記述と、`wrangler kv key get --binding MY_KV "my-key" --remote` の例
- <https://developers.cloudflare.com/workers/wrangler/commands/kv/>: `kv key get / list` のフラグ（--binding、--namespace-id、--preview、--local、--remote）。`kv namespace create` の `--update-config` と `--use-remote`
- <https://developers.cloudflare.com/workers/wrangler/commands/workers/>: `wrangler tail` のフラグ一覧（--format、--status、--method、--search、--sampling-rate、--header、--ip、--version-id）
- <https://developers.cloudflare.com/workers/wrangler/commands/general/>: `wrangler login` は OAuth でブラウザを開く。トークンは平文 TOML に保存（`--use-keyring` で変更可）。`CLOUDFLARE_API_TOKEN` が優先
- <https://secure.software/vscode/packages/cloudflare/cloudflare-workers-bindings-extension>: 0.0.10、リポジトリ欄、インストール数（第三者の表示。機能の記述なし）
