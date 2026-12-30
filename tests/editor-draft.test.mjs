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

const RAW = Symbol("raw"), CHAR_PX = 8, TEXT_X0 = 10;
const xForOffset = at => TEXT_X0 + at * CHAR_PX;

function linkMenuHarness() {
  const source = readFileSync(new URL("../mods/file-editor/main.js", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace("export default class", "class");
  const editSource = readFileSync(new URL("../mods/file-editor/edit.js", import.meta.url), "utf8")
    .replace(/^export /gm, "");
  const urlAt = runInNewContext(editSource + "\nurlAt", {});
  const overlays = [], opened = [], closed = [], shared = [], elements = [];
  const element = () => {
    const raw = { id: null, click: null, down: {}, up: {}, children: [] };
    const el = new Proxy(raw, {
      get(target, prop) {
        if (prop === RAW) return target;
        if (prop === "id") return value => { target.id = value; return el; };
        if (prop === "on_click") return fn => { target.click = fn; return el; };
        if (prop === "on_mouse_down") return (button, fn) => { target.down[button] = fn; return el; };
        if (prop === "on_mouse_up") return (button, fn) => { target.up[button] = fn; return el; };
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
  const theme = { popover: "popover", hover: "hover", border: "border",
    foreground: "foreground", selected: "selected", muted: "muted", dim: "dim" };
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
    Editor: { new: () => element() },
    openOverlay: o => overlays.push(o),
    closeOverlay: o => closed.push(o),
    props: () => ({ overlay: "overlay-1" }),
    setShared: (key, value) => shared.push([key, value]),
    notify: () => {},
    app: () => ({ platform: "linux" }),
    settings: () => ({ font_family: "sans", font_size: 13, zoom: 1 }),
    previews: { binary: () => false },
    C: { message: () => element() },
    theme: () => theme,
    keys: () => [],
    div: element, svg: element, image: element, v_flex: element, h_flex: element,
  });
  return { Editor, cx, urlAt, element, theme, overlays, opened, closed, shared, elements,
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

const linkMenuSurface = (h, editor, doc) => {
  doc.head = null;
  doc.side.k = 0;
  doc.side.find = { open: false };
  doc.side.measuredPdf = null;
  Object.assign(editor, {
    cur: doc.side,
    strip: () => h.element(),
    acts: () => [],
    statusBar: () => h.element(),
  });
  editor.sideView(h.theme, doc.side, false, 0, h.cx);
  const surface = h.elements.find(el => el.id === `fe-text-${doc.n}`);
  assert.ok(surface?.down?.right && surface?.up?.right, "right-button handlers on text surface");
  return surface;
};

// Native Editor hit-tests the pointer after dispatch; apply that on the step wait so reading
// the pre-click caret fails instead of passing by accident.
const linkMenuHitTest = (h, doc, pointerX) => {
  const sleep = h.cx.sleep;
  h.cx.sleep = () => sleep().then(() => {
    const at = Math.min(doc.text.length, Math.max(0, Math.floor((pointerX - TEXT_X0) / CHAR_PX)));
    doc.state.selected_range = () => ({ start: at, end: at });
  });
};

test("file editor link context menu resolves the URL under the pointer", async () => {
  const h = linkMenuHarness();
  const text = "first https://one.example/a and second https://two.example/b?x=1";
  const firstUrl = "https://one.example/a", url = "https://two.example/b?x=1";
  const firstAt = text.indexOf(firstUrl) + 6, at = text.indexOf(url) + 6;
  const doc = linkMenuDoc(text, { start: firstAt, end: firstAt });
  const editor = linkMenuEditor(h.Editor, doc);
  assert.equal(h.urlAt(text, doc.state.selected_range()), firstUrl);
  const surface = linkMenuSurface(h, editor, doc);
  const calls = [];
  const openLinkMenu = editor.openLinkMenu;
  editor.openLinkMenu = (d, target) => { calls.push([d, target]); return openLinkMenu.call(editor, d, target); };
  const press = linkMenuEvent(xForOffset(at), 40), release = linkMenuEvent(xForOffset(at) + 2, 42);
  linkMenuHitTest(h, doc, release.position.x);
  surface.down.right(press, h.cx);
  assert.equal(editor.linkContextPress.doc, doc);
  assert.equal(editor.linkContextPress.x, press.position.x);
  assert.equal(editor.linkContextPress.y, press.position.y);
  surface.up.right(release, h.cx);
  await h.settle();
  assert.equal(editor.linkContextPress, null);
  assert.deepEqual(doc.state.selected_range(), { start: at, end: at });
  assert.deepEqual(calls, [[doc, url]]);
  assert.equal(h.overlays.length, 1);
  assert.equal(h.overlays[0].kind, "popup");
  const menu = h.overlays[0].props.tabMenu;
  assert.equal(menu.url, url);
  assert.equal(menu.tab, doc.n);
  assert.equal(menu.editor, editor.editor);
  assert.equal(menu.items.length, 1);
  assert.equal(menu.items[0][0], "open-link");
  assert.equal(menu.items[0][1], "Open link in browser");
  assert.equal(menu.items[0][2], true);
});

test("file editor link context menu skips drags, non-links, and stale presses", async () => {
  const text = "see https://one.example/a, ftp://files.example/x, and plain words";
  const startAt = text.indexOf("https://one.example/a") + 4;
  const cases = [
    { name: "drag over 5 px", targetAt: text.indexOf("https://one.example/a") + 4, dx: 0, dy: 6, stale: false },
    { name: "non-link text", targetAt: text.indexOf("plain") + 2, dx: 0, dy: 0, stale: false },
    { name: "unsupported scheme", targetAt: text.indexOf("ftp://files.example/x") + 4, dx: 0, dy: 0, stale: false },
    { name: "stale press", targetAt: text.indexOf("https://one.example/a") + 4, dx: 0, dy: 0, stale: true },
  ];
  for (const c of cases) {
    const h = linkMenuHarness();
    const doc = linkMenuDoc(text, { start: startAt, end: startAt });
    const editor = linkMenuEditor(h.Editor, doc);
    if (c.stale) {
      editor.linkContextPress = { doc: { id: 99 }, x: xForOffset(c.targetAt), y: 10 };
      editor.contextLink(doc, linkMenuEvent(xForOffset(c.targetAt), 10), h.cx);
    } else {
      const surface = linkMenuSurface(h, editor, doc);
      const press = linkMenuEvent(xForOffset(c.targetAt), 10);
      const release = linkMenuEvent(xForOffset(c.targetAt) + c.dx, 10 + c.dy);
      linkMenuHitTest(h, doc, release.position.x);
      surface.down.right(press, h.cx);
      surface.up.right(release, h.cx);
    }
    await h.settle();
    assert.equal(h.overlays.length, 0, c.name);
    assert.equal(editor.linkContextPress, null, c.name);
  }
});

test("file editor link context menu skips drag-and-return gestures", async () => {
  const text = "see https://one.example/a, ftp://files.example/x, and plain words";
  const targetAt = text.indexOf("https://one.example/a") + 4;
  const h = linkMenuHarness();
  const doc = linkMenuDoc(text, { start: targetAt, end: targetAt });
  const editor = linkMenuEditor(h.Editor, doc);
  const surface = linkMenuSurface(h, editor, doc);
  const x = xForOffset(targetAt), press = linkMenuEvent(x, 10);
  const far = { ...linkMenuEvent(x + 8, 10), pressed_button: "right" };
  const back = { ...linkMenuEvent(x + 1, 10), pressed_button: "right" };
  const release = linkMenuEvent(x + 1, 10);
  linkMenuHitTest(h, doc, release.position.x);
  surface.down.right(press, h.cx);
  editor.pointer(far, h.cx);
  editor.pointer(back, h.cx);
  surface.up.right(release, h.cx);
  await h.settle();
  assert.equal(h.overlays.length, 0);
  assert.equal(editor.linkContextPress, null);
});

test("right-click link popup action opens the captured URL after selection changes", async () => {
  const h = linkMenuHarness();
  const text = "first https://one.example/a and second https://two.example/b?x=1";
  const firstUrl = "https://one.example/a", url = "https://two.example/b?x=1";
  const firstAt = text.indexOf(firstUrl) + 6, at = text.indexOf(url) + 6;
  const doc = linkMenuDoc(text, { start: firstAt, end: firstAt });
  const editor = linkMenuEditor(h.Editor, doc);
  const surface = linkMenuSurface(h, editor, doc);
  const press = linkMenuEvent(xForOffset(at), 40), release = linkMenuEvent(xForOffset(at), 40);
  linkMenuHitTest(h, doc, release.position.x);
  surface.down.right(press, h.cx);
  surface.up.right(release, h.cx);
  await h.settle();
  assert.equal(h.overlays.length, 1);
  const menu = h.overlays[0].props.tabMenu;
  assert.equal(menu.url, url);
  assert.equal(menu.items.length, 1);
  assert.equal(menu.items[0][0], "open-link");
  assert.equal(menu.items[0][1], "Open link in browser");
  assert.equal(menu.items[0][2], true);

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
