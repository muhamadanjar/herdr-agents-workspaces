import { View, div } from 'gpui-kit';
import { Button, h_flex, v_flex } from 'gpui-base';
import { shared, agents, terminals, spaces, panes, run, theme, props, setAgentOrder } from 'herdr';
import { activeAgents, buildGroups, subagentsForHarness } from './model.js';
const HARNESS_LABELS = { omp: 'OMP', codex: 'Codex', opencode: 'OpenCode' };


function activeList(active, t, narrow) {
  setAgentOrder(active.map(agent => agent.address));
  return v_flex().size_full().min_h(0).bg(t.chrome).text_size(12)
    .when(!narrow, el => el.child(h_flex().px(16).pt(12).pb(7).gap(6).items_center()
      .child(div().font_medium().text_color(t.foreground).child('Agents'))
      .child(div().text_color(t.dim).child(String(active.length)))))
    .when(!narrow && !active.length, el => el.child(div().px(16).text_color(t.muted).child('No active agents.')))
    .child(v_flex().id('active-agents').flex_1().min_h(0).px(narrow ? 3 : 8).overflow_y_scrollbar().mode('hover')
      .children(active.map(agent => {
        const name = agent.pane_name || agent.name || agent.title || agent.program?.name || agent.address;
        return h_flex().id(`active-agent-${agent.address}`).px(narrow ? 6 : 8).py(7).gap(7).items_center().rounded(6)
          .hover(el => el.bg(t.hover)).cursor_pointer().tooltip(`${name} · ${agent.status}`)
          .accessibility_label(`${name}, ${agent.status}${agent.isSubagent ? ', subagent' : ''}`)
          .on_click(() => agent.pane ? run('pane.focus', { pane: agent.pane }) : run('terminal.peek', { terminal: agent.address }))
          .child(div().size(7).rounded(4).flex_none().bg(t[agent.status]))
          .when(!narrow, el => el.child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_color(t.foreground).child(name))
            .child(div().truncate().text_size(11).text_color(t.muted).child(`${agent.space_name || agent.space} · ${agent.isSubagent ? 'Subagent · ' : ''}${agent.status}`))));
      })));
}

export default class Workers extends View {
  render() {
    const t = theme();
    const all = agents();
    const groups = buildGroups(spaces(), panes(), terminals(), all,
      shared('layout') === 'herdr-personal' ? shared('herdr-personal.rootPanes') ?? {} : {});
    if (props()?.role === 'active') {
      return div().size_full().on_size_change((size, cx) => {
        if (this.width !== size.width) { this.width = size.width; cx.notify(); }
      }).child(activeList(activeAgents(all, groups), t, (this.width ?? 268) < 100));
    }
    const note = text => div().px(10).py(6).text_size(12).text_color(t.muted).child(text);

    const row = ({ address, depth, pane, name, title, status, harness, spaceName }) => v_flex()
      .id(`worker-${address}`).px(10).py(7).ml(Math.min(depth * 14, 84)).rounded(6)
      .when(!depth, el => el.bg(t.raised))
      .hover(el => el.bg(t.hover)).cursor_pointer().tooltip(title && title !== address ? title + ' · ' + address : address)
      .on_click(() => pane ? run('pane.focus', { pane }) : run('terminal.peek', { terminal: address }))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground).child(name))
        .when(Boolean(status), el => el.child(div().flex_none().text_size(11).text_color(t[status] ?? t.dim).child(status)))
        .when(Boolean(depth), el => el.child(div().flex_none().text_size(11).font_medium().text_color(t.accent).child(HARNESS_LABELS[harness] ?? 'Unknown'))))
      .child(div().truncate().text_size(11).text_color(t.muted)
        .child(depth ? `${title && title !== name ? title + ' · ' : ''}${spaceName} · ${address}` : 'Orchestrator · ' + address));
    const view = this.subagentView ?? 'orchestration';
    const views = [['orchestration', 'Orchestration'], ['all', 'All'], ['omp', 'OMP'], ['codex', 'Codex'], ['opencode', 'OpenCode']];
    const filtered = subagentsForHarness(groups, view).map(({ space, rows }) => ({
      space,
      rows: rows.map(worker => ({ ...worker, spaceName: space.name || space.id })),
    }));
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().px(8).py(6).gap(3).items_center().overflow_x_scroll()
        .children(views.map(([id, label]) => Button.new(`subagent-view-${id}`).h(28).px(7).flex_none().items_center().justify_center().rounded(6)
          .selected(view === id).text_size(11.5).when(view === id, el => el.bg(t.selected).text_color(t.foreground)).when(view !== id, el => el.text_color(t.muted))
          .hover(el => el.bg(t.hover)).accessibility_label(`${label} view`)
          .on_click((_e, cx) => { this.subagentView = id; cx.notify(); }).child(label))))
      .when(view === 'orchestration', el => el
        .child(div().px(16).pt(8).pb(6).font_medium().child('Orchestration'))
        .when(!groups.length, el => el.child(note('No spaces open.')))
        .child(v_flex().id('workers-list').flex_1().min_h(0).px(8).overflow_y_scrollbar().mode('always')
          .children(groups.flatMap(({ space, rows }) => [
            h_flex().px(10).pt(12).pb(5).gap(6)
              .child(div().flex_1().truncate().text_color(space.active ? t.accent : t.dim).child(space.machine ? (space.name || space.id) + ' · ' + space.machine : space.name || space.id))
              .child(div().text_color(t.dim).child(String(Math.max(0, rows.length - 1)))),
            ...rows.map(worker => ({ ...worker, spaceName: space.name || space.id })).map(row),
            ...(rows.length < 2 ? [note(rows.length ? 'No live children reported.' : 'No terminal tab.')] : []),
          ]))))
      .when(view !== 'orchestration', el => el
        .when(!filtered.length, el => el.child(note(view === 'all' ? 'No live subagents.' : `No live ${views.find(([id]) => id === view)?.[1]} subagents.`)))
        .child(v_flex().id('subagents-list').flex_1().min_h(0).px(8).overflow_y_scrollbar().mode('always')
          .children(filtered.flatMap(({ space, rows }) => [
            h_flex().px(10).pt(10).pb(4).gap(6)
              .child(div().flex_1().truncate().text_color(space.active ? t.accent : t.dim).child(space.name || space.id))
              .child(div().text_color(t.dim).child(String(rows.length))),
            ...rows.map(row),
          ]))));
  }
}
