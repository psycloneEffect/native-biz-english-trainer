/**
 * 会員の保存とパスワード検証。
 *
 * 保存先は既存の KV（バインディング QUOTA）。実行回数のキー（gen: / reg:）と
 * 混ざらないよう、キー接頭辞 `user:` で同居させる。新しいバインディングは作らない。
 *   キー  user:<正規化したユーザー名>
 *   値    JSON { v: 1, salt, hash, iter, createdAt }（salt / hash は base64url）
 *
 * ハッシュは WebCrypto の PBKDF2-SHA-256（依存パッケージなし）。
 * 反復回数は PBKDF2_ITERATIONS を参照（Workers の WebCrypto の上限は 100000）。
 * 保存値に iter を持たせるのは、将来この回数を変えても既存の会員が検証できるようにするため。
 *
 * 既知の制約:
 * - KV は不可分でないため、同じユーザー名の同時登録は後勝ちで上書きされうる。
 *   実行回数のカウンタと同じ、受け入れ済みの割り切り（誰かのパスワードを奪えるのは
 *   登録の瞬間に同名を競った場合だけで、既存会員の上書きは存在確認で防いでいる）。
 */

import { b64url, fromB64url, timingSafeEqual } from "./auth.js";
import { consumeRegistration } from "./quota.js";

const KEY_PREFIX = "user:";
const USERNAME_RE = /^[a-z0-9_-]{3,32}$/;
const PASSWORD_MIN = 8;
// 上限はハッシュ計算の負荷を抑えるため
const PASSWORD_MAX = 128;
// 反復回数。Free プランは1リクエストの CPU 時間が 10ms までで、10万回は手元で約16msかかり、
// ログインと登録がエラー 1102 になるおそれがあるため 1万回にした。
// 1万回は OWASP の推奨値より弱い。ただしハッシュが漏れるのは KV（Cloudflare アカウント）が
// 侵害された場合に限られる。その割り切りとして受け入れた。
// 有料プランに移ったら上げてよい。iter は会員ごとに保存しているので既存の会員もログインできる。
// 登録時とダミー計算で同じ値を使う。
const PBKDF2_ITERATIONS = 10000;
// 保存値の iter として受け付ける上限（Workers の WebCrypto の上限値）
const PBKDF2_MAX_ITERATIONS = 100000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

const enc = new TextEncoder();

/** ユーザー名を正規化する（trim + 小文字化）。条件に合わなければ null。 */
export function normalizeUsername(raw) {
  if (typeof raw !== "string") return null;
  const name = raw.trim().toLowerCase();
  return USERNAME_RE.test(name) ? name : null;
}

const validPassword = (p) => typeof p === "string" && p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX;

async function derive(password, salt, iter) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, HASH_BYTES * 8);
  return b64url(bits);
}

/** ユーザー名の有無で応答時間が変わらないよう、存在しないときに計算するダミーの salt */
const DUMMY_SALT = new Uint8Array(SALT_BYTES);

/**
 * 会員を登録する。
 * 成功: { ok: true, username }（正規化後の名前）
 * 失敗: { ok: false, code }（invalid_username | invalid_password | username_taken | registration_limited）
 * KV が無い場合の扱いは呼び出し側（index.js）が先に決める。
 */
export async function registerUser(request, env, rawUsername, rawPassword) {
  const username = normalizeUsername(rawUsername);
  if (!username) return { ok: false, code: "invalid_username" };
  if (!validPassword(rawPassword)) return { ok: false, code: "invalid_password" };

  // 管理者名との衝突はあえて検査しない。検査すると 409 が回数制限なしで返り、
  // 辞書攻撃で Secret の管理者 ID を特定できてしまう。同名の会員がいても、ログインは
  // Secret との完全一致を先に判定し、役割は署名付きセッションに入るので実害はない。
  const key = KEY_PREFIX + username;
  if (await env.QUOTA.get(key)) return { ok: false, code: "username_taken" };

  // 誰でも登録できるため、1人が会員を量産して会員ごとの上限をすり抜けるのを遅らせる
  // （全体枠の独占は生成側の接続元ごとの上限が防ぐ。詳細は quota.js）。
  // 実際に書き込む直前に加算する（検証で弾いた試行は数えない）。
  const limit = await consumeRegistration(request, env);
  if (!limit.ok) return { ok: false, code: limit.code };

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(rawPassword, salt, PBKDF2_ITERATIONS);
  const record = { v: 1, salt: b64url(salt), hash, iter: PBKDF2_ITERATIONS, createdAt: new Date().toISOString() };
  // 存在確認と put の間は不可分でない（ファイル冒頭の既知の制約）
  await env.QUOTA.put(key, JSON.stringify(record));
  return { ok: true, username };
}

/**
 * 会員のログインを検証する。一致すれば正規化したユーザー名、そうでなければ null。
 * 会員がいない場合もダミーの PBKDF2 を1回計算し、応答時間で会員の有無を推測させない。
 */
export async function verifyUser(env, rawUsername, rawPassword) {
  const username = normalizeUsername(rawUsername);
  // 長すぎる入力は切り詰めずに拒否する（切り詰めると先頭128文字だけで通ってしまう）。
  // 長さは攻撃者が選ぶ値なので、拒否しても会員の有無は漏れない。照合自体は行い、
  // 計算量は揃える（HMAC は64バイト超の鍵を先に1回ハッシュするため、長さにほぼ依存しない）。
  const tooLong = typeof rawPassword !== "string" || rawPassword.length > PASSWORD_MAX;
  const password = typeof rawPassword === "string" ? rawPassword : "";

  let record = null;
  if (username) {
    // KV の障害は呼び出し側へ投げる（invalid_credentials にしない）。JSON の破損だけ無効扱い
    const stored = await env.QUOTA.get(KEY_PREFIX + username);
    try {
      record = JSON.parse(stored);
    } catch {
      record = null;
    }
  }
  const valid =
    record && record.v === 1 && typeof record.salt === "string" && typeof record.hash === "string" &&
    Number.isInteger(record.iter) && record.iter > 0 && record.iter <= PBKDF2_MAX_ITERATIONS;

  const salt = valid ? fromB64url(record.salt) : DUMMY_SALT;
  const iter = valid ? record.iter : PBKDF2_ITERATIONS;
  const actual = await derive(password, salt, iter);
  return valid && !tooLong && timingSafeEqual(actual, record.hash) ? username : null;
}
