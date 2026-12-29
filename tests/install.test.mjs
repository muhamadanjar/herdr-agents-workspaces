import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync,
  lstatSync, existsSync, readdirSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "personal-install-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "app");
  for (const dir of ["layouts", "app/layouts", "app/mods"])
    mkdirSync(join(root, dir), { recursive: true });
  copyFileSync("install.py", join(root, "install.py"));
  symlinkSync(join(process.cwd(), "mods"), join(root, "mods"));
  const source = join(root, "layouts/herdr-personal.json");
  const runtime = join(home, "layouts/herdr-personal.json");
  const initial = readFileSync("layouts/herdr-personal.json", "utf8");
  writeFileSync(source, initial);
  const install = () => promisify(execFile)("python3", [join(root, "install.py")],
    { env: { ...process.env, HERDR_APP_HOME: home } });
  const second = join(root, "layouts/work.json");
  const work = join(home, "layouts/work.json");
  const saved = join(home, ".personal-install/herdr-personal.json");
  const other = join(home, ".personal-install/work.json");
  writeFileSync(second, JSON.stringify({ type: "row", children: [] }));
  return { home, install, source, second, runtime, work, saved, other };
}

const read = path => readFileSync(path, "utf8");

test("concurrent first installs and updates retain independent snapshots and backups", async t => {
  const { home, install, source, second, runtime, work, saved, other } = fixture(t);
  await Promise.all([install(), install()]);
  assert.ok(lstatSync(join(home, "mods/issues")).isSymbolicLink());
  assert.equal(read(join(home, "mods/issues/main.js")), read("mods/issues/main.js"));
  assert.ok(lstatSync(runtime).isFile() && lstatSync(work).isFile());
  const before = read(work);
  const inode = lstatSync(saved).ino;
  writeFileSync(second, before + "\n");
  await Promise.all([install(), install(), install()]);
  assert.equal(lstatSync(saved).ino, inode);
  assert.equal(read(runtime), read(source));
  assert.equal(read(saved), read(source));
  assert.equal(read(other), read(second));
  assert.equal(read(work), read(second));
  const state = join(home, ".personal-install");
  assert.ok(readdirSync(state).some(dir => {
    const backup = join(state, dir, "layouts/work.json");
    return existsSync(backup) && read(backup) === before;
  }));
  writeFileSync(source, read(source) + "\n");
  await install();
  assert.equal(read(runtime), read(source));
  assert.equal(read(work), read(second));
});

test("late layout conflict blocks the whole update including new layouts", async t => {
  const { home, install, source, runtime, work, saved, other } = fixture(t);
  await install();
  writeFileSync(source, read(source) + "\n");
  writeFileSync(join(source, "../extra.json"), read(source));
  for (const edit of ['{"id":"local"}', '{"content":{"terminal":"t7"}}']) {
    writeFileSync(work, edit);
    const files = [runtime, work, saved, other];
    const before = files.map(read);
    await assert.rejects(install(), /changed layout/);
    assert.deepEqual(files.map(read), before);
    assert.equal(existsSync(join(home, "layouts/extra.json")), false);
  }
});

test("no adoption of unmanaged files even with identical bytes", async t => {
  const { home, install, second, work, runtime, saved } = fixture(t);
  writeFileSync(work, read(second));
  await assert.rejects(install(), /Unmanaged/);
  assert.equal(read(work), read(second));
  assert.ok(!existsSync(runtime) && !existsSync(saved));
  assert.deepEqual(readdirSync(join(home, "mods")), []);
});

test("reserved names and nested terminal bindings prevent first install", async t => {
  const { home, install, second } = fixture(t);
  for (const name of ["main", "terminals", "win98", "herdr-skillshare"]) {
    const bad = join(second, "../" + name + ".json");
    copyFileSync(second, bad);
    await assert.rejects(install(), /Reserved/);
    rmSync(bad);
  }
  writeFileSync(second, '{"floating":[{"content":{"terminal":"t8"}}]}');
  await assert.rejects(install(), /terminal bindings/);
  assert.deepEqual(readdirSync(join(home, "layouts")), []);
  assert.deepEqual(readdirSync(join(home, "mods")), []);
});

test("only personal shortcuts are added, once, with no global changes", async t => {
  const { home, install } = fixture(t);
  const path = join(home, "keys.json");
  const original = {global: {w:"tab.close", x:"pane.close", k:"mod.open:picker", p:"app.palette", z:"pane.zoom"},
    terminal: {q:"terminal"}, "layout:main": {w:"tab.new"}};
  writeFileSync(path, JSON.stringify(original));
  await install();
  const bytes = read(path), keys = JSON.parse(bytes);
  assert.deepEqual(keys["layout:herdr-personal"], {
    w:"sheet-tabs-orchestration.closeTab", x:"sheet-tabs-orchestration.closePane",
    k:"sheet-tabs-orchestration.picker", p:"sheet-tabs-orchestration.palette"
  });
  delete keys["layout:herdr-personal"];
  assert.deepEqual(keys, original);
  await install();
  assert.equal(read(path), bytes);
});

test("personal shortcut conflicts block all publication", async t => {
  const { home, install, runtime } = fixture(t);
  const path = join(home, "keys.json");
  const before = JSON.stringify({global:{w:"tab.close"}, "layout:herdr-personal":{q:"tab.new"}});
  writeFileSync(path, before);
  await assert.rejects(install(), /shortcut conflicts/);
  assert.equal(read(path), before);
  assert.equal(existsSync(runtime), false);
});
