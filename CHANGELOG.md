# Changelog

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

## [0.9.2] - 2026-12-15

### 修正
- Ask 後にときどき `invalid_json`（`Expected ',' or '}' after property value`）になる問題（#24）。
  解説文に `"Congrats"` のような二重引用符が入ると、本文に書かせた JSON が壊れていた。
  教材データを `strict: true` のツール `submit_lesson` の入力として受け取るように変え、
  引用符のエスケープ漏れが起きないようにした。本文の JSON を読む処理は、ツールが呼ばれなかったときの保険として残した

### 追加
- 応答が `max_tokens` で途中切れしたときのエラーコード `truncated`。これまでは項目不足（`invalid_json`）と区別できなかった

## [0.9.1] - 2026-12-07

### 修正
- 「ネイティブならこう言う」欄の例文（`Way to go!`）がグレーで表示されなくなっていた問題。
  空になっていたプレースホルダーを元の例文に戻した。入力すると消える

### 変更
- Worker 名を `native-english-trainner` から `native-biz-english-trainer` に変更した。
  ダッシュボードでのリネームに `wrangler.jsonc` の `name` を合わせたもの
  Worker 名の変更に伴い、公開URLが https://native-biz-english-trainer.ai-builds-lab.workers.dev/ に変わった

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

[Unreleased]: https://github.com/psycloneEffect/native-biz-english-trainer/compare/v0.9.2...HEAD
[0.9.2]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.9.2
[0.9.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.9.1
[0.9.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.9.0
[0.8.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.8.1
[0.8.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.8.0
[0.7.2]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.7.2
[0.7.1]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.7.1
[0.7.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.7.0
[0.5.0]: https://github.com/psycloneEffect/native-biz-english-trainer/releases/tag/v0.5.0
