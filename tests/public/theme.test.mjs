import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fakeStorage, throwingStorage } from "../helpers/fake-storage.mjs";

// theme.js は <head> で同期に読み込む通常のスクリプトで import できない。
// 偽の window と document を渡し、ブラウザと同じようにファイル全体を実行する。
const SOURCE = readFileSync(new URL("../../public/theme.js", import.meta.url), "utf8");
const KEY = "trainer-theme";

function run({ storage = fakeStorage(), osDark = false } = {}) {
  const root = { dataset: {}, style: {} };
  const handlers = {};
  const media = { matches: osDark, addEventListener: (type, fn) => { handlers["media:" + type] = fn; } };
  const window = {
    localStorage: storage,
    matchMedia: () => media,
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  vm.runInNewContext(SOURCE, { window, document: { documentElement: root } });
  return {
    storage,
    api: window.trainerTheme,
    theme: () => root.dataset.theme,
    colorScheme: () => root.style.colorScheme,
    setOs(dark) { media.matches = dark; handlers["media:change"]({ matches: dark }); },
    otherTab(key, newValue) { handlers.storage({ key, newValue }); },
  };
}

test("未選択なら OS の設定で始まり、OS の切り替えに追従する。保存はしない", () => {
  const t = run({ osDark: true });
  assert.equal(t.theme(), "dark");
  t.setOs(false);
  assert.equal(t.theme(), "light");
  assert.equal(t.storage.getItem(KEY), null);
});

test("保存済みの選択は OS の設定より優先する", () => {
  assert.equal(run({ storage: fakeStorage({ [KEY]: "light" }), osDark: true }).theme(), "light");
  assert.equal(run({ storage: fakeStorage({ [KEY]: "dark" }) }).theme(), "dark");
});

test("保存値が不正なら未選択として扱う", () => {
  for (const v of ["", "DARK", "auto", "1"]) {
    assert.equal(run({ storage: fakeStorage({ [KEY]: v }), osDark: true }).theme(), "dark", JSON.stringify(v));
  }
});

test("選ぶと保存され、次に開いたときも同じ配色になり、OS の切り替えでは変わらない", () => {
  const t = run();
  t.api.set("dark");
  assert.equal(t.theme(), "dark");
  assert.equal(t.colorScheme(), "dark");
  assert.equal(run({ storage: t.storage }).theme(), "dark");
  t.setOs(true);
  t.setOs(false);
  assert.equal(t.theme(), "dark");
});

test("不正な値は選べない", () => {
  const t = run();
  t.api.set("blue");
  assert.equal(t.theme(), "light");
  assert.equal(t.storage.getItem(KEY), null);
});

test("storage が使えなくても切り替えでき、選択が OS の切り替えで上書きされない", () => {
  const t = run({ storage: throwingStorage() });
  assert.equal(t.theme(), "light");
  t.api.set("dark");
  t.setOs(true);
  t.setOs(false);
  assert.equal(t.theme(), "dark");
});

test("別のタブでの選択に追従し、消されたら OS の設定に戻る", () => {
  const t = run();
  t.otherTab(KEY, "dark");
  assert.equal(t.theme(), "dark");
  t.otherTab("trainer-next-no", "5");
  assert.equal(t.theme(), "dark");
  t.otherTab(null, null);
  assert.equal(t.theme(), "light");
});

test("購読者には変わったときだけ通知し、解除後は通知しない", () => {
  const t = run();
  const seen = [];
  const off = t.api.subscribe((v) => seen.push(v));
  t.api.set("light");
  t.api.set("dark");
  t.setOs(true);
  off();
  t.api.set("light");
  assert.deepEqual(seen, ["dark"]);
});
