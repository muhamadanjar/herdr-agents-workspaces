"""Install personal Herdr sources on Linux. Keep all displaced layouts."""
import ctypes
import fcntl
import json
import os
from pathlib import Path
import tempfile

ROOT = Path(__file__).resolve().parent
MODS = "agents-workers agent-usage sheet-tabs-orchestration git-panel git-diff file-editor git-dock personal-files issues".split()
RESERVED = {"main", "terminals", "win98", "herdr-skillshare"}


def snapshot(path):
    if path.is_symlink():
        return ("link", os.readlink(path))
    if path.is_file():
        return ("file", path.read_bytes())
    if path.exists():
        raise SystemExit(f"Unexpected directory or special file: {path}")
    return None


def exchange(a, b):
    # Linux RENAME_EXCHANGE retains the exact displaced inode, even on races.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renameat2(-100, os.fsencode(a), -100, os.fsencode(b), 2):
        raise OSError(ctypes.get_errno(), f"Cannot exchange {a} and {b}")


def has_terminal(value):
    if isinstance(value, dict):
        return "terminal" in value or any(map(has_terminal, value.values()))
    return isinstance(value, list) and any(map(has_terminal, value))


def personal_keys(home, changes):
    path = home / "keys.json"
    old = snapshot(path)
    if not old:
        return  # Herdr writes its platform defaults on first start.
    if old[0] != "file":
        raise SystemExit("Expected regular keys.json")
    keys = json.loads(old[1])
    section = "layout:herdr-personal"
    overrides = keys.get(section, {})
    actions = {"tab.close": "closeTab", "pane.close": "closePane", "app.palette": "palette",
               "mod.open:picker": "picker"}
    for direction in ("left", "right", "up", "down"):
        actions["pane.swap:" + direction] = "swap:" + direction
    additions = {}
    for stroke, action in {**keys.get("global", {}), **overrides}.items():
        if isinstance(action, dict):
            command, args = action.get("command"), action.get("args") or {}
            if command == "mod.open" and args.get("name") == "picker":
                action = "mod.open:picker"
            elif command in ("tab.move", "tab.close", "pane.close", "pane.swap", "terminal.park"):
                payload = json.dumps([command, args], separators=(",", ":"))
                additions[stroke] = "sheet-tabs-orchestration.guard:" + payload
                continue
            else:
                action = command
        if action in actions:
            additions[stroke] = "sheet-tabs-orchestration." + actions[action]
        elif isinstance(action, str) and action.split(":")[0] in (
                "tab.close", "pane.close", "tab.move", "terminal.park"):
            raise SystemExit(f"Use named command arguments for {stroke} in keys.json")
    if not additions:
        return
    if section in keys:
        raise SystemExit("Review existing personal shortcut conflicts in keys.json")
    # Insert one section, leaving all existing bindings and formatting intact.
    data = old[1]
    at = data.index(b"{") + 1
    block = json.dumps({section: additions}, indent=2)[1:-2].encode()
    changes.append((path, old, data[:at] + block + b"," + data[at:]))


def preflight(home, state):
    changes = []
    seen = set()
    for source in sorted((ROOT / "layouts").glob("*.json")):
        name = source.stem.casefold()
        if name in RESERVED or name in seen or name.startswith(".") or not name.strip():
            raise SystemExit(f"Reserved or ambiguous layout: {source.name}")
        seen.add(name)
        if source.is_symlink() or not source.is_file():
            raise SystemExit(f"Expected a regular layout source: {source}")
        data = source.read_bytes()
        tree = json.loads(data)
        if any(f'"{name}"' in json.dumps(tree) for name in ("git-advanced", "git-screen")):
            raise SystemExit(f"Remove retired Git terminal blocks from {source}")
        if not isinstance(tree, dict) or has_terminal(tree):
            raise SystemExit(f"Expected a layout object without terminal bindings: {source}")

        runtime = home / "layouts" / source.name
        baseline = state / source.name
        old, saved = snapshot(runtime), snapshot(baseline)
        if not saved and os.path.lexists(runtime.parent / ".state" / source.name):
            raise SystemExit(f"Existing layout preferences: {runtime}")
        if saved and saved[0] != "file":
            raise SystemExit(f"Unexpected snapshot link: {baseline}")
        # Identical bytes alone don't establish ownership of a user's file.
        if old and (old[0] != "file" or old != saved):
            raise SystemExit(f"Unmanaged or changed layout: {runtime}. Review against {baseline}")
        for path, previous in [(runtime, old), (baseline, saved)]:
            if previous != ("file", data):
                changes.append((path, previous, data))
    if not seen:
        raise SystemExit("No project layouts found")

    if "herdr-personal" in seen:
        personal_keys(home, changes)
    missing = []
    for name in MODS:
        src, dest = ROOT / "mods" / name, home / "mods" / name
        if not (src / "main.js").is_file():
            raise SystemExit(f"Missing mod: {src}")
        if dest.is_symlink() and dest.resolve() == src.resolve():
            continue
        if os.path.lexists(dest):
            raise SystemExit(f"Preserve and reconcile existing mod: {dest}")
        missing.append((src, dest))
    return changes, missing


def publish(state, changes, missing):
    # Prepare all bytes before publishing anything. Keep displaced originals
    # together so a late conflict can unwind the batch in reverse order.
    batch = Path(tempfile.mkdtemp(dir=state))
    print("Staging and backups:", batch)
    staged = []
    for path, old, data in changes:
        temp = batch / path.parent.name / path.name
        temp.parent.mkdir(exist_ok=True)
        temp.write_bytes(data)
        staged.append((path, old, data, temp))

    applied = []
    try:
        for src, dest in missing:
            dest.symlink_to(src)
            applied.append((dest, ("link", str(src)), None))
        for path, old, data, temp in staged:
            if snapshot(path) != old:
                raise SystemExit(f"Concurrent change: {path}")
            if old is None:
                os.link(temp, path)
                temp.unlink()
            else:
                exchange(temp, path)
            applied.append((path, ("file", data), temp if old else None))
            if old and snapshot(temp) != old:
                raise SystemExit(f"Concurrent change: {path}")
        for path, expected, _ in applied:
            if snapshot(path) != expected:
                raise SystemExit(f"Concurrent change: {path}")
    except BaseException:
        for path, expected, backup in reversed(applied):
            if snapshot(path) != expected:
                print("Left concurrent edit in place:", path)
            elif backup:
                exchange(backup, path)
            else:
                path.unlink()
        raise


def install(home):
    state = home / ".personal-install"
    for folder in (home / "layouts", home / "mods"):
        if not folder.is_dir() or folder.is_symlink() or folder.samefile(ROOT / folder.name):
            raise SystemExit(f"Expected separate Herdr directory: {folder}")
    if state.is_symlink():
        raise SystemExit("Unsafe installer state directory")
    # First-run conflicts should leave even the installer directory absent.
    # Repeat under the shared lock before making any installation decisions.
    directory = os.open(home, os.O_DIRECTORY)
    try:
        fcntl.flock(directory, fcntl.LOCK_EX)
        if not state.exists():
            preflight(home, state)
            state.mkdir(mode=0o700)
    finally:
        os.close(directory)
    with (state / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        changes, missing = preflight(home, state)
        if changes or missing:
            publish(state, changes, missing)
        print("Personal layouts synchronized in", home / "layouts")


if __name__ == "__main__":
    install(Path(os.environ.get("HERDR_APP_HOME") or Path.home() / ".config/herdr-app"))
