import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as data from "../mods/issues/data.js";

const read = file => readFileSync(file, "utf8");
const code = name => read("mods/issues/" + name + ".js").replace(/^import [^;]+;$/gm, "");
const stub = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const body = args.includes("--input") ? JSON.parse(fs.readFileSync(0,"utf8")) : null;
fs.appendFileSync("calls", JSON.stringify({ cli: process.argv[1].split("/").pop(), args, body,
  leaked: Object.values(process.env).includes("ambient-secret") }) + "\\n");
if (args[0] === "auth") {
  if (args[1] === "status" && !args.includes("--hostname")) {
    const gitlab = process.argv[1].endsWith("/glab");
    const key = gitlab ? "TEST_GLAB_HOSTS" : "TEST_GH_HOSTS";
    const configured = (process.env[key] ?? "").split(",").filter(Boolean);
    const hosts = gitlab && !args.includes("--all") ? configured.slice(0, 1) : configured;
    for (const host of hosts) {
      console.log("Logged in to " + host + " as test");
      if (gitlab)
        console.log("REST API Endpoint: https://" + (host === "ssh.go.btech.id" ? "go.btech.id" : host) + "/api/v4/");
    }
    process.exit(0);
  }
  console.error("auth-secret");
  process.exit(process.env.NO_LOGIN ? 1 : 0);
}
const host = args[args.indexOf("--hostname") + 1];
if (process.env.FAILURE || process.env.FAILURE_HOST === host) {
  console.error("HTTP 403 forbidden private-token");
  process.exit(1);
}
if (process.env.EMPTY_WRITE && args[0] === "api") process.exit(0);
console.log(args[5]?.includes("/labels?") ? (process.env.LABELS ?? "[]") : fs.readFileSync("result","utf8"));
`;

function fixture(t, lab) {
  const root = mkdtempSync(join(tmpdir(), "herdr-issues-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "sub dir"), bin = join(root, "bin");
  mkdirSync(cwd); mkdirSync(bin);
  for (const cli of ["gh", "glab"]) writeFileSync(join(bin, cli), stub, { mode: 0o755 });
  const env = { HOME: root, GIT_CONFIG_NOSYSTEM: "1", PATH: bin, TEST_GH_HOSTS: "github.com", TEST_GLAB_HOSTS: "gitlab.com" };
  for (const key of ["GH_TOKEN","GH_ENTERPRISE_TOKEN","GITHUB_TOKEN","GITHUB_ENTERPRISE_TOKEN","GLAB_TOKEN",
    "GITLAB_TOKEN","GITLAB_ACCESS_TOKEN","OAUTH_TOKEN","CI_JOB_TOKEN","GH_HOST","GH_REPO","GITLAB_HOST"])
    env[key] = "ambient-secret";
  const git = (...args) => execFileSync("/usr/bin/git", args, { cwd: root, env });
  git("init", "-q");
  git("remote", "add", "origin", lab ? "git@lab.example.com:team/sub/project.git" : "https://user:remote-secret@github.com/team/project.git");
  const f = { root, git, env, on: "build", pane: "p1", ready: true, shown: null, executions: [],
    result: value => {
      const json = JSON.stringify(value);
      writeFileSync(join(root, "result"), json);
      writeFileSync(join(cwd, "result"), json);
    },
    calls: () => [root, cwd].flatMap(dir => existsSync(join(dir, "calls"))
      ? read(join(dir, "calls")).trim().split("\n").map(JSON.parse) : []),
    api: () => f.calls().filter(c => c.args[0] === "api") };
  // No inherited auth, remotes or CLI search path. The only executables on
  // PATH are these two stubs, even for a regression in host selection.
  const host = {
    focused: () => f.overlayFocus ? { space: "s", tab: "t", pane: null, terminal: null, shown: null }
      : ({ space: "s", tab: "t", pane: f.pane, terminal: f.terminal ?? f.on + "/1", shown: f.shown }),
    spaces: () => f.noModalContext ? [] : [{ active: true, id: "s", machine: f.on, tabs: [{ id: "t", active: true }] }],
    panes: () => f.noModalContext ? [] : [{ pane: "p1", tab: "t", cwd, terminal: f.on + "/1" }],
    machines: () => [{ name: f.on, layout: f.ready ? "ready" : "offline" }],
    exec: async (cmd, args, options) => {
      f.executions.push({ cmd, args, ...options });
      if (cmd === "sh" && args[5] === "api" && f.respond)
        f.result(f.respond(args[10], args[9], args[3] && JSON.parse(args[3]), args[7]));
      const { status: code, stdout, stderr } = spawnSync({ git: "/usr/bin/git", sh: "/bin/sh" }[cmd],
        args, { env, cwd: options.cwd, encoding: "utf8" });
      if (f.afterExec) await f.afterExec(cmd, args);
      return { code, stdout, stderr };
    },
  };
  const forge = Function(...Object.keys(host), code("forge").replaceAll("export ", "") +
    "\nreturn {connect,connectAlertSources,remote,location,sameLocation}")(...Object.values(host));
  return Object.assign(f, host, forge, { open: () => {
    const at = forge.location();
    return forge.connect(at, () => forge.sameLocation(at));
  } });
}

const ghIssue = (number, state = "OPEN") => ({
  number, state, title: "Build docs", body: "Existing", author: { login: "pat" }, comments: { totalCount: 1 },
  assignees: { nodes: [{ login: "dev" }] }, labels: { nodes: [{ name: "P1", color: "ff0000" }] },
  blockedBy: { nodes: [] }, blocking: { nodes: [] },
});
const graph = (nodes, cursor = null) => ({ data: { repository: { nameWithOwner: "team/project",
  issues: { nodes, pageInfo: { hasNextPage: !!cursor, endCursor: cursor } } } } });
const glIssue = (iid, state = "opened") => ({
  iid, id: iid + 100, state, title: "Build docs", description: "Existing",
  author: { username: "pat" }, assignees: [{ username: "dev" }], labels: ["P1", "area:docs"],
});
const thread = { id: "discussion123", individual_note: false, notes: [
  { id: 200, author: { username: "sam" }, body: "Root" },
  { id: 201, author: { username: "alex" }, body: "Nested" },
] };
const single = { id: "single", individual_note: true, notes: [thread.notes[0]] };

for (const lab of [false, true]) {
  const cli = lab ? "glab" : "gh";
  const host = lab ? "lab.example.com" : "github.com";
  const base = lab ? "projects/team%2Fsub%2Fproject" : "repos/team/project";
  test(cli + " pins every operation, preserves literal text and maps write methods", async t => {
    const f = fixture(t, lab), target = await f.open();
    assert.ok(!JSON.stringify(target).includes("remote-secret"));
    f.result(lab ? [glIssue(7)] : graph([ghIssue(7)]));
    const { issues } = await data.fetchIssues(target, "open");
    assert.equal(issues[0].number, 7);
    assert.equal(issues[0].priority, 1);
    assert.equal(data.search(issues, "docs @dev").length, 1);
    f.result(lab ? [single, thread] : [{ id: 1, user: { login: "sam" }, body: "Root" }]);
    const rows = await data.discussion(target, 7);
    assert.equal(rows[0].root.author, "sam");
    assert.equal(rows[0].thread, null);
    assert.deepEqual(rows[0].replies, []);
    if (lab) {
      assert.equal(rows[1].thread, thread.id);
      assert.equal(rows[1].replies[0].author, "alex");
      assert.equal(rows[1].replies[0].body, "Nested");
      assert.throws(() => data.reply(target, 7, "text", "../1"), /discussion ID/);
    } else assert.throws(() => data.reply(target, 7, "text", "fake"), /flat/);
    assert.throws(() => data.reply(target, 7, "  "), /comment/);
    assert.throws(() => data.changeState(target, "7?x", true), /issue number/);
    const text = "@file\n' $(touch BAD) `touch BAD` $HOME {owner} :repo \" \\";
    f.result(lab ? glIssue(7) : ghIssue(7));
    assert.equal(await data.createIssue(target, "New", text), 7);
    await data.editIssue(target, 7, { body: text }, issues[0]);
    await data.changeState(target, 7, true);
    await data.changeState(target, 7, false);
    await data.reply(target, 7, text);
    if (lab) await data.reply(target, 7, text, rows[1].thread);
    const writes = f.api().filter(c => c.args[4] !== "GET" && c.args[5] !== "graphql");
    const field = lab ? "description" : "body", method = lab ? "PUT" : "PATCH";
    assert.deepEqual(writes.map(c => [c.args[4], c.args[5], c.body]), [
      ["POST", base + "/issues", { title: "New", [field]: text }],
      [method, base + "/issues/7", { [field]: text }],
      [method, base + "/issues/7", lab ? { state_event: "close" } : { state: "closed" }],
      [method, base + "/issues/7", lab ? { state_event: "reopen" } : { state: "open" }],
      ["POST", base + (lab ? "/issues/7/notes" : "/issues/7/comments"), { body: text }],
      ...(lab ? [["POST", base + "/issues/7/discussions/discussion123/notes", { body: text }]] : []),
    ]);
    for (const c of f.calls()) {
      assert.equal(c.cli, cli);
      assert.equal(c.leaked, false);
      assert.equal(c.args[c.args.indexOf("--hostname") + 1], host);
    }
    for (const c of f.executions) {
      assert.equal(c.on, "build");
      if (c.cmd === "sh") assert.equal(c.cwd, f.root);
    }
    assert.equal(existsSync(join(f.root, "BAD")), false);
    if (!lab) assert.deepEqual(f.api()[0].body.variables, { owner: "team", name: "project", cursor: null, state: "OPEN" });
    else assert.match(f.api()[0].args[5], /scope=all&state=opened/);
  });

  test(cli + " rejects missing login, stale edit, changed remote and provider failures without leaking secrets", async t => {
    const f = fixture(t, lab);
    f.env.NO_LOGIN = "1";
    await assert.rejects(f.open(), e => /auth login/.test(e.message) && !/secret/.test(e.message));
    assert.equal(f.api().length, 0);
    delete f.env.NO_LOGIN;
    const target = await f.open();
    f.result({ title: "Updated elsewhere" });
    await assert.rejects(data.editIssue(target, 1, { title: "Change" }, { title: "Before" }), /changed/);
    assert.equal(f.api().length, 1);
    f.env.FAILURE = "1";
    for (const action of [() => data.fetchIssues(target, "closed"), () => data.discussion(target, 1), () => data.reply(target, 1, "hello")]) {
      await assert.rejects(action(), e => /HTTP 403/.test(e.message) && !/private-token/.test(e.message));
    }
    delete f.env.FAILURE;
    f.git("remote", "set-url", "origin", "https://gitlab.com/team/new.git");
    await assert.rejects(data.createIssue(target, "New", "test"), /remote changed/);
    assert.equal(f.api().length, 4);
    f.on = "another";
    await assert.rejects(data.reply(target, 1, "hello"), /Focused repository/);
    assert.equal(f.api().length, 4);
  });

  test(cli + " pages issue state and comments with distinct IDs", async () => {
    const calls = [];
    const target = { lab, path: "team/project",
      graph: async (_, v) => { calls.push(v); return v.cursor ? graph([ghIssue(2, "CLOSED")]) : graph([ghIssue(1, "CLOSED")], "next"); },
      api: async path => {
        calls.push(path);
        const list = path.includes("state=");
        const first = path.endsWith("page=1");
        return Array.from({ length: first ? 100 : 1 }, (_, k) => {
          const id = first ? k + 1 : 101;
          return list ? glIssue(id, "closed") : lab ? { ...single, id: String(id) } : { id, body: "Comment" };
        });
      } };
    const result = await data.fetchIssues(target, "closed", 2);
    assert.equal(result.issues.length, lab ? 101 : 2);
    assert.ok(result.issues.every(i => i.state === "closed"));
    if (lab) assert.match(calls[1], /state=closed.*page=2/);
    else assert.equal(calls[1].cursor, "next");
    assert.equal((await data.discussion(target, 1)).length, 101);
    assert.match(calls[3], lab ? /discussions.*page=2/ : /comments.*page=2/);
  });
}

test("root-level provider API requests stay host-pinned and outside the focused repository", async t => {
  for (const lab of [false, true]) {
    const f = fixture(t, lab), target = await f.open();
    f.result([]);
    await target.apiRoot(lab ? "todos?state=pending" : "notifications?all=false");
    const call = f.api().at(-1);
    assert.equal(call.args[4], "GET");
    assert.equal(call.args[5], lab ? "todos?state=pending" : "notifications?all=false");
    assert.equal(call.args[call.args.indexOf("--hostname") + 1], lab ? "lab.example.com" : "github.com");
    assert.ok(!call.args[5].includes("team%2Fsub%2Fproject") && !call.args[5].includes("repos/team/project"));
  }
});

test("fetches unread GitHub Issue notifications and excludes read rows and pull requests", async t => {
  const f = fixture(t, false), target = await f.open();
  f.respond = path => path.startsWith("notifications?") ? [
    { id: "1", unread: true, reason: "mention", subject: { type: "Issue", title: "Direct", url: "https://api.github.com/repos/team/project/issues/41" }, repository: { full_name: "team/project" }, updated_at: "2026-12-01T00:00:00Z" },
    { id: "2", unread: true, reason: "team_mention", subject: { type: "Issue", title: "Team", url: "https://api.github.com/repos/team/project/issues/42" }, repository: { full_name: "team/project" } },
    { id: "3", unread: true, reason: "subscribed", subject: { type: "Issue", title: "Subscribed", url: "https://api.github.com/repos/team/project/issues/43" }, repository: { full_name: "team/project" } },
    { id: "4", unread: false, reason: "mention", subject: { type: "Issue", title: "Read", url: "https://api.github.com/repos/team/project/issues/44" }, repository: { full_name: "team/project" } },
    { id: "5", unread: true, reason: "mention", subject: { type: "PullRequest", title: "PR", url: "https://api.github.com/repos/team/project/issues/45" }, repository: { full_name: "team/project" } },
  ] : [];
  const { alerts, more } = await data.fetchAlerts(target);
  assert.deepEqual(alerts.map(a => [a.id, a.activity, a.number, a.url]), [
    ["1", "mention", 41, "https://github.com/team/project/issues/41"],
    ["2", "team_mention", 42, "https://github.com/team/project/issues/42"],
    ["3", "subscribed", 43, "https://github.com/team/project/issues/43"],
  ]);
  assert.equal(more, false);
  assert.ok(f.api().every(c => c.args[4] === "GET"));
});

test("fetches pending GitLab Todos across action and target types", async t => {
  const f = fixture(t, true), target = await f.open();
  f.respond = path => path.startsWith("todos?") ? [
    { id: 11, state: "pending", action_name: "mentioned", target_type: "Issue", target_url: "https://lab.example.com/team/sub/project/-/issues/7", body: "Please review", author: { username: "pat" }, target: { iid: 7, title: "Please review docs" }, project: { path_with_namespace: "team/sub/project" } },
    { id: 12, state: "done", action_name: "mentioned", target_type: "Issue", target_url: "https://lab.example.com/team/sub/project/-/issues/8", target: { title: "Done" }, project: { path_with_namespace: "team/sub/project" } },
    { id: 13, state: "pending", action_name: "assigned", target_type: "Issue", target_url: "https://lab.example.com/team/sub/project/-/issues/9", target: { title: "Assigned" }, project: { path_with_namespace: "team/sub/project" } },
    { id: 14, state: "pending", action_name: "assigned", target_type: "MergeRequest", target_url: "https://lab.example.com/team/sub/project/-/merge_requests/10", target: { iid: 10, title: "Assigned MR" }, project: { path_with_namespace: "team/sub/project" } },
    { id: 15, state: "pending", action_name: "mentioned", target_type: "Commit", target_url: "https://lab.example.com/team/sub/project/-/commit/abc123", body: "Commit todo", target: { id: "abc123" }, project: { path_with_namespace: "team/sub/project" } },
  ] : [];
  const { alerts, more } = await data.fetchAlerts(target);
  assert.deepEqual(alerts.map(a => [a.id, a.state, a.targetType, a.number ?? null, a.title, a.activity]), [
    [11, "pending", "Issue", 7, "Please review docs", "mentioned"],
    [13, "pending", "Issue", 9, "Assigned", "assigned"],
    [14, "pending", "MergeRequest", 10, "Assigned MR", "assigned"],
    [15, "pending", "Commit", null, "Commit todo", "mentioned"],
  ]);
  assert.deepEqual(alerts.map(a => a.url), [
    "https://lab.example.com/team/sub/project/-/issues/7",
    "https://lab.example.com/team/sub/project/-/issues/9",
    "https://lab.example.com/team/sub/project/-/merge_requests/10",
    "https://lab.example.com/team/sub/project/-/commit/abc123",
  ]);
  assert.equal(more, false);
  assert.match(f.api()[0].args[5], /^todos\?state=pending&per_page=50&page=1$/);
  assert.ok(f.api().every(c => c.args[4] === "GET"));
});

test("fetches done GitLab Todos including assigned MergeRequests", async t => {
  const f = fixture(t, true), target = await f.open();
  f.respond = path => path.startsWith("todos?") ? [
    { id: 21, state: "done", action_name: "assigned", target_type: "MergeRequest", target_url: "https://lab.example.com/team/sub/project/-/merge_requests/12", target: { iid: 12, title: "Assigned MR" }, project: { path_with_namespace: "team/sub/project" } },
    { id: 22, state: "pending", action_name: "mentioned", target_type: "Issue", target_url: "https://lab.example.com/team/sub/project/-/issues/13", target: { iid: 13, title: "Pending issue" }, project: { path_with_namespace: "team/sub/project" } },
  ] : [];
  const { alerts } = await data.fetchAlerts(target, 1, "done");
  assert.deepEqual(alerts.map(a => [a.id, a.state, a.targetType, a.number, a.title]), [
    [21, "done", "MergeRequest", 12, "Assigned MR"],
  ]);
  assert.match(f.api()[0].args[5], /^todos\?state=done&per_page=50&page=1$/);
});

test("skips unsafe GitLab Todo URLs without hiding valid siblings", async t => {
  const f = fixture(t, true), target = await f.open();
  f.respond = path => path.startsWith("todos?") ? [
    { id: 30, state: "pending", action_name: "mentioned", target_type: "Issue", target_url: "https://lab.example.com/team/sub/project/-/issues/30", target: { iid: 30, title: "Safe" }, project: { path_with_namespace: "team/sub/project" } },
    ...["https://evil.example/team/sub/project/-/issues/31", "https://user:secret@lab.example.com/team/sub/project/-/issues/32",
      "https://lab.example.com/team/sub/project/-/issues/33?redirect=evil", "not-a-url"].map((target_url, index) =>
      ({ id: 31 + index, state: "pending", action_name: "mentioned", target_type: "Issue", target_url,
        target: { iid: 31 + index, title: "Unsafe" }, project: { path_with_namespace: "team/sub/project" } })),
  ] : [];
  const { alerts } = await data.fetchAlerts(target);
  assert.deepEqual(alerts.map(a => [a.id, a.title, a.url]), [
    [30, "Safe", "https://lab.example.com/team/sub/project/-/issues/30"],
  ]);
});
test("marks GitHub notifications read through the host-pinned thread endpoint", async t => {
  const f = fixture(t, false), target = await f.open();
  f.env.EMPTY_WRITE = "1";
  f.respond = () => ({});
  await data.markAlertRead(target, "123456");
  const call = f.api().at(-1);
  assert.deepEqual([call.args[4], call.args[5], call.args[call.args.indexOf("--hostname") + 1], call.body],
    ["PATCH", "notifications/threads/123456", "github.com", null]);
});

test("marks GitLab Todos done through the authenticated host", async t => {
  const f = fixture(t, true), target = await f.open();
  f.env.EMPTY_WRITE = "1";
  f.respond = () => ({});
  await data.markAlertRead(target, 42);
  const call = f.api().at(-1);
  assert.deepEqual([call.args[4], call.args[5], call.args[call.args.indexOf("--hostname") + 1], call.body],
    ["POST", "todos/42/mark_as_done", "lab.example.com", null]);
});

test("normalizes GitLab Todos whose work_items URLs include note anchors", async t => {
  const f = fixture(t, true), target = { ...await f.open(), webHost: "lab.example.com" };
  f.respond = path => path.startsWith("todos?") ? [{
    id: 15, state: "pending", action_name: "assigned", target_type: "Issue",
    target_url: "https://lab.example.com/team/sub/project/-/work_items/17#note_272358",
    target: { iid: 17, title: "Current GitLab issue" },
    project: { path_with_namespace: "team/sub/project" },
  }] : [];
  const { alerts } = await data.fetchAlerts(target);
  assert.deepEqual(alerts.map(alert => [alert.number, alert.url]), [
    [17, "https://lab.example.com/team/sub/project/-/work_items/17#note_272358"],
  ]);
  f.respond = path => path.startsWith("todos?") ? [{
    id: 16, state: "pending", action_name: "mentioned", target_type: "Issue",
    target_url: "https://lab.example.com/team/sub/project/-/work_items/17#other-anchor",
    target: { iid: 17, title: "Current GitLab issue" },
    project: { path_with_namespace: "team/sub/project" },
  }] : [];
  assert.deepEqual((await data.fetchAlerts(target)).alerts, []);
});

test("rejects unsafe alert URLs and reports requested next-page availability", async t => {
  for (const lab of [false, true]) {
    const f = fixture(t, lab), target = await f.open();
    f.respond = path => path.includes("page=2") ? Array.from({ length: 50 }, (_, i) => lab
      ? { id: i + 1, state: "pending", action_name: "mentioned", target_type: "Issue", target_url: `https://lab.example.com/team/sub/project/-/issues/${i + 1}`, target: { title: "Page 2" }, project: { path_with_namespace: "team/sub/project" } }
      : { id: String(i + 1), unread: true, reason: "mention", subject: { type: "Issue", title: "Page 2", url: `https://api.github.com/repos/team/project/issues/${i + 1}` }, repository: { full_name: "team/project" } })
      : lab
        ? [{ id: 1, state: "pending", action_name: "mentioned", target_type: "Issue", target_url: "https://evil.example/team/sub/project/-/issues/7", target: { title: "Bad" }, project: { path_with_namespace: "team/sub/project" } }]
        : [{ id: "1", unread: true, reason: "mention", subject: { type: "Issue", title: "Bad", url: "https://evil.example/repos/team/project/issues/7" }, repository: { full_name: "team/project" } }];
    if (lab) assert.deepEqual((await data.fetchAlerts(target)).alerts, []);
    else await assert.rejects(data.fetchAlerts(target), /alert|notification|URL|issue/i);
    const { alerts, more } = await data.fetchAlerts(target, 2);
    assert.equal(alerts.length, 50);
    assert.equal(more, true);
    assert.match(f.api().at(-1).args[5], /page=2$/);
  }
});

test("alert context menu offers Mark as read with the alert's source identity", () => {
  const state = {};
  const { rows, take } = Function("props", "shared", "setShared",
    code("menu").replace("export default class Menu", "class Menu").replaceAll("export ", "") +
      "\nreturn { rows, take };")(() => ({ refocus: false }), key => state[key],
        (key, value) => { if (value == null) delete state[key]; else state[key] = value; });
  const menu = rows({ alert: true, number: 7, title: "Build docs", url: "https://github.com/team/project/issues/7",
    panel: "panel-1", source: "focused-source", provider: "GitHub", host: "github.com", alertId: "123456" });
  assert.deepEqual(menu.filter(row => row.label).map(row => row.label),
    ["Open in browser", "Copy link", "Mark as read"]);
  menu.find(row => row.label === "Mark as read").act({});
  const request = take("panel-1");
  assert.deepEqual([request.op, request.source, request.provider, request.host, request.alertId],
    ["mark-alert-read", "focused-source", "GitHub", "github.com", "123456"]);
});
test("GitLab Done Todos context menus omit Mark as read but keep it for pending Todos", () => {
  const state = {};
  const { rows } = Function("props", "shared", "setShared",
    code("menu").replace("export default class Menu", "class Menu").replaceAll("export ", "") +
      "\nreturn { rows };")(() => ({ refocus: false }), key => state[key],
        (key, value) => { if (value == null) delete state[key]; else state[key] = value; });
  for (const [status, expected] of [["done", ["Open in browser", "Copy link"]], ["pending", ["Open in browser", "Copy link", "Mark as read"]]]) {
    const menu = rows({ alert: true, number: null, title: "Release commit",
      url: "https://gitlab.com/team/project/-/commit/abc123", state: status, targetType: "Commit",
      panel: "panel-1", source: "focused-source", provider: "GitLab", host: "gitlab.com", alertId: 43 });
    assert.deepEqual(menu.filter(row => row.label).map(row => row.label), expected);
  }
});

test("loads every repository member with the provider role", async () => {
  for (const lab of [false, true]) {
    const calls = [];
    const first = Array.from({ length: 100 }, (_, id) => lab
      ? { id: id + 1, username: "member-" + id, name: "Member " + id, access_level: 30 }
      : { id: id + 1, login: "member-" + id, name: "Member " + id, role_name: "write" });
    const target = { lab, api: async path => {
      calls.push(path);
      return path.endsWith("page=1") ? first : [lab
        ? { id: 101, username: "last", name: "Last", access_level: 40 }
        : { id: 101, login: "last", name: "Last", role_name: "maintain" }];
    } };
    const members = await data.listMembers(target);
    assert.equal(members.length, 101);
    assert.deepEqual(members[0], { username: "member-0", name: "Member 0", role: lab ? "Developer" : "Write" });
    assert.deepEqual(members[100], { username: "last", name: "Last", role: lab ? "Maintainer" : "Maintain" });
    assert.match(calls[0], lab ? /^members\/all\?per_page=100&page=1$/ : /^collaborators\?per_page=100&page=1$/);
    assert.match(calls[1], /page=2$/);
  }
});

test("rejects malformed repository member data", async () => {
  await assert.rejects(data.listMembers({ lab: false, api: async () => [{ id: 1 }] }), /member data/);
});

test("refuse ambiguous focus, unsafe paths, missing remotes and forged hosts", async t => {
  const f = fixture(t, true);
  for (const input of ["file:///dir/project", "git@-evil.test:a/b", "git@bad..host:g/p", "https://host.test/g/../p",
    "https://host.test/a/b?token=secret", "git@example.org:group/a%2fb", "https://host.test/a/b\n-c", "https://host.test/a/$(cmd)"])
    assert.equal(f.remote(input), null, input);
  for (const [key, value] of [["shown","preview"], ["terminal","other/1"], ["pane",null], ["ready",false]]) {
    const old = f[key]; f[key] = value;
    assert.equal(f.location(), null); f[key] = old;
  }
  f.git("remote","remove","origin");
  await assert.rejects(f.open(), /remote/);
  assert.equal(f.calls().length, 0);
});

test("layout and toolbar both place Issues immediately after Files", () => {
  const find = node => node.id === "panel-body" ? node : node.children?.map(find).find(Boolean);
  const panels = find(JSON.parse(read("layouts/herdr-personal.json"))).children;
  const next = panels[panels.findIndex(p => p.id === "files") + 1];
  assert.equal(next.id, "issues");
  assert.equal(next.content.mod, "issues");
  assert.match(read("mods/sheet-tabs-orchestration/main.js"), /panelButton\("files".*\n.*panelButton\("issues", "Issues", "mods\/issues\/issues.svg"/);
});

// Run both mod copies and upstream controls in one module, as Herdr does.
// Stub native elements and focus, leaving actual callbacks and Tab order intact.
function panel(f) {
  const actions = new Map(), labels = [], overlays = [], errors = [], instances = new Map();
  let active, properties = {}, serial = 0;
  const sharedState = new Map();
  const cx = {
    focus_handle: () => ({ focus() { active = this; }, is_focused() { return this === active; } }),
    notify() {}, stop_propagation() {}, timer: { after() {} }, sleep: async () => {},
    spawn(fn) { Promise.resolve(fn(this)).catch(e => errors.push(e)); },
    open_url(url) { f.opened = url; },
    write_to_clipboard(text) { f.clipboard = text; },
  };
  const field = { new: ({ value = "" }) => {
    let released = false;
    return { on() {}, focus() {}, release() { released = true; }, set_auto_grow() {},
      value() { assert.ok(!released); return value; }, set_value(v) { value = v; } };
  } };
  const element = () => {
    let id, keyContext;
    const node = new Proxy({}, { get: (_, key) => (...args) => {
      if (key === "id") id = args[0];
      if (key === "key_context") keyContext = args[0].toLowerCase();
      if (key === "on_action") actions.set(`${keyContext}:${args[0]}`, () => args[1]({}, cx));
      if (key === "when" && args[0]) args[1](node);
      if (key === "child" && typeof args[0] === "string") labels.push(args[0]);
      if (id && key === "on_click") actions.set(id, context => args[0]({}, context));
      if (id && key === "on_key_down") actions.set(id + ":key", key => args[0]({ key }, cx));
      if (key === "track_focus" && args[0]?.is_focused?.()) f.focus = id;
      if (key === "track_scroll") assert.equal(typeof args[0]?.scroll_to_item, "function");
      return node;
    } });
    return node;
  };
  const native = { new: id => element().id(id) };
  let Panel;
  const makePanel = () => Function(...Object.keys(imports), "C", code("main").replace("export default class", "class") +
    "\nreturn Issues")(...Object.values(imports), C);
  const imports = { location: f.location, sameLocation: f.sameLocation, connect: f.connect,
    connectAlertSources: f.connectAlertSources, spaces: f.spaces, View: class {}, Menu: class { init() {} }, token: () => String(++serial),
    checking: () => true, props: () => properties, theme: () => ({}), layout: () => null,
    shared: key => sharedState.get(key), setShared: (key, value) => value == null ? sharedState.delete(key) : sharedState.set(key, value),
    ScrollHandle: { new: () => ({scroll_to_item(k) { this.item = k; }}) }, Scrollbar: { vertical: element },
    Button: native, Input: native, Textarea: native, InputState: field, TextareaState: field,
    Popover: native, window: () => ({}), knownAgents: async () => f.agents ?? [],
    run(name, args) { f.launched = { name, args }; },
    localStorage: { getItem: () => null, setItem() {} },
    TextView: { markdown: (_, body) => element().child(body) }, h_flex: element, v_flex: element, div: element, svg: element,
    openOverlay(spec) {
      overlays.push(spec);
      f.overlayFocus = true;
      const id = "overlay-" + overlays.length;
      const previous = properties;
      properties = { ...spec.props, overlay: id };
      const view = new (f.isolatedModalModule ? makePanel() : Panel)();
      instances.set(id, view);
      view.init({}, cx);
      properties = previous;
      return id;
    },
    closeOverlay(id) {
      const view = instances.get(id);
      assert.ok(view, `Unknown overlay ${id}`);
      if (f.deferOverlayClose) Promise.resolve().then(() => view.close(cx));
      else cx.spawn(() => view.close(cx));
      instances.delete(id);
      if (!instances.size) f.overlayFocus = false;
    },
  };
  const C = Function(...Object.keys(imports), code("controls").replaceAll("export ", "") +
    "\nreturn {button,tool,control,field,filter,chrome,icon,heading,dropdown,choices,message,untabbed,hasKeyboard,tabbed,viewHasKeyboard,focusControl,link}")(...Object.values(imports));
  Object.assign(imports, data);
  Panel = makePanel();
  const ui = new Panel();
  ui.init({}, cx);
  const top = () => [...instances.values()].at(-1) ?? null;
  return { ui, cx, actions, overlays, instances,
    get modal() { return top(); },
    dismiss() { const view = top(); if (view) imports.closeOverlay(view.overlay); },
    draw(view = top() ?? ui) {
      const before = properties, id = view?.overlay;
      properties = id ? { ...overlays[Number(id.slice("overlay-".length)) - 1].props, overlay: id } : {};
      actions.clear(); labels.length = 0; f.focus = null;
      try { view.render(cx); return [...labels]; } finally { properties = before; }
    },
    async settle() {
      // Stub commands run synchronously. Flush promise continuations without
      // waiting for long-lived panel or dialog listeners.
      await new Promise(resolve => setImmediate(resolve));
      if (errors.length) throw errors.shift();
    },
  };
}

test("Alerts order newest first within each provider section", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  f.respond = (path, _method, _body, host) => host === "github.com" && path.startsWith("notifications?")
    ? [
        { id: "gh-old", unread: true, reason: "mention", updated_at: "2026-12-01T00:00:00Z",
          subject: { type: "Issue", title: "Older GitHub", url: "https://api.github.com/repos/team/project/issues/1" }, repository: { full_name: "team/project" } },
        { id: "gh-tie-first", unread: true, reason: "mention", updated_at: "2026-12-01T00:00:00Z",
          subject: { type: "Issue", title: "Tied GitHub first", url: "https://api.github.com/repos/team/project/issues/4" }, repository: { full_name: "team/project" } },
        { id: "gh-tie-second", unread: true, reason: "mention", updated_at: "2026-12-01T00:00:00Z",
          subject: { type: "Issue", title: "Tied GitHub second", url: "https://api.github.com/repos/team/project/issues/5" }, repository: { full_name: "team/project" } },
        { id: "gh-new", unread: true, reason: "mention", updated_at: "2026-12-03T00:00:00Z",
          subject: { type: "Issue", title: "Newest GitHub", url: "https://api.github.com/repos/team/project/issues/2" }, repository: { full_name: "team/project" } },
        { id: "gh-undated", unread: true, reason: "mention",
          subject: { type: "Issue", title: "Undated GitHub", url: "https://api.github.com/repos/team/project/issues/3" }, repository: { full_name: "team/project" } },
      ]
    : host === "gitlab.com" && path.startsWith("todos?")
      ? [
          { id: 1, state: "pending", action_name: "mentioned", target_type: "Issue", created_at: "2026-12-01T00:00:00Z",
            target_url: "https://gitlab.com/team/project/-/issues/1", target: { iid: 1, title: "Older GitLab" }, project: { path_with_namespace: "team/project" } },
          { id: 4, state: "pending", action_name: "mentioned", target_type: "Issue", created_at: "2026-12-01T00:00:00Z",
            target_url: "https://gitlab.com/team/project/-/issues/4", target: { iid: 4, title: "Tied GitLab first" }, project: { path_with_namespace: "team/project" } },
          { id: 5, state: "pending", action_name: "mentioned", target_type: "Issue", created_at: "2026-12-01T00:00:00Z",
            target_url: "https://gitlab.com/team/project/-/issues/5", target: { iid: 5, title: "Tied GitLab second" }, project: { path_with_namespace: "team/project" } },
          { id: 2, state: "pending", action_name: "mentioned", target_type: "Issue", created_at: "2026-12-03T00:00:00Z",
            target_url: "https://gitlab.com/team/project/-/issues/2", target: { iid: 2, title: "Newest GitLab" }, project: { path_with_namespace: "team/project" } },
          { id: 3, state: "pending", action_name: "mentioned", target_type: "Issue",
            target_url: "https://gitlab.com/team/project/-/issues/3", target: { iid: 3, title: "Undated GitLab" }, project: { path_with_namespace: "team/project" } },
        ]
      : [];
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  const content = draw().join(" ");
  assert.ok(content.indexOf("Newest GitHub") < content.indexOf("Older GitHub"), content);
  assert.ok(content.indexOf("Older GitHub") < content.indexOf("Undated GitHub"), content);
  assert.ok(content.indexOf("Newest GitLab") < content.indexOf("Older GitLab"), content);
  assert.ok(content.indexOf("Older GitLab") < content.indexOf("Undated GitLab"), content);
  assert.ok(content.indexOf("Older GitHub") < content.indexOf("Tied GitHub first"), content);
  assert.ok(content.indexOf("Tied GitHub first") < content.indexOf("Tied GitHub second"), content);
  assert.ok(content.indexOf("Tied GitHub second") < content.indexOf("Undated GitHub"), content);
  assert.ok(content.indexOf("Older GitLab") < content.indexOf("Tied GitLab first"), content);
  assert.ok(content.indexOf("Tied GitLab first") < content.indexOf("Tied GitLab second"), content);
  assert.ok(content.indexOf("Tied GitLab second") < content.indexOf("Undated GitLab"), content);
});

async function loadMultiHostAlertPanel(t) {
  const f = fixture(t, false), p = panel(f);
  f.env.TEST_GLAB_HOSTS = "gitlab.com,ssh.go.btech.id";
  f.respond = (path, _method, _body, host) => path.startsWith("todos?") && host === "gitlab.com"
    ? [{ id: 11, state: "pending", action_name: "mentioned", target_type: "Issue", created_at: "2026-12-01T00:00:00Z",
        target_url: "https://gitlab.com/team/public/-/issues/11", target: { iid: 11, title: "Public issue" },
        project: { path_with_namespace: "team/public" } }]
    : path.startsWith("todos?") && host === "ssh.go.btech.id"
      ? [{ id: 11, state: "pending", action_name: "assigned", target_type: "Issue", created_at: "2026-12-02T00:00:00Z",
          target_url: "https://go.btech.id/team/private/-/work_items/11", target: { iid: 11, title: "Private issue" },
          project: { path_with_namespace: "team/private" } }]
      : [];
  const { ui, cx, actions, draw, settle } = p;
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  draw();
  return { f, p };
}
async function loadTodoFilterPanel(t) {
  const f = fixture(t, false), p = panel(f);
  f.env.TEST_GLAB_HOSTS = "ssh.go.btech.id";
  f.respond = (path, _method, _body, host) => host === "github.com" && path.startsWith("notifications?")
    ? [{ id: "gh-41", unread: true, reason: "mention", subject: { type: "Issue", title: "GitHub issue", url: "https://api.github.com/repos/team/project/issues/41" }, repository: { full_name: "team/project" } }]
    : host === "ssh.go.btech.id" && path === "todos?state=done&per_page=50&page=1"
      ? [
          { id: 21, state: "done", action_name: "assigned", target_type: "MergeRequest", created_at: "2026-12-03T00:00:00Z",
            target_url: "https://go.btech.id/team/project/-/merge_requests/21", target: { iid: 21, title: "Assigned MR" },
            project: { path_with_namespace: "team/project" } },
          { id: 22, state: "done", action_name: "commented", target_type: "Commit", created_at: "2026-12-02T00:00:00Z",
            target_url: "https://go.btech.id/team/project/-/commit/abc123", body: "Backport request",
            target: { id: "abc123" }, project: { path_with_namespace: "team/project" } },
        ]
      : host === "ssh.go.btech.id" && path.startsWith("todos?state=pending")
        ? [
            { id: 11, state: "pending", action_name: "mentioned", target_type: "Issue", created_at: "2026-12-01T00:00:00Z",
              target_url: "https://go.btech.id/team/project/-/issues/11", target: { iid: 11, title: "Mentioned issue" },
              project: { path_with_namespace: "team/project" } },
            { id: 12, state: "pending", action_name: "assigned", target_type: "Issue", created_at: "2026-11-30T00:00:00Z",
              target_url: "https://go.btech.id/team/project/-/issues/12", target: { iid: 12, title: "Assigned issue" },
              project: { path_with_namespace: "team/project" } },
            { id: 13, state: "pending", action_name: "directly_addressed", target_type: "Issue", created_at: "2026-11-29T00:00:00Z",
              target_url: "https://go.btech.id/team/project/-/issues/13", target: { iid: 13, title: "Directly addressed issue" },
              project: { path_with_namespace: "team/project" } },
          ]
        : [];
  const { ui, cx, actions, draw, settle } = p;
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  draw();
  return { f, p };
}

test("GitLab Todo filters switch states without changing GitHub notifications", async t => {
  const { f, p } = await loadTodoFilterPanel(t);
  const { ui, cx, actions, draw, settle } = p;
  assert.equal(ui.alertState, "pending");
  assert.equal(ui.alertFilter, "all");
  let content = draw().join(" ");
  assert.ok(content.includes("Pending") && content.includes("Done") && content.includes("Mentioned issue"), content);
  assert.ok(content.includes("Assigned issue") && content.includes("Directly addressed issue") && content.includes("GitHub issue"), content);
  assert.ok(content.includes("Issue · Pending · mentioned"), content);
  actions.get("alert-state-done")(cx);
  await settle();
  content = draw().join(" ");
  assert.equal(ui.alertState, "done");
  assert.ok(content.includes("Assigned MR") && content.includes("Merge Request") && content.includes("Backport request") && content.includes("Commit"), content);
  assert.ok(content.includes("Merge Request · Done · assigned") && content.includes("Commit · Done · commented"), content);
  assert.ok(!content.includes("Mentioned issue") && !content.includes("Assigned issue") && content.includes("GitHub issue"), content);
  const done = ui.alerts.find(alert => alert.id === 21 && alert.provider === "GitLab");
  assert.equal(done.state, "done");
  actions.get("alert-gitlab-ssh.go.btech.id-22")(cx);
  assert.equal(f.opened, "https://go.btech.id/team/project/-/commit/abc123");
  actions.get("alert-state-pending")(cx);
  await settle();
  content = draw().join(" ");
  assert.equal(ui.alertState, "pending");
  assert.ok(content.includes("Mentioned issue") && content.includes("Assigned issue") && !content.includes("Assigned MR"), content);
  assert.ok(f.api().some(call => call.args[5] === "todos?state=done&per_page=50&page=1"));
});

test("GitLab Mentions filter matches only the exact mentioned action", async t => {
  const { p } = await loadTodoFilterPanel(t);
  const { ui, cx, actions, draw } = p;
  assert.equal(ui.alertFilter, "all");
  actions.get("alert-filter-mentions")(cx);
  const content = draw().join(" ");
  assert.equal(ui.alertFilter, "mentions");
  assert.ok(content.includes("Mentioned issue") && content.includes("GitHub issue"), content);
  assert.ok(!content.includes("Assigned issue") && !content.includes("Directly addressed issue"), content);
  actions.get("alert-filter-all")(cx);
  assert.ok(draw().join(" ").includes("Assigned issue"));
});
test("GitLab Done empty state follows the selected Todo status", async t => {
  const f = fixture(t, false), { ui, cx, draw, actions, settle } = panel(f);
  f.env.TEST_GLAB_HOSTS = "ssh.go.btech.id";
  f.respond = () => [];
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  draw();
  actions.get("alert-state-done")(cx);
  await settle();
  const content = draw().join(" ");
  assert.ok(content.includes("No completed GitLab Todos.") && !content.includes("No pending GitLab Todos."), content);
});



test("Mark as read removes only the selected host's matching alert", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle, overlays } = p;
  f.env.TEST_GLAB_HOSTS = "gitlab.com,ssh.go.btech.id";
  f.respond = (path, _method, _body, host) => path.startsWith("todos?") && host === "ssh.go.btech.id"
    ? [{ id: 11, state: "pending", action_name: "assigned", target_type: "Issue",
        target_url: "https://go.btech.id/team/sub/project/-/work_items/7#note_272358", body: "Please review",
        author: { username: "pat" }, target: { iid: 7, title: "GitLab issue" }, project: { path_with_namespace: "team/sub/project" } }]
    : path.startsWith("todos?") && host === "gitlab.com"
      ? [{ id: 11, state: "pending", action_name: "mentioned", target_type: "Issue",
          target_url: "https://gitlab.com/team/public/-/issues/11", target: { title: "GitLab.com issue" }, project: { path_with_namespace: "team/public" } }]
      : host === "github.com" && path.startsWith("notifications?")
        ? [{ id: "gh-12", unread: true, reason: "subscribed", subject: { type: "Issue", title: "GitHub issue", url: "https://api.github.com/repos/team/project/issues/12" }, repository: { full_name: "team/project" } }]
        : [];
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  const content = draw().join(" ");
  assert.ok(content.includes("GitHub notifications") && content.includes("GitHub issue"), content);
  assert.ok(content.includes("GitLab Todos") && content.includes("GitLab issue") && content.includes("assigned"), content);
  assert.deepEqual(new Set(f.executions.filter(call => call.cmd === "sh" && call.args[5] === "api").map(call => call.args[7])),
    new Set(["github.com", "gitlab.com", "ssh.go.btech.id"]));
  ui.refresh(cx);
  await settle();
  actions.get("alert-gitlab-ssh.go.btech.id-11")(cx);
  assert.equal(f.opened, "https://go.btech.id/team/sub/project/-/work_items/7#note_272358");
  ui.alertMenu(ui.alerts.find(alert => alert.provider === "GitLab" && alert.host === "ssh.go.btech.id"));
  assert.deepEqual(overlays[0].props.menu, {
    alert: true, number: 7, title: "GitLab issue", url: "https://go.btech.id/team/sub/project/-/work_items/7#note_272358",
    state: "pending", targetType: "Issue",
    panel: ui.panelId, source: ui.target.key, provider: "GitLab", host: "ssh.go.btech.id", alertId: 11,
  });
  f.env.EMPTY_WRITE = "1";
  ui.act({ op: "mark-alert-read", panel: ui.panelId, source: ui.target.key,
    provider: "GitLab", host: "ssh.go.btech.id", alertId: 11 }, cx);
  await settle();
  assert.equal(ui.alerts.some(alert => alert.host === "ssh.go.btech.id" && alert.id === 11), false);
  assert.equal(ui.alerts.some(alert => alert.host === "gitlab.com" && alert.id === 11), true);
  assert.ok(f.api().some(call => call.args[4] === "POST" && call.args[5] === "todos/11/mark_as_done" &&
    call.args[call.args.indexOf("--hostname") + 1] === "ssh.go.btech.id"));
  assert.ok(f.api().filter(call => /^(notifications|todos)\?/.test(call.args[5])).every(call => call.args[4] === "GET"));
});
test("Alert loading settles when repository refresh supersedes its request", async t => {
  const f = fixture(t, false), connect = f.connectAlertSources;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  f.connectAlertSources = (...args) => gate.then(() => connect(...args));
  const p = panel(f), { ui, cx, actions, draw, settle } = p;
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  assert.equal(ui.alertLoading, true);
  ui.refresh(cx, true);
  ui.loadAlerts(cx, true);
  await settle();
  release();
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(ui.alertLoading, false);
});

test("Mark as read keeps the alert when its provider write fails", async t => {
  const { f, p } = await loadMultiHostAlertPanel(t);
  const { ui, cx, settle } = p;
  f.env.FAILURE_HOST = "ssh.go.btech.id";
  ui.act({ op: "mark-alert-read", panel: ui.panelId, source: ui.target.key,
    provider: "GitLab", host: "ssh.go.btech.id", alertId: 11 }, cx);
  await settle();
  assert.ok(ui.alerts.some(alert => alert.host === "ssh.go.btech.id" && alert.id === 11));
  assert.match(ui.alertActionError, /glab access denied/);
});

test("Mark as read ignores a request after the alert source is reset", async t => {
  const { f, p } = await loadMultiHostAlertPanel(t);
  const { ui, cx, settle } = p;
  const before = f.api().length;
  const source = ui.target.key;
  ui.resetAlerts();
  ui.act({ op: "mark-alert-read", panel: ui.panelId, source, provider: "GitLab",
    host: "ssh.go.btech.id", alertId: 11 }, cx);
  await settle();
  assert.equal(f.api().length, before);
});
test("a GitLab API error does not hide GitHub notifications", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  f.env.FAILURE_HOST = "gitlab.com";
  f.respond = (path, _method, _body, host) => host === "github.com" && path.startsWith("notifications?")
    ? [{ id: "gh-14", unread: true, reason: "subscribed", subject: { type: "Issue", title: "Still visible", url: "https://api.github.com/repos/team/project/issues/14" }, repository: { full_name: "team/project" } }]
    : [];
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  const content = draw().join(" ");
  assert.ok(content.includes("Still visible"), content);
  assert.ok(content.includes("GitLab Todos") && content.includes("glab access denied"), content);
});


test("Load more stops when a provider repeats an alert page", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  const alerts = Array.from({ length: 50 }, (_, i) => ({
    id: String(i + 1), unread: true, reason: "mention",
    subject: { type: "Issue", title: "Issue " + (i + 1), url: `https://api.github.com/repos/team/project/issues/${i + 1}` },
    repository: { full_name: "team/project" },
  }));
  f.respond = path => path.startsWith("notifications?") ? alerts : [];
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-alerts")(cx);
  await settle();
  assert.equal(ui.alerts.length, 50);
  assert.equal(ui.alertMore["github:github.com"], true);
  draw();
  actions.get("more-alerts")(cx);
  await settle();
  assert.equal(ui.alerts.length, 50);
  assert.equal(ui.alertMore["github:github.com"], false);
  assert.deepEqual(f.api().filter(c => c.args[5].startsWith("notifications?")).map(c => c.args[5].match(/page=\d+$/)[0]),
    ["page=1", "page=2"]);
});

test("late alert responses from an old focused target do not replace current rows", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  let title = "Old alert", hold = true, resume, started;
  const waiting = new Promise(resolve => { started = resolve; });
  f.respond = path => path.startsWith("notifications?") ? [{
    id: title, unread: true, reason: "mention", subject: { type: "Issue", title, url: "https://api.github.com/repos/team/project/issues/7" },
    repository: { full_name: "team/project" },
  }] : [];
  ui.refresh(cx);
  await settle();
  draw();
  f.afterExec = async (cmd, args) => {
    if (!hold || cmd !== "sh" || !args[10]?.startsWith("notifications?")) return;
    hold = false;
    started();
    await new Promise(resolve => { resume = resolve; });
  };
  actions.get("section-alerts")(cx);
  await waiting;
  title = "Current alert";
  f.afterExec = null;
  f.on = "different";
  ui.refresh(cx, true);
  await settle();
  assert.equal(ui.alerts[0].title, "Current alert");
  resume();
  await settle();
  assert.equal(ui.alerts[0].title, "Current alert");
});

test("Members is project-scoped and Boards opens the issue board modal", async t => {
  const f = fixture(t, true), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  f.respond = path => path.includes("members/all") ? [{ id: 1, username: "anjar", name: "Anjar", access_level: 40 }]
    : path.includes("state=closed") ? [] : path.includes("state=") ? [glIssue(7)] : [];
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("section-members")(cx);
  await settle();
  const members = draw().join(" ");
  assert.ok(members.includes("Anjar") && members.includes("@anjar") && members.includes("Maintainer"), members);
  actions.get("section-issues")(cx);
  draw();
  assert.equal(ui.section, "issues");
  actions.get("boards")(cx);
  await settle();
  assert.equal(p.modal?.kind, "board");
  assert.ok(draw().includes("Open  1"));
  p.dismiss();
  await settle();
  assert.equal(ui.section, "issues");
});

test("board, nested discussion and explicit submit retain the correct GitLab thread on failure", async t => {
  const f = fixture(t, true);
  const { ui, cx, draw, actions, settle } = panel(f);
  f.afterExec = (cmd, args) => {
    if (cmd !== "sh") return;
    const path = args[10];
    if (path?.includes("state=opened")) f.result([glIssue(4, "closed")]);
  };
  f.result([glIssue(7)]);
  ui.switchMode("board", cx);
  assert.ok(draw().includes("Loading issues…"));
  await settle();
  const board = draw();
  assert.ok(board.includes("Open  1") && board.includes("Closed  1"));
  assert.ok(board.includes("P1 · area:docs"));
  f.afterExec = null;
  f.result([thread, single]);
  actions.get("card-7")(cx);
  await settle();
  const detail = draw();
  for (const text of ["@sam", "@alex", "Nested", "Close issue", "Reply to thread…"]) assert.ok(detail.includes(text), text);
  assert.equal(actions.has("reply-7-single"), false);
  actions.get("reply-7-discussion123")(cx);
  const draft = ui.replies.get(7);
  draft.body.set_value("test");
  assert.ok(f.api().every(c => c.args[4] === "GET"));
  draw();
  f.env.FAILURE = "1";
  actions.get("post-7")(cx);
  actions.get("post-7")(cx);
  await settle();
  assert.equal(f.api().filter(c => c.args[4] === "POST").length, 1);
  assert.match(ui.failed.get(7), /403/);
  assert.equal(ui.replies.get(7).body.value(), "test");
});

test("GitHub flat comments, empty and no-focus states, stale controls and late reads", async t => {
  const f = fixture(t, false);
  const { ui, cx, draw, actions, settle } = panel(f);
  f.shown = "preview";
  ui.refresh(cx);
  assert.ok(draw().some(s => s.includes("Focus a terminal")));
  assert.equal(f.calls().length, 0);
  f.shown = null;
  f.result(graph([]));
  ui.refresh(cx);
  await settle();
  assert.ok(draw().includes("No open issues"));
  f.result(graph([ghIssue(7)]));
  ui.refresh(cx);
  await settle();
  f.result([{ id: 7, user: { login: "pat" }, body: "Flat" }]);
  draw();
  actions.get("issue-7")(cx);
  await settle();
  const detail = draw();
  assert.ok(detail.includes("Flat") && !detail.includes("Reply to thread…"));
  const close = actions.get("state-7");
  actions.get("compose-7")(cx);
  ui.replies.get(7).body.set_value("unsubmitted");
  let resume, started;
  const wait = new Promise(resolve => { started = resolve; });
  f.afterExec = async (cmd, args) => {
    if (!args.includes("graphql")) return;
    f.afterExec = null;
    started();
    await new Promise(resolve => { resume = resolve; });
  };
  f.result(graph([ghIssue(99)]));
  ui.refresh(cx, true);
  await wait;
  f.overlayFocus = false;
  f.on = "different";
  close(cx);
  f.result(graph([ghIssue(7)]));
  ui.refresh(cx);
  await settle();
  resume();
  await settle();
  close(cx);
  await settle();
  assert.equal(ui.on, "different");
  assert.equal(ui.replies.size, 0);
  assert.equal(ui.conversations.size, 0);
  assert.deepEqual(ui.issues.map(i => i.number), [7]);
  assert.ok(f.api().every(c => c.args[4] === "GET" || c.args[5] === "graphql"));
});

test("create, edit, close and reopen require a submission and refresh the list", async t => {
  const f = fixture(t, false);
  const { ui, cx, draw, actions, settle } = panel(f);
  const issue = ghIssue(9);
  const writes = () => f.api().filter(c => c.args[5] !== "graphql" && c.args[4] !== "GET");
  f.result(graph([]));
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("new")(cx);
  const draft = ui.drafts.get(0);
  draft.title.set_value("Build docs");
  draft.body.set_value("Existing");
  assert.ok(draw().includes("Create issue"));
  assert.equal(writes().length, 0);
  f.result(issue);
  f.afterExec = (cmd, args) => {
    if (cmd !== "sh" || args[5] !== "api") return;
    if (args[10] === "graphql") f.result([]);
    else if (args[9] !== "GET") {
      const change = JSON.parse(args[3]);
      if (change.state) issue.state = change.state.toUpperCase();
      if (change.title) issue.title = change.title;
      f.result(graph(issue.state.toLowerCase() === ui.mode ? [issue] : []));
    }
  };
  actions.get("create")(cx);
  await settle();
  assert.equal(ui.drafts.size, 0);
  assert.equal(ui.issues[0].number, 9);
  draw();
  actions.get("issue-9")(cx);
  await settle();
  draw();
  actions.get("edit-9")(cx);
  ui.drafts.get(9).title.set_value("Build manual");
  draw();
  assert.equal(writes().length, 1);
  f.result(issue);
  actions.get("save-9")(cx);
  await settle();
  assert.equal(ui.issues[0].title, "Build manual");
  draw();
  f.result(issue);
  actions.get("state-9")(cx);
  await settle();
  assert.ok(draw().includes("No open issues"), draw().join(" | "));
  f.result(graph([issue]));
  actions.get("mode-closed")(cx);
  await settle();
  draw();
  actions.get("issue-9")(cx);
  await settle();
  assert.ok(draw().includes("Reopen issue"));
  f.result(issue);
  actions.get("state-9")(cx);
  await settle();
  assert.equal(writes().length, 4);
  assert.equal(issue.state, "OPEN");
  assert.ok(draw().includes("No closed issues"));
});

test("failed auth and a focus change during write preflight block dispatch", async t => {
  const f = fixture(t, true);
  const target = await f.open();
  f.env.NO_LOGIN = "1";
  await assert.rejects(data.reply(target, 1, "text"), /auth login/);
  delete f.env.NO_LOGIN;
  f.afterExec = (cmd, args) => { if (args.includes("get-url")) f.on = "other"; };
  await assert.rejects(data.changeState(target, 1, true), /Focused repository/);
  assert.equal(f.api().length, 0);
});

test("provider error payloads and malformed responses stay out of diagnostics", async t => {
  const f = fixture(t, false);
  const target = await f.open();
  f.result({ errors: [{ message: "private-token rate limit" }] });
  await assert.rejects(data.fetchIssues(target, "open"), e => /rate limit/.test(e.message) && !/private/.test(e.message));
  writeFileSync(join(f.root, "result"), "secret-invalid-json");
  await assert.rejects(data.discussion(target, 1), e => /invalid/.test(e.message) && !/secret/.test(e.message));
});

test("priority requires consent for a missing label and leaves unrelated labels alone", async () => {
  for (const lab of [true, false]) {
    const writes = [];
    const target = { lab, api: async (endpoint, method, body) => {
      if (method) { writes.push({ endpoint, method, body }); return {}; }
      if (endpoint.startsWith("labels?")) return [];
      const names = ["bug", "priority:P2"];
      return { labels: lab ? names : names.map(name => ({ name })) };
    } };
    assert.deepEqual(await data.setPriority(target, 7, 1, false), { missing: "priority:P1" });
    assert.deepEqual(writes, []);
    await data.setPriority(target, 7, 1, true);
    assert.equal(writes[0].endpoint, "labels");
    assert.equal(writes[0].body.name, "priority:P1");
    assert.deepEqual(writes[1].body, lab ? { add_labels: "priority:P1" } : { labels: ["priority:P1"] });
    if (lab) assert.deepEqual(writes[2].body, { remove_labels: "priority:P2" });
    else assert.deepEqual(writes[2], { endpoint: "issues/7/labels/priority%3AP2", method: "DELETE", body: undefined });
    assert.equal(writes.length, 3);
  }
});

test("list opens a native modal, cycles Tab, and restores the list and both drafts on Escape", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, actions, cx, draw, settle } = p;
  const issue = ghIssue(7);
  f.respond = path => path === "graphql" ? graph([issue, ghIssue(8)]) : [];
  ui.refresh(cx);
  await settle();
  ui.query.set_value("#7");
  ui.scroll.scroll_to_item(3);
  assert.ok(!draw().includes("Existing"));
  actions.get("issue-7")(cx);
  await settle();
  const [spec] = p.overlays;
  assert.equal(spec.mod, "issues");
  assert.equal(spec.kind, "dialog");
  assert.equal(spec.modal, true);
  assert.ok(spec.width > .7 && spec.width < 1 && spec.height > .7 && spec.height < 1);
  assert.deepEqual(Object.keys(spec.props), ["detail"]);
  assert.notEqual(p.modal.scroll, ui.scroll);
  const detail = draw();
  for (const text of ["Build docs", "Existing", "build · github.com/team/project", "@dev", "P1",
    "Edit labels…", "Start agent…", "Copy for agent", "Close", "Close issue"]) assert.ok(detail.includes(text), text);
  assert.equal(f.focus, "issue-detail");
  actions.get("controls:controls.tab")();
  draw();
  assert.equal(f.focus, "close-detail");
  actions.get("controls:controls.shift-tab")();
  draw();
  assert.equal(f.focus, "issue-detail");
  actions.get("copy-7")(cx);
  assert.ok(draw().includes("Copy anyway"));
  assert.equal(f.clipboard, undefined);
  actions.get("wary-yes-7")(cx);
  assert.match(f.clipboard, /Existing/);
  actions.get("start-agent-7")(cx);
  await settle();
  assert.ok(draw().includes("No agent is installed on this machine"));
  actions.get("edit-7")(cx);
  actions.get("compose-7")(cx);
  ui.drafts.get(7).title.set_value("Private title");
  ui.drafts.get(7).body.set_value("Description draft");
  ui.replies.get(7).body.set_value("Not sent");
  draw();
  const latePost = actions.get("post-7");
  actions.get("issue-detail:key")("escape");
  await settle();
  assert.equal(p.modal, null);
  assert.equal(ui.detail, null);
  assert.equal(ui.query.value(), "#7");
  assert.equal(ui.cursor.number, 7);
  assert.equal(ui.scroll.item, 3);
  assert.equal(ui.handle.is_focused(), true);
  assert.ok(!draw().includes("Existing"));
  assert.equal(actions.has("issue-8"), false);
  actions.get("issues:key")("enter");
  await settle();
  assert.ok(draw().includes("Save"));
  assert.equal(ui.drafts.get(7).title.value(), "Private title");
  assert.equal(ui.drafts.get(7).body.value(), "Description draft");
  assert.equal(ui.drafts.get(7).base.title, "Build docs");
  assert.equal(ui.replies.get(7).body.value(), "Not sent");
  latePost(cx);
  await settle();
  assert.ok(f.api().every(c => c.args[4] === "GET" || c.args[5] === "graphql"));
  actions.get("close-detail")(cx);
  await settle();
  assert.equal(ui.detail, null);
});

test("closing issue details lets the same issue reopen immediately", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  f.respond = path => path === "graphql" ? graph([ghIssue(7)]) : [];
  ui.refresh(cx);
  await settle();
  draw(ui);
  actions.get("issue-7")(cx);
  await settle();
  draw();
  f.deferOverlayClose = true;
  actions.get("close-detail")(cx);
  draw(ui);
  actions.get("issue-7")(cx);
  await settle();
  assert.equal(p.modal?.kind, "detail");
  assert.ok(draw(p.modal).includes("Build docs"));
});

test("large issue metadata stays compact in the list and complete in its detail", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  const related = number => ({ number, state: "OPEN", title: `Related ${number}`, url: `https://github.com/team/project/issues/${number}`,
    repository: { nameWithOwner: "team/project" } });
  const issue = ghIssue(7);
  issue.blockedBy.nodes = [1, 2, 3, 4, 5].map(related);
  issue.blocking.nodes = [6, 7, 8, 9, 10].map(related);
  issue.assignees.nodes = [1, 2, 3, 4, 5].map(n => ({ login: `dev${n}` }));
  issue.labels.nodes = Array.from({ length: 8 }, (_, n) => ({ name: `area:label-${n}`, color: "ff0000" }));
  f.respond = path => path === "graphql" ? graph([issue]) : [];
  ui.refresh(cx);
  await settle();
  const list = draw(ui).join(" ");
  assert.ok(list.includes("#1") && list.includes("#3") && list.includes("+2"), list);
  assert.ok(!list.includes("#5"), list);
  assert.ok(list.includes("label-0") && list.includes("label-2") && list.includes("+5"), list);
  assert.ok(!list.includes("label-7"), list);
  actions.get("issue-7")(cx);
  await settle();
  const detail = draw().join(" ");
  assert.ok(detail.includes("#5") && detail.includes("#10") && detail.includes("area:label-7"), detail);
});
test("a full issues page renders all rows with bounded relationship links", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  const related = number => ({ number, state: "OPEN", title: `Related ${number}`, url: `https://github.com/team/project/issues/${number}`,
    repository: { nameWithOwner: "team/project" } });
  const issues = Array.from({ length: 100 }, (_, n) => {
    const issue = ghIssue(n + 1);
    issue.blockedBy.nodes = [1, 2, 3, 4, 5].map(k => related(1000 + n * 5 + k));
    return issue;
  });
  f.respond = path => path === "graphql" ? graph(issues) : [];
  ui.refresh(cx);
  await settle();
  draw(ui);
  assert.ok(actions.has("issue-100"));
  assert.ok(actions.has("by-100-#1496"));
  assert.ok(!actions.has("by-100-#1500"));
});


test("board preserves thread across host dismissal, refreshes a submitted reply after close and moves cards", async t => {
  const f = fixture(t, true), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  const issue = glIssue(7), notes = [...thread.notes];
  f.env.LABELS = JSON.stringify([{ name: "area:docs", color: "#abcd12" }]);
  f.respond = (path, method, body) => {
    if (path.includes("state=")) return path.includes("state=" + issue.state) ? [issue] : [];
    if (method === "PUT") {
      if (body.remove_labels) issue.labels = issue.labels.filter(l => l !== body.remove_labels);
      if (body.state_event === "close") issue.state = "closed";
      return issue;
    }
    if (method === "POST") {
      const note = { id: 202, body: body.body, author: { username: "me" } };
      notes.push(note);
      return note;
    }
    return [{ ...thread, notes }, single];
  };
  ui.switchMode("board", cx);
  await settle();
  const boardView = p.modal;
  draw(boardView);
  actions.get("card-7")(cx);
  await settle();
  assert.equal(p.overlays[0].kind, "dialog");
  assert.ok(draw(boardView).includes("Open  1"));
  assert.ok(!draw(boardView).includes("Nested"));
  assert.ok(draw().includes("Nested"));
  actions.get("reply-7-discussion123")(cx);
  ui.replies.get(7).body.set_value("Reply from modal");
  p.dismiss();
  await settle();
  assert.equal(p.modal, boardView);
  assert.ok(draw(boardView).includes("Open  1"));
  actions.get("card-7")(cx);
  await settle();
  assert.ok(draw().includes("Post reply"));
  assert.equal(ui.replies.get(7).thread, thread.id);
  assert.equal(ui.replies.get(7).body.value(), "Reply from modal");
  let resume;
  f.afterExec = async (_, args) => {
    if (args[9] === "POST") await new Promise(resolve => { resume = resolve; });
  };
  actions.get("post-7")(cx);
  await settle();
  actions.get("close-detail")(cx);
  assert.equal(p.modal.kind, "board");
  resume();
  await settle();
  const posted = f.api().filter(c => c.args[4] === "POST");
  assert.equal(posted.length, 1);
  assert.equal(posted[0].args[5], "projects/team%2Fsub%2Fproject/issues/7/discussions/discussion123/notes");
  assert.deepEqual(posted[0].body, { body: "Reply from modal" });
  const receipt = draw().join(" ");
  assert.ok(receipt.includes("Replied to thread on #7"), receipt);
  assert.equal(f.api().filter(c => c.args[5].includes("state=")).length, 4);
  actions.get("card-7")(cx);
  await settle();
  assert.ok(draw().includes("Reply from modal"));
  actions.get("labels-7")(cx);
  draw();
  actions.get("pick-7-area:docs")(cx);
  await settle();
  assert.deepEqual(ui.issues[0].names, ["P1"]);
  draw();
  actions.get("state-7")(cx);
  await settle();
  assert.ok(draw().includes("Reopen issue"));
  actions.get("close-detail")(cx);
  await settle();
  assert.ok(draw().includes("Closed  1"));
  assert.equal(ui.mode, "open");
  assert.ok(f.calls().every(c => c.cli === "glab" && c.args.includes("lab.example.com")));
  assert.ok(f.executions.every(c => c.on === "build"));
});

test("Board opens in a wide dialog, detail nests above it, and Escape returns to the list", async t => {
  const f = fixture(t, true), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  f.respond = path => path.includes("state=closed") ? [] : path.includes("state=") ? [glIssue(7)] : [thread];
  ui.refresh(cx);
  await settle();
  draw();
  ui.switchMode("board", cx);
  await settle();
  const board = p.modal, [spec] = p.overlays;
  assert.equal(spec.props.board.source, board.modal.source);
  assert.ok(spec.width >= .9);
  const boardText = draw(board).join(" ");
  assert.ok(boardText.includes("Open  1"), boardText);
  assert.ok(draw(board).includes("Closed  0"));
  f.overlayFocus = true;
  f.noModalContext = true;
  assert.equal(f.sameLocation(ui.sourceLocation), false);
  const focusedBoard = draw(board).join(" ");
  assert.ok(!focusedBoard.includes("Board unavailable"), focusedBoard);
  actions.get("card-7")(cx);
  await settle();
  const detail = draw().join(" ");
  assert.ok(detail.includes("Reply to thread…"), detail);
  assert.ok(!detail.includes("Issue unavailable"), detail);
  actions.get("close-detail")(cx);
  await settle();
  assert.equal(p.modal, board);
  assert.ok(draw(board).includes("Open  1"));
  f.deferOverlayClose = true;
  actions.get("close-board")(cx);
  ui.switchMode("board", cx);
  await settle();
  assert.equal(p.modal?.kind, "board");
  assert.ok(draw(p.modal).includes("Open  1"));
});


test("issue board and detail render from an isolated modal module and close cleanly", async t => {
  const f = fixture(t, true);
  f.isolatedModalModule = true;
  const p = panel(f);
  f.respond = path => path.includes("state=closed") ? [] : path.includes("state=") ? [glIssue(7)] : [thread];
  p.ui.refresh(p.cx);
  await p.settle();
  p.ui.switchMode("board", p.cx);
  await p.settle();
  assert.ok(p.draw(p.modal).includes("Open  1"));
  p.actions.get("card-7")(p.cx);
  await p.settle();
  p.draw();
  p.actions.get("compose-7")(p.cx);
  p.draw();
  p.modal.replies.get(7).body.set_value("shared draft");
  p.dismiss();
  await p.settle();
  assert.equal(p.modal.kind, "board");
  p.draw(p.modal);
  p.actions.get("card-7")(p.cx);
  await p.settle();
  p.draw();
  assert.equal(p.modal.replies.get(7).body.value(), "shared draft");
  p.dismiss();
  await p.settle();
  assert.equal(p.modal.kind, "board");
  p.draw(p.modal);
  p.dismiss();
  await p.settle();
  p.draw(p.ui);
  assert.equal(p.ui.board, null);
});

test("board keeps its dialog visible and reports a lost CLI login", async t => {
  const f = fixture(t, true), p = panel(f);
  const { ui, cx, draw, settle } = p;
  await settle();
  f.env.NO_LOGIN = "1";
  ui.switchMode("board", cx);
  await settle();
  assert.equal(p.modal?.kind, "board");
  assert.ok(draw().some(text => text.includes("Cannot verify glab login")));
});

test("a new remote at the same path cannot inherit a modal, drafts, late comments or write callbacks", async t => {
  const f = fixture(t, true), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  f.respond = path => path.includes("state=") ? [glIssue(7)] : [thread];
  ui.refresh(cx);
  await settle();
  draw();
  const oldRow = actions.get("issue-7");
  let resume;
  f.afterExec = async (_, args) => {
    if (args[10]?.includes("discussions")) await new Promise(resolve => { resume = resolve; });
  };
  oldRow(cx);
  await settle();
  assert.ok(draw().includes("Loading comments…"));
  actions.get("compose-7")(cx);
  ui.replies.get(7).body.set_value("Only for lab");
  draw();
  const latePost = actions.get("post-7");
  f.git("remote", "set-url", "origin", "https://github.com/team/project.git");
  f.respond = path => path === "graphql" ? graph([ghIssue(7)]) : [];
  ui.refresh(cx, true);
  await settle();
  assert.equal(p.modal, null);
  oldRow(cx);
  assert.equal(p.modal, null);
  draw();
  actions.get("issue-7")(cx);
  resume();
  await settle();
  latePost(cx);
  await settle();
  assert.ok(draw().includes("No comments yet"));
  assert.equal(ui.replies.size, 0);
  assert.equal(ui.repo, "github.com/team/project");
  assert.ok(f.api().every(c => c.args[4] === "GET" || c.args[5] === "graphql"));
  f.git("remote", "set-url", "origin", "git@lab.example.com:team/sub/project.git");
  f.afterExec = null;
  f.respond = path => path.includes("state=") ? [glIssue(7)] : [thread];
  ui.refresh(cx, true);
  await settle();
  draw();
  actions.get("issue-7")(cx);
  await settle();
  assert.equal(ui.replies.get(7).body.value(), "Only for lab");
});

test("post-write refresh refuses a different host and keeps text typed during submission", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  f.respond = path => path === "graphql" ? graph([ghIssue(7)]) : path.endsWith("/7") ? ghIssue(7) : [];
  ui.refresh(cx);
  await settle();
  draw();
  actions.get("issue-7")(cx);
  await settle();
  draw();
  actions.get("edit-7")(cx);
  ui.drafts.get(7).title.set_value("Submitted");
  f.afterExec = (_, args) => {
    if (args[9] !== "PATCH") return;
    f.git("remote", "set-url", "origin", "git@lab.example.com:other/project.git");
    ui.drafts.get(7).title.set_value("Newer text");
    p.dismiss();
  };
  draw();
  actions.get("save-7")(cx);
  await settle();
  assert.match(ui.error, /remote changed/);
  assert.ok(f.calls().every(c => c.cli === "gh" && c.args.includes("github.com")));
  assert.equal(f.api().filter(c => c.args[4] === "PATCH").length, 1);
  f.git("remote", "set-url", "origin", "https://github.com/team/project.git");
  ui.refresh(cx, true);
  await settle();
  draw();
  actions.get("issue-7")(cx);
  await settle();
  assert.equal(ui.drafts.get(7).title.value(), "Newer text");
  assert.equal(ui.drafts.get(7).base.title, "Submitted");
});

test("a related issue reuses the dialog and agent launch verifies the original project after consent", async t => {
  const f = fixture(t, false), p = panel(f);
  const { ui, cx, draw, actions, settle } = p;
  const parent = ghIssue(7), child = ghIssue(8);
  child.parent = { number: 7, title: parent.title, repository: { nameWithOwner: "team/project" } };
  f.respond = path => path === "graphql" ? graph([child, parent]) : [];
  f.agents = [{ installed: true, key: "fake", name: "Test agent", run: ["fake"] }];
  ui.systems.set("build", Promise.resolve(true));
  ui.refresh(cx);
  await settle();
  ui.query.set_value("#8");
  draw();
  actions.get("issue-8")(cx);
  await settle();
  draw();
  actions.get("compose-8")(cx);
  ui.replies.get(8).body.set_value("Child only");
  draw();
  actions.get("up-8-#7")(cx);
  await settle();
  assert.equal(p.overlays.length, 1);
  assert.equal(ui.query.value(), "#8");
  assert.ok(draw().includes("#7"));
  assert.equal(actions.has("post-7"), false);
  actions.get("start-agent-7")(cx);
  await settle();
  draw();
  actions.get("start-yes-7")(cx);
  assert.ok(draw().includes("Start anyway"));
  assert.equal(f.launched, undefined);
  actions.get("wary-yes-7")(cx);
  await settle();
  assert.equal(f.launched.name, "tab.new");
  assert.equal(f.launched.args.folder, f.root);
  assert.equal(f.launched.args.space, "s");
  assert.match(f.launched.args.argv.at(-1), /github.com\/team\/project#7/);
  f.launched = undefined;
  draw();
  actions.get("start-agent-7")(cx);
  draw();
  f.git("remote", "set-url", "origin", "https://github.com/other/project.git");
  actions.get("wary-yes-7")(cx);
  await settle();
  assert.equal(f.launched, undefined);
  assert.match(ui.failed.get(7), /remote changed/);
});
