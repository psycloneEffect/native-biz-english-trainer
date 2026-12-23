/* Native Biz-English Trainer — フロントエンド（ビルド不要）
 React は UMD、JSX の代わりに htm を使う。
 出力の構造と Markdown の体裁は shared/schema.js が正本。 */
import { toMarkdown, safeTitle, pad3 } from "/shared/schema.js";
import { loadNo, saveNo, loadClearOnClose, saveClearOnClose, inputsAfterClose, EXAMPLE_INPUTS, inputsForAsk } from "/prefs.js";
// toMarkdown は Worker が markdown を返さなかった場合の保険として残す

const { useState, useRef, useMemo, useEffect } = React;
const html = htm.bind(React.createElement);

/** 画面側のバージョン。worker/index.js の WORKER_VERSION と対で更新する。 */
const APP_VERSION = "0.13.1";

// ---------- エラー文言 ----------
const ERR = {
  unauthorized: "ログインの有効期限が切れました。もう一度ログインしてください。",
  invalid_credentials: "IDまたはパスワードが違います。",
  auth_not_configured: "サーバー側にログイン情報が設定されていません。",
  invalid_username: "ユーザー名は半角英小文字・数字・_ と - の3〜32文字で入力してください。",
  invalid_password: "パスワードは8〜128文字で入力してください。",
  username_taken: "そのユーザー名は使えません。別の名前を試してください。",
  storage_unavailable: "一時的にログインや登録ができません。しばらくしてから再度お試しください。",
  registration_limited: "本日の会員登録の上限に達しました。明日もう一度お試しください。",
  quota_not_configured: "サーバー側に実行回数の設定（KV）がありません。",
  invalid_input: "シチュエーションと、教科書通りの表現を入力してください。",
  rate_limited: "APIの利用上限に達しました。時間を置いて再実行してください。",
  invalid_json: "生成結果の形式が不正でした。もう一度Askしてください。",
  empty_completion: "回答が空でした。入力を見直してください。",
  server_misconfigured: "サーバー側にAPIキーが設定されていません。",
  upstream_error: "Claude APIの呼び出しに失敗しました。",
};

// ---------- 部品 ----------
/** 残り回数の表示。管理者は役割を明示し、上限が無ければ「無制限」と出す。 */
function QuotaBadge({ quota }) {
  if (quota.admin) {
    const unlimited = quota.remaining === null || quota.remaining === undefined;
    return html`<span class=${"quota admin" + (!unlimited && quota.remaining <= 2 ? " low" : "")}>
      管理者${unlimited ? "（無制限）" : "・本日の残り " + quota.remaining + " 回"}</span>`;
  }
  // 会員ごとと接続元ごとのうち、先に尽きる方を見せる
  const nums = [quota.user, quota.client].filter((n) => typeof n === "number");
  if (nums.length === 0) return null;
  const left = Math.min(...nums);
  return html`<span class=${"quota" + (left <= 2 ? " low" : "")}>本日の残り ${left} 回</span>`;
}

/** ヒーロー。教科書通りの表現がネイティブらしい言い方に変わる様子を示す */
function Hero() {
  return html`<svg class="art" viewBox="0 0 96 96" width="96" height="96" role="img"
    aria-label="教科書通りの表現がネイティブらしい言い方に変わる様子">
    <path d="M6 14h52a6 6 0 0 1 6 6v22a6 6 0 0 1-6 6H26l-12 10V48H6a6 6 0 0 1-6-6V20a6 6 0 0 1 6-6z"
      transform="translate(4 2)" fill="var(--ng-soft)" stroke="var(--ng)" stroke-width="2.5" stroke-linejoin="round" />
    <line x1="16" y1="26" x2="52" y2="38" stroke="var(--ng)" stroke-width="3" stroke-linecap="round" />
    <path d="M38 44h46a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6H62L50 92V80H38a6 6 0 0 1-6-6V50a6 6 0 0 1 6-6z"
      fill="var(--leaf-soft)" stroke="var(--leaf)" stroke-width="2.5" stroke-linejoin="round" />
    <path d="M48 62l8 8 16-16" fill="none" stroke="var(--leaf)" stroke-width="4"
      stroke-linecap="round" stroke-linejoin="round" />
  </svg>`;
}

/** 入力欄の右端に出るクリアボタン */
function ClearButton(props) {
  if (!props.show) return null;
  return html`<button type="button" class="clear-btn" aria-label=${props.label + "を消す"}
    onClick=${(e) => { e.preventDefault(); props.onClear(); }}>✕</button>`;
}

/** オン/オフのトグルスイッチ。見た目はスイッチ、中身は role="switch" のチェックボックス */
function Toggle(props) {
  return html`<label class="toggle" title=${props.title || ""}>
    <input type="checkbox" role="switch" checked=${props.checked} disabled=${props.disabled}
      onChange=${(e) => props.onChange(e.target.checked)} />
    <span class="track" aria-hidden="true"><span class="knob"></span></span>
    <span class="toggle-label">${props.label}</span>
  </label>`;
}

/**
 * ライト／ダークモードの切替スイッチ。全画面の右上に出す。
 * 配色の正本は theme.js が持つ。OS や別のタブでの切り替えでも表示を合わせるため、変更を購読する。
 */
function ThemeSwitch() {
  const api = window.trainerTheme;
  const [theme, setTheme] = useState(() => (api ? api.get() : "light"));
  useEffect(() => {
    if (!api) return undefined;
    setTheme(api.get()); // 最初の描画から購読までの間に変わった分を拾う
    return api.subscribe(setTheme);
  }, []);
  // theme.js を読み込めなかったときは、スイッチだけを隠して画面は使えるようにする
  if (!api) return null;
  return html`<${Toggle} checked=${theme === "dark"} onChange=${(on) => api.set(on ? "dark" : "light")}
    label="ダークモード" title="配色を切り替えます（設定はこのブラウザに保存）" />`;
}

/** ログイン・会員登録画面。mode で切り替える（登録しても同じ画面内で完結させる） */
function Login(props) {
  const mode = props.mode; // "login" | "register"。URL のハッシュが正本
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // 送信中の状態は App が持つ。「戻る」でトップに移ってこの画面が作り直されても
  // 送信中のままにして、応答前に別のアカウントで送り直せないようにするため
  // （後から届いた先の応答がセッション Cookie を上書きしうる）
  const busy = props.busy;
  const setBusy = props.setBusy;
  const [err, setErr] = useState("");
  // 応答が届いた時点の画面。送信後に切り替わっていたら、古いエラーは出さない
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const h1Ref = useFocusOnNavigate(mode);

  const registering = mode === "register";
  // 確認欄の一致は画面側だけで見る。サーバーには username と password だけを送る。
  const canSubmit = !busy && username.trim() && password && (!registering || confirm);

  // 画面内のリンクでもブラウザの「戻る」「進む」でも、モードが変わったら入力とエラーを消す
  useEffect(() => {
    setPassword("");
    setConfirm("");
    setErr("");
  }, [mode]);

  async function submit(e) {
    e.preventDefault();
    if (!canSubmit) return;
    if (registering && password !== confirm) {
      setErr("パスワードと確認用パスワードが一致しません。");
      return;
    }
    setBusy(true);
    setErr("");
    const sentMode = mode;
    try {
      const res = await fetch(registering ? "/api/register" : "/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(ERR[body.error] || (registering ? "会員登録に失敗しました。" : "ログインに失敗しました。"));
      setPassword("");
      setConfirm("");
      // 画面の切り替えはセッションを取り直してから行う（役割と残り回数を正しく出すため）
      const ok = await props.onSuccess();
      if (!ok) throw new Error((registering ? "登録" : "ログイン") + "は成功しましたが、セッションを確認できませんでした。ブラウザがCookieを拒否していないか確認してください。");
    } catch (e2) {
      if (modeRef.current === sentMode) setErr(e2.message);
      setBusy(false);
    }
  }

  return html`
  <div class="wrap login-wrap">
    <div class="topbar"><${ThemeSwitch} /></div>
    <header>
      <h1 ref=${h1Ref} tabIndex="-1">${registering ? "会員登録" : "ログイン"}</h1>
    </header>

    <form class="sheet" onSubmit=${submit}>
      <label class="field">
        <span>${registering ? "ユーザー名" : "ID"}</span>
        <input value=${username} onInput=${(e) => setUsername(e.target.value)}
          autocomplete="username" autocapitalize="off" spellcheck="false" />
      </label>
      ${registering && html`<p class="hint">ユーザー名: 半角英小文字・数字・_ と - が使えます（3〜32文字）</p>`}
      <label class="field">
        <span>パスワード</span>
        <input type="password" value=${password} onInput=${(e) => setPassword(e.target.value)}
          autocomplete=${registering ? "new-password" : "current-password"} />
      </label>
      ${registering && html`
      <p class="hint">パスワード: 8文字以上（128文字まで）</p>
      <label class="field">
        <span>パスワード（確認）</span>
        <input type="password" value=${confirm} onInput=${(e) => setConfirm(e.target.value)}
          autocomplete="new-password" />
      </label>`}
      <div class="row">
        <button type="button" class="link" onClick=${() => props.onNavigate(registering ? "login" : "register")} disabled=${busy}>
          ${registering ? "ログインはこちら" : "会員登録はこちら"}
        </button>
        <div class="spacer"></div>
        <button type="submit" disabled=${!canSubmit}>
          ${busy ? "確認中…" : registering ? "会員登録" : "ログイン"}
        </button>
      </div>
      <div class=${"status" + (err ? " err" : "")} role="status" aria-live="polite">${err}</div>
    </form>
    <footer class="ver">
      <button type="button" class="link" onClick=${() => props.onNavigate("top")} disabled=${busy}>トップに戻る</button>
      <span>v${APP_VERSION}</span>
    </footer>
  </div>`;
}

/** 未ログイン時のトップページ。右上のボタンからログインか会員登録に進む */
function Top(props) {
  const h1Ref = useFocusOnNavigate("top");
  return html`
  <div class="wrap">
    <div class="topbar">
      <${ThemeSwitch} />
      <nav aria-label="アカウント">
        <button type="button" class="ghost" onClick=${() => props.onNavigate("login")} disabled=${props.busy}>ログイン</button>
        <button type="button" onClick=${() => props.onNavigate("register")} disabled=${props.busy}>会員登録</button>
      </nav>
    </div>
    <header>
      <${Hero} />
      <div>
        <h1 ref=${h1Ref} tabIndex="-1">その一言、相手にはこう聞こえています</h1>
        <p>教科書通りで正しいはずなのに、相手には不自然に聞こえる。そんな英語を場面に合ったネイティブらしい言い方に言い換え、受け取られ方の違いとあわせて1枚のノートにまとめます。</p>
      </div>
    </header>

    <ol class="sheet steps">
      <li><b>場面を書く</b><span>例: 難関資格に合格した同僚から「I finally passed!」と報告された</span></li>
      <li><b>教科書通りの表現を書く</b><span>例: I congratulate you.</span></li>
      <li><b>ノートを受け取る</b><span>ネイティブならこう言う、の例文と、辞書サイトの出典つきの解説が届きます。</span></li>
    </ol>

    <p class="top-note">ご利用には会員登録（ユーザー名とパスワードだけ、メールアドレス不要）が必要です。1日に使える回数には上限があります。</p>
    <footer class="ver"><span></span><span>v${APP_VERSION}</span></footer>
  </div>`;
}

// ---------- 未ログイン時の画面切り替え ----------
// URL のハッシュで持つ。ブラウザの「戻る」でトップに戻れるようにするため。
// サーバー側のルーティングは変えない（ハッシュはサーバーに送られない）。
const GUEST_ROUTES = { "#/login": "login", "#/register": "register" };
const guestViewFromHash = () => GUEST_ROUTES[location.hash] || "top";

// 画面を切り替えたら、遷移先の見出しにフォーカスを移す。押したボタンが消えて
// フォーカスが失われると、キーボードや読み上げの利用者に新しい画面の開始位置が伝わらないため。
// 最初の表示では動かさない（ページを開いただけでフォーカスを奪わないため）。
let focusAfterNavigate = false;

function useFocusOnNavigate(key) {
  const ref = useRef(null);
  useEffect(() => {
    if (!focusAfterNavigate) return;
    focusAfterNavigate = false;
    if (ref.current) ref.current.focus();
  }, [key]);
  return ref;
}

function useGuestView() {
  const [guestView, setGuestView] = useState(guestViewFromHash);
  const viewRef = useRef(guestView);
  viewRef.current = guestView;
  useEffect(() => {
    const onHash = () => {
      const next = guestViewFromHash();
      // navigate() がハッシュを書き換えた直後の hashchange では表示が変わらない。
      // そのときにフラグを立てると消えずに残るため、表示が変わるときだけ立てる
      if (next !== viewRef.current) focusAfterNavigate = true;
      setGuestView(next);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  function navigate(next) {
    const hash = next === "top" ? "" : "#/" + next;
    focusAfterNavigate = true;
    // ログイン後はハッシュを消しているので、URL が同じでも表示は必ず切り替える
    if (location.hash !== hash) {
      if (hash) location.hash = hash;
      // ハッシュを空にすると末尾に # が残るため、履歴 API で消す
      else history.pushState(null, "", location.pathname + location.search);
    }
    setGuestView(next);
  }
  return [guestView, navigate];
}

// ---------- 画面 ----------
function App() {
  const [situation, setSituation] = useState("");
  const [native, setNative] = useState("");
  const [ng, setNg] = useState("");
  const [no, setNo] = useState(loadNo);
  const [noText, setNoText] = useState(() => pad3(loadNo()));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ text: "", err: false });
  const [output, setOutput] = useState(null);
  const [view, setView] = useState("preview");
  const [apiVersion, setApiVersion] = useState(null);
  const [authed, setAuthed] = useState(null); // null: 確認中
  // 残り回数。会員は { user, total }、管理者は { admin: true, remaining }（null は無制限）
  const [quota, setQuota] = useState(null);
  const [clearOnClose, setClearOnClose] = useState(loadClearOnClose);
  const [guestView, navigate] = useGuestView();
  const [authBusy, setAuthBusy] = useState(false);
  const ctlRef = useRef(null);

  function changeClearOnClose(on) {
    setClearOnClose(on);
    saveClearOnClose(on);
  }

  function closeResult() {
    setOutput(null);
    const next = inputsAfterClose({ situation, ng, native }, clearOnClose);
    setSituation(next.situation);
    setNg(next.ng);
    setNative(next.native);
  }

  // 3欄とも空なら例文が入る。必須欄の片方だけが空なら null で、Ask は押せない
  const askInputs = inputsForAsk({ situation, ng, native });
  const canAsk = !busy && !!askInputs;
  // 「作り直す」と Enter は、入力があるときだけ動かす。
  // 欄を消した後などに、意図せず例文で実行回数を使わないため
  const canAskTyped = canAsk && !!situation.trim();

  // ログイン状態・役割・残り回数をサーバーから取り直す。Cookieは HttpOnly のため画面からは読めない。
  // 起動時だけでなくログイン直後にも呼ぶ。アカウントを切り替えたとき、
  // 前のアカウントの残り回数が画面に残らないようにするため。
  async function loadSession() {
    try {
      const d = await (await fetch("/api/session")).json();
      setAuthed(!!d.authenticated);
      // ログインできたら送信中の状態を戻す（ログアウト後のトップでボタンが押せるように）
      if (d.authenticated) setAuthBusy(false);
      if (d.version) setApiVersion(d.version);
      // 値が無い場合も必ず上書きする。前のアカウントの値を引き継がないため。
      setQuota(d.quota || null);
      // ログイン済みなら #/login などを URL に残さない（ログアウト後にトップから始めるため）
      if (d.authenticated && location.hash) history.replaceState(null, "", location.pathname + location.search);
      return !!d.authenticated;
    } catch (e) {
      setAuthed(false);
      setQuota(null);
      return false;
    }
  }

  useEffect(() => { loadSession(); }, []);

  async function logout() {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    setAuthed(false);
    setQuota(null);
    setOutput(null);
    setStatus({ text: "", err: false });
    navigate("top");
  }

  const preview = useMemo(() => {
    if (!output) return "";
    return DOMPurify.sanitize(marked.parse(output.md))
      .replace(/<table>/g, '<div class="table-scroll"><table>')
      .replace(/<\/table>/g, "</table></div>");
  }, [output]);

  async function ask() {
    if (!askInputs) return;
    // 例文で実行したときは欄にも入れる。何を送ったかが見え、続けて直したり「作り直す」を使えるように
    if (!situation.trim()) {
      setSituation(askInputs.situation);
      setNg(askInputs.ng);
      setNative(askInputs.native);
    }
    const ctl = new AbortController();
    ctlRef.current = ctl;
    setBusy(true);
    setStatus({ text: "辞書を確認しながら書いています…（30秒〜1分ほど）", err: false, busy: true });
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(askInputs),
        signal: ctl.signal,
      });
      const body = await res.json();
      setApiVersion(res.headers.get("x-app-version") || body.version || null);
      if (body.quota) setQuota(body.quota);
      if (res.status === 429 && body.error === "quota_exceeded") {
        const reset = body.resetAt ? new Date(body.resetAt).toLocaleString("ja-JP", { hour: "2-digit", minute: "2-digit", month: "numeric", day: "numeric" }) : "明日";
        const msg = {
          total: "本日の全体の実行回数の上限に達しました。",
          user: "本日のあなたの実行回数の上限に達しました。",
          client: "本日のこの接続元（回線）の実行回数の上限に達しました。同じ回線の会員と枠を共有しています。",
          admin: "本日の管理者の実行回数の上限に達しました。",
        }[body.scope] || "本日の実行回数の上限に達しました。";
        setQuota(body.scope === "admin" ? { admin: true, remaining: 0 } : {
          // 数値のものだけバッジの最小値に使われる。尽きた枠を0にし、他方は null にする
          user: body.scope === "client" ? null : 0,
          client: body.scope === "client" ? 0 : null,
          total: body.scope === "total" ? 0 : null,
        });
        throw new Error(msg + reset + " に戻ります。");
      }
      if (res.status === 401) {
        // セッション切れ。入力は残したままログイン画面へ戻す。
        // ログイン後はハッシュを消しているため、明示的にログイン画面へ切り替える（しないとトップが開く）
        navigate("login");
        setAuthed(false);
        throw new Error(ERR.unauthorized);
      }
      if (!res.ok || !body.result) {
        const c = body.error || String(res.status);
        throw new Error((ERR[c] || "エラーが発生しました。") + "（code: " + c + (body.message ? " / " + body.message : "") + "）");
      }
      // 通常は Worker が組み立てた markdown を使う。
      // 版ずれで欠けていた場合だけ、同じモジュールで手元で組み立てる。
      const md = body.markdown || toMarkdown(body.result, askInputs.situation);
      setOutput({ md: md, filename: pad3(no) + "_" + safeTitle(body.result.file_title) + ".md" });
      setView("preview");
      setStatus({ text: "", err: false });
    } catch (e) {
      if (e.name === "AbortError") setStatus({ text: "停止しました。", err: false });
      else setStatus({ text: e.message, err: true });
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!output) return;
    const blob = new Blob([output.md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = output.filename;
    a.click();
    URL.revokeObjectURL(url);
    const next = Math.min(no + 1, 999);
    setNo(next);
    saveNo(next);
    setNoText(pad3(next));
    setStatus({ text: output.filename + " を保存しました。次の番号は " + pad3(next) + " です。", err: false });
  }

  if (authed === null) {
    return html`<div class="wrap">
      <div class="topbar"><${ThemeSwitch} /></div>
      <div class="status"><span class="spin"></span>読み込んでいます…</div>
    </div>`;
  }
  if (!authed) {
    if (guestView === "top") return html`<${Top} busy=${authBusy} onNavigate=${navigate} />`;
    return html`<${Login} mode=${guestView} busy=${authBusy} setBusy=${setAuthBusy}
      onNavigate=${navigate} onSuccess=${loadSession} />`;
  }

  return html`
  <div class="wrap">
    <div class="topbar"><${ThemeSwitch} /></div>
    <header>
      <${Hero} />
      <div>
        <h1>その一言、相手にはこう聞こえています</h1>
        <p>場面と、教科書通りで正しいはずの表現を入れると、相手にどう聞こえるかと、ネイティブらしい言い方を1枚のノートにまとめます。</p>
      </div>
    </header>

    <div class="sheet">
      <label class="field">
        <span>どんなシチュエーションですか？</span>
        <textarea rows="2" value=${situation} onInput=${(e) => setSituation(e.target.value)}
          placeholder=${"例: " + EXAMPLE_INPUTS.situation}></textarea>
        <${ClearButton} show=${!!situation && !busy} label="シチュエーション" onClear=${() => setSituation("")} />
      </label>

      <label class="field ng">
        <span>教科書通りの表現</span>
        <input value=${ng} onInput=${(e) => setNg(e.target.value)} placeholder=${EXAMPLE_INPUTS.ng} autocomplete="off" spellcheck="false" />
        <${ClearButton} show=${!!ng && !busy} label="教科書通りの表現" onClear=${() => setNg("")} />
      </label>

      <label class="field ok">
        <span>ネイティブならこう言う<span class="opt">空欄なら探します</span></span>
        <input value=${native} onInput=${(e) => setNative(e.target.value)} placeholder=${EXAMPLE_INPUTS.native} autocomplete="off" spellcheck="false"
          onKeyDown=${(e) => { if (e.key === "Enter" && canAskTyped) ask(); }} />
        <${ClearButton} show=${!!native && !busy} label="ネイティブ表現" onClear=${() => setNative("")} />
      </label>

      <div class="row">
        <label class="field no" style=${{ marginBottom: 0 }}>
          <span>ファイル番号</span>
          <input type="text" inputmode="numeric" maxlength="3" value=${noText}
            onInput=${(e) => setNoText(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
            onBlur=${() => {
              const v = parseInt(noText, 10);
              const n = Number.isFinite(v) && v > 0 ? v : 1;
              setNo(n); saveNo(n); setNoText(pad3(n));
            }} />
        </label>
        <button class="ghost" onClick=${() => { setNo(1); saveNo(1); setNoText("001"); }} disabled=${busy || no === 1}>001に戻す</button>
        <div class="spacer"></div>
        ${quota && html`<${QuotaBadge} quota=${quota} />`}
        ${busy
          ? html`<button class="ghost" onClick=${() => ctlRef.current && ctlRef.current.abort()}>停止</button>`
          : html`<button onClick=${ask} disabled=${!canAsk}>Ask</button>`}
      </div>

      <div class=${"status" + (status.err ? " err" : "")} role="status" aria-live="polite">
        ${status.busy ? html`<span class="spin"></span>` : null}${status.text}
      </div>
    </div>

    ${apiVersion && apiVersion !== APP_VERSION && html`
    <p class="version-warn">画面 v${APP_VERSION} とサーバー v${apiVersion} の版が一致していません。
      ブラウザの再読み込み（Ctrl+Shift+R）を試してください。</p>`}

    ${output && html`
    <section class="result">
      <div class="result-head">
        <strong class="fname">${output.filename}</strong>
        <div class="tabs">
          <button aria-pressed=${view === "preview"} onClick=${() => setView("preview")}>プレビュー</button>
          <button aria-pressed=${view === "raw"} onClick=${() => setView("raw")}>Markdown</button>
        </div>
      </div>
      <div class="doc">
        ${view === "preview"
          ? html`<div dangerouslySetInnerHTML=${{ __html: preview }}></div>`
          : html`<pre class="raw">${output.md}</pre>`}
      </div>
      <div class="actions">
        <button onClick=${download}>Markdownをダウンロード</button>
        <button class="ghost" onClick=${ask} disabled=${!canAskTyped}>作り直す</button>
        <button class="ghost" onClick=${closeResult} disabled=${busy}>閉じる</button>
        <${Toggle} checked=${clearOnClose} onChange=${changeClearOnClose} disabled=${busy}
          label="閉じたら入力をクリア"
          title="ONにすると「閉じる」でシチュエーション・教科書通りの表現・ネイティブ表現を消します（設定はこのブラウザに保存）" />
      </div>
    </section>`}
    <footer class="ver">
      <button class="link" onClick=${logout} disabled=${busy}>ログアウト</button>
      <span>v${APP_VERSION}${apiVersion ? " / api " + apiVersion : ""}</span>
    </footer>
  </div>`;
}

ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
