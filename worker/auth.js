/**
 * 管理者ログインとセッションの検証。会員の保存と検証は users.js が担う。
 *
 * 認証情報の置き場:
 *   SESSION_SECRET                   セッション署名用のランダム文字列（32文字以上を推奨）。Secret。必須
 *   ADMIN_USERNAME / ADMIN_PASSWORD  管理者（任意）。Secret
 *   会員                             KV（USERS）の `user:` キー。パスワードはハッシュ化して保存する
 * 共有アカウント（旧 Secret）は 0.10.0 で廃止した。
 *
 * セッションは署名付きCookie（sid）で保持する。サーバー側に状態を持たないため、
 * セッション用のストレージは要らない。全員を一斉に失効させたい場合は SESSION_SECRET を
 * 入れ替える。
 *
 * セッションのバージョン（v: 2）:
 *   廃止した共有アカウントで発行済みの Cookie（最大7日有効）を即座に失効させるため、
 *   v が 2 でないセッションは無効にする。管理者も 0.10.0 への更新後は再ログインが必要。
 *
 * 管理者:
 *   ADMIN_USERNAME / ADMIN_PASSWORD を Secret に登録すると管理者ログインが有効になる。
 *   管理者は実行回数の上限を受けない（ADMIN_DAILY_LIMIT を設定した場合はその値まで）。
 *   未登録なら管理者は存在しない。
 *
 * 既知の制約:
 * - ログイン試行回数の制限がない。状態を持たない構成のため、総当たり対策は
 *   パスワードの強度に依存する（会員にはハッシュの計算コストと最小文字数が歯止めになる）。
 *   管理者のパスワードは漏れたときの被害が最も大きいので、特に強くすること。
 * - 会員のパスワード変更・削除・再発行の手段はない。必要なら KV の user: キーを直接操作する。
 */

const COOKIE_NAME = "sid";
/** 現行のセッション形式。上げると発行済みのセッションがすべて無効になる。 */
const SESSION_VERSION = 2;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7日

const enc = new TextEncoder();

export const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const fromB64url = (s) => {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

/** 文字列の比較にかかる時間を入力内容に依存させない */
export function timingSafeEqual(a, b) {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** 設定が揃っているか。欠けていればエラーコードを返す。 */
export function configError(env) {
  if (!env.SESSION_SECRET) return "auth_not_configured";
  return null;
}

/** 管理者の認証情報が使える状態か。未設定なら管理者ログインは存在しない。 */
const adminEnabled = (env) => !!(env.ADMIN_USERNAME && env.ADMIN_PASSWORD);

/**
 * 管理者の ID/パスワードと一致するか。
 * 両方を必ず比較する（&& の短絡で ID の一致が時間差に出ないようにする）。
 */
export function verifyAdmin(env, username, password) {
  if (typeof username !== "string" || typeof password !== "string") return false;
  if (!adminEnabled(env)) return false;
  const u = timingSafeEqual(username, env.ADMIN_USERNAME);
  const p = timingSafeEqual(password, env.ADMIN_PASSWORD);
  return u && p;
}

/**
 * Set-Cookie 用のセッション文字列を作る。
 * 役割は署名付きの payload に入るので、SESSION_SECRET を知らない限り書き換えられない。
 */
export async function createSession(env, username, role = "user") {
  const payload = b64url(
    enc.encode(JSON.stringify({ v: SESSION_VERSION, u: username, r: role, exp: Date.now() + SESSION_TTL_MS })),
  );
  const sig = await hmac(env.SESSION_SECRET, payload);
  return `${payload}.${sig}`;
}

/** セッションの役割。admin 以外はすべて user とみなす。 */
export const roleOf = (session) => (session && session.r === "admin" ? "admin" : "user");

/** Cookie からセッションを読む。妥当なら { v, u, r, exp }、そうでなければ null。 */
export async function readSession(request, env) {
  const raw = (request.headers.get("cookie") || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(COOKIE_NAME + "="));
  if (!raw) return null;

  const [payload, sig] = raw.slice(COOKIE_NAME.length + 1).split(".");
  if (!payload || !sig) return null;

  const expected = await hmac(env.SESSION_SECRET, payload);
  if (!timingSafeEqual(sig, expected)) return null;

  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    if (!data || data.v !== SESSION_VERSION || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export const sessionCookie = (value) =>
  `${COOKIE_NAME}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;

export const clearCookie = () =>
  `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
