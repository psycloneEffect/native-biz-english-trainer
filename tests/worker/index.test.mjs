// worker/index.js を fetch 経由で通しで検証する。
// 外部通信 (Claude API) は globalThis.fetch のスタブで置き換え、実際には一切通信しない。
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import worker from "../../worker/index.js";
import {
  LESSON, makeEnv, textResponse, toolUseResponse, stubUpstream, client, freezeClock, silenceConsole, signedCookie,
} from "../helpers/worker-env.mjs";

const INPUT = { situation: "社内会議で依頼を断る", ng: "I can't do it", native: "" };
const TOTAL_KEY = /^gen:\d{4}-\d{2}-\d{2}:total$/;
// 会員ごとのキー。ユーザー名そのものではなく SHA-256 先頭 8 バイトの hex（16 文字）
const USER_KEY = /^gen:\d{4}-\d{2}-\d{2}:u:[0-9a-f]{16}$/;
// 接続元 IP ごとのキー（IP のハッシュ。IPv6 は /64 単位）
const IP_KEY = /^gen:\d{4}-\d{2}-\d{2}:c:[0-9a-f]{16}$/;
const ADMIN_KEY = /^gen:\d{4}-\d{2}-\d{2}:admin$/;
const USER = { u: "test-user", p: "test-password-not-real" };
const ADMIN = { u: "test-admin", p: "test-admin-password-not-real" };
const adminEnv = (o = {}) => makeEnv({ ADMIN_USERNAME: ADMIN.u, ADMIN_PASSWORD: ADMIN.p, ...o });
/** 実行回数（gen:）の書き込みだけを見る。登録時の user: / reg: の書き込みは含めない。 */
const genPuts = (env) => env.QUOTA.puts.filter((k) => k.startsWith("gen:"));
const keysOf = (kv, re) => [...kv.store.keys()].filter((k) => re.test(k));

/** 共通の準備: コンソール抑止と時計固定 */
beforeEach((t) => { silenceConsole(t); freezeClock(t); });

describe("ログイン", () => {
  test("登録した会員の認証情報で 200 と HttpOnly の Cookie を返す", async () => {
    // Cookie を発行しない / HttpOnly を外すバグで失敗する
    const { call, register } = client(worker, makeEnv());
    await register(USER.u, USER.p);
    const res = await call("/api/login", { method: "POST", body: { username: USER.u, password: USER.p } });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).role, "user");
    const sc = res.headers.get("set-cookie");
    assert.match(sc, /^sid=[^;]+\.[^;]+;/);
    assert.match(sc, /HttpOnly/);
    assert.match(sc, /Secure/);
  });

  test("誤パスワードは 401 invalid_credentials、Cookie なし", async () => {
    const { call, register } = client(worker, makeEnv());
    await register(USER.u, USER.p);
    const res = await call("/api/login", { method: "POST", body: { username: USER.u, password: "wrong-password" } });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: "invalid_credentials" });
    assert.equal(res.headers.get("set-cookie"), null);
  });

  test("ID違いとパスワード違いで応答本文が同一（どちらが違うか漏らさない）", async () => {
    const { call, register } = client(worker, makeEnv());
    await register(USER.u, USER.p);
    const a = await call("/api/login", { method: "POST", body: { username: "nobody", password: USER.p } });
    const b = await call("/api/login", { method: "POST", body: { username: USER.u, password: "wrong-password" } });
    assert.equal(a.status, b.status);
    assert.equal(await a.text(), await b.text());
  });

  test("JSON でないボディ、文字列以外の値は 400 invalid_body / 401", async () => {
    const { call } = client(worker, makeEnv());
    const bad = await call("/api/login", { method: "POST", body: "not json{" });
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: "invalid_body" });
    // JSON だが型が違う場合は例外にならず認証失敗になる
    const typed = await call("/api/login", { method: "POST", body: { username: 1, password: 2 } });
    assert.equal(typed.status, 401);
    // 実装は null ボディを読めないボディとして 400 invalid_body にする（仕様に明記なし）
    const nul = await call("/api/login", { method: "POST", body: "null" });
    assert.equal(nul.status, 400);
  });

  test("GET は 405", async () => {
    const { call } = client(worker, makeEnv());
    assert.equal((await call("/api/login")).status, 405);
  });

  test("管理者でログインすると role は admin", async () => {
    const { login } = client(worker, adminEnv());
    const { res } = await login(ADMIN.u, ADMIN.p);
    assert.equal((await res.json()).role, "admin");
  });

  test("管理者の認証情報が未設定なら管理者ログインは存在しない", async () => {
    const { login } = client(worker, makeEnv());
    const { res } = await login(ADMIN.u, ADMIN.p);
    assert.equal(res.status, 401);
  });

  test("SESSION_SECRET だけが必須設定で、欠けると 500 auth_not_configured", async () => {
    const { call } = client(worker, makeEnv({ SESSION_SECRET: undefined }));
    const res = await call("/api/session");
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, "auth_not_configured");
    // 他の /api/* も同様に止まる
    for (const path of ["/api/login", "/api/register", "/api/generate"]) {
      const r = await call(path, { method: "POST", body: {} });
      assert.equal(r.status, 500, path);
    }
    // 共有アカウントの設定が無くても（makeEnv には無い）設定エラーにならない
    const ok = await client(worker, makeEnv()).call("/api/session");
    assert.equal(ok.status, 200);
  });

  test("廃止した共有アカウント（APP_USERNAME / APP_PASSWORD）ではログインできない", async () => {
    const env = makeEnv({ APP_USERNAME: "legacy-user", APP_PASSWORD: "legacy-password" });
    const { res } = await client(worker, env).login("legacy-user", "legacy-password");
    assert.equal(res.status, 401);
  });

  test("会員ログインは KV が無いと 500 auth_not_configured、管理者は KV が無くても入れる", async () => {
    const env = adminEnv({ QUOTA: undefined });
    const { login } = client(worker, env);
    const member = await login(USER.u, USER.p);
    assert.equal(member.res.status, 500);
    assert.equal((await member.res.json()).error, "auth_not_configured");
    assert.equal((await login(ADMIN.u, ADMIN.p)).res.status, 200);
  });

  test("大文字・前後の空白を含む名前でもログインできる（正規化される）", async () => {
    const { login, register } = client(worker, makeEnv());
    await register("alice_01", USER.p);
    const { res, cookie } = await login("  Alice_01 ", USER.p);
    assert.equal(res.status, 200);
    assert.ok(cookie);
  });
});

describe("会員登録", () => {
  const post = (call, body, headers) => call("/api/register", { method: "POST", body, headers });

  test("200 で role:user と Cookie を返し、登録直後からログイン状態になる", async () => {
    const { call, register } = client(worker, makeEnv());
    const { res, cookie } = await register(USER.u, USER.p);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.role, "user");
    assert.equal(typeof body.version, "string");
    assert.match(res.headers.get("set-cookie"), /HttpOnly/);
    const s = await (await call("/api/session", { cookie })).json();
    assert.equal(s.authenticated, true);
    assert.equal(s.role, "user");
  });

  test("平文のパスワードは KV のキーにも値にも残らず、PBKDF2 の保存値だけが入る", async () => {
    // パスワードをそのまま / 可逆に保存するバグで失敗する
    const env = makeEnv();
    const password = "Plain-Text-Pass-Marker-9";
    await client(worker, env).register("Bob_Test", password);
    const dump = JSON.stringify([...env.QUOTA.store.entries()]);
    assert.ok(!dump.includes(password), "平文のパスワードが KV にある");
    assert.ok(!dump.includes(Buffer.from(password).toString("base64")), "base64 のパスワードが KV にある");
    const rec = JSON.parse(env.QUOTA.store.get("user:bob_test"));
    assert.equal(rec.v, 1);
    assert.equal(rec.iter, 10000);
    assert.match(rec.salt, /^[A-Za-z0-9_-]+$/);
    assert.match(rec.hash, /^[A-Za-z0-9_-]+$/);
    assert.ok(!Number.isNaN(Date.parse(rec.createdAt)));
    assert.deepEqual(Object.keys(rec).sort(), ["createdAt", "hash", "iter", "salt", "v"]);
  });

  test("同じパスワードでも会員ごとに salt が違い、hash も異なる", async () => {
    const env = makeEnv();
    const { register } = client(worker, env);
    await register("user-one", USER.p);
    await register("user-two", USER.p);
    const a = JSON.parse(env.QUOTA.store.get("user:user-one"));
    const b = JSON.parse(env.QUOTA.store.get("user:user-two"));
    assert.notEqual(a.salt, b.salt);
    assert.notEqual(a.hash, b.hash);
  });

  test("ユーザー名は 3〜32 文字の [a-z0-9_-] だけ、違反は 400 invalid_username で KV に書かない", async () => {
    const env = makeEnv();
    const { call } = client(worker, env);
    const bad = ["ab", "a".repeat(33), "has space", "a@b.c", "日本語名前", "", "   ", 123, null, undefined, ["abc"]];
    for (const username of bad) {
      const res = await post(call, { username, password: USER.p });
      assert.equal(res.status, 400, JSON.stringify(username));
      assert.equal((await res.json()).error, "invalid_username");
    }
    assert.equal(env.QUOTA.puts.length, 0);
  });

  test("パスワードは 8〜128 文字、違反は 400 invalid_password で KV に書かない", async () => {
    const env = makeEnv();
    const { call } = client(worker, env);
    for (const password of ["1234567", "x".repeat(129), "", 12345678, null, undefined]) {
      const res = await post(call, { username: "valid-name", password });
      assert.equal(res.status, 400, String(password).slice(0, 10));
      assert.equal((await res.json()).error, "invalid_password");
    }
    assert.equal(env.QUOTA.puts.length, 0);
  });

  test("境界値（名前 3 / 32 文字、パスワード 8 / 128 文字）は受理される", async () => {
    const { register } = client(worker, makeEnv());
    assert.equal((await register("abc", "12345678")).res.status, 200);
    assert.equal((await register("a".repeat(32), "x".repeat(128))).res.status, 200);
  });

  test("JSON でない・オブジェクトでないボディは 400 invalid_body、GET は 405", async () => {
    const { call } = client(worker, makeEnv());
    for (const body of ["not json{", "null", "123"]) {
      const res = await post(call, body);
      assert.equal(res.status, 400, body);
      assert.deepEqual(await res.json(), { error: "invalid_body" });
    }
    assert.equal((await call("/api/register")).status, 405);
  });

  test("既存の名前は 409 username_taken（大文字違いも同じ名前）で、元のパスワードは上書きされない", async () => {
    const env = makeEnv();
    const { call, login, register } = client(worker, env);
    await register("taken-name", USER.p);
    const before = env.QUOTA.store.get("user:taken-name");
    const res = await post(call, { username: "TAKEN-Name", password: "another-password" });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, "username_taken");
    assert.equal(env.QUOTA.store.get("user:taken-name"), before);
    assert.equal((await login("taken-name", USER.p)).res.status, 200);
  });

  test("ADMIN_USERNAME と同じ名前でも登録でき role は user のまま、ログインは Secret の管理者と会員で別になる", async () => {
    // 登録で admin に昇格する / 管理者ログインを会員が潰すバグで失敗する
    const env = adminEnv();
    const { login, register } = client(worker, env);
    const reg = await register(ADMIN.u, USER.p);
    assert.equal(reg.res.status, 200);
    assert.equal((await reg.res.json()).role, "user");
    const asAdmin = await login(ADMIN.u, ADMIN.p);
    assert.equal((await asAdmin.res.json()).role, "admin");
    const asUser = await login(ADMIN.u, USER.p);
    assert.equal(asUser.res.status, 200);
    assert.equal((await asUser.res.json()).role, "user");
  });

  test("128 文字ちょうどのパスワードは、末尾に 1 文字足してもログインできない", async () => {
    // 照合時に 128 文字へ切り詰めるバグで失敗する
    const { login, register } = client(worker, makeEnv());
    const pw = "p".repeat(128);
    await register("long-pass", pw);
    assert.equal((await login("long-pass", pw)).res.status, 200);
    const res = (await login("long-pass", pw + "x")).res;
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: "invalid_credentials" });
  });

  test("KV の get が例外を投げたら login / register は 503 storage_unavailable", async () => {
    const broken = { async get() { throw new Error("kv down"); }, async put() { throw new Error("kv down"); } };
    const { call } = client(worker, makeEnv({ QUOTA: broken }));
    for (const path of ["/api/login", "/api/register"]) {
      const res = await call(path, { method: "POST", body: { username: USER.u, password: USER.p } });
      assert.equal(res.status, 503, path);
      assert.deepEqual(await res.json(), { error: "storage_unavailable" });
    }
  });

  test("register は application/json（charset 付き可）以外の content-type を 400 invalid_body にし、KV に書かない", async () => {
    const env = makeEnv();
    const { call } = client(worker, env);
    const good = JSON.stringify({ username: USER.u, password: USER.p });
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "text/plain;charset=UTF-8"]) {
      const res = await call("/api/register", { method: "POST", body: good, headers: { "content-type": type } });
      assert.equal(res.status, 400, type);
      assert.deepEqual(await res.json(), { error: "invalid_body" });
    }
    const none = await worker.fetch(
      new Request("http://test.invalid/api/register", { method: "POST", body: good }), env);
    // body が文字列の Request は text/plain になる
    assert.equal(none.status, 400);
    assert.equal(env.QUOTA.puts.length, 0);
    const ok = await call("/api/register", {
      method: "POST", body: good, headers: { "content-type": "application/json; charset=utf-8" },
    });
    assert.equal(ok.status, 200);
  });

  test("username と password 以外のキーは無視され、admin に昇格できない", async () => {
    // body の role などを信用するバグで失敗する
    const env = adminEnv();
    const { call } = client(worker, env);
    const res = await post(call, {
      username: "sneaky", password: USER.p,
      role: "admin", r: "admin", u: ADMIN.u, isAdmin: true, v: 1, iter: 1, hash: "x", salt: "y",
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).role, "user");
    const cookie = res.headers.get("set-cookie").split(";")[0];
    const s = await (await call("/api/session", { cookie })).json();
    assert.equal(s.role, "user");
    assert.equal(typeof s.quota.user, "number");
    const rec = JSON.parse(env.QUOTA.store.get("user:sneaky"));
    assert.equal(rec.iter, 10000);
    assert.notEqual(rec.hash, "x");
    assert.deepEqual([...env.QUOTA.store.keys()].filter((k) => k.startsWith("user:")), ["user:sneaky"]);
  });

  test("接続元 IP ごとに 1 日 3 件まで、4 件目は 429 registration_limited", async () => {
    // 会員の量産で会員ごとの上限をすり抜けるのを許すバグで失敗する
    const env = makeEnv();
    const { call, register } = client(worker, env);
    const ip = { "cf-connecting-ip": "198.51.100.7" };
    for (const n of ["limit-a", "limit-b", "limit-c"]) {
      assert.equal((await register(n, USER.p, ip)).res.status, 200, n);
    }
    const res = await post(call, { username: "limit-d", password: USER.p }, ip);
    assert.equal(res.status, 429);
    assert.equal((await res.json()).error, "registration_limited");
    assert.equal(env.QUOTA.store.has("user:limit-d"), false);

    // 別の IP は影響を受けない
    const other = await post(call, { username: "limit-e", password: USER.p }, { "cf-connecting-ip": "198.51.100.8" });
    assert.equal(other.status, 200);

    // カウンタのキーは JST 日付 + IP のハッシュで、IP の平文を含まない
    const regKeys = keysOf(env.QUOTA, /^reg:\d{4}-\d{2}-\d{2}:c:[0-9a-f]{16}$/);
    assert.equal(regKeys.length, 2);
    assert.ok(![...env.QUOTA.store.keys()].some((k) => k.includes("198.51.100")));
    assert.ok(regKeys.some((k) => env.QUOTA.store.get(k) === "3"));
  });

  test("検証や重複で弾いた試行は IP 上限に数えない", async () => {
    const env = makeEnv();
    const { call, register } = client(worker, env);
    const ip = { "cf-connecting-ip": "198.51.100.9" };
    await register("count-a", USER.p, ip);
    for (let i = 0; i < 5; i++) {
      await post(call, { username: "count-a", password: USER.p }, ip); // 重複
      await post(call, { username: "x", password: USER.p }, ip); // 名前が不正
    }
    const keys = keysOf(env.QUOTA, /^reg:/);
    assert.equal(env.QUOTA.store.get(keys[0]), "1");
  });

  test("KV が無いと 500 auth_not_configured", async () => {
    const { call } = client(worker, makeEnv({ QUOTA: undefined }));
    const res = await post(call, { username: USER.u, password: USER.p });
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, "auth_not_configured");
  });
});

describe("旧形式セッション（v なし）の拒否", () => {
  const exp = () => Date.now() + 60 * 60 * 1000;

  test("v:2 の署名付き Cookie は有効（このテストの Cookie 作成が正しいことの確認）", async () => {
    const { call } = client(worker, makeEnv());
    const cookie = signedCookie({ v: 2, u: "someone", r: "user", exp: exp() });
    assert.equal((await (await call("/api/session", { cookie })).json()).authenticated, true);
  });

  test("v なし・v:1 の Cookie は署名が正しくても未ログイン扱いで、/api/generate は 401", async (t) => {
    // 廃止した共有アカウントの Cookie を生かしてしまうバグで失敗する
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv();
    const { call } = client(worker, env);
    const olds = [
      { u: "test-user", r: "user", exp: exp() },
      { v: 1, u: "test-user", r: "user", exp: exp() },
      { u: "x", r: "admin", exp: exp() },
      { v: "2", u: "someone", r: "user", exp: exp() },
    ];
    for (const payload of olds) {
      const cookie = signedCookie(payload);
      const s = await (await call("/api/session", { cookie })).json();
      assert.equal(s.authenticated, false, JSON.stringify(payload));
      assert.equal(s.quota, null);
      const g = await call("/api/generate", { method: "POST", body: INPUT, cookie });
      assert.equal(g.status, 401, JSON.stringify(payload));
      assert.equal((await g.json()).error, "unauthorized");
    }
    assert.equal(calls.length, 0);
    assert.equal(env.QUOTA.puts.length, 0);
  });
});

describe("セッション", () => {
  test("未ログインは authenticated:false / role:null / quota:null", async () => {
    const { call } = client(worker, makeEnv());
    const body = await (await call("/api/session")).json();
    assert.equal(body.authenticated, false);
    assert.equal(body.role, null);
    assert.equal(body.quota, null);
    assert.equal(typeof body.version, "string");
  });

  test("ログイン済みは role と残り回数を返し、peek は消費しない", async () => {
    const env = makeEnv({ DAILY_LIMIT: "5", PER_CLIENT_LIMIT: "2" });
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    const putsAfterRegister = env.QUOTA.puts.length; // 登録自体の書き込みは除く
    for (let i = 0; i < 2; i++) {
      const body = await (await call("/api/session", { cookie })).json();
      assert.equal(body.authenticated, true);
      assert.equal(body.role, "user");
      assert.deepEqual(body.quota, { user: 2, client: 2, total: 5 });
    }
    assert.equal(env.QUOTA.puts.length, putsAfterRegister);
  });

  test("管理者のセッションは role:admin、上限未設定なら remaining:null", async () => {
    const { call, login } = client(worker, adminEnv());
    const { cookie } = await login(ADMIN.u, ADMIN.p);
    const body = await (await call("/api/session", { cookie })).json();
    assert.equal(body.role, "admin");
    assert.deepEqual(body.quota, { admin: true, remaining: null });
  });

  test("署名を改ざんした Cookie は未ログイン扱い", async () => {
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    const [payload, sig] = cookie.slice(4).split(".");
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    const res = await call("/api/session", { cookie: `sid=${payload}.${flipped}` });
    assert.equal((await res.json()).authenticated, false);
  });

  test("payload の role を admin に書き換えても昇格できない", async () => {
    // 署名の検証を外す・role を署名対象から外すバグで失敗する
    const { call, register } = client(worker, adminEnv());
    const { cookie } = await register(USER.u, USER.p);
    const [payload, sig] = cookie.slice(4).split(".");
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    data.r = "admin";
    const forged = Buffer.from(JSON.stringify(data)).toString("base64url");
    const res = await call("/api/session", { cookie: `sid=${forged}.${sig}` });
    assert.equal((await res.json()).authenticated, false);
  });

  test("別の SESSION_SECRET で署名された Cookie は無効", async () => {
    const { register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    const other = client(worker, makeEnv({ SESSION_SECRET: "another-test-secret-abcdefghijklmnop" }));
    assert.equal((await (await other.call("/api/session", { cookie })).json()).authenticated, false);
  });

  test("7日を過ぎたセッションは無効", async (t) => {
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    t.mock.timers.tick(7 * 24 * 60 * 60 * 1000 + 1000);
    assert.equal((await (await call("/api/session", { cookie })).json()).authenticated, false);
  });

  test("ログアウトは sid を Max-Age=0 で失効させる", async () => {
    const { call } = client(worker, makeEnv());
    const res = await call("/api/logout", { method: "POST" });
    assert.equal(res.status, 200);
    const sc = res.headers.get("set-cookie");
    assert.match(sc, /^sid=;/);
    assert.match(sc, /Max-Age=0/);
  });
});

describe("/api/generate の入口", () => {
  test("未ログインは 401 で、上流を呼ばず残り回数も減らさない", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv();
    const { call } = client(worker, env);
    const res = await call("/api/generate", { method: "POST", body: INPUT });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, "unauthorized");
    assert.equal(calls.length, 0);
    assert.equal(env.QUOTA.puts.length, 0);
  });

  test("GET は 405", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    assert.equal((await call("/api/generate", { cookie })).status, 405);
  });

  test("ANTHROPIC_API_KEY が無いと 500 server_misconfigured で、外部通信も消費もしない", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv({ ANTHROPIC_API_KEY: undefined });
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, "server_misconfigured");
    assert.equal(calls.length, 0);
    assert.equal(genPuts(env).length, 0);
  });

  test("入力不足・不正ボディは 400 で、上流を呼ばず消費もしない", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv();
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    for (const body of [{ situation: "s" }, { ng: "n" }, { situation: " ", ng: " " }, {}]) {
      const res = await call("/api/generate", { method: "POST", body, cookie });
      assert.equal(res.status, 400);
      assert.equal((await res.json()).error, "invalid_input");
    }
    const broken = await call("/api/generate", { method: "POST", body: "{oops", cookie });
    assert.equal(broken.status, 400);
    assert.equal((await broken.json()).error, "invalid_body");
    assert.equal(calls.length, 0);
    assert.equal(genPuts(env).length, 0);
  });

  test("成功時は result と markdown と残り回数を返す", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv({ DAILY_LIMIT: "5", PER_CLIENT_LIMIT: "3" });
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.file_title, LESSON.file_title);
    assert.equal(typeof body.markdown, "string");
    assert.ok(body.markdown.includes("standard en"));
    assert.deepEqual(body.quota, { user: 2, client: 2, total: 4 });
  });

  test("JSON をコードフェンスで包んだ応答でも取り出せる", async (t) => {
    stubUpstream(t, () => textResponse("```json\n" + JSON.stringify(LESSON) + "\n```"));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 200);
  });
});

describe("/api/generate の教材の受け取り（#24）", () => {
  // 本文に JSON を書かせると、why_ng などに入った " のエスケープ漏れで invalid_json になっていた
  const QUOTED = { ...LESSON, why_ng: 'ここで "Congrats" とだけ言うと、そっけなく聞こえます。' };

  test("リクエストに strict な submit_lesson ツールを含め、強制指定はしない", async (t) => {
    // ツールを外す・strict を外す・Sonnet 5.5 で 400 になる強制指定を入れるバグで失敗する
    const calls = stubUpstream(t, () => toolUseResponse(LESSON));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    await call("/api/generate", { method: "POST", body: INPUT, cookie });
    const tool = calls[0].body.tools.find((x) => x.name === "submit_lesson");
    assert.ok(tool, "submit_lesson が無い");
    assert.equal(tool.strict, true);
    assert.equal(tool.input_schema.additionalProperties, false);
    assert.ok(tool.input_schema.required.includes("why_ng"));
    assert.equal(calls[0].body.tool_choice, undefined);
  });

  test("ツール入力で受け取れば、引用符を含む文章でも 200", async (t) => {
    stubUpstream(t, () => toolUseResponse(QUOTED, { preamble: "辞書を確認しました。" }));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.why_ng, QUOTED.why_ng);
    assert.ok(body.markdown.includes('"Congrats"'));
  });

  test("ツール入力に必須項目が欠けていれば 502 invalid_json", async (t) => {
    const { why_ng, ...partial } = LESSON;
    stubUpstream(t, () => toolUseResponse(partial));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.error, "invalid_json");
    assert.match(body.message, /why_ng/);
  });

  test("ツールを呼ばず本文で返したときは、従来どおり本文の JSON を使う", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    assert.equal((await call("/api/generate", { method: "POST", body: INPUT, cookie })).status, 200);
  });

  test("max_tokens で途中切れしたら、ツール入力でも本文でも 502 truncated", async (t) => {
    // 途中切れを項目不足（invalid_json）として返すバグで失敗する
    const { why_ng, ...partial } = LESSON;
    const responses = [
      toolUseResponse(partial, { stop_reason: "max_tokens" }),
      textResponse('{"file_title": "途中', "max_tokens"),
    ];
    stubUpstream(t, (_u, _i, n) => responses[n - 1]);
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    for (let i = 0; i < responses.length; i++) {
      const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
      assert.equal(res.status, 502);
      const body = await res.json();
      assert.equal(body.error, "truncated");
      assert.match(body.message, /max_tokens/);
    }
  });

  test("ツールが呼ばれず本文も JSON でなければ、その旨をメッセージに含める", async (t) => {
    stubUpstream(t, () => textResponse("辞書を確認しました。"));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.error, "invalid_json");
    assert.match(body.message, /submit_lesson not called/);
  });
});

describe("コスト保護（残り回数）", () => {
  test("上流呼び出しの時点で既に消費済み、上流が失敗しても減ったまま", async (t) => {
    // 消費を成功後に回すバグで失敗する（CLAUDE.md: Consume quota before calling Claude）
    const env = makeEnv();
    let totalSeenByUpstream = null;
    stubUpstream(t, () => {
      totalSeenByUpstream = keysOf(env.QUOTA, TOTAL_KEY).map((k) => env.QUOTA.store.get(k));
      return new Response("boom", { status: 500 });
    });
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 502);
    assert.deepEqual(totalSeenByUpstream, ["1"]);
    assert.deepEqual(keysOf(env.QUOTA, TOTAL_KEY).map((k) => env.QUOTA.store.get(k)), ["1"]);
    assert.deepEqual(keysOf(env.QUOTA, USER_KEY).map((k) => env.QUOTA.store.get(k)), ["1"]);
    assert.deepEqual(keysOf(env.QUOTA, IP_KEY).map((k) => env.QUOTA.store.get(k)), ["1"]);
  });

  test("不正な JSON を返された失敗でも消費される", async (t) => {
    const env = makeEnv();
    stubUpstream(t, () => textResponse("JSONではない"));
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(env.QUOTA.store.get(keysOf(env.QUOTA, TOTAL_KEY)[0]), "1");
  });

  test("非管理者は KV が無いと 500 quota_not_configured で、上流を呼ばない", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    // 会員の登録には KV が要るので、KV のある env で発行した Cookie を使う（Cookie は無状態）
    const { cookie } = await client(worker, makeEnv()).register(USER.u, USER.p);
    const { call } = client(worker, makeEnv({ QUOTA: undefined }));
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, "quota_not_configured");
    assert.equal(calls.length, 0);
  });

  test("会員ごとの上限で 429 quota_exceeded scope:user、上流を呼ばない", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv({ DAILY_LIMIT: "30", PER_CLIENT_LIMIT: "2" });
    const { call, register } = client(worker, env);
    const ip = { "cf-connecting-ip": "192.0.2.1" };
    const { cookie } = await register(USER.u, USER.p, ip);
    for (let i = 0; i < 2; i++) {
      assert.equal((await call("/api/generate", { method: "POST", body: INPUT, cookie, headers: ip })).status, 200);
    }
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie, headers: ip });
    assert.equal(res.status, 429);
    const body = await res.json();
    assert.equal(body.error, "quota_exceeded");
    assert.equal(body.scope, "user");
    assert.ok(!Number.isNaN(Date.parse(body.resetAt)));
    assert.equal(calls.length, 2);

    // 同じ IP の別会員は、会員の枠は別でも IP の枠を共有しているので scope:client で止まる
    const other = await register("other-member", USER.p, ip);
    const blocked = await call("/api/generate", { method: "POST", body: INPUT, cookie: other.cookie, headers: ip });
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).scope, "client");
    assert.equal(calls.length, 2);
    // 会員は IP が変わっても同じ user 枠を使い続ける（IP を変えて回避できない）
    const ip2 = { "cf-connecting-ip": "192.0.2.2" };
    const moved = await call("/api/generate", { method: "POST", body: INPUT, cookie, headers: ip2 });
    assert.equal(moved.status, 429);
    assert.equal((await moved.json()).scope, "user");
    // 別の IP からなら別会員は通る（user・client とも別の枠）
    const ok = await call("/api/generate", { method: "POST", body: INPUT, cookie: other.cookie, headers: ip2 });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).quota, { user: 1, client: 1, total: 27 });
    assert.equal(keysOf(env.QUOTA, USER_KEY).length, 2);
    assert.equal(keysOf(env.QUOTA, IP_KEY).length, 2);
  });

  test("同じ /64 の IPv6 は生成上限を共有し、別の /64 と IPv4 は別枠", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv({ DAILY_LIMIT: "30", PER_CLIENT_LIMIT: "1" });
    const { call, register } = client(worker, env);
    const gen = (cookie, ip) =>
      call("/api/generate", { method: "POST", body: INPUT, cookie, headers: { "cf-connecting-ip": ip } });
    const m = {};
    // 登録の IP 上限（1日3件）に当たらないよう、2 つに分けて登録する
    for (const n of ["v6-a", "v6-b", "v6-c"]) m[n] = (await register(n, USER.p)).cookie;
    m["v6-d"] = (await register("v6-d", USER.p, { "cf-connecting-ip": "203.0.113.99" })).cookie;

    assert.equal((await gen(m["v6-a"], "2001:db8:1:2:aaaa::1")).status, 200);
    // 同じ /64（省略表記・下位ビット違い）の別会員は client 枠が尽きている
    const same = await gen(m["v6-b"], "2001:db8:1:2::ffff");
    assert.equal(same.status, 429);
    assert.equal((await same.json()).scope, "client");
    // 別の /64 は別枠
    assert.equal((await gen(m["v6-c"], "2001:db8:1:3::1")).status, 200);
    // IPv4 はアドレス単位
    assert.equal((await gen(m["v6-d"], "192.0.2.10")).status, 200);
    assert.equal(keysOf(env.QUOTA, IP_KEY).length, 3);
  });

  test("同じ /64 の IPv6 は会員登録の上限も共有する", async () => {
    const env = makeEnv();
    const { register } = client(worker, env);
    const h = (ip) => ({ "cf-connecting-ip": ip });
    assert.equal((await register("six-a", USER.p, h("2001:db8:5:6::1"))).res.status, 200);
    assert.equal((await register("six-b", USER.p, h("2001:db8:5:6:0:0:0:2"))).res.status, 200);
    assert.equal((await register("six-c", USER.p, h("2001:db8:5:6:ffff:ffff:ffff:ffff"))).res.status, 200);
    const res = (await register("six-d", USER.p, h("2001:db8:5:6::9"))).res;
    assert.equal(res.status, 429);
    assert.equal((await res.json()).error, "registration_limited");
    assert.equal((await register("six-e", USER.p, h("2001:db8:5:7::1"))).res.status, 200);
  });

  test("total・user・client がすべて尽きているときは scope:total が優先される", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv({ DAILY_LIMIT: "1", PER_CLIENT_LIMIT: "1" });
    const { call, register } = client(worker, env);
    const ip = { "cf-connecting-ip": "192.0.2.50" };
    const { cookie } = await register(USER.u, USER.p, ip);
    await call("/api/generate", { method: "POST", body: INPUT, cookie, headers: ip });
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie, headers: ip });
    assert.equal(res.status, 429);
    assert.equal((await res.json()).scope, "total");
  });

  test("会員ごとの KV キーにユーザー名の平文を含めない（SHA-256 先頭 8 バイトの hex）", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv();
    const { call, register } = client(worker, env);
    const { cookie } = await register("plain-name-check", USER.p);
    await call("/api/generate", { method: "POST", body: INPUT, cookie });
    const expected = createHash("sha256").update("plain-name-check").digest("hex").slice(0, 16);
    const genKeys = [...env.QUOTA.store.keys()].filter((k) => k.startsWith("gen:"));
    assert.ok(genKeys.some((k) => k.endsWith(":u:" + expected)), genKeys.join(","));
    assert.ok(!genKeys.some((k) => k.includes("plain-name-check")));
  });

  test("全体の上限は会員をまたいで共通で、429 quota_exceeded scope:total、上流を呼ばない", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv({ DAILY_LIMIT: "2", PER_CLIENT_LIMIT: "10" });
    const { call, register } = client(worker, env);
    const a = await register("member-a", USER.p);
    const b = await register("member-b", USER.p);
    for (const cookie of [a.cookie, b.cookie]) {
      const r = await call("/api/generate", { method: "POST", body: INPUT, cookie });
      assert.equal(r.status, 200);
    }
    // どちらの会員も自分の枠は残っているが、全体の枠が尽きている
    for (const cookie of [a.cookie, b.cookie]) {
      const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
      assert.equal(res.status, 429);
      const body = await res.json();
      assert.equal(body.error, "quota_exceeded");
      assert.equal(body.scope, "total");
    }
    assert.equal(calls.length, 2);
  });

  test("上限到達後は残り回数が増えない（上限超過リクエストは消費しない）", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv({ DAILY_LIMIT: "1" });
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    await call("/api/generate", { method: "POST", body: INPUT, cookie });
    await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(env.QUOTA.store.get(keysOf(env.QUOTA, TOTAL_KEY)[0]), "1");
  });
});

describe("管理者の実行", () => {
  test("共有カウンタ（total / 端末）を増やさず、KV が無くても動く", async (t) => {
    // 管理者が全体の枠を食うバグで失敗する
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = adminEnv({ DAILY_LIMIT: "1", PER_CLIENT_LIMIT: "1" });
    const { call, login } = client(worker, env);
    const { cookie } = await login(ADMIN.u, ADMIN.p);
    for (let i = 0; i < 3; i++) {
      const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
      assert.equal(res.status, 200);
      assert.deepEqual((await res.json()).quota, { admin: true, remaining: null });
    }
    assert.equal(calls.length, 3);
    assert.equal(env.QUOTA.puts.length, 0);
    assert.equal(genPuts(env).length, 0);
    assert.equal(keysOf(env.QUOTA, TOTAL_KEY).length + keysOf(env.QUOTA, USER_KEY).length + keysOf(env.QUOTA, IP_KEY).length, 0);
  });

  test("ADMIN_DAILY_LIMIT 未設定なら KV 無しでも実行できる", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const { call, login } = client(worker, adminEnv({ QUOTA: undefined }));
    const { cookie } = await login(ADMIN.u, ADMIN.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 200);
  });

  test("ADMIN_DAILY_LIMIT があれば管理者専用カウンタで止まり、共有カウンタは不変", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = adminEnv({ ADMIN_DAILY_LIMIT: "2" });
    const { call, login } = client(worker, env);
    const { cookie } = await login(ADMIN.u, ADMIN.p);
    const r1 = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.deepEqual((await r1.json()).quota, { admin: true, remaining: 1 });
    assert.equal((await call("/api/generate", { method: "POST", body: INPUT, cookie })).status, 200);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 429);
    const body = await res.json();
    assert.equal(body.error, "quota_exceeded");
    assert.equal(body.scope, "admin");
    assert.equal(calls.length, 2);
    assert.equal(keysOf(env.QUOTA, ADMIN_KEY).length, 1);
    assert.equal(keysOf(env.QUOTA, TOTAL_KEY).length + keysOf(env.QUOTA, USER_KEY).length + keysOf(env.QUOTA, IP_KEY).length, 0);
  });

  test("ADMIN_DAILY_LIMIT があるのに KV が無いと 500 quota_not_configured", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const { call, login } = client(worker, adminEnv({ ADMIN_DAILY_LIMIT: "2", QUOTA: undefined }));
    const { cookie } = await login(ADMIN.u, ADMIN.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(res.status, 500);
    assert.equal(calls.length, 0);
  });

  test("管理者が実行しても一般ユーザーの残り回数は減らない", async (t) => {
    stubUpstream(t, () => textResponse(LESSON));
    const env = adminEnv({ DAILY_LIMIT: "5", PER_CLIENT_LIMIT: "3" });
    const { call, login, register } = client(worker, env);
    const admin = await login(ADMIN.u, ADMIN.p);
    await call("/api/generate", { method: "POST", body: INPUT, cookie: admin.cookie });
    const user = await register(USER.u, USER.p);
    const s = await (await call("/api/session", { cookie: user.cookie })).json();
    assert.deepEqual(s.quota, { user: 3, client: 3, total: 5 });
  });
});

describe("汎用プロキシの防止", () => {
  test("クライアントが model / prompt / system / max_tokens 等を送っても上流に反映されない", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const env = makeEnv();
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    await call("/api/generate", {
      method: "POST",
      cookie,
      body: {
        ...INPUT,
        model: "EVIL-MODEL",
        prompt: "EVIL-PROMPT",
        system: "EVIL-SYSTEM",
        max_tokens: 999999,
        messages: [{ role: "user", content: "EVIL-MESSAGES" }],
        tools: [{ type: "evil_tool", name: "EVIL-TOOL" }],
        stream: true,
        api_key: "EVIL-KEY",
      },
    });
    assert.equal(calls.length, 1);
    const { body, init } = calls[0];
    assert.equal(body.model, env.MODEL);
    assert.notEqual(body.max_tokens, 999999);
    assert.equal(body.stream, undefined);
    // ツールはサーバー側で固定した2つ（辞書検索と教材の提出）だけ
    assert.deepEqual(body.tools.map((x) => x.name), ["web_search", "submit_lesson"]);
    assert.equal(init.headers["x-api-key"], env.ANTHROPIC_API_KEY);
    assert.ok(!JSON.stringify(body).includes("EVIL"), "クライアント指定の値が上流リクエストに混入している");
  });

  test("入力文はユーザーメッセージ 1 件にのみ入る", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    await call("/api/generate", { method: "POST", cookie, body: { ...INPUT, situation: "UNIQUE-SITUATION-MARK" } });
    const { messages } = calls[0].body;
    assert.equal(messages.length, 1);
    assert.equal(messages[0].role, "user");
    assert.ok(messages[0].content.includes("UNIQUE-SITUATION-MARK"));
  });
});

describe("上流エラーの扱い", () => {
  const run = async (t, handler, env = makeEnv()) => {
    const calls = stubUpstream(t, handler);
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    return { res, body: await res.json(), calls };
  };

  test("上流 429 は 429 rate_limited", async (t) => {
    const { res, body } = await run(t, () => new Response("slow down", { status: 429 }));
    assert.equal(res.status, 429);
    assert.equal(body.error, "rate_limited");
  });

  test("上流の 429 以外のエラー（400/500/529）は 502 upstream_error", async (t) => {
    for (const status of [400, 500, 529]) {
      const { res, body } = await run(t, () => new Response("err", { status }));
      assert.equal(res.status, 502, `upstream ${status}`);
      assert.equal(body.error, "upstream_error");
    }
  });

  test("エラー本文は長くても 500 文字に切り詰める", async (t) => {
    const { body } = await run(t, () => new Response("x".repeat(5000), { status: 500 }));
    assert.ok(body.message.length <= 500);
  });

  test("JSON でないテキストは 502 invalid_json", async (t) => {
    const { res, body } = await run(t, () => textResponse("すみません、作れませんでした"));
    assert.equal(res.status, 502);
    assert.equal(body.error, "invalid_json");
  });

  test("壊れた JSON は 502 invalid_json", async (t) => {
    const { res, body } = await run(t, () => textResponse('{"file_title": "a", '));
    assert.equal(res.status, 502);
    assert.equal(body.error, "invalid_json");
  });

  test("必須項目が欠けた JSON は 502 invalid_json", async (t) => {
    const { lead, ...partial } = LESSON;
    const { res, body } = await run(t, () => textResponse(partial));
    assert.equal(res.status, 502);
    assert.equal(body.error, "invalid_json");
    assert.match(body.message, /lead/);
  });

  test("文字列内の生の改行を含む JSON は修復されて成功する", async (t) => {
    const raw = JSON.stringify(LESSON).replace("導入", "導\n入");
    const { res, body } = await run(t, () => textResponse(raw));
    assert.equal(res.status, 200);
    assert.equal(body.result.lead, "導\n入");
  });

  test("sources が無い応答は空配列で補われる", async (t) => {
    const { sources, ...noSources } = LESSON;
    const { res, body } = await run(t, () => textResponse(noSources));
    assert.equal(res.status, 200);
    assert.deepEqual(body.result.sources, []);
  });

  test("テキストブロックが無い応答は 502", async (t) => {
    const { res } = await run(t, () => ({ stop_reason: "end_turn", content: [] }));
    assert.equal(res.status, 502);
  });
});

describe("pause_turn の継続", () => {
  const setup = async (t, handler) => {
    const calls = stubUpstream(t, handler);
    const { call, register } = client(worker, makeEnv());
    const { cookie } = await register(USER.u, USER.p);
    const res = await call("/api/generate", { method: "POST", body: INPUT, cookie });
    return { res, calls };
  };

  test("pause_turn が続いても上流呼び出しは初回 + 3 回で止まる", async (t) => {
    // 継続上限が無い / 上限を超えるバグで失敗する（費用の暴走）
    const { res, calls } = await setup(t, () => ({
      stop_reason: "pause_turn",
      content: [{ type: "server_tool_use", id: "x", name: "web_search", input: {} }],
    }));
    assert.equal(calls.length, 4);
    assert.equal(res.status, 502);
  });

  test("pause_turn の後に完了すれば成功し、会話が引き継がれる", async (t) => {
    const paused = [{ type: "server_tool_use", id: "x", name: "web_search", input: {} }];
    const { res, calls } = await setup(t, (_u, _i, n) =>
      n === 1 ? { stop_reason: "pause_turn", content: paused } : textResponse(LESSON));
    assert.equal(res.status, 200);
    assert.equal(calls.length, 2);
    const msgs = calls[1].body.messages;
    assert.equal(msgs.length, 2);
    assert.equal(msgs[1].role, "assistant");
    assert.deepEqual(msgs[1].content, paused);
  });

  test("pause_turn の後に submit_lesson で完了すれば成功し、tool_result は送らない", async (t) => {
    // tool_use を受けて会話を続けるバグ（費用の増加）で失敗する
    const paused = [{ type: "server_tool_use", id: "x", name: "web_search", input: {} }];
    const { res, calls } = await setup(t, (_u, _i, n) =>
      n === 1 ? { stop_reason: "pause_turn", content: paused } : toolUseResponse(LESSON));
    assert.equal(res.status, 200);
    assert.equal(calls.length, 2);
  });

  test("継続しても残り回数の消費は 1 回ぶんだけ", async (t) => {
    const paused = [{ type: "server_tool_use", id: "x", name: "web_search", input: {} }];
    const env = makeEnv();
    stubUpstream(t, (_u, _i, n) => (n < 3 ? { stop_reason: "pause_turn", content: paused } : textResponse(LESSON)));
    const { call, register } = client(worker, env);
    const { cookie } = await register(USER.u, USER.p);
    await call("/api/generate", { method: "POST", body: INPUT, cookie });
    assert.equal(env.QUOTA.store.get(keysOf(env.QUOTA, TOTAL_KEY)[0]), "1");
  });
});

describe("ルーティング", () => {
  test("/api/ 以外は env.ASSETS.fetch に渡し、認証も上流も不要", async (t) => {
    const calls = stubUpstream(t, () => textResponse(LESSON));
    const seen = [];
    const env = makeEnv({
      SESSION_SECRET: undefined, // 認証設定が無くても静的ファイルは返る
      ASSETS: { fetch: async (req) => { seen.push(new URL(req.url).pathname); return new Response("asset-body"); } },
    });
    const { call } = client(worker, env);
    const res = await call("/index.html");
    assert.equal(await res.text(), "asset-body");
    await call("/");
    await call("/apixyz"); // "/api/" で始まらないので静的扱い
    assert.deepEqual(seen, ["/index.html", "/", "/apixyz"]);
    assert.equal(calls.length, 0);
  });

  test("未知の /api/* は 404 not_found", async () => {
    const { call } = client(worker, makeEnv());
    const res = await call("/api/unknown");
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: "not_found" });
  });

  test("API の応答に x-app-version ヘッダが付く", async () => {
    const { call } = client(worker, makeEnv());
    assert.match((await call("/api/session")).headers.get("x-app-version"), /^\d+\.\d+\.\d+$/);
  });
});
