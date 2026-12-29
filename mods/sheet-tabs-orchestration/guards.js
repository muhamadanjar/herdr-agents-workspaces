import { machines, spaces, panes, shared, setShared, run, openOverlay, focused } from "herdr";

export const personal = () => shared("layout") === "herdr-personal";

const ROOTS = "herdr-personal.rootPanes";
const GUARDED = new Set(["tab.move", "tab.close", "pane.close", "pane.swap", "terminal.park"]);

// Native split grips can change traversal order. Retain the original pane
// only while it still holds a terminal in this space's first terminal tab.
export function rememberRoots(list, all) {
  // A startup or remote reconnection snapshot may omit entire spaces.
  if (!list.length) return;
  const saved = shared(ROOTS) ?? {};
  const next = machines().every(m => m.layout === "ready") ? {} : { ...saved };
  for (const space of list) {
    const root = rootPane(space.tabs, all, saved);
    if (root) next[root.tab] = root.pane;
  }
  if (JSON.stringify(saved) !== JSON.stringify(next)) setShared(ROOTS, next);
}

export function rootPane(tabs, all, saved = shared(ROOTS) ?? {}) {
  for (const tab of tabs) {
    const first = all.find(p => p.tab === tab.id && p.terminal);
    if (first) return all.find(p => p.tab === tab.id && p.terminal && p.pane === saved[tab.id]) ?? first;
  }
}

export function canMove(tabs, from, to, root) {
  const index = id => tabs.findIndex(tab => tab.id === id);
  const a = index(from), b = index(to), pinned = index(root);
  return a >= 0 && b >= 0 && a !== b && (pinned < 0 || (a - pinned) * (b - pinned) > 0);
}

export function allowed(command, args = {}) {
  if (!GUARDED.has(command) || !personal()) return true;
  const all = panes();
  const current = focused();
  const roots = spaces().map(s => rootPane(s.tabs, all)).filter(Boolean);
  switch (command) {
    case "tab.close":
      return !!(args.id ?? current?.tab) && !roots.some(p => p.tab === (args.id ?? current?.tab));
    case "pane.close":
      return !!(args.pane ?? current?.pane) && !roots.some(p => p.pane === (args.pane ?? current?.pane));
    case "terminal.park":
      return !roots.some(p => p.terminal === (args.terminal ?? current?.terminal));
    case "pane.swap":
      return !roots.some(p => p.tab === current?.tab || p.pane === args.target || p.pane === args.pane);
    case "tab.move": {
      const from = args.id ?? current?.tab;
      const tabs = spaces().find(s => s.tabs.some(t => t.id === from))?.tabs ?? [];
      const visible = tabs.filter(t => !t.settled || t.id === from);
      const at = visible.findIndex(t => t.id === from);
      const to = args.index != null ? tabs[args.index - 1]
        : visible[((at + args.by) % visible.length + visible.length) % visible.length];
      return !!to && canMove(tabs, from, to.id, rootPane(tabs, all)?.tab);
    }
    default:
      return true;
  }
}

export function palette() {
  openOverlay({ mod: "sheet-tabs-orchestration", kind: "dialog", width: 620, props: { palette: true } });
}

export function picker() {
  openOverlay({ mod: "sheet-tabs-orchestration", kind: "popup", at: "top", offset: 40, width: 640, height: 0.8, props: { picker: true } });
}

export function shortcut(action) {
  if (!personal()) return;
  if (action === "picker") return picker();
  if (action === "palette") return palette();
  if (action.startsWith("guard:")) {
    const [command, args] = JSON.parse(action.slice(6));
    if (GUARDED.has(command)
        && allowed(command, args)) run(command, args);
    return;
  }
  const [name, direction] = action.split(":");
  const command = { closeTab: "tab.close", closePane: "pane.close", swap: "pane.swap" }[name];
  if (command && allowed(command)) run(command, direction ? { direction } : {});
}
