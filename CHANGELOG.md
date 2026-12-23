# Changelog

<!-- markdownlint-configure-file { "MD024": { "siblings_only": true } } -->

形式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/)、採番は
[Semantic Versioning](https://semver.org/lang/ja/) に準拠する。

所内限定の内部ツールのため、`1.0.0` までは仕様変更を破壊的変更として扱わない。
`1.0.0` は「ログインとトークン制限が入り、自分以外も常用できる状態」を基準とする。

`0.5.0` 以降はリリースごとにタグを打つ。例外として `0.1.0` から `0.4.0` と `0.6.0` は
開発中の区切りとしてさかのぼって記録したもので、対応するタグは存在しない。
`v0.5.0` のタグが指すコミット（`0d89388`）は、版の定数が `0.4.0` のままになっている。

## [Unreleased]

### 追加予定

- Claude API 呼び出しのタイムアウト（課題3）

## [0.13.1] - 2026-12-23

### 修正

- ログイン後の画面で、例文が見えているのに Ask を押せなかった問題。3つの欄がすべて空のときは、
  表示している例文のまま実行できるようにした。実行すると例文が欄に入り、そのまま書き換えられる。
  一部の欄だけに入力があるときは例文で補わず、これまでどおり必須の2つの欄がそろうまで押せない。
  Enter キーと「作り直す」は、意図せず実行回数を使わないよう、入力があるときだけ動く

## [0.13.0] - 2026-12-22

### 変更

- 生成ノートの見出しを、画面の説明と同じ「教科書通りなのに不自然」という考え方にそろえた。
  「❌ 日本人がやりがちなNGフレーズ」は「❌ 教科書通りなのに不自然なフレーズ」、
  「💡 なぜNGなのか？（ニュアンスの解説）」は「💡 なぜ不自然に聞こえるのか？（ニュアンスの解説）」、
  「⭕️ ネイティブが使う自然なOKフレーズ」は「⭕️ ネイティブが使う自然なフレーズ」になる
- 生成プロンプトと出力項目の説明も同じ考え方にそろえた。入力に文法や語法の誤りがあれば、
  解説で指摘するよう指示を足した
- ログイン・会員登録画面からヒーロー画像と説明文を外し、見出しを「ログイン」「会員登録」だけにした。
  サービスの説明はトップページに残る
- API の項目名（`situation`、`ng`、`native`）と応答 JSON のキー、Secret、`vars`、KV は変えていないため、
  再ログインは不要。保存済みのノートは変わらない

## [0.12.1] - 2026-12-22

### 変更

- 画面の説明文と入力欄の文言を「教科書通りで正しいはずなのに、相手には不自然に聞こえる英語」を
  言い換えるサービスだと伝わる表現にそろえた。「つい言ってしまう表現」の欄は「教科書通りの表現」に改名し、
  入力例も文法は正しいが不自然な英文に変えた。API の項目名と生成プロンプト、ノートの見出しは変えていない

## [0.12.0] - 2026-12-22

### 追加

- 全画面の右上に、ライトモードとダークモードの切替スイッチ。選択はこのブラウザの localStorage
  （`trainer-theme`）に保存し、一度も選んでいなければこれまでどおり OS の設定に従う（#49）

### 変更

- 文字と背景のコントラスト比を WCAG の 4.5:1 以上に上げた。ライトモードのボタン（3.32:1）、
  補助の文字、入力例、版番号、エラーや残り回数の橙、ファイル番号の金、ダークモードのリンクと選択中のタブが対象（#49）
- スイッチのオフを枠だけの表示にした。背景との差が小さく、形が見えにくかったため（#49）

## [0.11.0] - 2026-12-22

### 追加

- 未ログイン時のトップページ。右上の「ログイン」「会員登録」から各画面に進む
  （Issue #14 の画面構成）。画面は URL のハッシュ（`#/login`、`#/register`）で切り替わり、
  ブラウザの「戻る」でトップに戻れる。ログアウト後もトップページに戻る
- ログイン・会員登録画面に「トップに戻る」リンク。画面だけの変更で、API、Secret、`vars`、
  KV のキーは変えていないため、再ログインは不要

## [0.10.2] - 2026-12-22

### 追加

- favicon と、ホーム画面用のアイコン。これまでは `/favicon.ico` への要求に `index.html` が返り、
  タブにアイコンが出なかった（#47）

### 変更

- ページ名を「ビジネス英語の言い換えノート | Native Biz-English Trainer」に変えた。
  サービス名だけでは、何をするページかが伝わらなかったため（#47）
- ログイン・会員登録画面の見出しを「ビジネス英語の言い換えノート」に変えた。
  Worker 名と公開URLは変えていない（#47）

## [0.10.1] - 2026-12-22

### 移行手順（デプロイ担当者向け）

- **KV Namespace を2つ用意する。** 実行回数用（`native_biz_english_trainer_rate_limit`）の binding は
  `QUOTA`、会員情報用（`native_biz_english_trainer_users`）の binding は `USERS` にする。
  それぞれの Namespace ID を `wrangler.jsonc` の `kv_namespaces` に書く
  （このリポジトリの `wrangler.jsonc` には反映済み）
- **会員情報は移行しない。** `QUOTA` 側の `user:` キーは読まなくなる（読み取りのフォールバックも無い）。
  旧アカウントの会員は 0 件だった。0.10.0 のコードのまま新しいアカウントで会員登録した人がいれば、
  登録し直しになる。デプロイ後に `QUOTA` 側の `user:` キーを確認し、残っていれば消す
- 0.10.0 に戻すと、0.10.1 で登録した会員はログインできなくなる。会員情報は `USERS` に残るので、
  0.10.1 に戻せば復旧する

### 変更

- 公開先を別の Cloudflare アカウントへ移し、公開URLが
  <https://native-biz-english-trainer.ai-education-services.workers.dev/> に変わった。
  旧アカウントの会員は 0 件で、移す会員情報は無かった（#42）
- KV の binding `QUOTA` の接続先を、新しいアカウントの `native_biz_english_trainer_rate_limit` に変えた（#42）
- 会員情報（`user:` キー）の保存先を、実行回数の KV（`QUOTA`）から新しい binding `USERS` の KV に分けた。
  実行回数をリセットするつもりで `QUOTA` 側を消しても、会員が失われないようにするため（#44）
- 必要な KV が無いときの動きは次のとおり（#44）
  - 会員登録は `USERS` と `QUOTA` の両方が必要で、欠けると `auth_not_configured`
  - 会員のログインは `USERS` だけが必要で、無いと `auth_not_configured`
  - 会員の生成は `QUOTA` が必要で、無いと `quota_not_configured`
  - 管理者のログインはどちらも要らない

## [0.10.0] - 2026-12-15

### 移行手順（デプロイ担当者向け）

- **全員の再ログインが必要。** セッション形式に `v: 2` を足したため、発行済みの Cookie は
  すべて無効になる。管理者も、更新後に一度ログインし直す
- **共有アカウントは使えなくなる。** 共有アカウントの利用者には、会員登録をするよう案内する
- **Secret `APP_USERNAME` / `APP_PASSWORD` は不要になった。** ダッシュボードに残っていても
  使われないので、削除してよい
- 必須の Secret は `SESSION_SECRET` と `ANTHROPIC_API_KEY` の2件。管理者（`ADMIN_USERNAME` /
  `ADMIN_PASSWORD`）は従来どおり任意
- 会員情報は KV（`QUOTA`）に保存するため、**KV が設定されていることが前提**。
  KV が無いと、会員のログイン・登録と生成は `auth_not_configured` / `quota_not_configured` で止まる
  （管理者のログインだけは KV が無くても通る）

### 追加

- 会員登録。誰でも登録でき、承認も招待コードも要らない。登録するとそのままログインし、
  すぐに生成できる。ログイン画面から会員登録の画面に切り替える
- `POST /api/register`（`username` と `password`）。エラーコードは `invalid_username`
  （半角英小文字・数字・`_`・`-` の3〜32文字。大文字は小文字にする）、`invalid_password`
  （8〜128文字）、`username_taken`、`registration_limited`（同じ接続元から1日3件まで）、
  `auth_not_configured`（KV が無い）。`Content-Type: application/json` のときだけ受け付け、
  それ以外は 400 `invalid_body`（クロスサイトのフォーム送信を防ぐため）
- `storage_unavailable`（503）。KV の障害時に `/api/login` と `/api/register` が返す。
  画面には「一時的にログインや登録ができません。しばらくしてから再度お試しください。」と出る
- `ADMIN_USERNAME` と同じ名前でも会員登録できる。拒否すると回数制限なしで管理者IDを調べられるため。
  ログインは管理者を先に判定するので、同名の会員がいても実害はない
- 会員情報を KV に保存する（キー接頭辞 `user:`）。パスワードは PBKDF2-SHA-256
  （10000 回、salt 付き）のハッシュだけを保存する（`worker/users.js`）。反復回数は会員ごとに
  保存するので、有料プランに移ったあとで増やしても既存の会員はログインできる

### 変更

- 実行回数の上限 `PER_CLIENT_LIMIT`（既定10回）を、接続元IPごとだけから**会員ごと＋接続元ごと**
  の2つに変えた。判定の順は 全体（`DAILY_LIMIT`）→ 会員 → 接続元。vars の名前は据え置いた。
  1つの接続元が使えるのは1日10回まで（全体30回のうち）。代償として、同じ回線（同じ会社など）の
  会員どうしは接続元の枠を分け合う。IPv6 は /64 単位でまとめる（一時アドレスで登録上限・生成上限を
  すり抜けられないようにするため）
- `quota_exceeded` の `scope` に `user`（会員ごと）を追加した（`client` は接続元ごととして残る）。
  `client` の画面文言は「本日のこの接続元（回線）の実行回数の上限に達しました。同じ回線の会員と枠を共有しています。」
- API の `quota` は `{ user, client, total }` になった。画面の残り回数は、会員と接続元の少ない方を表示する
- セッションの確認で `SESSION_SECRET` だけを必須にした（`APP_*` は見ない）
- `/api/login` に JSON として `null` や非オブジェクトの本文を送ったときの応答が、
  401 `invalid_credentials` から 400 `invalid_body` に変わった
- 128文字を超えるパスワードでのログインは、切り詰めずに失敗させる

### 削除

- 共有アカウント（Secret `APP_USERNAME` / `APP_PASSWORD`）

### 既知の制約（受け入れ済み）

- 登録に承認がないため、外部の人も登録して全体枠（`DAILY_LIMIT`）を使える。
  IP ごとの登録上限（1日3件）は量産を遅らせるだけ。会員を量産しても、接続元ごとの生成上限
  （1日10回）があるので、1つの接続元が全体枠を使い切ることはない
- PBKDF2 の反復回数は 10000 回で、推奨値より弱い。Workers の Free プランは CPU 時間が
  1リクエスト 10ms までで、10万回では約16msかかり、ログインと登録がエラー 1102 になるおそれがあるため。
  ハッシュが漏れるのは KV（Cloudflare アカウント）が侵害された場合に限られる、として受け入れた。
  有料プランに移ったら増やしてよい
- 同じ名前の同時登録は、KV が不可分でないため上書きされうる
- ログイン試行回数の制限は従来どおりない
- 会員のパスワード変更・削除の手段はない。必要なら KV の `user:` キー（ユーザー名は平文）を直接操作する。
  キーを消しても発行済みのセッションは最大7日間有効なので、すぐ失効させたいときは
  `SESSION_SECRET` を差し替える（全員が再ログインになる）。同じ名前で再登録した別人とは、
  その日の実行回数の枠も共有される

## [0.9.1] - 2026-12-07

### 修正

- 「ネイティブならこう言う」欄の例文（`Way to go!`）がグレーで表示されなくなっていた問題。
  空になっていたプレースホルダーを元の例文に戻した。入力すると消える

### 変更

- Worker 名を `native-english-trainner` から `native-biz-english-trainer` に変更した。
  ダッシュボードでのリネームに `wrangler.jsonc` の `name` を合わせたもの
  Worker 名の変更に伴い、公開URLが <https://native-biz-english-trainer.ai-builds-lab.workers.dev/> に変わった

## [0.9.0] - 2026-11-28

### 追加

- 結果欄の「閉じる」ボタンの右横に「閉じたら入力をクリア」トグルを追加。ONのとき、
  「閉じる」でシチュエーション・つい言ってしまう表現・ネイティブならこう言う の3欄を消す。
  既定はOFFで、設定はブラウザ（localStorage `trainer-clear-on-close`）に保存する
- `tests/public/` に画面側モジュールのテストを追加（`node:test`、依存なし）。
  `public/prefs.js` の設定の読み書きと、`public/shared/schema.js` の検証・Markdown 組み立てを確かめる
- PR ごとの版チェック（`.github/workflows/version-check.yml`）。2つの版の定数の一致、
  CHANGELOG の節の有無、コードを変えたのに版を上げていないか、を確かめる
- main に反映された版へのタグの自動付与と、MINOR / MAJOR の Release 下書きの自動作成
  （`.github/workflows/release.yml`）。Workers Builds が成功したコミットにだけタグを付ける

### 変更

- ファイル番号と「閉じたら入力をクリア」の保存処理を `public/app.js` から `public/prefs.js` に切り出した。
  `app.js` は React の UMD 前提で `node:test` から読めないため。保存キー名と挙動は変えていない
- README を利用者向けの使い方に書き直し、構成・デプロイ・設定・版の管理は
  `docs/DEVELOPMENT.md` に移した

## [0.8.1] - 2026-10-27

### 修正

- ログアウトして別のアカウントでログインし直すと、リロードするまで前のアカウントの
  残り回数が表示され続けた問題（管理者でログインしても「本日の残り N 回」と出る）。
  ログアウト時に残り回数を消し、ログイン直後にセッション情報を取り直すようにした
- セッション情報に残り回数が無い場合も表示を上書きし、前の値を引き継がないようにした
- ログイン直後のセッション確認が失敗した場合（ブラウザが Cookie を拒否した場合など）、
  「確認中…」のまま止まらず、理由をエラーとして表示するようにした

## [0.8.0] - 2026-10-27

### 追加

- 管理者ロール。Secret に `ADMIN_USERNAME` / `ADMIN_PASSWORD` を登録すると有効になり、
  管理者は実行回数の上限を受けない。未登録なら管理者は存在せず、挙動は従来と同じ
- 管理者の実行は全体（`DAILY_LIMIT`）と端末ごと（`PER_CLIENT_LIMIT`）のどちらの
  カウンタにも加算しない。開発中の試行で他の利用者の枠を食わないようにするため
- 任意の `ADMIN_DAILY_LIMIT`。設定すると管理者専用のカウンタでその回数まで制限する
- `POST /api/login` と `GET /api/session` が `role`（`admin` / `user`）を返す
- 画面の残り回数の位置に「管理者（無制限）」または管理者の残り回数を表示

### 変更

- セッションの署名付き payload に役割 `r` を追加。0.8.0 より前に発行された
  セッションは `r` を持たないので、共有アカウントとして扱う
- `ADMIN_*` が共有アカウントと完全に同じ値の場合、全員が管理者になるのを防ぐため
  管理者ログインを無効として扱う
- 管理者が無制限の場合は KV が無くても生成できる。共有アカウントは従来どおり、
  KV が無ければ `quota_not_configured` で停止する

## [0.7.2] - 2026-10-23

### 変更

- 連番を保存する localStorage のキーを `taka-next-no` から `trainer-next-no` に改名。
  旧プロダクト名の名残を解消した

workers.dev のサブドメインを変更したため、この版から公開URLが変わっている。
サブドメインはアカウント側の設定で、リポジトリには含まれない。

オリジンが変わると Cookie と localStorage は引き継がれないので、
再ログインが必要になり、ファイル番号も 001 から再開する。
キーの改名で連番が失われるのは本来避けるべき変更だが、
オリジン変更で同じことが起きる今回に限り、実害がないためまとめて行った。
旧キーからの引き継ぎ処理は、新オリジンに旧キーが存在しないため入れていない。

## [0.7.1] - 2026-10-21

### 修正

- `wrangler.jsonc` の KV バインディングが壊れていて、`v0.7.0` では日次の実行回数制限が
  機能しなかった問題。`id` の値の中にダッシュボードのスニペット全体が入り込んでおり、
  設定ファイルが JSON として解析できなくなっていた
- binding 名は `QUOTA` でなければならない旨をコメントに明記
  （`worker/quota.js` が `env.QUOTA` を読むため、`KV_BINDING` のままでは
  JSON が正しくても `quota_not_configured` になる）

## [0.7.0] - 2026-10-13

### 追加

- KV による日次の実行回数制限（`worker/quota.js`）。全体（`DAILY_LIMIT`）と
  端末ごと（`PER_CLIENT_LIMIT`）の2段構え。上限超過は 429 と `quota_exceeded`
- 画面に本日の残り回数を表示。残り2回以下で警告色に変わる
- `GET /api/session` と生成の応答に `quota` を含める

### 変更

- 実行回数の加算は Claude API 呼び出しの前に行う（失敗してもトークンは消費されるため）
- KV が未設定の場合は生成を拒否する（`quota_not_configured`）。
  設定漏れで上限なしに動くことを避けるため

## [0.6.0] - 2026-10-13

### 追加

- ID／パスワードによるログイン機能。認証情報は Worker の Secret
  （`APP_USERNAME` / `APP_PASSWORD` / `SESSION_SECRET`）から読む
- セッションは HMAC 署名付きCookie（HttpOnly / Secure / SameSite=Strict、7日）で保持。
  サーバー側に保存領域を持たず、`SESSION_SECRET` の差し替えで一斉失効できる
- `POST /api/login`、`POST /api/logout`、`GET /api/session` を追加
- 画面にログイン画面とログアウトボタンを追加。生成中に401が返るとログイン画面へ戻る

### 変更

- `/api/generate` はログイン済みセッションを必須にした
- `worker/auth.js` を Cloudflare Access のヘッダ確認から、ログイン検証の実装に置き換え
  （`REQUIRE_ACCESS` は廃止。Access はこの構成では Worker にJWTを渡さないため）

## [0.5.0] - 2026-10-07

### 追加

- `/api/generate` が組み立て済みの `markdown` と `version` を返す（課題2）。
  画面以外のクライアントから叩いても同じ出力が得られる
- 画面とAPIのバージョン表示、および不一致の警告

### 変更

- 出力スキーマ・検証・Markdown組み立てを `public/shared/schema.js` に集約（課題1）。
  項目の追加・変更はこの1ファイルで完結する
- `public/app.js` を ES モジュール化（`<script type="module">`）
- Markdown の組み立てを画面から Worker 側へ移動（課題2）。画面側の組み立ては版ずれ時の保険として残す
- `worker/index.js` を責務ごとに分割（claude.js / prompt.js / input.js / auth.js）。
  index.js はルーティングとレスポンス整形のみを持つ

## [0.4.0] - 2026-10-06

### 追加

- ネイティブ表現の入力を任意化。空欄の場合はモデルが場面に合う表現を選ぶ
- 応答JSONに `native` を追加し、印象比較の表はこの値を使う

### 変更

- 入力欄の順序を「シチュエーション → つい言ってしまう表現 → ネイティブならこう言う」に変更

## [0.3.0] - 2026-10-06

### 追加

- 各入力欄のクリアボタン（✕）、結果の「閉じる」ボタン
- 生成中のスピナー表示

### 変更

- UIを緑系・丸ゴシックに全面改訂。NGは赤ではなく橙を使用
- 辞書検索の上限を `MAX_DICTIONARY_LOOKUPS = 2` として定数化（従来5回）

### 修正

- `why_ng` の生の改行で `JSON.parse` が失敗する問題（`invalid_json`）

## [0.2.0] - 2026-10-06

### 追加

- シチュエーション入力欄
- 「🎭 この場面での印象の違い」セクション（NG/OKの受け取られ方を表で対比）

## [0.1.0] - 2026-10-06

### 追加

- Cloudflare Workers への初回デプロイ（静的アセット同梱）
- Claude Messages API + web_search（辞書4サイトに限定）による教材生成
- Markdown のダウンロードと連番付与

[Unreleased]: https://github.com/psycloneEffect/native-biz-english-trainer/compare/v0.13.1...HEAD
[0.13.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.13.1
[0.13.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.13.0
[0.12.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.12.1
[0.12.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.12.0
[0.11.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.11.0
[0.10.2]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.10.2
[0.10.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.10.1
[0.10.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.10.0
[0.9.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.9.1
[0.9.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.9.0
[0.8.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.8.1
[0.8.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.8.0
[0.7.2]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.7.2
[0.7.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.7.1
[0.7.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.7.0
[0.5.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.5.0
