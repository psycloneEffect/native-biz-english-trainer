/**
 * Native Biz-English Trainer — Cloudflare Worker のエントリポイント。
 * ここが持つのはルーティングとレスポンスの整形のみ。
 *
 * - POST /api/register 会員登録し、そのままセッションCookieを発行
 * - POST /api/login    ID/パスワードを検証し、セッションCookieを発行
 * - POST /api/logout   セッションCookieを失効
 * - GET  /api/session  ログイン状態とバージョンを返す
 * - POST /api/generate 教材1件分の JSON と Markdown を返す（要ログイン）
 * - それ以外           public/ の静的ファイルを返す
 *
 * 生成       → claude.js
 * 指示文     → prompt.js
 * 入力の検証 → input.js
 * 認証       → auth.js（管理者・セッション）、users.js（会員）
 * 出力の構造 → ../public/shared/schema.js
 */

import { toMarkdown } from "../public/shared/schema.js";
import { generate } from "./claude.js";
import { normalize } from "./input.js";
import {
  configError,
  verifyAdmin,
  createSession,
  readSession,
  sessionCookie,
  clearCookie,
  roleOf,
} from "./auth.js";
import { consume, peek } from "./quota.js";
import { registerUser, verifyUser } from "./users.js";

/** このWorkerのバージョン。public/app.js の APP_VERSION と対で更新する。 */
const WORKER_VERSION = "0.10.2";

const json = (body, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-app-version": WORKER_VERSION,
      ...extraHeaders,
    },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const misconfigured = configError(env);
    if (misconfigured) return json({ error: misconfigured }, 500);

    switch (url.pathname) {
      case "/api/register":
        return handleRegister(request, env);
      case "/api/login":
        return handleLogin(request, env);
      case "/api/logout":
        return json({ ok: true }, 200, { "set-cookie": clearCookie() });
      case "/api/session": {
        const session = await readSession(request, env);
        const role = session ? roleOf(session) : null;
        return json({
          authenticated: !!session,
          role,
          version: WORKER_VERSION,
          quota: session ? await peek(request, env, role, session.u) : null,
        });
      }
      case "/api/generate":
        return handleGenerate(request, env);
      default:
        return json({ error: "not_found" }, 404);
    }
  },
};

/** POST の JSON ボディを読む。読めなければ null。 */
async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

async function handleRegister(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  // 会員は USERS、登録回数の制限は QUOTA の KV を使う。どちらが欠けても止める
  if (!env.USERS || !env.QUOTA) return json({ error: "auth_not_configured" }, 500);

  // request.json() は Content-Type を見ない。application/json に限らないと、第三者サイトの
  // text/plain フォーム送信で閲覧者の IP を使って登録させられ、IP ごとの登録上限を迂回される。
  const ctype = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (ctype !== "application/json") return json({ error: "invalid_body" }, 400);

  const body = await readJson(request);
  if (!body) return json({ error: "invalid_body" }, 400);

  // username と password 以外のキーは読まない
  let result;
  try {
    result = await registerUser(request, env, body.username, body.password);
  } catch (e) {
    // パスワードを含みうる値はログに出さない
    console.error("register storage failed", e && e.name);
    return json({ error: "storage_unavailable" }, 503);
  }
  if (!result.ok) {
    const status = { invalid_username: 400, invalid_password: 400, username_taken: 409, registration_limited: 429 }[result.code] || 500;
    return json({ error: result.code }, status);
  }

  const session = await createSession(env, result.username, "user");
  return json({ ok: true, role: "user", version: WORKER_VERSION }, 200, { "set-cookie": sessionCookie(session) });
}

async function handleLogin(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const body = await readJson(request);
  if (!body) return json({ error: "invalid_body" }, 400);

  // 管理者は Secret で先に判定する。KV が無くても管理者はログインできる
  if (verifyAdmin(env, body.username, body.password)) {
    const session = await createSession(env, env.ADMIN_USERNAME, "admin");
    return json({ ok: true, role: "admin", version: WORKER_VERSION }, 200, { "set-cookie": sessionCookie(session) });
  }

  // 会員の照合に使うのは USERS だけなので、QUOTA が無くてもログインはできる
  if (!env.USERS) return json({ error: "auth_not_configured" }, 500);
  let username;
  try {
    username = await verifyUser(env, body.username, body.password);
  } catch (e) {
    // KV の障害を invalid_credentials にしない。パスワードを含みうる値はログに出さない
    console.error("login storage failed", e && e.name);
    return json({ error: "storage_unavailable" }, 503);
  }
  if (!username) {
    // ID と パスワードのどちらが違うかは返さない
    return json({ error: "invalid_credentials" }, 401);
  }

  const session = await createSession(env, username, "user");
  return json({ ok: true, role: "user", version: WORKER_VERSION }, 200, { "set-cookie": sessionCookie(session) });
}

async function handleGenerate(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const session = await readSession(request, env);
  if (!session) return json({ error: "unauthorized" }, 401);
  if (!env.ANTHROPIC_API_KEY) return json({ error: "server_misconfigured" }, 500);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }

  const input = normalize(body);
  if (!input) return json({ error: "invalid_input" }, 400);

  // 上限の確認と消費は API を呼ぶ前に行う。
  // 生成に失敗してもトークンは消費されるため、成功時だけ数えると上限が機能しない。
  const quota = await consume(request, env, roleOf(session), session.u);
  if (!quota.ok) {
    const status = quota.code === "quota_not_configured" ? 500 : 429;
    return json({ error: quota.code, scope: quota.scope, resetAt: quota.resetAt }, status);
  }

  try {
    const result = await generate(input, env);
    // Markdown の体裁はサーバー側を正本とする。
    // 画面以外（CLI や他ツール）から叩いても同じ出力が得られる。
    const markdown = toMarkdown(result, input.situation);
    return json({ result, markdown, version: WORKER_VERSION, quota: quota.remaining });
  } catch (e) {
    console.error("generate failed", e);
    const status = e && e.status ? e.status : 502;
    return json({ error: (e && e.code) || "upstream_error", message: (e && e.message) || "unknown" }, status);
  }
}
