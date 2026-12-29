import test from "node:test";
import assert from "node:assert/strict";
import { marker, session } from "../mods/file-editor/vim-session.mjs";

test("only the live Neovim session started for the exact file can be restored", () => {
  const saved = { terminal: "t1", token: "abc123" };
  const term = { address: "t1", state: "live", foreground: { name: "nvim" }, argv: ["nvim", "--cmd", marker(saved.token), "--", "/tmp/a"] };
  assert.equal(session([term], saved, "/tmp/a"), term);
  assert.equal(session([term], saved, "/tmp/b"), null);
  assert.equal(session([{ ...term, state: "exited" }], saved, "/tmp/a"), null);
  assert.equal(session([{ ...term, foreground: { name: "zsh" } }], saved, "/tmp/a"), null);
  assert.equal(session([{ ...term, argv: ["nvim", "/tmp/a"] }], saved, "/tmp/a"), null);
  assert.equal(session([term], { ...saved, token: "abc'123" }, "/tmp/a"), null);
});
