# 開発者向けドキュメント

Native Biz-English Trainer の構成、デプロイ、設定、版の管理についてまとめる。
利用方法は [README](../README.md)、変更履歴は [CHANGELOG](../CHANGELOG.md) を参照。

ビルドは不要。GitHub と Cloudflare のダッシュボードだけで運用できる。

## 構成

```text
public/index.html          画面。React は CDN から読み込むためビルド不要
public/app.js              画面のロジック。JSX の代わりに htm を使用（ES モジュール）
public/theme.js            ライト／ダークモードの切り替え（描画前に <head> で同期に読み込む）
public/styles.css          スタイル
public/favicon.ico         タブのアイコン（16・32・48px）
public/apple-touch-icon.png  ホーム画面用のアイコン（180px）
public/shared/schema.js    出力スキーマ・検証・Markdown 組み立ての正本（Worker と画面で共有）
worker/index.js            ルーティングとレスポンス整形
worker/claude.js           Claude API の呼び出し、pause_turn の継続、JSON の取り出し
worker/prompt.js           システムプロンプトと指示文
worker/input.js            リクエストの正規化と検証
worker/auth.js             管理者ログインの検証と、署名付き Cookie によるセッション管理
worker/users.js            会員の登録・ログイン検証（KV の USERS に保存、パスワードは PBKDF2 のハッシュ）
worker/quota.js            KV の QUOTA による日次の実行回数制限と、会員登録の回数制限
wrangler.jsonc             Worker の設定
.github/workflows/         PR の版チェックと、タグ・Release の自動作成
.github/scripts/           上記ワークフローの中身（手元でも実行できる）
```

リクエストの流れ:

```text
ブラウザ → POST /api/generate {situation, ng, native?}
        → Worker（Secret のキーを付与）→ Claude Messages API + web_search（辞書4サイト限定）
        → Worker が Markdown まで組み立てて {result, markdown, version, quota} を返す
        → ブラウザは連番を付けてダウンロード
```

プロンプトは Worker 側にあり、画面から送るのは3つの値だけ。
そのため、このエンドポイントを汎用の Claude API プロキシとして使われることはない。

---

## セットアップ

### 1. Claude 側の準備

1. Claude Console（platform.claude.com）で API キーを発行する
2. **Spend Limit を設定する**（月10ドルなど低めで構わない）

web search は API では既定で有効。管理者が無効化していない限り、設定は不要。

### 2. Cloudflare にデプロイ

1. Cloudflare ダッシュボード → Workers & Pages → Create
2. 「Import a repository」を選び、GitHub アカウントを連携して対象リポジトリを選択
3. ビルド設定
   - Build command: **空のまま**（ビルド不要）
   - Deploy command: `npx wrangler deploy`（既定値のままで良い）
4. デプロイを実行

以降、main にコミットするたび自動で再デプロイされる。

ブランチへのコミットでは、プレビュー用のビルドが Preview command（`npx wrangler preview`）で走る。
このコマンドは `wrangler.jsonc` に `previews` ブロックが無いと失敗するため、空の `"previews": {}` を置いている。
Previews は本番の設定も Secret も引き継がないので、プレビュー版ではログインや生成は動かない
（本番の実行回数枠と API 料金を使わないための意図的な状態）。

### 3. Secret を登録する（必須2件・任意2件）

Worker の Settings → Variables and Secrets → Add → Type に **Secret** を選ぶ。
平文の Variable（`MODEL` など `wrangler.jsonc` が持つもの）とは別物なので間違えないこと。

| Variable name | 中身 |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude Console で発行したキー |
| `SESSION_SECRET` | セッション署名用のランダム文字列（32文字以上） |
| `ADMIN_USERNAME` | （任意）管理者のログインID |
| `ADMIN_PASSWORD` | （任意）管理者のパスワード |

`SESSION_SECRET` は手で考えず、ブラウザのコンソールで
`crypto.randomUUID() + crypto.randomUUID()` を実行した結果を使う。

利用者は Secret ではなく会員登録で作る（[4. 実行回数の上限と会員情報（KV）](#4-実行回数の上限と会員情報kv)）。
`APP_USERNAME` / `APP_PASSWORD`（共有アカウント）は 0.10.0 で廃止した。ダッシュボードに残っていても
使われないので、削除してよい。

`SESSION_SECRET` が欠けていると `auth_not_configured`、`ANTHROPIC_API_KEY` が欠けていると
`server_misconfigured` になり、生成できない。

**Secret を変更した後は、リポジトリからのビルドで反映するのが安全。**
ダッシュボードの Deploy ボタンで作られた版で、静的ファイルの `ASSETS` バインディングが
外れ、画面が `TypeError: Cannot read properties of undefined (reading 'fetch')` で
落ちたことがある。Builds から main の最新ビルドを再実行すれば戻る。
wrangler でのデプロイでは、登録済みの Secret はそのまま引き継がれる。

Secret の値はダッシュボードで読み返せない。分からなくなったら新しい値で上書きする。

### 4. 実行回数の上限と会員情報（KV）

トークンの使われすぎを防ぐため、1日あたりの実行回数に上限を設ける。
KV Namespace は、実行回数と会員情報で分けて2つ使う。

| binding | Namespace 名 | 保存するもの | 中のキーを消した場合 |
| --- | --- | --- | --- |
| `QUOTA` | `native_biz_english_trainer_rate_limit` | 実行回数と会員登録回数のカウンタ（`gen:` / `reg:`） | 当日の回数がリセットされる |
| `USERS` | `native_biz_english_trainer_users` | 会員情報（`user:`） | **その会員が失われる** |

分けているのは、回数をリセットするつもりの操作で会員を失わないようにするため。
回数をリセットするときは `QUOTA` 側のキーだけを消し、`USERS` には触れない。
Namespace 自体はどちらも消さない。接続先が無くなり、アプリが動かなくなる。

1. ダッシュボード → Storage & Databases → KV → Create a namespace で、2つ作る
2. それぞれの **Namespace ID** を `wrangler.jsonc` の `kv_namespaces` に記入してコミット

**binding は必ず `QUOTA` と `USERS` にする。** ダッシュボードが例示する `KV_BINDING` のままだと、
JSON は正しくても動かない。Namespace ID は秘密情報ではない。

必要な binding は操作ごとに違う。

| 操作 | 必要な binding | 欠けているときのエラー |
| --- | --- | --- |
| 会員登録 | `USERS` と `QUOTA` | `auth_not_configured` |
| 会員のログイン | `USERS` | `auth_not_configured` |
| 会員の生成 | `QUOTA` | `quota_not_configured` |
| 管理者の生成 | `ADMIN_DAILY_LIMIT` を設定しているときは `QUOTA` | `quota_not_configured` |
| 管理者のログイン | 不要 | なし |

上限は `wrangler.jsonc` の `vars` で変える。ダッシュボードで Variable として追加しても、
次のデプロイで `wrangler.jsonc` の内容に上書きされて消える。

| 変数 | 未設定時 | 意味 |
| --- | --- | --- |
| `DAILY_LIMIT` | 30 | 全体の1日あたり上限。財布を守るための値 |
| `PER_CLIENT_LIMIT` | 10 | **会員ごと**と**接続元（IP）ごと**の両方に使う上限。判定の順は 全体 → 会員 → 接続元。0.9.x までは接続元ごとだけだった。名前は設定を変えずに済むよう据え置き |
| `ADMIN_DAILY_LIMIT` | 無制限 | 管理者の1日あたり上限 |

日付の境界は日本時間。カウンタは2日後に自動削除されるので、掃除は不要。

- **カウントは Claude API を呼ぶ前に加算する。** 生成が失敗してもトークンは消費されるため、
  成功時だけ数えると再試行で上限が意味をなさなくなる。
- **`QUOTA` が未設定だと、会員は生成できない**（`quota_not_configured`）。無制限の管理者の生成だけは
  `QUOTA` なしで通る。設定漏れで上限なしに動くより止まる方が安全、という判断。
- **KV は結果整合のため、同時実行で数回ぶん超過しうる。** 厳密な上限が要るなら
  Durable Object に置き換える。ここは桁違いの使われ方を止めるのが目的。
- 会員の区別は、ユーザー名のハッシュ（SHA-256 の先頭8バイト）をキーに使う。
- 会員登録は接続元IPのハッシュごとに1日3件まで（`worker/quota.js` の `REGISTER_PER_CLIENT_LIMIT`。
  vars では変えられない）。
- 接続元は IP のハッシュで区別し、IPv6 は /64 単位でまとめる（一時アドレスで登録上限・生成上限を
  すり抜けられないようにするため）。共有回線では全員が同じ接続元として数えられ、
  同じ回線の会員どうしは接続元の枠（`PER_CLIENT_LIMIT`）を分け合う。
- 会員情報: `USERS` のキー `user:<ユーザー名>`、値は salt とパスワードのハッシュ（PBKDF2-SHA-256、10000回）。
  反復回数は Workers の Free プランの CPU 時間（1リクエスト 10ms）に収めるための値で、10万回は約16msかかり
  エラー 1102 になるおそれがある。推奨値より弱いが、ハッシュが漏れるのは KV（Cloudflare アカウント）が
  侵害された場合に限られるとして受け入れた。有料プランに移ったら `worker/users.js` で上げてよい
  （回数は会員ごとに保存しているので、既存の会員もログインできる）。
  キーのユーザー名は平文。パスワードの変更・会員の削除をする画面や API は無い。
- 会員を削除するには `USERS` の `user:<ユーザー名>` キーを消す。ただし**発行済みのセッションは最大7日間有効なまま残る**。
  すぐに失効させたいときは `SESSION_SECRET` を差し替える（全員が再ログインになる）。
  同じ名前で別人が再登録すると、その日の実行回数の枠も共有される。
- 128文字を超えるパスワードでのログインは、切り詰めずに失敗する。

**費用の最終的な歯止めは Claude Console の Spend Limit。** アプリ側の上限と必ず併用すること。

### 5. ログインとセッション

- セッションは署名付き Cookie（`sid`、HttpOnly / Secure / SameSite=Strict）で7日間保持される。
  サーバー側に保存領域を持たない。
- セッションには形式の版 `v`（現在 2）が入る。0.10.0 で共有アカウントの Cookie を失効させるため、
  `v` が 2 でないセッションは無効になる。**0.10.0 への更新後は、管理者も含めて再ログインが必要。**
- 全員を強制ログアウトさせたいときは `SESSION_SECRET` を別の値に差し替える。
  **パスワードを変えただけでは、発行済みのセッションは切れない。**
- 公開URL（オリジン）が変わると、Cookie も localStorage の連番も引き継がれない。

### 6. 管理者（任意）

開発者自身が上限を受けずに使うための仕組み。

1. Secret に `ADMIN_USERNAME` と `ADMIN_PASSWORD` を登録して、リポジトリから再デプロイ
2. 管理者のIDとパスワードでログインすると、残り回数の位置に金色で
   「管理者（無制限）」または「管理者・本日の残り N 回」（`ADMIN_DAILY_LIMIT` 設定時）と出る

管理者の実行は、全体と会員ごとのどちらのカウンタにも加算されない。
開発中の試行で、他の利用者がその日使える枠を食わないため。

- **管理者のパスワードは、漏れたときの被害が最も大きい。** 十分に強い値にし、誰にも共有しないこと。
- 管理者のログインは Secret だけで判定するので、`QUOTA` と `USERS` が無くても通る。
- `ADMIN_USERNAME` と同じ名前でも会員登録できる。`username_taken` を返すと、回数制限なしで
  管理者IDを調べられてしまうため。同名の会員がいても、ログインは管理者を先に判定するので実害はない。
- 役割は署名付きのセッションに入るので、`SESSION_SECRET` を知らない限り書き換えられない。

### 既知の制約

- **ログイン試行回数の制限がない。** 総当たり対策はパスワードの強度に依存する。
- **会員登録に承認がない。** 外部の人も登録して全体枠（`DAILY_LIMIT`）を使える。
  接続元IPごとの登録上限（1日3件）は量産を遅らせるだけで、止めるものではない。
  会員を量産しても、接続元ごとの生成上限（`PER_CLIENT_LIMIT`、既定10回）があるので、
  1つの接続元が全体枠（30回）を使い切ることはない。
- **同じ名前の同時登録は、KV が不可分でないため上書きされうる。**
- 静的ファイル（画面の JS・CSS）はログイン前でも取得できる。
- TypeScript の型チェックと JSX は使えない（ビルドを無くしたトレードオフ）。
- 連番はブラウザの localStorage に保存するため、端末やブラウザをまたぐと共有されない。
- CDN（cdnjs / jsDelivr）が落ちると画面が動かない。避けるなら React 等を
  `public/vendor/` に置いて相対パスで読み込む。

---

## 版の管理

採番は Semantic Versioning に準拠する。所内限定の内部ツールのため、`1.0.0` までは
仕様変更を破壊的変更として扱わない。

| 変更の種類 | 上げる桁 | 例 |
| --- | --- | --- |
| 互換性のない仕様変更 | MINOR（`1.0.0` 以降は MAJOR） | 出力 Markdown の構成変更 |
| 機能追加、UI 改訂 | MINOR | 管理者ロールの追加 |
| 不具合修正、文言調整 | PATCH | 残り回数表示の修正 |

**配信されるコード（`worker/` と `public/`）を1行でも変えたら、版を上げる。**
版を据え置くと、古い JS を掴んだブラウザと新しい Worker が同じ版を名乗り、
不一致を検知できなくなるため。`wrangler.jsonc` や Secret、ドキュメントだけの変更では上げない。

版は2か所に持ち、**必ず同じ値にする。**

- `worker/index.js` の `WORKER_VERSION`
- `public/app.js` の `APP_VERSION`

画面右下に `v（画面の版） / api（サーバーの版）` が表示され、食い違うと画面上部に警告が出る。

### PR の版チェック（自動）

`.github/workflows/version-check.yml` が PR ごとに次を確かめ、違反があれば PR を失敗にする。

1. 2つの定数が一致している
2. 版が `x.y.z` の形をしている
3. `CHANGELOG.md` にその版の節（`## [x.y.z]`）がある
4. 配信されるコードを変えたなら、版を上げている
5. 上げた版が main より大きく、まだタグが存在しない

手元でも同じものを実行できる: `bash .github/scripts/check-version.sh origin/main`

### タグと Release（自動）

`.github/workflows/release.yml` が、main への反映ごとに動く。

- **対象は、既存の最新タグより新しい版すべて。** 短時間に複数の版が main に入り、
  途中の実行が新しい push に置き換えられても、次の実行がまとめて拾う。
  最新タグより古い版には触れない（タグを付けないと決めた過去の版に、勝手に付けないため）。
- **タグはパッチを含むすべての版に付く。** その版の定数を2つとも持つ main 上のコミットを候補にし、
  ビルド中の候補が無くなるまで待ってから、**Workers Builds が成功した最も古い候補**に付ける。
  タグ名とコードの版が必ず一致し、ビルドに失敗したコミットには付かない。
  版を上げたコミットのビルドが失敗し、同じ版のまま直した場合は、直した方に付く。
- 一度も成功しないまま新しい版に置き換えられた版は、警告を出してタグを付けない。
  main の先頭の版で成功が無い場合は、ジョブを失敗にする。
- **Release は MINOR / MAJOR（`x.y.0`）だけ、下書きで作る。** 本文は CHANGELOG の該当節。
  タイトルは `vx.y.z` になっているので、`vx.y.z - 内容`（英語）の形に整えてから公開する。
  PATCH はタグのみで、内容は CHANGELOG と次の MINOR の Release で伝える。

**手動実行**（Actions タブ → release → Run workflow）では、版を1つ指定する。

- 過去の版を後から補うときに使う。自動実行と同じ規則で、正しいコミットを探してタグを付ける。
  該当するコミットが無ければ失敗する
- タグを付けた後に下書きの作成だけが失敗していた MINOR / MAJOR は、同じ版を指定すると
  下書きだけを作り直す。PATCH や、下書きが既にある版では何もしない

### リリースの手順

1. 作業ブランチで、コードの変更・2つの定数・`CHANGELOG.md` をまとめてコミットする
2. PR を作る。版チェックが通ることを確認する
3. マージする
4. Workers Builds の成功後、タグが自動で付く（MINOR / MAJOR は Release の下書きも）
5. 下書きがあれば、タイトルを整えて公開する

### タグが無い版

`0.1.0` から `0.4.0` と `0.6.0` には対応するコミットが無い、または特定できないため、
タグを付けていない。体裁のために後から付けると、タグの中身がその版にならないので付けない。

`v0.5.0` のタグは `0d89388` を指しているが、そのコミットの版の定数は `0.4.0` のまま。
`0.5.0` の定数を持つ最初のコミットは `ef51a34`。公開済みのタグは付け替えない方針のため、
そのまま残している。

---

## カスタマイズ

| 目的 | 変更箇所 |
| --- | --- |
| モデル変更 | `wrangler.jsonc` の `vars.MODEL` |
| 講師の口調・出典ルール | `worker/prompt.js` の `SYSTEM_PROMPT` |
| 会員のパスワード変更・削除 | 手段なし。KV（`USERS`）の `user:<ユーザー名>` キーを直接操作する（セッションの失効は上の「ログインとセッション」を参照） |
| 管理者の有効化・変更 | Worker の Secret（`ADMIN_USERNAME` / `ADMIN_PASSWORD`）を登録・差し替えて再デプロイ |
| 実行回数の上限 | `wrangler.jsonc` の `vars`（`DAILY_LIMIT` / `PER_CLIENT_LIMIT` / `ADMIN_DAILY_LIMIT`） |
| セッションの有効期間 | `worker/auth.js` の `SESSION_TTL_MS` |
| 出力項目の追加 | `public/shared/schema.js` の `SCHEMA`（必要なら `toMarkdown` に出力位置を追記） |
| Markdown の体裁 | `public/shared/schema.js` の `toMarkdown` |
| 検索対象の辞書 | `worker/claude.js` の `DICT_DOMAINS` |

## API

いずれも JSON。`/api/generate` はログイン済みのセッション Cookie を必要とする。

| メソッド | パス | 用途 |
| --- | --- | --- |
| POST | `/api/register` | `{username, password}` で会員登録し、そのままセッション Cookie を発行。`role` を返す |
| POST | `/api/login` | `{username, password}` を検証し、セッション Cookie を発行。会員・管理者のどちらでも使う。`role` を返す |
| POST | `/api/logout` | セッション Cookie を失効 |
| GET | `/api/session` | `{authenticated, role, version, quota}` を返す |
| POST | `/api/generate` | 教材を生成（要ログイン） |

`POST /api/generate` の入力と出力:

```json
{ "situation": "必須。誰にどんな状況で言うか", "ng": "必須。つい言ってしまう表現", "native": "任意。空ならモデルが選ぶ" }
```

```json
{ "result": { "...": "構造化データ" }, "markdown": "教材本文", "version": "x.y.z", "quota": { "user": 9, "client": 9, "total": 29 } }
```

管理者の `quota` は `{ "admin": true, "remaining": 99 }`（無制限なら `remaining` は `null`）。

Markdown はサーバー側で組み立てるため、画面以外から叩いても同じ出力が得られる。
エラー時は `{ "error": "code", "message": "詳細" }` を返す。

| コード | HTTP | 意味 |
| --- | --- | --- |
| `invalid_body` | 400 | リクエストの本文が JSON オブジェクトではない。`/api/register` は `Content-Type: application/json` 以外も拒否する（クロスサイトのフォーム送信を防ぐため） |
| `invalid_input` | 400 | 必須の入力が欠けている |
| `invalid_username` | 400 | ユーザー名が半角英小文字・数字・`_`・`-` の3〜32文字ではない（登録） |
| `invalid_password` | 400 | パスワードが8〜128文字ではない（登録） |
| `unauthorized` | 401 | セッションが無い、または切れている |
| `invalid_credentials` | 401 | ID またはパスワードが違う |
| `not_found` | 404 | 存在しない API |
| `method_not_allowed` | 405 | メソッドが違う |
| `username_taken` | 409 | そのユーザー名は登録済み |
| `quota_exceeded` | 429 | アプリの上限に到達。`scope` は `total` / `user` / `client` / `admin` |
| `registration_limited` | 429 | 同じ接続元からの会員登録が1日3件に達した |
| `rate_limited` | 429 | Claude API 側の利用上限に到達 |
| `auth_not_configured` | 500 | `SESSION_SECRET` が未設定、会員登録で `USERS` か `QUOTA` が無い、または会員のログインで `USERS` が無い |
| `server_misconfigured` | 500 | `ANTHROPIC_API_KEY` が未設定 |
| `quota_not_configured` | 500 | KV の `QUOTA` が未設定 |
| `storage_unavailable` | 503 | KV の障害で `/api/login` と `/api/register` が処理できない。しばらくしてから再試行 |
| `invalid_json` | 502 | 生成結果の形式が不正（再実行で通ることが多い） |
| `empty_completion` | 502 | 生成結果が空だった |
| `upstream_error` | 502 | Claude API の呼び出しに失敗 |
