import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("panel selection survives layout remounts and preserves legacy spaces", () => {
  const legacy = JSON.stringify({ a: "files", b: "changes" });
  const data = new Map([["panels", legacy]]);
  let layout = "full";
  const source = read("mods/sheet-tabs-orchestration/main.js")
    .replace(/^import .*$/gm, "").replace("export default class", "class");
  const Tabs = runInNewContext(source + "\nTabs", {
    View: class {}, checking: () => false, shared: () => layout,
    localStorage: { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) }
  });
  const tabs = new Tabs();
  let shown;
  tabs.showPanel = value => { shown = value; };
  const sync = (id, active) => {
    shown = active;
    tabs.syncPanel({ id }, { hidden: !active }, { active },
      layout === "full" ? ["agent-usage", "git-dock", "changes"] : ["subagent"]);
    return shown;
  };
  tabs.savePanel("a", "git-dock");
  layout = "lite";
  new Tabs().savePanel("a", "subagent");
  assert.equal(sync("a", null), "subagent");
  layout = "full";
  assert.equal(sync("a", null), "git-dock");
  assert.equal(sync("b", "git-dock"), "changes");
  tabs.savePanel("c", "agent-usage");
  assert.equal(sync("c", "git-dock"), "agent-usage");
  tabs.savePanel("a", null);
  assert.equal(sync("a", "changes"), null);
  assert.equal(data.get("panels"), legacy);
  assert.equal(JSON.parse(data.get("panels:lite")).a, "subagent");
});

test("root close, split swap and moves across the root are scoped to personal", () => {
  const source = read("mods/sheet-tabs-orchestration/guards.js")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "");
  const tabs = ["mod", "a", "b", "c"].map(id => ({id}));
  const panes = ["a","split","b","c","other"].map(pane => ({
    tab: pane === "split" ? "a" : pane, pane, terminal: "term-" + pane
  }));
  let layout = "herdr-personal", current = panes[0];
  const calls = [];
  const { allowed, canMove, shortcut } = runInNewContext(source + "\n({allowed, canMove, shortcut})", {
    spaces: () => [{ tabs }, { tabs: [{ id:"other" }] }], panes: () => panes,
    focused: () => current, shared: k => k === "layout" ? layout : {},
    run: name => calls.push(name)
  });
  for (const pair of [["a","c"],["b","a"],["c","mod"],["missing","c"]])
    assert.equal(canMove(tabs, ...pair, "a"), false);
  assert.equal(canMove(tabs, "c","b","a"), true);
  assert.equal(allowed("tab.move", {id:"b", by:-1}), false);
  assert.equal(allowed("tab.move", {id:"b", index:4}), true);
  assert.equal(allowed("tab.move", {id:"a", by:1}), false);
  assert.equal(allowed("tab.close", {id:"other"}), false);
  assert.equal(allowed("tab.close", {id:"mod"}), true);
  assert.equal(allowed("terminal.park", {terminal:"term-a"}), false);
  assert.equal(allowed("pane.close", {pane:"split"}), true);
  for (const action of ["closePane","closeTab","swap:left"]) shortcut(action);
  assert.deepEqual(calls, []);
  current = panes[2];
  for (const action of ["closePane","closeTab","swap:left"]) shortcut(action);
  assert.deepEqual(calls, ["pane.close","tab.close","pane.swap"]);
  layout = "main";
  assert.equal(allowed("tab.close", {id:"a"}), true);
});

test("palette stays usable with many spaces while protecting the orchestration tab", () => {
  const guards = read("mods/sheet-tabs-orchestration/guards.js")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "");
  const palette = read("mods/sheet-tabs-orchestration/palette.js")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "").replace("default class Palette", "class Palette");
  const many = Array.from({ length: 1000 }, (_, i) => ({
    tabs: [{ id: `tab-${i}` }]
  }));
  const panes = many.map((_, i) => ({ tab: `tab-${i}`, pane: `pane-${i}`, terminal: `term-${i}` }));
  const commands = [{ name: "tab.close", args: [] }, ...Array.from({ length: 300 }, (_, i) => ({
    name: `app.action${i}`, args: [], about: ""
  }))];
  const result = runInNewContext(`${guards}\n${palette}\n
    const p = new Palette();
    p.mods = []; p.recent = []; p.query = "";
    p.rows().map(row => row.e.name);
  `, {
    spaces: () => many, panes: () => panes, focused: () => panes[0],
    shared: k => k === "layout" ? "herdr-personal" : {}, commands: () => commands,
    layouts: () => [], themes: () => [], settings: () => ({}), win: () => ({})
  }, { timeout: 2000 });
  assert.ok(result.includes("app.action299"));
  assert.equal(result.includes("tab.close"), false);
});
