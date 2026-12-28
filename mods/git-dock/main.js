import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, layout, theme } from "herdr";

function node(tree, id) {
  if (tree?.id === id) return tree;
  for (const child of tree?.children ?? []) {
    const match = node(child, id);
    if (match) return match;
  }
}

export default class GitDock extends View {
  render() {
    const t = theme();
      const active = node(layout(), "git-modes")?.active;
      const modes = [["git-panel","Git"],["git-diff","Diff"],["file-editor","Editor"]];
      return h_flex().size_full().px(6).gap(3).items_center().bg(t.surface).text_size(12)
        .children(modes.filter(([id]) => node(layout(), "git-modes")?.children?.some(c => c.id === id)).map(([child,label]) => div().id(child+"-mode").px(7).py(4).rounded(5)
          .bg(active === child ? t.selected : t.surface).text_color(active === child ? t.accent : t.muted)
          .hover(s => s.bg(t.hover)).child(label)
          .on_click(() => run("layout.select", {stack:"git-modes", child}))));
    }
}
