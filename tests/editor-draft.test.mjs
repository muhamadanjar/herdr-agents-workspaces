import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("a file tab retains the latest unsaved text under its stable file identity", () => {
  const source = readFileSync(new URL("../mods/file-editor/main.js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace("export default class", "class");
  const storage = new Map();
  const Editor = runInNewContext(source + "\nFileEditor", {
    View: class {}, console,
    localStorage: { setItem: (key, value) => storage.set(key, value) },
  });
  const editor = new Editor(), side = { active: "file" };
  Object.assign(editor, {
    personalFile: { id: '["space",null,"/project/file"]' }, paneTab: "temporary-tab",
    sides: [side], cur: side, vimSessions: {},
    docs: [{ path: "/project/file", on: null, side, state: { value: () => "latest" },
      text: "original", base: "original", dirty: false, readonly: null }],
    csvReplacement: () => null,
  });
  editor.store();
  const saved = JSON.parse(storage.get('state:personal:["space",null,"/project/file"]'));
  assert.equal(saved.open[0].draft, "latest");
  assert.equal(saved.open[0].base, "original");
});

test("file diff waits for a typing pause before recomputing marks", () => {
  const source = readFileSync(new URL("../mods/file-editor/main.js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace("export default class", "class");
  const Editor = runInNewContext(source + "\nFileEditor", { View: class {}, console });
  const editor = Object.create(Editor.prototype), doc = { head: "base", cost: 0, marking: false };
  let delay;
  editor.docs = [doc];
  editor.remark(doc, { timer: { after: ms => { delay = ms; } } });
  assert.equal(delay, 650);
});

const RAW = Symbol("raw");

function linkMenuHarness() {
  const source = readFileSync(new URL("../mods/file-editor/main.js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace("export default class", "class");
  const editSource = readFileSync(new URL("../mods/file-editor/edit.js", import.meta.url), "utf8")
    .replace(/^export /gm, "");
  const urlAt = runInNewContext(editSource + "\nurlAt", {});
  const overlays = [], opened = [], closed = [], shared = [], elements = [];
  const element = () => {
    const raw = { id: null, click: null, children: [] };
    const el = new Proxy(raw, {
      get(target, prop) {
        if (prop === RAW) return target;
        if (prop === "id") return value => { target.id = value; return el; };
        if (prop === "on_click") return fn => { target.click = fn; return el; };
        if (prop === "child") return child => { target.children.push(child?.[RAW] ?? child); return el; };
        if (prop === "children") return kids => {
          for (const kid of kids) target.children.push(kid?.[RAW] ?? kid);
          return el;
        };
        if (prop === "when") return (ok, fn) => ok ? fn(el) : el;
        if (prop in target) return target[prop];
        return () => el;
      },
    });
    elements.push(raw);
    return el;
  };
  const cx = {
    pending: [],
    spawn: fn => { cx.pending.push(Promise.resolve(fn(cx))); },
    sleep: () => Promise.resolve(),
    open_url: url => opened.push(url),
    stop_propagation() {},
    notify() {},
  };
  const Editor = runInNewContext(source + "\nFileEditor", {
    View: class {}, console,
    edit: { urlAt },
    openOverlay: o => overlays.push(o),
    closeOverlay: o => closed.push(o),
    props: () => ({ overlay: "overlay-1" }),
    setShared: (key, value) => shared.push([key, value]),
    notify: () => {},
    theme: () => ({ popover: "popover", hover: "hover", border: "border",
      foreground: "foreground", selected: "selected", muted: "muted", dim: "dim" }),
    keys: () => [],
    div: element, svg: element, image: element, v_flex: element, h_flex: element,
  });
  return { Editor, cx, overlays, opened, closed, shared, elements,
    settle: () => Promise.all(cx.pending) };
}

const linkMenuDoc = (text, selection) => ({
  id: 1, n: 7, side: { active: 1 }, preview: false,
  text, state: { selected_range: () => selection },
});
const linkMenuEditor = (Editor, doc) => Object.assign(Object.create(Editor.prototype), {
  editor: "editor-1", tab: "tab-1", docs: [doc], menuAt: 0,
  handle: { focus() {}, is_focused: () => true },
});
const linkMenuEvent = (x, y) => ({ button: "right", click_count: 1,
  position: { x, y }, local_position: { x, y } });
const flattenText = node => (node.children ?? [])
  .map(c => typeof c === "string" ? c : flattenText(c)).join("");

test("file editor link context menu resolves the URL under the pointer", async () => {
  const h = linkMenuHarness();
  const text = "first https://one.example/a and second https://two.example/b?x=1";
  const url = "https://two.example/b?x=1";
  const at = text.indexOf(url) + 6;
  const doc = linkMenuDoc(text, { start: at, end: at });
  const editor = linkMenuEditor(h.Editor, doc);
  const calls = [];
  const openLinkMenu = editor.openLinkMenu;
  editor.openLinkMenu = (d, target) => { calls.push([d, target]); return openLinkMenu.call(editor, d, target); };
  editor.linkContextPress = { doc, x: 100, y: 40 };
  editor.contextLink(doc, linkMenuEvent(102, 42), h.cx);
  await h.settle();
  assert.equal(editor.linkContextPress, null);
  assert.deepEqual(calls, [[doc, url]]);
  assert.equal(h.overlays.length, 1);
  assert.equal(h.overlays[0].kind, "popup");
  const menu = h.overlays[0].props.tabMenu;
  assert.equal(menu.url, url);
  assert.equal(menu.tab, doc.n);
  assert.equal(menu.editor, editor.editor);
  assert.deepEqual(menu.items, [["open-link", "Open link in browser", true]]);
});

test("file editor link context menu skips drags, non-links, and stale presses", async () => {
  const text = "see https://one.example/a, ftp://files.example/x, and plain words";
  const cases = [
    { name: "drag over 5 px", at: text.indexOf("https://one.example/a") + 4,
      release: [10, 16], stale: false },
    { name: "non-link text", at: text.indexOf("plain") + 2,
      release: [10, 10], stale: false },
    { name: "unsupported scheme", at: text.indexOf("ftp://files.example/x") + 4,
      release: [10, 10], stale: false },
    { name: "stale press", at: text.indexOf("https://one.example/a") + 4,
      release: [10, 10], stale: true },
  ];
  for (const c of cases) {
    const h = linkMenuHarness();
    const doc = linkMenuDoc(text, { start: c.at, end: c.at });
    const editor = linkMenuEditor(h.Editor, doc);
    editor.linkContextPress = { doc: c.stale ? { id: 99 } : doc, x: 10, y: 10 };
    editor.contextLink(doc, linkMenuEvent(c.release[0], c.release[1]), h.cx);
    await h.settle();
    assert.equal(h.overlays.length, 0, c.name);
    assert.equal(editor.linkContextPress, null, c.name);
  }
});

test("right-click link popup action opens the captured URL after selection changes", async () => {
  const h = linkMenuHarness();
  const text = "first https://one.example/a and second https://two.example/b?x=1";
  const firstAt = text.indexOf("https://one.example/a") + 4;
  const url = "https://two.example/b?x=1";
  const doc = linkMenuDoc(text, { start: text.indexOf(url) + 4, end: text.indexOf(url) + 4 });
  const editor = linkMenuEditor(h.Editor, doc);
  editor.linkContextPress = { doc, x: 10, y: 10 };
  editor.contextLink(doc, linkMenuEvent(10, 10), h.cx);
  await h.settle();
  assert.equal(h.overlays.length, 1);
  const menu = h.overlays[0].props.tabMenu;
  assert.equal(menu.url, url);
  assert.deepEqual(menu.items, [["open-link", "Open link in browser", true]]);

  doc.state.selected_range = () => ({ start: firstAt, end: firstAt });
  const popup = linkMenuEditor(h.Editor, doc);
  popup.menu = menu;
  popup.renderTabMenu();
  const row = h.elements.find(el => el.id === "fe-menu-open-link");
  assert.ok(row?.click);
  assert.equal(flattenText(row), "Open link in browser");
  row.click({}, h.cx);
  assert.deepEqual(h.opened, [url]);
  assert.deepEqual(h.closed, ["overlay-1"]);
  assert.deepEqual(h.shared, []);
});
