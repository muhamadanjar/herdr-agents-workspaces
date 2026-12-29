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
