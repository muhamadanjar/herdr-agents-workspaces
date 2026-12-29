// Only an unambiguous focused terminal supplies a checkout. A dialog takes
// app focus, so validate its pinned pane against the active tab while modal.
import { exec, focused, machines, panes, spaces } from "herdr";

export function location() {
  const f = focused();
  if (!f?.pane || f.shown) return null;
  const space = spaces().find(s => s.active && s.id === f.space);
  const p = panes().find(p => p.pane === f.pane && p.tab === f.tab);
  if (!space || !p?.cwd || !p.terminal || p.terminal !== f.terminal) return null;
  const on = space.machine;
  if (!machines().some(m => m.name === on && m.layout === "ready")) return null;
  if (on ? !p.terminal.startsWith(on + "/") : p.terminal.includes("/")) return null;
  return { cwd: p.cwd, on, space: space.id, tab: p.tab, pane: p.pane, terminal: p.terminal,
    key: JSON.stringify([on, space.id, p.tab, p.pane, p.terminal, p.cwd]) };
}

export function sameLocation(at) {
  const current = location();
  if (current) return current.key === at?.key;
  if (!at) return false;
  const space = spaces().find(s => s.active && s.id === at.space && s.machine === at.on);
  const tab = space?.tabs.find(t => t.id === at.tab && t.active);
  const pane = panes().find(p => p.pane === at.pane && p.tab === at.tab);
  return !!tab && pane?.terminal === at.terminal && pane.cwd === at.cwd &&
    machines().some(m => m.name === at.on && m.layout === "ready");
}

// Discard HTTP userinfo here. Never display or persist a raw URL or Git error.
// Reject URL escapes, dot segments, flags, nonstandard HTTP ports and queries.
export function remote(address) {
  const url = /^(https?|ssh|git):\/\/(?:[^@/\s?#]+@)?([a-z0-9.-]+)(?::(\d+))?\/(.+)$/i.exec(address);
  const scp = !url && /^(?:[\w.-]+@)?([a-z0-9.-]+):([^/].*)$/i.exec(address);
  if (!url && !scp) return null;
  if (url?.[3] && url[1].toLowerCase() !== "ssh" && !(url[1] === "https" && url[3] === "443")) return null;
  const host = (url ? url[2] : scp[1]).toLowerCase()
    .replace(/^altssh\.gitlab\.com$/, "gitlab.com").replace(/^ssh\.github\.com$/, "github.com");
  if (host.length > 253 || !host.includes(".") || !host.split(".").every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))) return null;
  const path = (url ? url[4] : scp[2]).replace(/\/$/, "").replace(/\.git$/, "");
  const parts = path.split("/");
  if (parts.length < 2 || !parts.every(s => /^[a-z0-9_.-]+$/i.test(s) && !/^\.+$/.test(s))) return null;
  const lab = host !== "github.com";
  if (!lab && parts.length !== 2) return null;
  return { host, path, lab, cli: lab ? "glab" : "gh" };
}

// Literal script, including for JSON input. No CLI field expansion, @files,
// template substitution, or ambient login for a host chosen by a checkout.
const RUN = `unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN GH_HOST GH_REPO GH_DEBUG
unset GITLAB_TOKEN GITLAB_ACCESS_TOKEN OAUTH_TOKEN GLAB_TOKEN GITLAB_OAUTH_TOKEN GITLAB_API_TOKEN CI_JOB_TOKEN
unset GITLAB_HOST GITLAB_API_HOST GITLAB_REPO GITLAB_URI GLAB_DEBUG_HTTP DEBUG
export GH_PROMPT_DISABLED=1 GLAB_PROMPT_DISABLED=1 NO_COLOR=1
input=$1
shift
if [ "$2" = auth ]; then exec "$@" >/dev/null 2>&1; fi
if [ -n "$input" ]; then printf '%s' "$input" | "$@"; else exec "$@"; fi`;

// Do not echo auth status, raw diagnostics, JSON parse excerpts or command lines.
// They can contain tokens, request headers, arbitrary URLs and issue text.
function failure(cli, r) {
  const text = r.stderr + "\n" + r.stdout;
  const status = /\b(?:http(?:\/\d(?:\.\d)?)?\s+|status[": ]+)([45]\d\d)\b/i.exec(text)?.[1];
  const why = /rate limit/i.test(text) ? "rate limit exceeded"
    : /already_exists|already exists/i.test(text) ? "already_exists"
    : /unauthorized|bad credentials|401\b/i.test(text) ? "authentication required"
    : /forbidden|permission denied|403\b/i.test(text) ? "access denied"
    : /not found|404\b/i.test(text) ? "resource not found"
    : /validation|unprocessable|422\b/i.test(text) ? "validation failed"
    : /could not resolve|no such host|connection refused|network is unreachable/i.test(text) ? "cannot reach host"
    : /timeout|timed out/i.test(text) ? "timed out" : "request failed";
  return new Error(`${cli} ${why} (${status ? "HTTP " + status : r.code ? "exit " + r.code : "provider error"}).`);
}

export async function connect(at, current, expectedSource = null) {
  function check() {
    if (!current()) throw new Error("Focused repository changed. Refresh Issues.");
  }
  async function run(command, args, cwd) {
    check();
    let r;
    try { r = await exec(command, args, { cwd, on: at.on, timeout: 30000 }); }
    catch { throw new Error("Cannot run issue command. Check the machine, tools and connection."); }
    check();
    return r;
  }
  async function discover() {
    const top = await run("git", ["rev-parse", "--show-toplevel"], at.cwd);
    const root = top.stdout.replace(/\r?\n$/, "");
    if (top.code !== 0 || !root || /[\r\n]/.test(root)) throw new Error("Not a Git repository.");
    const list = await run("git", ["remote"], root);
    const names = list.stdout.trim().split(/\s+/).filter(Boolean);
    const name = names.includes("origin") ? "origin" : names.length === 1 ? names[0] : null;
    if (list.code !== 0 || !name || name.startsWith("-")) throw new Error("No unambiguous Git remote. Configure origin.");
    const url = await run("git", ["remote", "get-url", name], root);
    const found = url.code === 0 && remote(url.stdout.replace(/\r?\n$/, ""));
    if (!found) throw new Error("Unsupported or invalid Git remote.");
    return { root, ...found, key: JSON.stringify([at.key, root, found.host, found.path]) };
  }
  const target = await discover();
  // A post-write refresh belongs to the original checkout. Do not even
  // check login on a new host if the fetch URL moved during submission.
  if (expectedSource && target.key !== expectedSource) throw new Error("Git remote changed. Refresh Issues.");
  const { host, path, root, lab, cli } = target;
  const invoke = (args, input = "") => run("sh", ["-c", RUN, "issues", input, cli, ...args], root);
  async function auth() {
    const r = await invoke(["auth", "status", "--hostname", host]);
    if (r.code !== 0) throw new Error(r.code === 127 ? `Install ${cli} on the repository machine.`
      : `Cannot verify ${cli} login for ${host}. Check connectivity and run ${cli} auth login --hostname ${host}.`);
  }
  await auth();
  async function verify() {
    if ((await discover()).key !== target.key) throw new Error("Git remote changed. Refresh Issues.");
  }
  const base = lab ? "projects/" + encodeURIComponent(path) : "repos/" + path;
  async function request(endpoint, method, body) {
    if (method !== "GET" && endpoint !== "graphql") {
      await auth();
      await verify();
    }
    const args = ["api", "--hostname", host, "--method", method, endpoint];
    if (body !== undefined) args.push("--input", "-", "-H", "Content-Type: application/json");
    const r = await invoke(args, JSON.stringify(body));
    if (r.code !== 0) throw failure(cli, r);
    if (!r.stdout.trim() && method === "DELETE") return null;
    let json;
    try { json = JSON.parse(r.stdout); } catch { throw new Error(`${cli} returned invalid or truncated JSON.`); }
    if (!json || typeof json !== "object" || json.errors || json.error || (json.message && !json.id && !json.data))
      throw failure(cli, r);
    return json;
  }
  return Object.freeze({ ...target, on: at.on, verify,
    api: (suffix, method = "GET", body) => request(base + "/" + suffix, method, body),
    graph: (query, variables) => request("graphql", "POST", { query, variables }),
  });
}
