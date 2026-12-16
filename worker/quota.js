/**
 * 日次の実行回数の上限。トークンの使われすぎを防ぐのが目的。
 *
 * 必要な設定:
 *   KV Namespace を作り、バインディング名 QUOTA で紐づける
 *   vars.DAILY_LIMIT        全体の1日あたり上限（既定 30）
 *   vars.PER_CLIENT_LIMIT   会員ごとの1日あたり上限（既定 10）
 *     変数名は端末（IP）ごとだった頃のまま。wrangler.jsonc を変えずに済ませるため
 *     名前を残し、意味だけを「会員ごと」に変えた。
 *
 * 2段構えにしている理由:
 * - 全体の上限は財布を守る。これを超えたらその日は誰も実行できない。
 * - 会員ごとの上限は、1人が全体の枠を使い切るのを防ぐ。
 *   会員登録制になったので、利用者の区別は会員（ユーザー名）で行う。
 *   キーの長さと文字種をそろえるため、SHA-256 の先頭8バイトの hex を使う
 *   （会員情報の user:<名前> キーは平文なので、秘匿が目的ではない）。
 * - 接続元ごとの上限も併用する（同じ PER_CLIENT_LIMIT の値）。登録上限（1日3件）は
 *   会員の量産を遅らせるだけで、3件 × 10回 = 30 は既定の DAILY_LIMIT と等しく、
 *   会員ごとの上限だけでは1つの接続元が全体枠を独占できてしまう。そこで1つの接続元が
 *   使えるのは PER_CLIENT_LIMIT 回まで（既定で30回中10回）に戻した。
 *   代償として、同じ回線（同じ会社など）の会員どうしは接続元の枠を分け合う。
 *   IPv6 は /64 にまとめて数える（ipKey）。
 *
 * 管理者:
 *   全体・会員ごとの上限を受けず、それらのカウンタも増やさない。
 *   自分の試行で全体の枠を食い、他の利用者がその日使えなくなるのを避けるため。
 *   vars.ADMIN_DAILY_LIMIT を設定した場合だけ、管理者専用のカウンタで上限をかける。
 *   未設定なら無制限。費用の最終的な歯止めは Claude Console の Spend Limit が担う。
 *
 * 既知の制約:
 * - KV は結果整合で、読み取りと書き込みが不可分ではない。同時に実行されると
 *   数回ぶん超過しうる。厳密な上限が要るなら Durable Object に置き換える。
 *   ここでは「桁が違う使われ方を止める」ことが目的なので、この精度で足りる。
 * - カウントは API 呼び出しの前に加算する。生成が失敗してもトークンは消費される
 *   ため、成功時だけ数えると再試行で上限が意味をなさなくなる。
 */

const DEFAULT_DAILY_LIMIT = 30;
const DEFAULT_PER_CLIENT_LIMIT = 10;
const KEY_TTL_SEC = 60 * 60 * 48; // 2日で自動削除

/** 1日あたりの会員登録の上限（接続元IPごと）。vars にはしない。 */
const REGISTER_PER_CLIENT_LIMIT = 3;

/** JST の YYYY-MM-DD。日付の変わり目を利用者の感覚に合わせる。 */
function todayJst() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" });
}

/** 文字列の SHA-256 の先頭8バイトを hex にする。元の値を KV のキーに残さないため。 */
async function shortHash(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * IPv6 は /64（先頭4ヘクステット）にまとめる。プライバシー拡張の一時アドレスは
 * 下位64bitを使い捨てるため、アドレス全体で数えると登録上限・生成上限をすり抜けられる。
 * "::" の省略と末尾の IPv4 表記を展開してから切る。解釈できなければ元の文字列を返す。
 * IPv4 はアドレス全体のまま。
 */
export function ipKey(ip) {
  if (!ip.includes(":")) return ip;
  const addr = ip.split("%")[0].toLowerCase(); // ゾーン ID は除く
  const halves = addr.split("::");
  if (halves.length > 2) return ip;
  const expand = (s) => {
    const parts = s === "" ? [] : s.split(":");
    const last = parts[parts.length - 1];
    if (last && last.includes(".")) {
      const o = last.split(".").map((n) => parseInt(n, 10));
      if (o.length !== 4 || o.some((n) => !(n >= 0 && n <= 255))) return null;
      parts.splice(-1, 1, ((o[0] << 8) | o[1]).toString(16), ((o[2] << 8) | o[3]).toString(16));
    }
    return parts;
  };
  const head = expand(halves[0]);
  const tail = halves.length === 2 ? expand(halves[1]) : [];
  if (!head || !tail) return ip;
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return ip;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  const first4 = groups.slice(0, 4).map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16).toString(16) : null));
  if (first4.includes(null)) return ip;
  return first4.join(":") + "::/64";
}

/** 接続元IPは保存せず、ハッシュの先頭だけを識別子にする */
const clientId = (request) => shortHash(ipKey(request.headers.get("cf-connecting-ip") || "unknown"));

/** 会員の識別子。username は users.js で正規化済みの値（セッションの u）を渡す。 */
const userId = (username) => shortHash(String(username || ""));

const limitOf = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

async function readCount(kv, key) {
  const v = await kv.get(key);
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 翌日0時(JST)のISO文字列。画面に「いつ戻るか」を出すために返す。 */
function resetAtJst() {
  const now = new Date();
  const jstMs = now.getTime() + 9 * 60 * 60 * 1000;
  const next = new Date(Math.floor(jstMs / 86400000) * 86400000 + 86400000);
  return new Date(next.getTime() - 9 * 60 * 60 * 1000).toISOString();
}

/** 管理者の上限。未設定・不正値なら null（無制限）。 */
const adminLimitOf = (env) => {
  const n = parseInt(env.ADMIN_DAILY_LIMIT, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * 管理者の1回ぶんを処理する。全体・会員ごとのカウンタには触れない。
 * 無制限なら KV も不要。
 */
async function consumeAdmin(env) {
  const limit = adminLimitOf(env);
  if (limit === null) return { ok: true, remaining: { admin: true, remaining: null } };

  const kv = env.QUOTA;
  if (!kv) return { ok: false, code: "quota_not_configured" };

  const key = `gen:${todayJst()}:admin`;
  const used = await readCount(kv, key);
  if (used >= limit) {
    return { ok: false, code: "quota_exceeded", scope: "admin", resetAt: resetAtJst() };
  }
  await kv.put(key, String(used + 1), { expirationTtl: KEY_TTL_SEC });
  return { ok: true, remaining: { admin: true, remaining: limit - used - 1 } };
}

async function peekAdmin(env) {
  const limit = adminLimitOf(env);
  if (limit === null) return { admin: true, remaining: null };
  const kv = env.QUOTA;
  if (!kv) return null;
  const used = await readCount(kv, `gen:${todayJst()}:admin`);
  return { admin: true, remaining: Math.max(0, limit - used) };
}

/**
 * 残り回数を確認し、問題なければ1回ぶん消費する。
 * 成功: { ok: true, remaining: { user, client, total } }（管理者は { admin: true, remaining }）
 * 失敗: { ok: false, code, scope, resetAt }（scope は "total" | "user" | "client" | "admin"）
 * 判定は total → user → client の順。通れば3つとも加算する。
 * username は会員のとき必須（セッションの u）。
 */
export async function consume(request, env, role = "user", username = "") {
  if (role === "admin") return consumeAdmin(env);

  const kv = env.QUOTA;
  // 設定漏れで上限なしに動くより、止まる方が安全（目的が費用の防止のため）
  if (!kv) return { ok: false, code: "quota_not_configured" };

  const dailyLimit = limitOf(env.DAILY_LIMIT, DEFAULT_DAILY_LIMIT);
  const userLimit = limitOf(env.PER_CLIENT_LIMIT, DEFAULT_PER_CLIENT_LIMIT);

  const day = todayJst();
  const uid = await userId(username);
  const totalKey = `gen:${day}:total`;
  const userKey = `gen:${day}:u:${uid}`;
  const clientKey = `gen:${day}:c:${await clientId(request)}`;

  const [total, user, client] = await Promise.all([
    readCount(kv, totalKey),
    readCount(kv, userKey),
    readCount(kv, clientKey),
  ]);

  if (total >= dailyLimit) {
    return { ok: false, code: "quota_exceeded", scope: "total", resetAt: resetAtJst() };
  }
  if (user >= userLimit) {
    return { ok: false, code: "quota_exceeded", scope: "user", resetAt: resetAtJst() };
  }
  if (client >= userLimit) {
    return { ok: false, code: "quota_exceeded", scope: "client", resetAt: resetAtJst() };
  }

  await Promise.all([
    kv.put(totalKey, String(total + 1), { expirationTtl: KEY_TTL_SEC }),
    kv.put(userKey, String(user + 1), { expirationTtl: KEY_TTL_SEC }),
    kv.put(clientKey, String(client + 1), { expirationTtl: KEY_TTL_SEC }),
  ]);

  return {
    ok: true,
    remaining: { user: userLimit - user - 1, client: userLimit - client - 1, total: dailyLimit - total - 1 },
  };
}

/** 消費せずに残りだけ見る。画面の表示用。 */
export async function peek(request, env, role = "user", username = "") {
  if (role === "admin") return peekAdmin(env);

  const kv = env.QUOTA;
  if (!kv) return null;

  const dailyLimit = limitOf(env.DAILY_LIMIT, DEFAULT_DAILY_LIMIT);
  const userLimit = limitOf(env.PER_CLIENT_LIMIT, DEFAULT_PER_CLIENT_LIMIT);

  const day = todayJst();
  const uid = await userId(username);
  const [total, user, client] = await Promise.all([
    readCount(kv, `gen:${day}:total`),
    readCount(kv, `gen:${day}:u:${uid}`),
    readCount(kv, `gen:${day}:c:${await clientId(request)}`),
  ]);

  return {
    user: Math.max(0, userLimit - user),
    client: Math.max(0, userLimit - client),
    total: Math.max(0, dailyLimit - total),
  };
}

/**
 * 会員登録の回数を1回ぶん消費する。登録処理が実際に書き込む直前に呼ぶこと。
 * 誰でも登録できるため、1人が会員を量産して会員ごとの上限をすり抜けるのを遅らせる。
 * 全体枠の独占は、登録上限ではなく生成側の接続元ごとの上限（consume）で防ぐ。上限は接続元IPのハッシュごと（REGISTER_PER_CLIENT_LIMIT）。
 * カウンタは生成と同じく非アトミック（既知の割り切り）。
 * 成功: { ok: true } / 失敗: { ok: false, code: "registration_limited" | "quota_not_configured" }
 */
export async function consumeRegistration(request, env) {
  const kv = env.QUOTA;
  if (!kv) return { ok: false, code: "quota_not_configured" };

  const key = `reg:${todayJst()}:c:${await clientId(request)}`;
  const used = await readCount(kv, key);
  if (used >= REGISTER_PER_CLIENT_LIMIT) return { ok: false, code: "registration_limited" };
  await kv.put(key, String(used + 1), { expirationTtl: KEY_TTL_SEC });
  return { ok: true };
}
