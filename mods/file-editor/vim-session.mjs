// Neovim sessions are separate buffers; only act on a terminal we started for this file.
export const marker = token => `let g:herdr_file_editor_session = '${token}'`;

export function session(terminals, saved, path) {
  if (!saved || typeof saved.terminal !== "string" || !/^[a-z0-9]+$/.test(saved.token)) return null;
  return terminals.find(t => t.address === saved.terminal && t.state === "live" && t.foreground?.name === "nvim" &&
    Array.isArray(t.argv) && t.argv[0] === "nvim" && t.argv[1] === "--cmd" &&
    t.argv[2] === marker(saved.token) && t.argv[3] === "--" && t.argv[4] === path) ?? null;
}
