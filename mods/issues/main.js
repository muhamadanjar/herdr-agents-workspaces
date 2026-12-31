// Modified from Herdr Power Tools for personal Herdr. Only the focused
// terminal supplies a repository. Keep issue contents and drafts in memory.
import { location, sameLocation, connect, connectAlertSources } from "./forge.js";
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Popover, Scrollbar, ScrollHandle, TextView, InputState, TextareaState } from "gpui-base";
import { spaces, panes, focused, exec, theme, props, window, layout, nextCommand, openOverlay, closeOverlay, run, checking, keys, knownAgents, notify, shared, setShared } from "herdr";
import { fetchIssues, fetchAlerts, fetchAlertProviders, markAlertRead, discussion, reply, createIssue, changeState, search, grouped, VIEWS, forAgent, ago, age, setPriority, editIssue, isPriority, isBlocked, isWaiting, areaOf, typeOf,
  priorityLabel, priorityLevels, listLabels, listMembers, createLabel, addLabel, addListed, addPriority, removeLabel, tidyBody, branchFor, startArgs, START_TEXT,
  inProgress, PULL_WORDS, UNIX, COPY_TEXT, CUT_UNREAD } from "./data.js";
import Menu, { token, waiting, take } from "./menu.js";
import * as C from "./controls.js";

const MOD = "issues";

const DRAFTS = "issues.modal-drafts";
const CHANGED = "issues.modal-changed";
const dialogs = new Map();


// Each copy runs its own tasks. Wake the owning copy to do the work with its
// own context, even if the dialog disappears before a write completes.
function inbox() {
  const queue = [];
  let wake;
  return {
    send(job) { queue.push(job); wake?.(); },
    listen(cx) {
      cx.spawn(async cx => {
        for (;;) {
          if (!queue.length) await new Promise(resolve => { wake = resolve; });
          wake = null;
          const job = queue.shift();
          if (!job) return;
          job(cx);
        }
      });
    },
  };
}
const EVERY = 5 * 60 * 1000;
const SETTLE = 5 * 1000;       // after branches move, GitHub takes a moment to close the issues a push names
const KEEP_REFS = 20;          // checkouts whose branches are remembered, to see them move
const KEEP_VIEWS = 60;         // repositories whose chosen view is remembered
const CAPTION = 46;            // width of "Priority" and "Labels" in a card, so that what follows them lines up
const AGE = 24;                // width of a row's age ("13h", "3mo"), so that every title ends at the same place
const INSET = 8;               // where an issue starts: at its group heading's fold mark, not set in under the title
const NO_FILL = "#00000000";
const NO_TITLE = "The title can't be empty.";
// When a menu that M opened last went without giving the keyboard back, and how long after it one
// `focus` from Herdr is not answered (takeKeys()). For every copy of this mod: the menu is another
// copy than the panel, and copies share what a module holds.
let passedAt = 0;
const PASS_FOR = 500;

function load(name, fallback) {
  try { return JSON.parse(localStorage.getItem(name) ?? "null") ?? fallback; } catch { return fallback; }
}

// Everything stored is a convenience: a write the store refuses must not stop the panel.
function store(name, text) {
  try { localStorage.setItem(name, text); } catch (e) { console.log(`issues: couldn't keep ${name}: ${e?.message ?? e}`); }
}

const mac = () => window()?.platform === "macos";

// Cmd+Enter (Ctrl+Enter on Windows and Linux) in a description. The field itself takes it for a line
// break, in place of any selected text, and only then says `submit`: saved from there, that break went
// to GitHub. So the key is bound as deep as the field, which then never gets it, and arrives as the
// command `save`. Herdr drops every binding when keys.json changes: bound again then (`render`).
let boundKeys = null;
const keysMoved = () => boundKeys !== JSON.stringify(keys());
function bindSave(cx) {
  if (!keysMoved()) return;
  cx.bind_keys([{ keystroke: mac() ? "cmd-enter" : "ctrl-enter", action: `${MOD}.save`, context: `mod == ${MOD} > IssueDescription > Input` }]);
  boundKeys = JSON.stringify(keys());
}

// The letter keys of the list, as a Korean keyboard types them.
const HANGUL = { "ㅊ": "c", "ㅐ": "o", "ㅎ": "g", "ㄱ": "r", "ㄴ": "s", "ㅡ": "m" };

// Is a block showing this mod on screen: nothing hidden around it, and every stack around it on its
// child? Null when the layout has no block of this mod, so it was opened some other way (a pane, a window).
function shownInLayout(node, shown = true) {
  if (!node || typeof node !== "object") return null;
  const here = shown && !node.hidden;
  if (node.content?.mod === MOD) return here;
  let found = null;
  for (const c of node.children ?? []) {
    const r = shownInLayout(c, here && (node.type !== "stack" || node.active === c.id));
    if (r) return true;
    if (r === false) found = false;
  }
  return found;
}

// Whether the block is inside the `sheet`, where the panels are drawn bare. Not a prop: views with
// the same props share `localStorage`.
function inSheet(node, inside = false) {
  if (!node || typeof node !== "object") return null;
  const here = inside || node.id === "sheet";
  if (node.content?.mod === MOD) return here;
  for (const c of node.children ?? []) {
    const found = inSheet(c, here);
    if (found !== null) return found;
  }
  return null;
}

export default class Issues extends View {
  init(_props, cx) {
    const p = props(), kind = p?.board ? "board" : "detail", payload = p?.[kind];
    if (payload && typeof payload === "object") {
      this.overlay = p.overlay;
      this.kind = kind;
      this.modalPayload = payload;
    } else if (p?.menu) {
      this.other = new Menu(); this.other.init(cx); this.refocus = p.refocus === true; return;
    }
    // This panel's name for what its menu asks of it (`act`).
    this.panelId = token();
    // Repository → the view chosen for it. `view` is the shown repository's (null: none chosen), and
    // `start` the one it has until then (`startOn`), null before its issues are known. `ranked`:
    // the shown repository has priority labels.
    this.views = load("views", {}); this.view = null; this.start = null; this.ranked = false;
    try { this.collapsed = new Set(JSON.parse(localStorage.getItem("collapsed") ?? "[]")); } catch { this.collapsed = new Set(); }
    this.issues = []; this.repo = null; this.root = null; this.on = null; this.key = null; this.sourceLocation = null;
    // `error`: what failed. `none`: why there is no repository when nothing did ("No folder").
    this.loading = false; this.error = null; this.none = null; this.fetched = 0; this.copied = null;
    this.detail = this.board = null;
    this.parked = new Map();
    // Pending writes are keyed by visit source and issue number, kept
    // across repositories so coming back can't start a second one; the last failure per issue of
    // the shown repository; and the issues whose title and
    // body are being edited (number → { number, title, body, base }), each with a draft of its own.
    this.saving = new Map(); this.failed = new Map(); this.drafts = new Map();
    // A label that isn't in the repository yet is only made after a yes: the question a card shows,
    // { number, name, why, yes(cx) }.
    this.asking = null;
    this.picking = null; this.catalog = null;
    this.conversations = new Map(); this.replies = new Map();
    this.mode = "open"; this.section = "issues"; this.members = null; this.membersError = null; this.membersLoading = false; this.membersTarget = null;
    this.alerts = null; this.alertErrors = {}; this.alertSources = {}; this.alertActionError = null;
    this.alertLoading = false; this.alertSource = null; this.alertState = "pending"; this.alertFilter = "all";
    this.alertPage = {}; this.alertMore = {}; this.alertPageKeys = {}; this.alertTicket = {};
    this.depth = 1; this.more = false;
    this.target = null; this.session = {}; this.ticket = null;
    // Starting an agent on an issue. `startWith`: the agent and the place chosen last ({ agent: its
    // key, place: "tab" | "worktree" }), kept for every repository; null until one is chosen.
    // `choosing`: the card whose chooser is open ({ number, agent, place }). `wary`: an issue an
    // outsider wrote, whose card asks before an agent gets its text ({ number, how, text }: `how` is
    // "start" or "copy", and `text` is what the card shows and, after a yes, what is sent or
    // copied). `agents`: the agents of each
    // machine, once asked (machine → list, or a mark while it is asked). `systems`: whether a
    // machine hands a program its arguments as they are (`literalArgs`). `started`: the issue whose
    // button says so for a moment.
    this.startWith = load("start", null); this.choosing = null; this.wary = null; this.agents = new Map(); this.systems = new Map(); this.started = null;
    // Checkout (`{root, on}`) → its branches as last read, the last looked at last.
    this.refs = new Map();
    this.scroll = ScrollHandle.new(); this.drawn = false;
    // The keyboard: the panel's own handle, and the row the keys act on ({ group, number }, number
    // null for a group's header). That row tracks the handle, and keys go up from it to the panel.
    this.handle = cx.focus_handle(); this.cursor = null;
    // The Group by menu while it is open: { at }, the view the arrow keys are on.
    this.menu = null; this.menuFocus = cx.focus_handle();
    // The search field. While it has text every group starts unfolded, and the ones folded
    // meanwhile are kept apart from the saved ones.
    this.query = InputState.new({ placeholder: "Search" }); this.foldedInSearch = new Set();
    this.query.on("change", (_e, cx) => this.searched(cx));
    this.query.on("submit", (_e, cx) => this.toList(cx));
    if (this.modalPayload) { this.initModal(cx); return; }
    if (checking()) return;
    bindSave(cx);
    this.due(cx);
    cx.timer.every(20000, cx => this.due(cx));
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh") this.refresh(cx, true);
        if (command === "focus") this.takeKeys(cx);
        if (command === "save") this.saveTyped(cx);
      }
    });
  }

  initModal(cx) {
    const payload = this.modalPayload;
    this.modalPayload = null;
    const existing = payload.key && dialogs.get(payload.key);
    if (existing && existing.panel[this.kind] === existing) {
      dialogs.delete(payload.key);
      this.modal = existing;
      existing.view = this;
      this.handle.focus();
      if (this.kind === "board") {
        this.closedScroll = ScrollHandle.new();
        existing.panel.refresh(cx, true, existing.source);
      }
      else {
        existing.panel.restoreDrafts(existing);
        existing.panel.showDetail(existing, cx);
        const issue = existing.panel.detailIssue(existing);
        if (issue) {
          existing.panel.loadLabels(cx);
          existing.panel.loadDiscussion(issue, cx);
        }
      }
      return;
    }
    this.owner = payload.owner;
    this.receipt = null;
    this.sourceLocation = payload.at;
    this.key = payload.at?.key ?? null;
    this.mode = payload.mode ?? "open";
    this.depth = payload.depth ?? 1;
    const board = this.board = {
      key: payload.key, panel: this, owner: payload.owner, source: payload.source, expectedSource: payload.source, session: this.session,
      issues: payload.issues ?? [], depth: this.depth, more: false, jobs: inbox(), redraw: inbox(),
    };
    const d = this.kind === "detail" ? {
      key: payload.key, panel: this, owner: payload.owner, source: payload.source, session: this.session,
      number: payload.number, op: payload.op ?? null, board, jobs: inbox(), redraw: inbox(),
      overlay: this.overlay, view: this,
    } : board;
    if (this.kind === "detail") this.detail = d;
    this.modal = d;
    d.overlay = this.overlay; d.view = this;
    d.jobs.listen(cx); d.redraw.listen(cx);
    this.handle.focus();
    if (this.kind === "board") this.initBoard();
    this.refresh(cx, true, payload.source);
  }

  // A menu goes. One that M opened gives the keyboard back to the list, but not after a click beside
  // it, when the keyboard is for what was clicked, or after a choice the panel does, which says where
  // it goes (`back`, menu.js, and `act`).
  async close() {
    if (this.overlay) {
      const d = this.modal;
      if (d?.panel !== this) d?.panel.detachDialog(this.kind, d);
      else if (d) {
        if (d.owner && d.owner !== this.panelId) {
          if (this.kind === "detail") this.shareDrafts(d);
          setShared(`${MOD}.modal-close:${d.owner}`, { key: d.key, kind: this.kind, at: Date.now() });
        }
        this.detachDialog(this.kind, d);
      }
      return;
    }
    if (!this.other) {
      this.session = {};
      this.dismissDialog("detail");
      this.dismissDialog("board");
      return;
    }
    if (!this.refocus) return;
    if (!this.other.back) { passedAt = Date.now(); return; }
    passedAt = 0;
    // With the panel off the screen no copy hears the command, and Herdr shows an error.
    if (shownInLayout(layout()) || panes().some(p => p.mod === MOD && p.tab === focused()?.tab)) run(`${MOD}.focus`);
  }

  // The command `focus`. Herdr sends it too: when `pane.go` comes to the panel, and from then on each
  // time a popup or a dialog closes. The one it sends as a menu goes that did not give the keyboard
  // back is not answered: it could come after a field or a dialog took the keyboard.
  takeKeys(cx) {
    if (this.detail || this.board) return;
    const passed = Date.now() - passedAt < PASS_FOR;
    passedAt = 0;
    if (passed) return;
    this.handle.focus();
    cx.notify();
  }

  // Turned on, on screen, and Herdr the active app.
  shown() {
    return window()?.visible !== false && window()?.active !== false && shownInLayout(layout()) !== false;
  }

  // Otherwise the panel runs nothing, not even for a new folder; `render` calls this once it is again.
  due(cx) {
    this.wasShown = this.shown();
    if (!this.wasShown) return;
    if ((location()?.key ?? null) !== this.key || !this.fetched || Date.now() - this.fetched > EVERY) this.refresh(cx);
    else this.checkRefs(cx);
  }

  // A commit, merge, pull or push moves a branch: refresh after it settles, so an
  // issue closed by it goes without waiting for the next read. Only `git` runs here, not `gh`;
  // a move while the panel was hidden is seen when it shows again.
  checkRefs(cx) {
    const { root, on } = this, at = JSON.stringify({ root, on });
    if (!root || this.refsChecking) return;
    this.refsChecking = true;
    cx.spawn(async cx => {
      try {
        const r = await exec("git", ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes"], { cwd: root, on });
        if (r.code !== 0) return;
        const seen = this.refs.get(at);
        if (seen !== undefined && seen !== r.stdout) {
          await cx.sleep(SETTLE);
          // Hidden or on another project meanwhile: not noted, so found again once this one shows.
          if (!this.shown()) { this.wasShown = false; return; }
          if (location()?.key !== this.key || JSON.stringify({ root: this.root, on: this.on }) !== at) return;
          this.refresh(cx, true);
        }
        this.refs.delete(at);
        this.refs.set(at, r.stdout);
        if (this.refs.size > KEEP_REFS) this.refs.delete(this.refs.keys().next().value);
      } catch {
        // git couldn't run or the machine is away: the timed read still comes
      } finally {
        this.refsChecking = false;
      }
    });
  }

  resetSource(keepBoard = false) {
    this.dismissDialog("detail");
    if (keepBoard && this.board) {
      this.board.issues = []; this.board.more = false;
    } else this.dismissDialog("board");
    // Keep modal drafts across a temporary disconnect or focus change, but
    // restore only to this exact terminal, checkout, host and repository.
    this.stopEditing(0);
    if (this.target && (this.drafts.size || this.replies.size)) {
      this.parked.set(this.target.key, { drafts: this.drafts, replies: this.replies });
      this.drafts = new Map();
      this.replies = new Map();
    }
    this.session = {};
    if (keepBoard && this.board) {
      this.board.source = undefined;
      this.board.session = this.session;
    }
    this.target = this.repo = this.root = this.on = this.catalog = null;
    this.members = this.membersError = this.membersTarget = null; this.membersLoading = false;
    this.resetAlerts();
    this.issues = []; this.ranked = this.more = false; this.depth = 1;
    this.failed.clear(); this.conversations.clear();
    this.stopPicking(); this.clearSearch();
    this.view = this.start = this.cursor = this.menu = null;
    this.started = this.copied = this.asking = this.choosing = this.wary = null;
    if (!keepBoard) this.sourceLocation = null;
    this.scroll.scroll_to_item(0);

  }

  refresh(cx, force = false, expectedSource = null) {
    const at = location() ?? ((this.board || this.detail) ? this.sourceLocation : null), key = at?.key ?? null;
    if (key !== this.key) this.resetSource();
    else if (this.loading && !force) return;
    this.key = key;
    this.sourceLocation = at;
    const ticket = this.ticket = {};
    this.loading = !!at; this.fetched = Date.now();
    this.none = at ? null : "Focus a terminal on a connected machine.";
    this.error = null;
    this.redrawBoard();
    cx.notify();
    if (!at) return;
    let session = this.session;
    const current = () => this.session === session && this.ticket === ticket && this.sourceLive(at);
    cx.spawn(async cx => {
      let connected = false;
      try {
        // A client lives for this visit. A separate ticket orders overlapping refreshes.
        const target = await connect(at, () => this.session === session &&
          (connected || this.ticket === ticket) && this.sourceLive(at), expectedSource);
        if (!current()) return;
        if (this.target && target.key !== this.target.key) {
          this.resetSource();
          session = this.session;
          this.sourceLocation = at;
        }
        const parked = this.parked.get(target.key);
        if (parked) {
          this.drafts = parked.drafts;
          this.replies = parked.replies;
          this.parked.delete(target.key);
        }
        connected = true;
        this.target = target; this.root = target.root; this.on = target.on;
        this.repo = target.host + "/" + target.path;
        this.view = this.views[this.repo] ?? null;
        if (this.section === "alerts") this.loadAlerts(cx);
        const board = this.board;
        if (board) board.source = target.key;
        const states = board ? ["open", "closed"] : [this.mode];
        const results = [];
        for (const state of states) {
          results.push(await fetchIssues(target, state, board?.depth ?? this.depth));
          if (!current()) return;
        }
        if (board) {
          board.issues = [...new Map(results.flatMap(r => r.issues).map(i => [i.number, i])).values()];
          board.more = results.some(r => r.more);
        }
        // Keep the original list at its own page depth. At equal depths the
        // matching lane is already a fresh list, including any state changes.
        if (!board || board.depth === this.depth) {
          const list = results[states.indexOf(this.mode)];
          this.issues = list.issues;
          this.more = list.more;
          this.ranked = list.ranked;
          this.startOn(this.ranked, this.issues);
        }
        if (force) this.catalog = null;
        if (this.detail) {
          const i = this.loaded().find(i => i.number === this.detail.number);
          if (!i) this.dismissDialog("detail");
          else {
            this.restoreDrafts(this.detail);
            this.loadLabels(cx);
            this.loadDiscussion(i, cx);
          }
        }
      } catch (e) {
        if (current()) {
          if (!connected) this.resetSource(true);
          this.error = e.message;
        }
      } finally {
        if (this.ticket === ticket) {
          this.loading = false;
          this.fetched = sameLocation(at) ? Date.now() : 0;
          this.redrawBoard();
          this.redrawDetail();
          cx.notify();
        }
      }
    });
  }

  switchSection(section, cx) {
    if (this.detail || this.board || this.section === section) return;
    this.section = section;
    if (section === "members") this.loadMembers(cx);
    if (section === "alerts") this.loadAlerts(cx);
    cx.notify();
  }

  resetAlerts() {
    this.alertTicket = {};
    this.alerts = null; this.alertErrors = {}; this.alertSources = {}; this.alertActionError = null;
    this.alertLoading = false; this.alertSource = null;
    this.alertPage = {}; this.alertMore = {}; this.alertPageKeys = {};
  }
  switchAlertState(state, cx) {
    if ((state !== "pending" && state !== "done") || state === this.alertState) return;
    this.alertState = state;
    this.alerts = [];
    this.alertSource = null;
    this.alertPage = {}; this.alertMore = {}; this.alertPageKeys = {};
    this.loadAlerts(cx, true);
  }

  switchAlertFilter(filter, cx) {
    if ((filter !== "all" && filter !== "mentions") || filter === this.alertFilter) return;
    this.alertFilter = filter;
    cx.notify();
  }

  loadAlerts(cx, force = false) {
    const target = this.target, at = this.sourceLocation, session = this.session;
    if (!target || !at || (!force && this.alertLoading)) return;
    const more = Object.values(this.alertMore).some(Boolean);
    if (!force && this.alertSource === target.key && this.alerts !== null && !more) return;
    const reset = force || this.alertSource !== target.key || this.alerts === null;
    const pages = reset ? {} : Object.fromEntries(Object.entries(this.alertMore)
      .map(([id, available]) => [id, available ? this.alertPage[id] + 1 : null]));
    if (reset) {
      this.alertPageKeys = {};
      if (this.alertSource !== target.key || this.alerts === null) this.alerts = [];
    }
    const ticket = this.alertTicket = {};
    const current = () => this.target?.key === target.key && this.session === session &&
      this.alertTicket === ticket && this.sourceLive(at);
    this.alertLoading = true;
    this.alertActionError = null;
    this.alertErrors = {};
    cx.notify();
    cx.spawn(async cx => {
      try {
        const sources = await connectAlertSources(at, current);
        if (!current()) return;
        this.alertSources = Object.fromEntries(sources.map(source =>
          [source.id, { provider: source.provider, host: source.host, target: source.target }]));
        const results = await fetchAlertProviders(sources, pages, this.alertState);
        if (!current()) return;
        const byId = new Map((this.alerts ?? []).map(alert => [`${alert.provider}:${alert.host}:${alert.id}`, alert]));
        for (const result of results) {
          this.alertErrors[result.id] = result.error;
          if (result.error || result.page === null) continue;
          const pageKeys = this.alertPageKeys[result.id] ?? (this.alertPageKeys[result.id] = new Set());
          const repeated = result.pageKey && pageKeys.has(result.pageKey);
          if (result.pageKey) pageKeys.add(result.pageKey);
          if (result.page === 1) {
            for (const [key, alert] of byId) {
              if (alert.provider === result.provider && alert.host === result.host) byId.delete(key);
            }
          }
          if (!repeated) for (const alert of result.alerts) byId.set(`${alert.provider}:${alert.host}:${alert.id}`, alert);
          this.alertPage[result.id] = result.page;
          this.alertMore[result.id] = result.more && !repeated;
        }
        this.alerts = [...byId.values()];
        this.alertSource = target.key;
      } catch (error) {
        if (current()) this.alertActionError = error.message;
      } finally {
        if (current()) {
          this.alertLoading = false;
          cx.notify();
        }
      }
    });

  }
  alertsView(t) {
    const alerts = this.alerts ?? [];
    const row = alert => {
      const kind = alert.activity.replaceAll("_", " ");
      const targetType = typeof alert.targetType === "string"
        ? alert.targetType.replace(/([a-z])([A-Z])/g, "$1 $2") : "Issue";
      const hasNumber = Number.isSafeInteger(alert.number) && alert.number > 0;
      const time = Number.isFinite(alert.updated) ? age(alert.updated) : "";
      const detail = [alert.provider === "GitLab" && targetType,
        alert.provider === "GitLab" && (alert.state === "done" ? "Done" : "Pending"), kind, alert.host, alert.repository,
        alert.author && "@" + alert.author, time && "updated " + time].filter(Boolean).join(" · ");
      const name = alert.provider === "GitLab"
        ? `Open ${targetType}${hasNumber ? ` #${alert.number}` : ""}: ${alert.title}`
        : `Open issue #${alert.number}: ${alert.title}`;
      return C.control(t, `alert-${alert.provider.toLowerCase()}-${alert.host}-${alert.id}`,
        cx => this.openAlert(alert.url, cx),
        { name, hover: s => s.bg(t.hover) })
        .w_full().min_w(0).p(9).rounded(7).border_1().border_color(t.border).items_start()
        .on_mouse_down("right", (_e, cx) => { this.alertMenu(alert); cx.notify(); })
        .child(v_flex().min_w(0).gap(3)
          .child(h_flex().min_w(0).items_center().gap(6)
            .child(div().flex_none().text_size(10).text_color(t.accent)
              .child(hasNumber ? `#${alert.number}` : targetType))
            .child(div().flex_1().min_w(0).truncate().font_medium().child(alert.title)))
          .child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(detail))
          .when(typeof alert.body === "string" && alert.body, el => el.child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(alert.body))));
    };
    const providers = [
      { id: "github", title: "GitHub notifications", none: "No unread issue notifications." },
      { id: "gitlab", title: "GitLab Todos", none: "No pending GitLab Todos." },
    ];
    return v_flex().id("issues-alerts").flex_1().min_h(0).overflow_y_scroll().p(8).gap(8)
      .when(this.alertActionError, el => el.child(C.message(t, this.alertActionError, true)))
      .when(this.alertLoading && alerts.length > 0, el => el.child(C.message(t, "Refreshing alerts…")))
      .children(providers.map(provider => {
        const label = provider.id === "github" ? "GitHub" : "GitLab";
        const rows = alerts.filter(alert => alert.provider === label &&
          (provider.id !== "gitlab" || this.alertFilter !== "mentions" || alert.activity === "mentioned")).sort((a, b) => {
          const aTime = a.updated, bTime = b.updated;
          if (!Number.isFinite(aTime)) return Number.isFinite(bTime) ? 1 : 0;
          if (!Number.isFinite(bTime)) return -1;
          return bTime - aTime;
        });
        const errors = Object.entries(this.alertErrors).filter(([id, error]) =>
          error && this.alertSources[id]?.provider === label);
        const none = provider.id === "gitlab" && this.alertState === "done"
          ? "No completed GitLab Todos." : provider.none;
        const selectors = h_flex().flex_wrap().items_center().gap(8)
          .child(h_flex().items_center().gap(3)
            .child(div().text_size(10).text_color(t.dim).child("State"))
            .children(["pending", "done"].map(state => C.tool(t, `alert-state-${state}`,
              state === "pending" ? "Pending" : "Done", cx => this.switchAlertState(state, cx),
              { on: this.alertState === state }))))
          .child(h_flex().items_center().gap(3)
            .child(div().text_size(10).text_color(t.dim).child("Activity"))
            .children(["all", "mentions"].map(filter => C.tool(t, `alert-filter-${filter}`,
              filter === "all" ? "All" : "Mentions", cx => this.switchAlertFilter(filter, cx),
              { on: this.alertFilter === filter }))));
        return v_flex().flex_none().gap(5)
          .child(div().font_medium().text_size(12).child(provider.title))
          .when(provider.id === "gitlab", el => el.child(selectors))
          .children(errors.map(([id, error]) =>
            C.message(t, `${this.alertSources[id]?.host ? this.alertSources[id].host + ": " : ""}${error}`, true)))
          .when(!errors.length && !rows.length, el => el.child(C.message(t,
            this.alertLoading ? `Loading ${provider.title.toLowerCase()}…` : none)))
          .children(rows.map(row));
      }))
      .when(Object.values(this.alertMore).some(Boolean), el => el.child(C.button(t, "more-alerts", "Load more",
        cx => this.loadAlerts(cx), { place: "panel", off: this.alertLoading })));
  }

  openAlert(url, cx) {
    try { cx.open_url(url); } catch { this.alertActionError = "Unable to open link."; cx.notify(); }
  }

  loadMembers(cx, force = false) {
    const target = this.target, session = this.session;
    if (!target || this.membersLoading || (!force && this.membersTarget === target && this.members !== null)) return;
    this.membersTarget = target;
    this.membersLoading = true;
    this.membersError = null;
    cx.spawn(async cx => {
      try {
        const members = await listMembers(target);
        if (this.target === target && this.session === session) this.members = members;
      } catch (e) {
        if (this.target === target && this.session === session) this.membersError = e.message;
      } finally {
        if (this.target === target && this.session === session) {
          this.membersLoading = false;
          cx.notify();
        }
      }
    });
  }

  membersView(t) {
    const rows = this.members ?? [];
    return v_flex().id("issues-members").flex_1().min_h(0).overflow_y_scroll().p(12).gap(6)
      .when(this.membersLoading, el => el.child(C.message(t, "Loading project members…")))
      .when(Boolean(this.membersError), el => el.child(C.message(t, this.membersError, true)))
      .when(!this.membersLoading && !this.membersError && rows.length === 0, el => el.child(C.message(t, "No project members found.")))
      .children(rows.map(member => h_flex().flex_none().min_h(34).items_center().gap(8).px(10).rounded(6).border_1().border_color(t.border)
        .child(div().flex_1().min_w(0).child(div().truncate().font_medium().child(member.name))
          .child(div().truncate().text_color(t.dim).text_size(11).child("@" + member.username)))
        .child(div().flex_none().text_color(t.dim).child(member.role))));
  }


  switchMode(mode, cx) {
    if (this.detail || this.board) return;
    if (mode === "board") return this.openBoard(cx);
    this.mode = mode; this.depth = 1; this.menu = null;
    this.issues = []; this.more = false; this.cursor = this.start = this.asking = null;
    this.scroll.scroll_to_item(0);
    this.refresh(cx, true);
  }

  // The view a repository has until one is chosen: Priority with priority labels, else Flow when an
  // issue waits or is blocked (it then has more than one group), else Type. Settled once per visit
  // to a repository: the view doesn't change under the pointer when the repository gets its first
  // priority label, or an issue its first blocker.
  startOn(ranked, issues) {
    this.start ??= ranked ? "priority" : this.mode === "open" && issues.some(isWaiting) ? "flow" : "type";   // waiting: blocked, split, or in progress
  }

  setView(view, cx) {
    this.view = view;
    this.closeMenu(cx);
    if (this.repo) {
      delete this.views[this.repo];
      this.views[this.repo] = view;
      for (const repo of Object.keys(this.views).slice(0, -KEEP_VIEWS)) delete this.views[repo];
      store("views", JSON.stringify(this.views));
    }
    cx.notify();
  }

  // The groups folded now, as `view:group`: the saved ones, or a search's own.
  folded() {
    return this.query.value().trim() ? this.foldedInSearch : this.collapsed;
  }

  fold(k, on) {
    const set = this.folded();
    if (on) set.add(k); else set.delete(k);
    if (set === this.collapsed) store("collapsed", JSON.stringify([...set]));
  }

  // The search text changed: start again at the top of the list.
  searched(cx) {
    if (!this.query.value().trim()) this.foldedInSearch.clear();
    this.scroll.scroll_to_item(0);
    cx.notify();
  }

  clearSearch() {
    if (this.query.value()) this.query.set_value("");
    this.foldedInSearch.clear();
  }

  // Escape in the search field: clear it, or leave it when it is empty.
  searchKey(key, cx) {
    if (key !== "escape") return false;
    if (this.query.value()) { this.clearSearch(); this.searched(cx); } else this.query.blur();
    return true;
  }

  // A key in the open Group by menu: ↑/↓ move, Enter chooses (Escape is the popover's). True when taken.
  menuKey(key, views, cx) {
    if (!this.menu) return false;
    const at = Math.max(0, views.findIndex(v => v.id === this.menu.at)), n = views.length;
    if (key === "down") this.menu.at = views[(at + 1) % n].id;
    else if (key === "up") this.menu.at = views[(at + n - 1) % n].id;
    else if (key === "enter") this.setView(views[at].id, cx);
    else return false;
    cx.notify();
    return true;
  }

  searchField(t) {
    return div().id("issues-search").flex_1().min_w(0)
      .tooltip("Search titles, numbers, labels and assignees (#12 for a number, @name for an assignee)")
      .on_key_down((e, cx) => { if (this.searchKey(e.key, cx)) cx.stop_propagation(); })
      .child(C.filter(t, this.query, { clear: cx => { this.clearSearch(); this.searched(cx); this.query.focus(); } }));
  }

  // What the list shows, top to bottom: { g } for a group's header and { g, i } for an issue. Their
  // places are the list's children, so an index here is one to scroll to.
  rows() {
    const folded = this.folded(), out = [];
    for (const g of grouped(this.shownView, search(this.issues, this.query.value()))) {
      out.push({ g });
      if (!folded.has(`${this.shownView}:${g.id}`)) for (const i of g.issues) out.push({ g, i });
    }
    return out;
  }

  // A row in its frame. The frame of the row the keys act on holds the keyboard, and has a background only
  // while it does (the app draws that by itself: the panel isn't drawn again when the keyboard leaves).
  // The frame, not the row: Enter and Space on the element that holds the keyboard also count as a
  // click on it, which would trigger the same action twice.
  framed(id, row, active, t) {
    const frame = div().id(`row-${id}`).flex_none().rounded(6).child(row);
    if (active) frame.track_focus(this.handle).focus(s => s.bg(t.selected));
    return frame;
  }

  // A click on a row: the keys go on from it.
  clicked(g, i) {
    this.cursor = { group: g.id, number: i?.number ?? null };
    this.handle.focus();
  }

  // Where the keyboard is among the rows: its own row, else the same issue in another group (after
  // another view was chosen), else its group's header, else the first row.
  at(rows) {
    const c = this.cursor;
    if (!c) return 0;
    const own = rows.findIndex(r => r.g.id === c.group && (r.i?.number ?? null) === c.number);
    if (own >= 0) return own;
    const same = c.number === null ? -1 : rows.findIndex(r => r.i?.number === c.number);
    return Math.max(0, same >= 0 ? same : rows.findIndex(r => r.g.id === c.group));
  }

  moveTo(rows, index) {
    const r = rows[index];
    if (!r) return;
    this.cursor = { group: r.g.id, number: r.i?.number ?? null };
    this.scroll.scroll_to_item(index);
  }

  // From the search field to the list: its first issue.
  toList(cx) {
    const rows = this.rows();
    this.handle.focus();
    this.moveTo(rows, rows.findIndex(r => r.i));
    cx.notify();
  }

  // Give the keyboard back to the pane it came from.
  leave() {
    const f = focused();
    if (f?.pane) {
      run("pane.focus", { pane: f.pane });
      if (panes().some(p => p.pane === f.pane && p.mod === "file-editor")) run("file-editor.focus");
    } else if (f?.terminal) run("pane.focus", { terminal: f.terminal });
  }

  // A key for the list. Only while the panel itself has the keyboard: a text field or the Group by
  // menu in it keeps its own keys, and one with ⌘, Ctrl or Alt is a shortcut of the app.
  listKey(e, cx) {
    const m = e.modifiers ?? {};
    if (this.detail || this.board || !this.handle.is_focused() || m.platform || m.control || m.alt) return;
    const key = HANGUL[e.key] ?? e.key, rows = this.rows(), at = this.at(rows), { g, i } = rows[at] ?? {};
    const folded = g && this.folded().has(`${this.shownView}:${g.id}`);
    const moving = ["up", "down", "left", "right", "home", "end"].includes(key);
    if (e.is_held && !moving) return cx.stop_propagation();   // once a press: no row of browser tabs
    if (key === "escape") this.leave();
    else if (key === "/") this.query.focus();
    else if (key === "g") this.openMenu(cx);
    else if (key === "r") this.refresh(cx, true);
    else if (!g) return;
    else if (key === "up" && at === 0) this.query.focus();
    else if (key === "up") this.moveTo(rows, at - 1);
    else if (key === "down") this.moveTo(rows, Math.min(rows.length - 1, this.cursor ? at + 1 : at));
    else if (key === "home") this.moveTo(rows, 0);
    else if (key === "end") this.moveTo(rows, rows.length - 1);
    else if (key === "enter" || key === "space" || (key === "right" && (i || folded)) || (key === "left" && (!i && !folded))) {
      this.moveTo(rows, at);
      if (i) this.openDetail(i, cx); else this.toggle(g.id, cx);
    } else if (key === "left" && i) this.moveTo(rows, rows.findIndex(r => r.g === g));
    else if (key === "s" && i) this.openDetail(i, cx, "start");
    else if (key === "c" && i) this.copyForAgent(i, cx);
    else if (key === "o" && i) this.open(i.url, cx);
    else if (key === "m" && i) { this.moveTo(rows, at); this.issueMenu(g, i, true); }
    else if (!moving) return;
    cx.stop_propagation();
    cx.notify();
  }

  // Open the Group by menu from the keyboard, which goes back to the list once it closes.
  openMenu(cx) {
    this.menu = { at: this.shownView, back: true };
    cx.timer.after(40, () => { if (this.menu) this.menuFocus.focus(); });
    cx.notify();
  }

  closeMenu(cx) {
    const back = this.menu?.back;
    this.menu = null;
    if (back) cx.timer.after(40, () => { if (!this.menu && !this.board && !this.detail) this.handle.focus(); });
    cx.notify();
  }

  // "Group by <view>", and the menu of views it opens.
  groupBy(views, view, t) {
    const { label } = views.find(v => v.id === view);
    const words = h_flex().gap(5).items_center().child(div().text_color(t.muted).child("Group by")).child(div().font_medium().child(label));
    const button = C.dropdown(t, "group-by", words, null, { open: Boolean(this.menu), name: `Group by ${label}` });
    const list = C.choices(t, "group-by-menu", views.map(v => [v.id, v.label]), view, (id, cx) => this.setView(id, cx), { at: this.menu?.at })
      .track_focus(this.menuFocus).w(150).mt(4)
      .on_key_down((e, cx) => { if (this.menuKey(e.key, views, cx)) cx.stop_propagation(); });
    return Popover.new("group-by-popover").anchor("top_left").open(Boolean(this.menu)).track_focus(this.menuFocus)
      .on_open_change((open, cx) => { if (!open) return this.closeMenu(cx); this.menu = { at: view }; cx.notify(); })
      .trigger(button).content(list);
  }

  toggle(group, cx) {
    const k = `${this.shownView}:${group}`;
    this.fold(k, !this.folded().has(k));
    cx.notify();
  }

  // The panel owns both dialogs' work. In particular a card click must
  // create the detail's job listener here, never in the shorter-lived board.
  // The modal payload also supports a separate view instance with no shared
  // module globals; same-instance dialogs retain their task-owning controller.
  openDialog(kind, cx, state) {
    const d = this[kind] = {
      key: token(), panel: this, owner: this.panelId, source: this.target?.key,
      expectedSource: this.target?.key, session: this.session, depth: this.depth,
      issues: kind === "board" ? [] : undefined, more: false,
      jobs: inbox(), redraw: inbox(), view: null, ...state,
    };
    d.jobs.listen(cx);
    dialogs.set(d.key, d);
    const payload = {
      key: d.key, owner: d.owner, at: this.sourceLocation, source: d.source,
      mode: this.mode, depth: state.depth ?? this.depth, ...(kind === "detail" ? {
        number: state.number, op: state.op, issues: this.loaded(),
      } : {}),
    };
    try {
      d.overlay = openOverlay({ mod: MOD, kind: "dialog", modal: true,
        width: kind === "board" ? 0.92 : 0.86, height: 0.90, props: { [kind]: payload } });
      return true;
    } catch (e) {
      this.detachDialog(kind, d);
      this.error = kind === "board" ? "Unable to open the issue board." : "Unable to open issue details.";
      this.redrawBoard();
      cx.notify();
      return false;
    }
  }

  openBoard(cx) {
    const at = location() ?? this.sourceLocation, key = at?.key ?? null;
    if (this.key && this.key !== key) return;
    this.key = key;
    this.sourceLocation = at;
    this.openDialog("board", cx, { depth: this.depth });
  }

  boardLive(b) {
    return this.board === b && this.session === b.session &&
      this.key === (this.sourceLocation?.key ?? null) &&
      (this.target?.key === b.source || (!this.target && this.loading && b.expectedSource === b.source));
  }

  loaded() { return this.board?.issues ?? this.issues; }

  openDetail(i, cx, op = null, board = null) {
    if (this.detail || this.board !== board || !this.live() || !this.loaded().includes(i)) return;
    this.openDialog("detail", cx, { number: i.number, op });
  }

  detailIssue(d) {
    if (!d || this.detail !== d || this.session !== d.session || !this.live() || this.target.key !== d.source) return null;
    return this.loaded().find(i => i.number === d.number);
  }

  showDetail(d, cx) {
    const i = this.detailIssue(d);
    if (!i) return;
    const edit = this.drafts.get(i.number), reply = this.replies.get(i.number);
    if (edit?.saved) this.editFields(edit, edit.saved);
    if (reply?.saved) this.replyField(reply, reply.saved.body);
    if (d.op === "edit") this.startEditing(i, cx);
    if (d.op === "labels") this.startPicking(i, cx);
    if (d.op === "start") this.begin(i, cx);
    if (d.op === "copy") this.copyForAgent(i, cx);
  }

  redrawDetail() {
    const d = this.detail;
    d?.redraw.send(cx => { if (this.detail === d) cx.notify(); });
  }

  redrawBoard(card = null) {
    const b = this.board;
    b?.redraw.send(cx => {
      if (!this.boardLive(b)) return;
      if (card && !this.detail) C.focusControl(b.view, card, cx);
      cx.notify();
    });
  }


  syncModalClose() {
    const key = `${MOD}.modal-close:${this.panelId}`, event = shared(key);
    if (!event) return;
    setShared(key, null);
    const d = this[event.kind];
    if (d?.key === event.key) {
      d.overlay = null;
      this.detachDialog(event.kind, d);
    }
  }

  dismissDialog(kind) {
    const d = this[kind];
    if (!d) return;
    this.detachDialog(kind, d);
    if (d.overlay) closeOverlay(d.overlay);
  }

  // Also runs for native dismissal. Detach synchronously so a delayed
  // close callback can never operate on the replacement dialog's fields.
  detachDialog(kind, d) {
    if (this[kind] !== d) return;
    this[kind] = null;
    dialogs.delete(d.key);

    if (kind === "detail") {
      this.parkDrafts(d.number);
      this.copied = this.started = null;
    } else {
      this.dismissDialog("detail");
      d.view?.query?.release();
    }
    d.redraw.send(null);
    // Drain submitted work on the panel before retiring this listener.
    d.jobs.send(cx => {
      if (this.session !== d.session) return;
      if (kind === "board" && !this.board && (this.loading || this.depth !== d.depth)) {
        this.refresh(cx, true, d.source);
      }
      if (!this.detail && this.live()) {
        if (this.board) this.redrawBoard(this.board === d.board ? "card-" + d.number : null);
        else this.handle.focus();
      }
      cx.notify();
    });
    d.jobs.send(null);
  }



  draftKey(source, number) { return `${DRAFTS}:${JSON.stringify([source, number])}`; }

  shareDrafts(d) {
    const edit = this.drafts.get(d.number), reply = this.replies.get(d.number);
    if (!edit && !reply) return;
    setShared(this.draftKey(d.source, d.number), {
      edit: edit && { title: edit.title?.value() ?? edit.saved?.title ?? "", body: edit.body?.value() ?? edit.saved?.body ?? "", base: edit.base },
      reply: reply && { thread: reply.thread, body: reply.body?.value() ?? reply.saved?.body ?? "" },
    });
  }

  restoreDrafts(d) {
    const key = this.draftKey(d.source, d.number), saved = shared(key);
    if (!saved) return;
    setShared(key, null);
    if (saved.edit) {
      const edit = { number: d.number, base: saved.edit.base, saved: { title: saved.edit.title, body: saved.edit.body } };
      this.drafts.set(d.number, edit);
      this.editFields(edit, edit.saved);
    }
    if (saved.reply) {
      const reply = { thread: saved.reply.thread, saved: { body: saved.reply.body } };
      this.replies.set(d.number, reply);
      this.replyField(reply, reply.saved.body);
    }
  }

  parkDrafts(number) {
    this.stopPicking();
    this.stopStarting(number);
    this.stopAsking(number);
    for (const draft of [this.drafts.get(number), this.replies.get(number)]) {
      if (!draft?.body) continue;
      draft.saved = { title: draft.title?.value(), body: draft.body.value() };
      draft.title?.release();
      draft.body.release();
      draft.title = draft.body = null;
    }
  }

  id(number) { return JSON.stringify([this.target?.key, number]); }

  // Old controls may still deliver a click after focus changed, even on #1 of
  // another project. A reply or edit must also belong to this exact visit.
  sourceLive(at) {
    return this.key === at?.key && (sameLocation(at) ||
      Boolean((this.board || this.detail) && this.sourceLocation?.key === at?.key));
  }

  live() { return this.target && this.sourceLive(this.sourceLocation); }

  write(i, kind, cx, work, done = () => {}) {
    const target = this.target, session = this.session, number = i?.number ?? 0, id = this.id(number);
    if (!this.live() || (i && !this.loaded().includes(i)) || this.saving.has(id)) return;
    this.stopAsking(number);
    this.saving.set(id, kind); this.failed.delete(number); this.receipt = null; cx.notify();
    const current = () => session === this.session && this.live() && this.target.key === target.key;
    const detail = this.detail;
    const submit = cx => cx.spawn(async cx => {
      let refresh = true;
      try {
        if (!current()) return;
        const result = await work(target);
        if (current()) {
          refresh = done(result) !== false;
          if (this.owner && this.owner !== this.panelId) setShared(CHANGED, { source: target.key, at: Date.now() });
          if (this.detail !== detail || detail?.number !== number) this.stopAsking(number);
        }
      } catch (e) {
        if (current()) {
          const message = e.message + " Check the provider before retrying.";
          this.failed.set(number, message);
          if (number && this.detail?.number !== number) this.error = "#" + number + " · " + message;
          // A label operation can have multiple steps. Other failed writes
          // leave the form alone, even if the machine went offline.
          refresh = kind === "priority" || kind === "labels";
        }
      } finally {
        this.saving.delete(id);
        this.redrawBoard();
        if (current() && refresh) this.refresh(cx, true, target.key);
        this.redrawDetail();
        cx.notify();
      }
    });
    if (detail) detail.jobs.send(submit);
    else submit(cx);
  }

  stopAsking(number) {
    if (this.asking?.number === number) this.asking = null;
  }

  setPriority(i, priority, cx, create = false) {
    if (priority === i.priority) return;
    this.write(i, "priority", cx, target => setPriority(target, i.number, priority, create), label => {
      if (label?.missing) {
        this.asking = { number: i.number, name: label.missing, why: "It has no priority labels yet.", yes: cx => this.setPriority(i, priority, cx, true) };
        return false;
      }
    });
  }

  // The label picker of a card: the repository's labels (read once per repository, and again on ↻),
  // filtered by what is typed; a click adds or removes one, Enter adds the one typed in full or asks to
  // create it. A priority the repository has is set with the row above.
  startPicking(i, cx) {
    if (!this.live() || !this.loaded().includes(i)) return;
    this.stopPicking();
    const filter = InputState.new({ placeholder: "Filter, or a new label name" });
    const picking = this.picking = { number: i.number, filter, text: "" };
    filter.on("change", (_e, cx) => { picking.text = filter.value(); this.stopAsking(picking.number); cx.notify(); });
    filter.on("submit", (_e, cx) => {
      const issue = this.loaded().find(x => x.number === picking.number);
      const [first] = this.choices(picking), typed = picking.text.trim();
      if (this.picking !== picking || !issue || !typed || !Array.isArray(this.labels())) return;
      if (first?.exact) { if (!issue.names.includes(first.label.name)) this.toggleLabel(issue, first.label, cx); }
      else if (!this.hasLabel(typed)) this.askLabel(issue, typed, cx);
    });
    this.detail.jobs.send(cx => { if (this.picking === picking) this.loadLabels(cx); });
    cx.timer.after(40, () => { if (this.picking === picking) filter.focus(); });
    cx.notify();
  }

  stopPicking() {
    if (!this.picking) return;
    this.stopAsking(this.picking.number);
    this.picking.filter.release();
    this.picking = null;
  }

  labels() { return this.catalog?.labels; }

  loadLabels(cx) {
    if (!this.live() || (this.catalog && !this.catalog.error)) return;
    const target = this.target, reading = this.catalog = {};
    cx.spawn(async cx => {
      try { reading.labels = await listLabels(target); }
      catch (e) { reading.error = e.message; }
      if (this.catalog === reading) { this.redrawDetail(); cx.notify(); }
    });
  }

  // Does the repository have a label of this name, as last read? GitHub's names ignore case.
  hasLabel(name) {
    const all = this.labels();
    return Array.isArray(all) && all.some(l => l.name.toLowerCase() === name.toLowerCase());
  }

  // The labels to show in a picker, priority labels left out: matches of the typed text first.
  choices(picking) {
    const all = this.labels();
    if (!Array.isArray(all)) return [];
    const q = picking.text.trim().toLowerCase();
    return all.filter(l => !isPriority(l.name) && (!q || l.name.toLowerCase().includes(q)))
      .map(l => ({ label: l, exact: l.name.toLowerCase() === q }))
      .sort((a, b) => b.exact - a.exact || (q ? a.label.name.toLowerCase().indexOf(q) - b.label.name.toLowerCase().indexOf(q) : 0));
  }

  toggleLabel(i, label, cx) {
    const has = i.names.includes(label.name);
    this.write(i, "labels", cx, target => (has ? removeLabel : addListed)(target, i.number, label.name));
  }

  askLabel(i, name, cx) {
    if (!this.live() || !this.loaded().includes(i) || this.saving.has(this.id(i.number))) return;
    this.asking = { number: i.number, name, why: null, yes: cx => this.newLabel(i, name, cx) };
    cx.notify();
  }

  newLabel(i, name, cx) {
    const picking = this.picking;
    this.write(i, "labels", cx, async target => {
      await createLabel(target, { name });
      await (isPriority(name) ? addPriority : addLabel)(target, i.number, name);
    }, () => {
      if (picking && this.picking === picking && picking.filter.value().trim() === name) { picking.filter.set_value(""); picking.text = ""; }
    });
  }

  startEditing(i, cx) {
    if (!this.live() || (i.number && !this.loaded().includes(i)) || this.drafts.has(i.number)) return;
    const draft = { number: i.number, base: { title: i.title, body: i.body } };
    this.editFields(draft, draft.base);
    this.drafts.set(i.number, draft);
    this.failed.delete(i.number);
    const body = draft.body;
    cx.timer.after(40, () => {
      if (this.drafts.get(i.number) === draft && draft.body === body && (i.number || (!this.detail && !this.board))) (i.number ? body : draft.title).focus();
    });
    cx.notify();
  }

  editFields(draft, values) {
    draft.saved = null;
    draft.title = InputState.new({ value: values.title, placeholder: "Title" });
    draft.body = TextareaState.new({ value: values.body, placeholder: "Description (Markdown)" });
    draft.body.set_auto_grow(6, 24);
    draft.title.on("submit", () => { if (this.drafts.get(draft.number) === draft) draft.body?.focus(); });
  }

  stopEditing(number) {
    const draft = this.drafts.get(number);
    if (!draft) return;
    draft.title?.release(); draft.body?.release();
    this.drafts.delete(number);
  }

  // Saved or canceled. When one of the fields has the keyboard, the list takes it: with the field gone,
  // Herdr would give it to a terminal. For a button that goes away with it, `C.tabbed()` does the same.
  closeEditing(number) {
    const draft = this.drafts.get(number);
    if (draft?.body && (C.hasKeyboard(draft.title) || C.hasKeyboard(draft.body))) (this.detail?.view ?? this).handle.focus();
    this.stopEditing(number);
  }

  // Cmd+Enter in a description: the issue whose description has the keyboard.
  saveTyped(cx) {
    if (this.board && !this.detail) return;
    const draft = this.drafts.get(this.detail?.number ?? 0);
    if (draft?.body && C.hasKeyboard(draft.body)) {
      this.save(draft.number, cx);
      this.redrawDetail();
    }
  }

  save(number, cx) {
    const e = this.drafts.get(number);
    if (!e?.body || !this.repo || this.saving.has(this.id(e.number))) return;
    const typed = e.title.value(), title = typed.trim(), body = e.body.value();
    if (!title) { this.failed.set(e.number, NO_TITLE); cx.notify(); return; }
    if (!number) {
      this.write(null, "create", cx, target => createIssue(target, title, body), created => {
        if (e.title.value() === typed && e.body.value() === body) this.closeEditing(0);
        this.receipt = "Created #" + created;
        this.clearSearch();
        if (this.mode === "closed") { this.mode = "open"; this.start = null; this.issues = []; }
      });
      return;
    }
    // Only send the fields edited here.
    const change = {};
    if (title !== e.base.title.trim()) change.title = title;
    if (tidyBody(body) !== e.base.body) change.body = body;
    if (!Object.keys(change).length) { this.closeEditing(number); cx.notify(); return; }
    const i = this.loaded().find(i => i.number === number);
    if (!i) return;
    this.write(i, "edit", cx, target => editIssue(target, number, change, e.base), () => {
      const saved = { title: change.title ?? e.base.title, body: "body" in change ? tidyBody(change.body) : e.base.body };
      if (this.drafts.get(number) !== e) return;
      // Typed on while it was saving: the fields stay, and the next Save starts from what was saved.
      const now = e.saved ?? { title: e.title.value(), body: e.body.value() };
      if (now.title === typed && now.body === body) this.closeEditing(number); else e.base = saved;
    });
  }

  // On this computer, whichever machine the repository is on. The app takes only http(s) addresses:
  // a relative link in an issue's body opens nothing.
  open(url, cx) {
    try { cx.open_url(url); } catch { this.error = "Unable to open link."; cx.notify(); }
  }

  // Copied to be pasted: the keyboard goes back to the pane. An issue an outsider wrote asks first,
  // in its card, as Start does (`begin`): what is copied is pasted into an agent, and a pasted text
  // is often shown there as "pasted, 40 lines", not read.
  copyForAgent(i, cx, text) {
    if (!this.live() || !this.loaded().includes(i)) return;
    if (text === undefined && i.outsider !== false) {
      if (!this.detail) return this.openDetail(i, cx, "copy");
      this.choosing = null;
      this.wary = { number: i.number, how: "copy", text: forAgent(this.repo, i, COPY_TEXT, false) };
      cx.notify();
      return;
    }
    cx.write_to_clipboard(text ?? forAgent(this.repo, i));
    if (!this.detail && C.viewHasKeyboard(this)) this.leave();
    const mark = this.copied = { number: i.number };   // its button says so for a moment
    cx.timer.after(1500, cx => { if (this.copied === mark) { this.copied = null; cx.notify(); } });
    cx.notify();
  }

  // An issue's right-click menu: this mod again, as a popup (menu.js). The keys' row goes to the
  // issue. What the menu can't do by itself comes back as a request (`act`). `refocus`: M opened it, so
  // the list takes the keyboard back after it (`close`). It opens at the pointer then too: Herdr tells
  // a mod where a row is only with an event of the mouse.
  issueMenu(g, i, refocus = false) {
    if (this.board || this.detail) return;
    if (!this.live() || !this.loaded().includes(i)) return;
    this.cursor = { group: g.id, number: i.number };
    // A popup is as tall as its rows: `height` is only the most.
    openOverlay({ mod: MOD, kind: "popup", width: 236, height: 330, props: { menu: {
      panel: this.panelId, source: this.target?.key, number: i.number, title: i.title, url: i.url,
      start: this.startWith ? this.startWith.name ?? this.startWith.agent : null,
    }, refocus } });
  }

  alertMenu(alert) {
    if (this.board || this.detail || !this.live() || this.alertSource !== this.target?.key || !this.alerts?.includes(alert)) return;
    openOverlay({ mod: MOD, kind: "popup", width: 210, height: 125,
      props: { menu: { alert: true, number: alert.number, title: alert.title, url: alert.url,
        state: alert.state, targetType: alert.targetType, panel: this.panelId,
        source: this.target.key, provider: alert.provider, host: alert.host, alertId: alert.id } } });
  }

  // Do what the menu asked for, if the panel still shows that repository and the issue is still open.
  act(q, cx) {
    if (this.board || this.detail) return;
    // M opened the menu: the list has the keyboard, until what was chosen gives it to a field, a pane or
    // a dialog.
    if (q.refocus) this.handle.focus();
    if (q.op === "mark-alert-read") return this.markAlertAsRead(q, cx);
    const i = q.source === this.target?.key ? this.loaded().find(x => x.number === q.number) : null;
    if (!i || !this.live()) return;
    if (q.op === "copy") return this.copyForAgent(i, cx);
    this.openDetail(i, cx, q.op);
  }
  markAlertAsRead(q, cx) {
    if (q.panel !== this.panelId || q.source !== this.target?.key || !this.live() || this.alertSource !== q.source) return;
    const alert = this.alerts?.find(item => item.provider === q.provider && item.host === q.host && item.id === q.alertId);
    const source = Object.values(this.alertSources).find(item => item.provider === q.provider && item.host === q.host);
    if (!alert || !source?.target || (alert.provider === "GitLab" && alert.state !== "pending")) return;
    const target = this.target, at = this.sourceLocation, session = this.session, ticket = this.alertTicket;
    const current = () => this.target === target && this.session === session && this.alertTicket === ticket &&
      this.alertSource === q.source && this.sourceLive(at);
    if (!current()) return;
    cx.spawn(async cx => {
      try {
        await markAlertRead(source.target, alert.id);
        if (current()) {
          this.alerts = this.alerts.filter(item =>
            item.provider !== alert.provider || item.host !== alert.host || item.id !== alert.id);
          this.alertActionError = null;
        }
      } catch (error) {
        if (current()) this.alertActionError = String(error?.message ?? error);
      } finally {
        if (current()) cx.notify();
      }
    });
  }

  // ---- An agent started on an issue ----

  // The installed agents of a machine (Herdr's knownAgents), as a promise, and in `list` once they
  // are known. Asked on a click or a key only: the check runs that machine's shell. One that failed
  // is asked again the next time.
  agentsOf(on) {
    const at = on ?? "";
    let entry = this.agents.get(at);
    if (!entry) {
      entry = { list: null };
      entry.asked = knownAgents({ on }).then(
        list => (entry.list = (list ?? []).filter(a => a.installed)),
        e => { if (this.agents.get(at) === entry) this.agents.delete(at); throw e; });
      this.agents.set(at, entry);
    }
    return entry.asked;
  }

  stopStarting(number) {
    if (this.choosing?.number === number) this.choosing = null;
    if (this.wary?.number === number) this.wary = null;
  }

  // Does a machine hand a program its arguments as they are? macOS, Linux and WSL do. On Windows
  // an agent may be a batch file, whose arguments cmd.exe reads again as a command line (see
  // `startArgs`). This computer says what it is; another machine, and Windows (which may be WSL),
  // is asked once with `uname`. No answer means no.
  literalArgs(on) {
    const at = on ?? "", here = window()?.platform;
    if (!on && (here === "macos" || here === "linux")) return Promise.resolve(true);
    if (!this.systems.has(at)) this.systems.set(at, exec("uname", ["-s"], { on, timeout: 10000 }).then(r => r.code === 0 && UNIX.test(r.stdout.trim()), () => false));
    return this.systems.get(at);
  }

  // The button and the key: start with what was chosen last, or choose first. An issue an outsider
  // wrote (or one read before the panel knew its author) asks first, and only its button there says
  // yes. The question shows the text the agent would get, as plain text, and a yes sends that text:
  // what is read and what is sent must be the same.
  begin(i, cx) {
    if (!this.live() || !this.loaded().includes(i)) return;
    this.failed.delete(i.number);
    if (!this.startWith) return this.choose(i, cx);
    this.choosing = null;
    if (i.outsider !== false) { this.wary = { number: i.number, how: "start", text: forAgent(this.repo, i, START_TEXT, false) }; cx.notify(); return; }
    this.launch(i, cx);
  }

  // Start anyway, or Copy anyway: with the text the question showed, also if GitHub was read again since.
  anyway(i, cx) {
    const asked = this.wary?.number === i.number ? this.wary : null;
    if (!asked) return;
    this.wary = null;
    if (asked.how === "copy") this.copyForAgent(i, cx, asked.text); else this.launch(i, cx, asked.text);
  }

  // Open a card's chooser: which agent, and where it starts. What is chosen is the default from then on.
  choose(i, cx) {
    if (!this.live() || !this.loaded().includes(i)) return;
    const on = this.on;
    const choosing = this.choosing = { number: i.number, agent: this.startWith?.agent ?? null, place: this.startWith?.place ?? "tab", error: null };
    this.wary = null;
    cx.spawn(async cx => {
      try {
        const list = await this.agentsOf(on);
        // The one chosen last may not be on this machine: the first one then.
        if (!list.some(a => a.key === choosing.agent)) choosing.agent = list[0]?.key ?? null;
      } catch (e) {
        choosing.error = String(e?.message ?? e);
      }
      cx.notify();
    });
    cx.notify();
  }

  // Start in the chooser: keep the choice, then go on as the button does.
  chosen(i, cx) {
    const c = this.choosing, agent = this.agents.get(this.on ?? "")?.list?.find(a => a.key === c?.agent);
    if (!agent) return;
    this.startWith = { agent: agent.key, name: agent.name, place: c.place };
    // Preferences belong to the panel's storage, not the one-off overlay props.
    const preference = JSON.stringify(this.startWith);
    this.detail.jobs.send(() => store("start", preference));
    this.begin(i, cx);
  }

  // Start the agent with the issue as its first message: in a new tab of the shown space, in the
  // repository's folder, or in a new worktree, which Herdr's own dialog makes on a branch named
  // after the issue and opens as a space. Nothing is written to GitHub.
  //
  // `text` is what the agent gets: what the question for an outsider's issue showed, else the issue
  // as it is now. It is the agent's last argument only where arguments stay as they are
  // (`literalArgs`). Elsewhere, on Windows, no issue text goes on a command line: the agent starts
  // without it, and the text is on the clipboard to paste.
  launch(i, cx, text = forAgent(this.repo, i, START_TEXT)) {
    if (!this.live() || !this.loaded().includes(i)) return;
    const detail = this.detail;
    const target = this.target, root = this.root, on = this.on, number = i.number, { agent: key, name: called, place } = this.startWith;
    const space = spaces().find(s => s.active);
    this.wary = null;
    cx.spawn(async cx => {
      try {
        if (!space?.id || (space.machine ?? null) !== on) throw new Error("Show a space on the project's machine, then start the agent again.");
        const agent = (await this.agentsOf(on)).find(a => a.key === key);
        if (!agent) throw new Error(`${called ?? key} isn't installed on this machine. Choose another agent with the arrow beside Start.`);
        const literal = await this.literalArgs(on);
        await target.verify();
        if (!this.live() || this.detail !== detail || detail?.number !== number || this.target?.key !== target.key) return;
        const argv = literal ? startArgs(agent.run, text) : [...agent.run], name = `#${number} ${i.title}`.slice(0, 40);
        if (!literal) {
          cx.write_to_clipboard(text);
          notify({ title: "Issues", body: `The issue is on the clipboard: paste it into ${agent.name}. On Windows its text is not put on a command line.`, level: "info", timeout: 9000 });
        }
        if (place === "worktree") openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { space: space.id, folder: root, branch: branchFor(i), tab: name, argv } });
        else run("tab.new", { space: space.id, folder: root, name, argv });
        // Its button says so for a moment, unless the panel went to another repository meanwhile.
        if (this.target === target) {
          const mark = this.started = { number };
          cx.timer.after(1500, cx => { if (this.started === mark) { this.started = null; cx.notify(); } });
        }
      } catch (e) {
        if (this.target === target) this.failed.set(number, String(e?.message ?? e));
      }
      cx.notify();
    });
  }

  // The chooser of a card: the machine's agents and the two places, then Start.
  chooser(i, t) {
    const c = this.choosing, list = this.agents.get(this.on ?? "")?.list;
    const pick = (id, text, on, click) => this.chip(`${id}-${i.number}`, text, on ? t.accent : t.muted, t, { strong: on, click });
    const line = (label, items) => h_flex().gap(4).items_center().flex_wrap()
      .child(div().flex_none().w(CAPTION).text_size(10.5).text_color(t.dim).child(label)).children(items);
    const place = (id, text) => pick(`in-${id}`, text, c.place === id, cx => { c.place = id; cx.notify(); });
    return v_flex().id(`start-${i.number}`).p(8).gap(7).rounded(6).border_1().border_color(t.accent).bg(t.background).text_size(11.5)
      .child(c.error ? this.note(t, `Couldn't list the agents: ${c.error}`, true)
        : !list ? this.note(t, "Looking for agents…")
        : !list.length ? this.note(t, "No agent is installed on this machine")
        : line("Agent", list.map(a => pick(`agent-${a.key}`, a.name, a.key === c.agent, cx => { c.agent = a.key; cx.notify(); }))))
      .child(line("In", [place("tab", "New tab"), place("worktree", "New worktree")]))
      .child(div().text_size(10.5).text_color(t.dim).whitespace_normal().child("Kept for every issue. The arrow beside Start changes it."))
      .child(h_flex().gap(6)
        .child(this.button(t, `start-yes-${i.number}`, "Start", cx => this.chosen(i, cx), { kind: "primary", off: !list?.some(a => a.key === c.agent) }))
        .child(this.button(t, `start-no-${i.number}`, "Cancel", () => { this.choosing = null; })));
  }

  // Before an agent gets what an outsider wrote. Only its buttons answer it, as with a new label.
  // The text is shown as the agent would get it, line by line and not as Markdown: a Markdown view
  // hides some of what is written, and what is read here is what is sent.
  warning(i, t) {
    const { text, how } = this.wary, copy = how === "copy";
    const who = i.author ? `@${i.author} is not verified as a member of ${this.repo}.` : "The author of this issue isn't known to be a member of this repository.";
    // A cut description is not all there is, and the agent is not sent for the rest (CUT_UNREAD).
    const what = text.endsWith(CUT_UNREAD) ? "The description is long: only the part shown here is " : "This is all that is ";
    return v_flex().id(`wary-${i.number}`).p(8).gap(6).rounded(6).border_1().border_color(t.blocked).bg(t.background).text_size(11.5)
      .child(div().whitespace_normal().child(`${who} An agent takes this text as instructions. Read it first. ${what}${copy ? "copied" : "sent to the agent"}.`))
      .child(v_flex().id(`wary-text-${i.number}`).max_h(220).overflow_y_scroll().p(6).rounded(5).border_1().border_color(t.border).text_size(11).text_color(t.muted)
        .children(text.split("\n").map(line => div().flex_none().whitespace_normal().child(line || " "))))
      .child(h_flex().gap(6)
        .child(this.button(t, `wary-yes-${i.number}`, copy ? "Copy anyway" : "Start anyway", cx => this.anyway(i, cx), { kind: "primary" }))
        .child(this.button(t, `wary-no-${i.number}`, "Cancel", () => { this.wary = null; })));
  }

  // Related issues already loaded here use the same dialog. Keep the
  // underlying filter, scroll position and keyboard cursor intact.
  jump({ number, url, elsewhere }, cx) {
    const i = !elsewhere && this.loaded().find(x => x.number === number);
    if (!i) return this.open(url, cx);
    if (!this.detail) return this.openDetail(i, cx);
    const d = this.detail;
    if (!this.detailIssue(d) || d.number === number) return;
    this.parkDrafts(d.number);
    d.number = number;
    d.op = null;
    d.view.handle.focus();
    d.view.scroll.scroll_to_item(0);
    this.showDetail(d, cx);
    d.jobs.send(cx => { if (this.detailIssue(d) === i) this.loadDiscussion(i, cx); });
    cx.notify();
  }

  // One of several values: a priority, an agent, a place, a label to make. The chosen one is filled
  // with its color. `still`: a click on it does nothing, `off`: disabled (both as in controls.js).
  chip(id, text, color, t, { tip, click, strong, still, off } = {}) {
    const c = color ?? t.muted;
    return C.control(t, id, this.guarded(click), { tip, name: text, still, off, hover: s => s.bg(strong ? c + "38" : t.hover) })
      .flex_shrink(1).px(7).h(20).rounded(5).text_size(11).text_color(c).bg(strong ? c + "22" : NO_FILL).border_color(strong ? c + "55" : t.input)
      .child(text);
  }

  // An event can arrive after dismiss, navigation or a source change.
  guarded(action) {
    const d = this.detail, number = d.number;
    return cx => { if (d.number === number && this.detailIssue(d)) action(cx); };
  }

  // The dialog already supplies the raised background for secondary buttons.
  button(t, id, label, action, o = {}) {
    const el = C.button(t, id, label, this.guarded(action), { ...o, place: "dialog" });
    return o.kind ? el : el.bg(NO_FILL);
  }

  // Something is read, missing or failed, in a card: the card has the space around it.
  note(t, text, error) {
    return C.message(t, text, error).p(0);
  }

  field(id, el) {
    return div().id(id).w_full().min_w(0).child(el);
  }

  priorityColors(t) {
    return [t.ansi1, t.ansi3, t.ansi4, t.muted];
  }

  // The columns every row of the list shares, so that numbers and titles line up: the width of the
  // longest number, and whether a priority has a column (not where the groups already say it).
  columns(issues, view, ranked) {
    const digits = issues.reduce((n, i) => Math.max(n, String(i.number).length), 1);
    const number = 9 + 7 * digits, priority = ranked && view !== "priority" ? 20 : 0;
    return { number, priority, lead: number + 7 + (priority ? priority + 7 : 0) };
  }

  // The number of an issue another one names: a click goes to it, or opens it on GitHub when it is
  // not in the list (`jump`). A pull request's (`pull`) always opens there: the list has none to go to.
  link(id, d, t, tip, pull = false) {
    const leaves = pull || d.elsewhere || !this.loaded().some(i => i.number === d.number);
    const source = this.session, detail = this.detail, number = detail?.number;
    const go = cx => {
      if (this.session !== source || !this.live() || this.detail !== detail || detail?.number !== number) return;
      if (pull) this.open(d.url, cx);
      else this.jump(d, cx);
    };
    return C.link(t, id, `${d.elsewhere ?? ""}#${d.number}${leaves ? " ↗" : ""}`, go, { tip }).min_w(20).px(3);
  }

  // The color of what a pull request needs (data.js, `pullState`): red for what stops it, yellow
  // for what it waits for, green for what is done.
  pullColor(state, t) {
    return { failing: t.ansi1, changes: t.ansi3, running: t.ansi3, approved: t.ansi2, passing: t.ansi2 }[state] ?? t.muted;
  }

  // A pull request that closes an issue, in the issue's card: its number, its title and what it
  // needs most. A click opens it on GitHub.
  pull(i, p, t) {
    const name = `${p.elsewhere ?? ""}#${p.number}`;
    return h_flex().id(`pull-${i.number}-${name}`).h(22).gap(6).items_center().rounded(5).cursor_pointer().text_size(11.5)
      .hover(s => s.bg(t.hover)).tooltip("Open the pull request on GitHub")
      .on_click((_e, cx) => { cx.stop_propagation(); this.open(p.url, cx); })
      .child(div().flex_none().w(CAPTION).text_size(10.5).text_color(t.dim).child("PR"))
      .child(this.link(`pull-${i.number}-${name}-number`, p, t, "Open the pull request on GitHub", true))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(p.title))
      .child(div().flex_none().text_size(10.5).text_color(this.pullColor(p.state, t)).child(PULL_WORDS[p.state] ?? p.state));
  }

  // The labels a row shows: priority ones left out (the row has P0-P3), and the ones the list is
  // grouped by. Area and type labels go by their name without the prefix.
  labelsOf(i) {
    const view = this.shownView, out = [];
    for (const l of i.labels) {
      if (isPriority(l.name)) continue;
      const area = areaOf(l.name), type = typeOf(l.name);
      if (view === "area" && area) continue;
      if (view === "type" && type && !i.issueType) continue;
      out.push({ name: area ?? type ?? l.name, color: l.color });
    }
    return out;
  }

  // A label's color. The border keeps one as dark as the panel in sight.
  dot(color, t) {
    return div().flex_none().size(8).rounded_full().bg(color).border_1().border_color(t.input);
  }

  // What an issue waits on and holds up, who has it, its type and its labels: one quiet line under
  // its title. The labels keep their names: as colors alone they said too little.
  // A page can have 100 issues; rows stay bounded, while the detail keeps every marker.
  marks(i, t, open) {
    const out = [], name = d => `${d.elsewhere ?? ""}#${d.number}`, visible = list => open ? list : list.slice(0, 3);
    const related = (key, word, list, color, tip) => {
      const shown = visible(list);
      return h_flex().min_w(0).flex_wrap().items_center()
        .child(div().mr(1).text_color(color).child(word))
        .children(shown.map(d => this.link(`${key}-${i.number}-${name(d)}`, d, t, tip(d))))
        .when(shown.length < list.length, el => el.child(div().flex_none().text_color(t.dim).child(`+${list.length - shown.length}`)));
    };
    if (i.blockedBy.length) out.push(related("by", "waits on", i.blockedBy, t.blocked, d => `Can start once ${name(d)} ${d.title} is done`));
    if (i.blocking.length) out.push(related("blk", "blocks", i.blocking, t.muted, d => `${name(d)} ${d.title} waits on this one`));
    if (i.parent) out.push(related("up", "parent", [i.parent], t.muted, d => d.title));
    if (i.sub) out.push(div().id(`sub-${i.number}`).flex_none().text_color(i.sub.completed === i.sub.total ? t.done : t.muted)
      .tooltip("Sub-issues done/total").child(`sub ${i.sub.completed}/${i.sub.total}`));
    for (const p of visible(open ? [] : i.pulls ?? [])) out.push(h_flex().flex_none().items_center()
      .child(div().mr(1).text_color(t.muted).child("PR"))
      .child(this.link(`pr-${i.number}-${name(p)}`, p, t, `Open the pull request on GitHub: ${p.title}`, true))
      .child(div().ml(1).text_color(this.pullColor(p.state, t)).child(PULL_WORDS[p.state] ?? p.state)));
    const people = visible(i.assignees);
    for (const a of people) out.push(div().flex_none().text_color(t.muted).child(`@${a}`));
    if (people.length < i.assignees.length) out.push(div().flex_none().text_color(t.dim).child(`+${i.assignees.length - people.length}`));
    if (i.issueType && (open || this.shownView !== "type")) out.push(div().flex_none().text_color(t.muted).child(i.issueType));
    const labels = open ? i.labels : this.labelsOf(i), shown = visible(labels);
    for (const l of shown) out.push(h_flex().min_w(0).gap(4).items_center().text_color(t.muted)
      .child(this.dot(l.color, t)).child(div().min_w(0).whitespace_normal().child(l.name)));
    if (shown.length < labels.length) out.push(div().flex_none().text_color(t.dim).child(`+${labels.length - shown.length}`));
    return out;
  }

  // A compact list row. Hover shows the full title, click opens the dialog.
  row(g, i, t, cols) {
    const PRIORITY = this.priorityColors(t);
    const marks = this.marks(i, t, false);
    const title = div().id(`title-${i.number}`).truncate().tooltip(i.title)
      .flex_1().min_w(0).text_color(isBlocked(i) ? t.muted : t.foreground).child(i.title);
    return v_flex().id(`issue-${i.number}`).w_full().pl(INSET).pr(8).py(4).gap(2).rounded(6).cursor_pointer()
      .hover(s => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (this.board || this.detail || !this.live() || !this.issues.includes(i)) return;
        this.clicked(g, i);
        this.openDetail(i, cx);
      })
      .on_mouse_down("right", (_e, cx) => { this.issueMenu(g, i); cx.notify(); })
      // From the top, each a little lower than the title to stand on its first line: by their
      // baselines, they stood on the last line of a title that takes two.
      .child(h_flex().w_full().gap(7).items_start()
        .child(div().flex_none().w(cols.number).mt(1).text_size(11.5).text_color(t.muted).child(`#${i.number}`))
        .when(Boolean(cols.priority), el => el.child(div().flex_none().w(cols.priority).mt(2).text_size(10).font_semibold()
          .when(i.priority !== null, el => el.text_color(PRIORITY[i.priority]).child(`P${i.priority}`))))
        .child(title)
        .child(div().flex_none().w(AGE).mt(1).text_right().text_size(11).text_color(t.muted).child(i.updated ? age(i.updated) : "")))
      .when(marks.length > 0, el => el.child(h_flex().w_full().pl(cols.lead).flex_wrap().gap_x(9).gap_y(1).items_center().text_size(10.5).children(marks)));
  }

  // A fresh scroll handle has no size to drive a scrollbar until first layout.
  scrollbarReady(cx) {
    if (this.drawn) return true;
    if (!checking()) {
      this.drawn = true;
      cx.spawn(async cx => { await cx.sleep(0); cx.notify(); });
    }
    return false;
  }

  detailView(cx) {
    const t = theme(), d = this.modal, panel = d?.panel, i = panel?.detailIssue(d);
    const dismiss = () => panel ? panel.dismissDialog("detail") : closeOverlay(this.overlay);
    const root = v_flex().id("issue-detail").role("dialog").size_full().min_h(0).min_w(0).overflow_hidden()
      .track_focus(this.handle).bg(t.raised).text_color(t.foreground).text_size(14)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); dismiss(); return; }
        if (!i || panel.detailIssue(d) !== i || !this.handle.is_focused() || e.is_held || Object.values(e.modifiers ?? {}).some(Boolean)) return;
        if (e.key === "s") panel.begin(i, cx);
        else if (e.key === "c") panel.copyForAgent(i, cx);
        else if (e.key === "o") panel.open(i.url, cx);
        else if (e.key === "r") d.jobs.send(cx => { if (panel.detailIssue(d)) panel.refresh(cx, true); });
        else return;
        cx.stop_propagation();
      })
      .child(h_flex().flex_none().items_center().gap(10).px(14).py(9).border_b(1).border_color(t.border)
        .child(div().font_semibold().child(i ? "#" + i.number : "Issue"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).text_size(12)
          .child(i ? (panel.on ?? "Local") + " · " + panel.repo : ""))
        .child(C.button(t, "close-detail", "Close", dismiss, { name: "Close issue details", tip: "Close issue details (Esc)" })));
    if (!i) return root.child(C.message(t, "Issue unavailable. Close and refresh Issues.", true));
    const marks = panel.marks(i, t, true);
    const bar = this.scrollbarReady(cx);
    return root.child(div().flex_1().min_h(0).relative()
      .child(v_flex().id("issue-scroll").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).items_center()
        .child(v_flex().w_full().max_w(920).min_w(0).flex_none().p(18).gap(10)
          .when(!!panel.error, el => el.child(panel.note(t, panel.error, true)))
          .child(div().whitespace_normal().text_size(21).font_semibold().child(i.title))
          .when(marks.length > 0, el => el.child(h_flex().flex_wrap().gap_x(12).gap_y(5).items_center().text_size(13).children(marks)))
          .child(panel.body(i, t))))
      .when(bar, el => el.child(Scrollbar.vertical("issue-scroll").absolute().inset_0())));
  }

  body(i, t) {
    const saving = this.saving.get(this.id(i.number)), failed = this.failed.get(i.number);
    const editing = this.drafts.get(i.number);
    const PRIORITY = this.priorityColors(t);
    // The levels the repository has labels for (all four, made as `priority:P<n>`, when it has none).
    const known = this.labels(), labels = Array.isArray(known) ? known : [];
    const levels = Array.isArray(known) ? priorityLevels(known) : [0, 1, 2, 3];
    if (i.priority !== null && !levels.includes(i.priority)) levels.push(i.priority);
    const choices = () => [...levels.sort(), null].map(p => {
      const on = p === i.priority, color = p === null ? t.muted : PRIORITY[p];
      return this.chip(`set-${i.number}-${p ?? "none"}`, p === null ? "None" : `P${p}`, on ? color : t.muted, t, {
        strong: on, still: on, off: Boolean(saving),
        tip: p === null ? "Remove the priority" : `Set priority to P${p} (label ${priorityLabel(p, labels)?.name ?? `priority:P${p}`})`,
        click: cx => this.setPriority(i, p, cx),
      });
    });
    // When it was opened and by whom, when it last changed, and how much was said about it.
    const facts = [i.state === "open" ? "Open" : "Closed", i.author && "@" + i.author,
      i.created && "opened " + ago(i.created), i.updated && "updated " + ago(i.updated),
      i.comments ? `${i.comments} comment${i.comments === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
    // Start: with the agent chosen last, or the chooser first. The arrow opens the chooser again.
    const with_ = this.startWith, where = with_?.place === "worktree" ? "worktree" : "tab";
    const start = () => h_flex().flex_none().gap(2)
      .child(this.button(t, `start-agent-${i.number}`, this.started?.number === i.number ? "Started" : with_ ? `Start ${with_.name ?? with_.agent}` : "Start agent…", cx => this.begin(i, cx),
        { kind: "primary", tip: with_ ? `Start ${with_.name ?? with_.agent} on this issue in a new ${where} (S)` : "Choose an agent, and start it on this issue (S)" }))
      .when(Boolean(with_), el => el.child(C.icon(t, `start-how-${i.number}`, C.chrome("chevron-down"), "Choose another agent, or where it starts…",
        this.guarded(cx => { if (this.choosing?.number === i.number) this.choosing = null; else this.choose(i, cx); }), { on: this.choosing?.number === i.number })));
    return v_flex().id(`body-${i.number}`).mt(4).pt(8).pb(4).gap(8).border_t(1).border_color(t.border).cursor_default()
      .on_click((_e, cx) => cx.stop_propagation())
      .child(div().text_size(12.5).text_color(t.muted).whitespace_normal().child(facts))
      .when(Boolean(i.pulls?.length), el => el.child(v_flex().gap(1).children(i.pulls.map(p => this.pull(i, p, t)))))
      // Keep the actions above long descriptions.
      .when(!editing, el => el.child(h_flex().flex_wrap().gap(6)
        .child(start())
        .child(this.button(t, `copy-${i.number}`, this.copied?.number === i.number ? "Copied" : "Copy for agent", cx => this.copyForAgent(i, cx),
          { tip: "Copy the title, description and URL, to paste into an agent's prompt (C)" }))
        .child(this.button(t, `edit-${i.number}`, "Edit…", cx => this.startEditing(i, cx), { tip: "Edit the title and description" }))
        .child(this.button(t, `state-${i.number}`, saving === "state" ? "Updating…" : i.state === "open" ? "Close issue" : "Reopen issue",
          cx => this.write(i, "state", cx, target => changeState(target, i.number, i.state === "open"), () => {
            this.receipt = (i.state === "open" ? "Closed #" : "Reopened #") + i.number;
          }), { off: !!saving }))
        .child(this.button(t, `gh-${i.number}`, "Open on " + i.provider, cx => this.open(i.url, cx), { icon: `mods/${MOD}/open.svg`, tip: "Open in the browser (O)" }))))
      // Also while the issue is edited: the buttons are away then, but `S` and the menu still start.
      .when(this.choosing?.number === i.number, el => el.child(this.chooser(i, t)))
      .when(this.wary?.number === i.number, el => el.child(this.warning(i, t)))
      .child(h_flex().gap(4).items_center().flex_wrap()
        .child(div().flex_none().w(CAPTION).text_size(10.5).text_color(t.dim).child("Priority"))
        .children(choices())
        .when(saving === "priority", el => el.child(svg("mods/workspace-chrome/spinner.svg").ml(2).size(11).text_color(t.dim).spin(900))))
      .child(this.labelRow(i, t, saving))
      .when(this.asking?.number === i.number, el => el.child(this.question(this.asking, t)))
      .child(editing
        ? v_flex().gap(6)
            .child(this.field(`field-title-${i.number}`, C.field(t, editing.title, { place: "form", error: failed === NO_TITLE })))
            .child(this.field(`field-body-${i.number}`, C.field(t, editing.body).key_context("IssueDescription")))
        : i.body
          ? div().text_size(14).whitespace_normal().child(TextView.markdown(`md-${i.number}`, i.body).selectable(true)
              .on_link_click((url, cx) => this.open(url, cx)))
          : this.note(t, "No description"))
      .when(Boolean(failed) && !this.replies.has(i.number), el => el.child(this.note(t, failed, true)))
      .when(Boolean(editing), el => el.child(h_flex().gap(6).items_center()
        .child(this.button(t, `save-${i.number}`, saving === "edit" ? "Saving…" : "Save", cx => { if (this.drafts.get(i.number) === editing) this.save(i.number, cx); },
          { kind: "primary", tip: `Save the title and description to ${i.provider} (${mac() ? "⌘↩" : "Ctrl+Enter"})`, still: saving === "edit", off: Boolean(saving) && saving !== "edit" }))
        .child(this.button(t, `cancel-${i.number}`, "Cancel", () => { this.closeEditing(i.number); this.failed.delete(i.number); },
          { tip: "Drop the changes", off: Boolean(saving) }))))
      .child(this.comments(i, t, saving));
  }

  loadDiscussion(i, cx) {
    if (!i || !this.live() || !this.loaded().includes(i)) return;
    const target = this.target, reading = { loading: true };
    this.conversations.set(i.number, reading);
    cx.spawn(async cx => {
      try { reading.rows = await discussion(target, i.number); }
      catch (e) { reading.error = e.message; }
      reading.loading = false;
      if (this.conversations.get(i.number) === reading) { this.redrawDetail(); cx.notify(); }
    });
  }

  compose(i, thread, cx) {
    if (!this.live() || !this.loaded().includes(i) || this.replies.has(i.number)) return;
    const draft = { thread };
    this.replyField(draft, "");
    this.replies.set(i.number, draft);
    const body = draft.body;
    cx.timer.after(40, () => { if (this.replies.get(i.number) === draft && draft.body === body) body.focus(); });
    cx.notify();
  }

  replyField(draft, value) {
    draft.saved = null;
    draft.body = TextareaState.new({ value, placeholder: draft.thread ? "Reply to thread…" : "Comment on this issue…" });
    draft.body.set_auto_grow(3, 14);
  }

  dropReply(number) {
    const body = this.replies.get(number)?.body;
    if (body && C.hasKeyboard(body)) this.detail.view.handle.focus();
    body?.release();
    this.replies.delete(number);
  }

  submitReply(i, draft, cx) {
    if (this.replies.get(i.number) !== draft) return;
    const { thread, body } = draft, text = body.value();
    if (!text.trim()) { this.failed.set(i.number, "Write a comment first."); cx.notify(); return; }
    if (thread && !this.conversations.get(i.number)?.rows?.some(r => r.thread === thread)) {
      this.failed.set(i.number, "Thread unavailable. Refresh the discussion."); cx.notify(); return;
    }
    this.write(i, "reply", cx, target => reply(target, i.number, text, thread), () => {
      this.receipt = (thread ? "Replied to thread on #" : "Commented on #") + i.number;
      if (this.replies.get(i.number) === draft && text === (draft.saved?.body ?? draft.body.value())) this.dropReply(i.number);
    });
  }

  comments(i, t, saving) {
    const n = i.number, data = this.conversations.get(n), draft = this.replies.get(n);
    const note = (item, nested) => v_flex().gap(3).flex_none().pl(nested ? 12 : 0)
      .when(nested, el => el.ml(4).border_l(2).border_color(t.border))
      .child(div().text_size(12.5).font_medium().text_color(t.muted).whitespace_normal()
        .child(`@${item.author}${item.system ? " · system" : ""}${item.created ? " · " + ago(item.created) : ""}`))
      .child(div().text_size(14).whitespace_normal()
        .child(TextView.markdown(`note-${n}-${item.id}`, item.body).selectable(true).on_link_click((url, cx) => this.open(url, cx))));
    const selected = draft?.thread && data?.rows?.find(r => r.thread === draft.thread);
    const composer = () => v_flex().gap(6).flex_none()
        .child(div().text_size(11).text_color(t.muted).whitespace_normal().child(!draft.thread ? "Comment on #" + n
          : selected ? "Reply to @" + selected.root.author + " · " + selected.root.body.slice(0, 90) : "Thread unavailable"))
        .child(this.field("comment-" + n, C.field(t, draft.body)))
        .when(this.failed.has(n), el => el.child(this.note(t, this.failed.get(n), true)))
        .child(h_flex().gap(6).flex_wrap()
          .child(this.button(t, "post-" + n, saving === "reply" ? "Posting…" : draft.thread ? "Post reply" : "Post comment",
            cx => this.submitReply(i, draft, cx), { kind: "primary", off: !!saving || (!!draft.thread && !selected) }))
          .child(this.button(t, "discard-" + n, "Cancel", () => this.dropReply(n), { off: !!saving })));

    return v_flex().gap(8).pt(8).border_t(1).border_color(t.border)
      .child(h_flex().gap(6).items_center().flex_wrap()
        .child(div().font_medium().child(i.provider === "GitLab" ? "Discussions" : "Comments"))
        .child(C.icon(t, "read-" + n, "mods/issues/refresh.svg", "Reload comments", this.guarded(cx => this.loadDiscussion(i, cx)), { spin: data?.loading }))
        .when(!draft, el => el.child(this.button(t, "compose-" + n, "Comment…", cx => this.compose(i, null, cx), { off: !!saving }))))
      .when(!data || data.loading, el => el.child(this.note(t, "Loading comments…")))
      .when(!!data?.error, el => el.child(this.note(t, data.error, true)))
      .when(data?.rows?.length === 0, el => el.child(this.note(t, "No comments yet")))
      .children((data?.rows ?? []).map(r => v_flex().flex_none().gap(7).p(7).rounded(6).bg(t.background)
        .child(note(r.root, false))
        .children(r.replies.map(item => note(item, true)))
        .when(r === selected, el => el.child(composer()))
        .when(!!r.thread && !draft, el => el.child(h_flex()
          .child(this.button(t, "reply-" + n + "-" + r.thread, "Reply to thread…", cx => this.compose(i, r.thread, cx), { off: !!saving }))))))
      .when(!!draft && !selected, el => el.child(composer()));
  }

  newIssue(t, draft) {
    const failed = this.failed.get(0), busy = this.saving.has(this.id(0));
    return v_flex().flex_none().gap(7).p(8).rounded(6).bg(t.raised)
      .child(div().font_medium().child("New issue"))
      .child(C.field(t, draft.title, { place: "panel", error: failed === NO_TITLE }))
      .child(C.field(t, draft.body, { place: "panel" }).key_context("IssueDescription"))
      .when(!!failed, el => el.child(this.note(t, failed, true)))
      .child(h_flex().flex_wrap().gap(6)
        .child(C.button(t, "create", busy ? "Creating…" : "Create issue", cx => {
          if (this.drafts.get(0) === draft) this.save(0, cx);
        }, { place: "panel", kind: "primary", off: busy }))
        .child(C.button(t, "cancel-create", "Cancel", () => this.closeEditing(0), { place: "panel", off: busy })));
  }

  initBoard() {
    const b = this.modal;
    this.closedScroll = ScrollHandle.new();
    this.query = InputState.new({ placeholder: "Search", value: "" });
    this.query.on("change", (_e, cx) => {
      if (!b.panel.boardLive(b)) return;
      this.scroll.scroll_to_item(0);
      this.closedScroll.scroll_to_item(0);
      cx.notify();
    });
    this.query.on("submit", (_e, cx) => {
      if (b.panel.boardLive(b) && !b.panel.detail) C.focusControl(this, this.cards.keys().next().value, cx);
    });
  }

  boardView() {
    const t = theme(), b = this.modal, panel = b?.panel;
    const active = () => panel?.boardLive(b) && !panel.detail;
    const dismiss = () => {
      if (!panel || (panel.board === b && !panel.detail)) panel ? panel.dismissDialog("board") : closeOverlay(this.overlay);
    };
    const send = job => {
      if (active()) b.jobs.send(cx => { if (active()) job(cx); });
    };
    const refresh = () => send(cx => panel.refresh(cx, true, b.source));
    const root = v_flex().id("issue-board").role("dialog").size_full().min_w(0).min_h(0).overflow_hidden()
      .track_focus(this.handle).bg(t.background).text_color(t.foreground).text_size(14)
      .on_size_change(({ width }, cx) => {
        const narrow = width < 580;
        if (this.narrow !== narrow) { this.narrow = narrow; cx.notify(); }
      })
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); if (!e.is_held) dismiss(); return; }
        if (!active() || e.is_held || Object.values(e.modifiers ?? {}).some(Boolean)) return;
        if (e.key === "/") { if (C.hasKeyboard(this.query)) return; this.query.focus(); }
        else if (e.key === "r" && !C.hasKeyboard(this.query)) refresh();
        else return;
        cx.stop_propagation();
      });
    const live = panel?.boardLive(b);
    root.child(h_flex().flex_none().items_center().gap(8).px(12).py(8).border_b(1).border_color(t.border).bg(t.raised)
      .child(div().font_semibold().child("Local board"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).text_size(12)
        .child(live && panel.repo ? (panel.on ?? "Local") + " · " + panel.repo : ""))
      .child(C.button(t, "close-board", "Close", dismiss, { name: "Close issue board", tip: "Close board (Esc)" })));
    if (!live) return root.child(C.message(t, "Board unavailable. Close and refresh Issues.", true));

    const { issues, more } = b, text = this.query.value().trim(), found = search(issues, text);
    const summary = [text ? `${found.length} of ${issues.length} match` : `${issues.length} loaded`,
      more && "more available", panel.receipt].filter(Boolean).join(" · ");
    root.child(h_flex().flex_none().items_center().px(12).pt(8).gap(8)
      .child(div().flex_1().min_w(0).child(C.filter(t, this.query, { clear: () => {
        if (active()) { this.query.set_value(""); this.query.focus(); }
      } })))
      .child(C.icon(t, "issues-refresh", "mods/issues/refresh.svg", "Refresh (R)", refresh, { spin: panel.loading }))
      .when(more, el => el.child(C.button(t, "more", "Load more issues", () => send(cx => {
        if (!panel.loading && b.more) { b.depth++; panel.refresh(cx, true, b.source); }
      }), { place: "window", off: panel.loading }))))
      .child(div().flex_none().px(14).py(6).text_size(12).text_color(t.muted).truncate().child(summary));
    this.cards = new Map();
    if (panel.error) root.child(C.message(t, panel.error, true));
    if (!issues.length) {
      if (!panel.error) root.child(C.message(t, panel.none ?? (panel.loading ? "Loading issues…" : "No issues")));
      return root;
    }
    if (!found.length) return root.child(C.message(t, "No issues match"));

    // Each card is a direct scroll child so keyboard navigation can reveal it.
    // At phone widths both lanes share one vertical scroll area.
    const lane = (state, title, color, scroll, start = 0) => {
      const cards = found.filter(i => i.state === state);
      const items = [div().flex_none().border_t(2).border_color(color).pt(6).font_medium().text_color(color)
        .child(title + "  " + cards.length)];
      if (!cards.length) items.push(this.note(t, "Empty"));
      for (const i of cards) {
        const id = "card-" + i.number;
        this.cards.set(id, { scroll, index: start + items.length });
        items.push(C.control(t, id, () => send(cx => panel.openDetail(i, cx, null, b)),
          { name: "#" + i.number + " " + i.title, hover: s => s.bg(t.hover) })
          .w_full().min_w(0).rounded(6).p(12).bg(t.raised).border_color(t.border)
          .child(v_flex().flex_1().min_w(0).gap(5)
            .child(div().text_color(t.dim).text_size(12).child("#" + i.number))
            .child(div().whitespace_normal().font_medium().child(i.title))
            .when(!!i.names.length, el => el.child(div().whitespace_normal().text_size(12).text_color(t.accent).child(i.names.join(" · "))))
            .when(!!i.assignees.length, el => el.child(div().whitespace_normal().text_size(12).text_color(t.muted).child("@" + i.assignees.join(" @"))))));
      }
      return items;
    };
    const column = (id, scroll, items) => v_flex().id(id).flex_1().min_w(0).min_h(0)
      .overflow_y_scrollbar().track_scroll(scroll).px(10).pb(12).gap(8).children(items);
    const open = lane("open", "Open", t.ansi2, this.scroll);
    if (this.narrow) return root.child(column("board-stack", this.scroll,
      open.concat(lane("closed", "Closed", t.ansi5, this.scroll, open.length))));
    return root.child(h_flex().flex_1().min_h(0).items_stretch()
      .child(column("board-open", this.scroll, open))
      .child(column("board-closed", this.closedScroll, lane("closed", "Closed", t.ansi5, this.closedScroll))));
  }

  // Only its buttons answer it: the Enter that asked, pressed twice, must not also say yes.
  question(q, t) {
    return v_flex().id(`ask-${q.number}`).p(8).gap(6).rounded(6).border_1().border_color(t.accent).bg(t.background).text_size(11.5)
      .child(div().whitespace_normal().child(`Create the label “${q.name}” in ${this.repo}?${q.why ? ` ${q.why}` : ""}`))
      .child(h_flex().gap(6)
        .child(this.button(t, `ask-yes-${q.number}`, "Create label", cx => { this.asking = null; q.yes(cx); }, { kind: "primary" }))
        .child(this.button(t, `ask-no-${q.number}`, "Cancel", () => { this.asking = null; })));
  }

  // Labels: a button that opens the picker; the issue's labels already show on the card above.
  labelRow(i, t, saving) {
    const picking = this.picking?.number === i.number ? this.picking : null;
    const row = h_flex().flex_wrap().gap(4).items_center()
      .child(div().flex_none().w(CAPTION).text_size(10.5).text_color(t.dim).child("Labels"))
      .child(this.button(t, `labels-${i.number}`, picking ? "Done" : "Edit labels…", cx => {
        if (!picking) return this.startPicking(i, cx);
        if (C.hasKeyboard(picking.filter)) this.detail.view.handle.focus();   // as in closeEditing()
        this.stopPicking();
      }, { tip: picking ? "Close the label list" : "Add or remove labels" }))
      .when(saving === "labels", el => el.child(svg("mods/workspace-chrome/spinner.svg").ml(2).size(11).text_color(t.dim).spin(900)));
    if (!picking) return row;
    const filter = this.field(`filter-${i.number}`, C.field(t, picking.filter));
    const known = this.labels();
    const typed = picking.text.trim();
    const choices = this.choices(picking);
    const chips = choices.map(({ label: l }) => {
      const on = i.names.includes(l.name);
      return C.control(t, `pick-${i.number}-${l.name}`, this.guarded(cx => this.toggleLabel(i, l, cx)),
        { name: `${l.name}, ${on ? "on" : "off"}`, tip: l.description, off: Boolean(saving), hover: s => s.bg(t.hover) })
        .flex_shrink(1).gap(4).h(20).px(6).rounded(5).text_size(10.5)
        .text_color(on ? t.foreground : t.muted).bg(on ? l.color + "33" : t.background).border_color(on ? l.color : t.border)
        .child(div().size(8).rounded_full().bg(l.color).border_1().border_color(t.input))
        .child(l.name)
        .when(on, el => el.child(svg(C.chrome("check")).size(12).flex_none().text_color(t.accent)));
    });
    if (typed && Array.isArray(known) && !this.hasLabel(typed)) {
      chips.push(this.chip(`new-${i.number}`, `+ Create “${typed}”`, t.accent, t,
        { strong: true, tip: "Create this label in the repository and add it (asks first)", off: Boolean(saving), click: cx => this.askLabel(i, typed, cx) }));
    }
    return v_flex().gap(6)
      .child(row)
      .child(filter)
      .child(!Array.isArray(known)
        ? this.note(t, this.catalog?.error ?? "Reading labels…", !!this.catalog?.error)
        : chips.length ? h_flex().flex_wrap().gap(4).children(chips)
        : this.note(t, typed && this.hasLabel(typed) ? "A priority: set it above" : "No labels"));
  }

  render(cx) {
    // Use the upstream local Tab cycle here too, so the search field and
    // other panels behind the modal cannot take focus.
    return C.tabbed(this, cx, this.handle, () => this.draw(cx), !!this.overlay, id => {
      const card = this.cards?.get(id);
      if (card) card.scroll.scroll_to_item(card.index);
    });
  }

  draw(cx) {
    this.syncModalClose();
    const changed = shared(CHANGED);
    if (changed && changed.source === this.target?.key && changed.at !== this.changedAt) {
      this.changedAt = changed.at;
      cx.spawn(async cx => { await cx.sleep(0); if (this.target?.key === changed.source) this.refresh(cx, true, changed.source); });
    }
    if (this.overlay) return this.kind === "board" ? this.boardView() : this.detailView(cx);
    if (this.other) return this.other.render(cx);
    // The menu left something to do. Taken in a task, after this draw: `cx.notify()` is refused in it.
    if (!checking() && waiting(this.panelId)) cx.spawn(async cx => { await cx.sleep(0); const q = take(this.panelId); if (q) this.act(q, cx); cx.notify(); });
    // Shown again, or a new folder while shown: read it after this render. `cx.notify()` throws
    // during render, and a task's body runs at once up to its first await, so it waits a tick
    // first (calling refresh here directly left the panel stuck on "Loading issues…" until ↻).
    const here = location()?.key ?? null, shown = !checking() && this.shown();
    if (shown && (!this.wasShown || here !== this.key) && here !== this.queued) {
      this.queued = here;
      cx.spawn(async cx => { await cx.sleep(0); this.queued = undefined; this.due(cx); });
    }
    this.wasShown = shown;
    if (!checking() && keysMoved()) cx.spawn(async cx => { await cx.sleep(0); bindSave(cx); });
    const bar = this.scrollbarReady(cx);
    const t = theme(), bare = props()?.bare === true || inSheet(layout()) === true;
    if (here !== this.key) return v_flex().p(12).child(this.note(t, here ? "Loading issues…" : "Focus a terminal on a connected machine."));
    const issues = this.issues;
    // Area only for a repository whose open issues have areas; its view falls back to the starting one.
    const views = VIEWS.filter(v => (v.id !== "area" || issues.some(i => i.areas.length))
      && (v.id !== "flow" || this.mode === "open"));
    const view = this.shownView = views.some(v => v.id === this.view) ? this.view : this.start ?? "priority";
    const text = this.query.value().trim(), found = search(issues, text), folded = this.folded();
    const rows = this.rows(), at = this.at(rows);
    const blocked = issues.filter(isBlocked).length, moving = issues.filter(i => inProgress(i) && !isBlocked(i)).length;
    // "No priority" says something only where priorities are used.
    const ranked = this.ranked || issues.some(i => i.priority !== null);
    const unranked = ranked ? issues.filter(i => i.priority === null).length : 0;
    const cols = this.columns(issues, view, ranked);
    // More are open than were read: say so, in a search too.
    const summary = [text ? `${found.length} of ${issues.length} match` : `${issues.length} loaded`,
      this.more && "more available", this.mode === "open" && moving && `${moving} in progress`,
      this.mode === "open" && blocked && `${blocked} blocked`, unranked && `${unranked} no priority`].filter(Boolean).join(" · ");

    // Built before the rows: Tab takes the controls in the order they are built.
    const refresh = C.icon(t, "issues-refresh", `mods/${MOD}/refresh.svg`, this.fetched ? `Refresh (last: ${ago(this.fetched)})` : "Refresh",
      cx => {
        this.refresh(cx, true);
        if (this.section === "members") this.loadMembers(cx, true);
        if (this.section === "alerts") this.loadAlerts(cx, true);
      }, { name: "Refresh", spin: this.loading || this.alertLoading });
    const sections = h_flex().flex_none().gap(4).px(10).pb(6).items_center()
      .children(["issues", "members", "alerts"].map(section => C.tool(t, "section-" + section,
        section === "issues" ? "Issues" : section === "members" ? "Members" : "Alerts",
        cx => this.switchSection(section, cx), { on: this.section === section })));
    if (this.section === "members" || this.section === "alerts") return v_flex().id("issues").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12.5)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(32).flex_none().pl(14).pr(8).gap(2).items_center()
        .child(div().flex_none().font_medium().child("Issues"))
        .child(div().flex_1().min_w(0).truncate().text_right().px(6).text_color(t.dim).child(this.repo ? (this.on ?? "Local") + " · " + this.repo : ""))
        .child(refresh))
      .child(sections)
      .child(this.section === "members" ? this.membersView(t) : this.alertsView(t));
    const draft = this.drafts.get(0);
    const modes = h_flex().flex_none().flex_wrap().gap(4).px(10).pb(6).items_center()
      .child(C.tool(t, "issues-list-mode", "List", cx => this.switchSection("issues", cx), { on: this.section === "issues" }))
      .child(C.button(t, "boards", "Boards", cx => this.openBoard(cx), { place: "panel", off: !this.target }))
      .children(["open", "closed"].map(mode => C.tool(t, "mode-" + mode, mode[0].toUpperCase() + mode.slice(1),
        cx => this.switchMode(mode, cx), { on: this.mode === mode })))
      .child(div().flex_1())
      .child(C.button(t, "new", "+ New", cx => {
        this.scroll.scroll_to_item(0);
        this.startEditing({ number: 0, title: "", body: "" }, cx);
      }, { place: "panel", kind: "primary", off: !this.target || !!draft }));
    const group = this.groupBy(views, view, t), find = this.searchField(t);
    const items = [];
    for (const [k, { g, i }] of rows.entries()) {
      if (i) {
        // Tab passes the headings and every row but the one the keyboard is on: the list's keys go to those.
        const row = () => this.row(g, i, t, cols);
        items.push(this.framed(`${g.id}-${i.number}`, k === at ? row() : C.untabbed(row), k === at, t));
        continue;
      }
      // A group's heading, drawn as a section of the Git panel's Refs view: a line above every one
      // but the first, the fold mark, the title in capitals and its count. The issues start at the
      // fold mark (`INSET`): set in under the title, the margin left of their numbers was too wide.
      const closed = folded.has(`${view}:${g.id}`);
      const heading = this.framed(g.id, C.untabbed(() => C.heading(t, `group-${g.id}`, g.title, g.issues.length,
        { open: !closed, fold: cx => { this.clicked(g); this.toggle(g.id, cx); } })), k === at, t);
      items.push(v_flex().flex_none().when(items.length > 0, el => el.mt(6).pt(6).border_t(1).border_color(t.border)).child(heading));
    }

    if (draft) items.unshift(this.newIssue(t, draft));
    if (this.more) items.push(h_flex().flex_none().child(C.button(t, "more", "Load more issues",
      cx => { this.depth++; this.refresh(cx, true); }, { place: "panel", off: this.loading })));

    // What stands in the place of the list. With issues to show, an error is above them.
    const empty = issues.length ? (found.length ? null : "No issues match") : this.error ?? this.none ?? (this.loading ? "Loading issues…" : this.repo ? "No " + this.mode + " issues" : null);

    return v_flex().id("issues").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12.5)
      .on_key_down((e, cx) => this.listKey(e, cx))
      .when(!rows.length, el => el.track_focus(this.handle))
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      // Header: the repository at the right end, and a refresh button.
      .child(h_flex().h(32).flex_none().pl(14).pr(8).gap(2).items_center()
        .child(div().flex_none().font_medium().child("Issues"))
        .child(div().flex_1().min_w(0).truncate().text_right().px(6).text_color(t.dim).child(this.repo ? (this.on ?? "Local") + " · " + this.repo : ""))
        .child(refresh))
      .child(sections)
      .child(modes)
      .when(!!this.receipt, el => el.child(div().flex_none().px(14).pb(6).text_color(t.ansi2).child(this.receipt)))
      // How the list is grouped, the search, and what is in it.
      .child(h_flex().flex_none().px(12).pb(6).gap(6).items_center()
        .child(group)
        .child(find))
      .when(issues.length > 0, el => el.child(div().flex_none().px(14).pb(6).truncate().text_size(11).text_color(t.dim).child(summary)))
      .when(Boolean(this.error) && issues.length > 0, el => el.child(C.message(t, this.error, true).flex_none().mx(6)))
      .child(div().flex_1().min_h(0).relative().border_t(1).border_color(t.border)
        .child(v_flex().id("issues-list").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).p(6).gap(4)
          .children(items)
          .when(Boolean(empty), el => el.child(C.message(t, empty, empty === this.error))))
        .when(bar, el => el.child(Scrollbar.vertical("issues-list").absolute().inset_0())));
  }
}
