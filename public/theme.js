/**
 * ライト／ダークモードの切り替え。
 *
 * index.html の <head> で、スタイルより先に同期で読み込む（type="module" や defer にしない）。
 * 描画の前に <html data-theme> を決めないと、開いた直後に別の配色が一瞬見えるため。
 *
 * 選択はこのブラウザに保存し、一度も選んでいなければ OS の設定に従う。
 * 画面のスイッチ（app.js の ThemeSwitch）は window.trainerTheme を通して読み書きする。
 */
(() => {
  const KEY = "trainer-theme";
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const listeners = new Set();

  const valid = (v) => (v === "light" || v === "dark" ? v : null);
  const osTheme = () => (media.matches ? "dark" : "light");

  function load() {
    try {
      return valid(window.localStorage.getItem(KEY));
    } catch (e) {
      return null; // プライベートモード等
    }
  }

  // 利用者が選んだ配色。null は未選択。保存できない環境でも、
  // 選んだあとに OS の切り替えで上書きされないよう、変数でも持つ。
  let chosen = load();

  function apply() {
    const next = chosen || osTheme();
    if (root.dataset.theme === next) return;
    root.dataset.theme = next;
    // スクロールバー等の部品と、CSS が届くまでの地の色も合わせる。CSS に書くと読み込み中に白く見えうる
    root.style.colorScheme = next;
    listeners.forEach((fn) => fn(next));
  }

  apply();

  media.addEventListener("change", apply);

  // 別のタブでの切り替えに追従する。key が null なのは localStorage.clear() のとき。
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    chosen = valid(e.newValue);
    apply();
  });

  window.trainerTheme = {
    get: () => root.dataset.theme,
    set(theme) {
      if (!valid(theme)) return;
      chosen = theme;
      try { window.localStorage.setItem(KEY, theme); } catch (e) { /* 保存できなくても切り替えはする */ }
      apply();
    },
    /** 配色が変わるたびに fn を呼ぶ。戻り値を呼ぶと解除する。 */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
})();
