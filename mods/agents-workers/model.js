function harnessOf(name) {
  return (name ?? '').match(/\b(omp|codex|opencode)\b/i)?.[1].toLowerCase();
}

export function subagentsForHarness(groups, harness) {
  return groups.map(({ space, rows }) => ({
    space,
    rows: rows.filter(worker => worker.depth > 0 && (harness === 'all' || worker.harness === harness)),
  })).filter(group => group.rows.length);
}

export function activeAgents(agents, groups = []) {
  const isActive = item => item.status === 'working' || item.status === 'blocked' || item.status === 'idle';
  const children = new Map();
  for (const { space, rows } of groups) {
    for (const row of rows) {
      if (row.depth && isActive(row)) children.set(row.address, { ...row, space: space.id, space_name: space.name, isSubagent: true });
    }
  }
  const active = agents.filter(isActive).map(agent => children.has(agent.address) ? { ...agent, isSubagent: true } : agent);
  const listed = new Set(active.map(agent => agent.address));
  return [...active, ...[...children.values()].filter(child => !listed.has(child.address))];
}

// Tab and pane order are model order, independent of focus and agent reports.
export function buildGroups(spaces, panes, terminals, agents = [], saved = {}) {
  const attached = new Map(panes.filter(p => p.terminal).map(p => [p.terminal, p]));
  const reports = new Map(agents.map(a => [a.address, a]));
  const live = new Map();
  const children = new Map();
  for (const t of terminals) {
    if (t.state !== 'live' || !t.address) continue;
    live.set(t.address, t);
    if (!t.parent) continue;
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t.address);
  }
  const roots = spaces.map(space => {
    const tab = space.tabs.find(tab => panes.some(p => p.tab === tab.id && p.terminal));
    if (!tab) return;
    return panes.find(p => p.tab === tab.id && p.terminal && p.pane === saved[tab.id])
      ?? panes.find(p => p.tab === tab.id && p.terminal);
  });
  const reserved = new Set(roots.map(p => p?.terminal));
  return spaces.map((space, index) => {
    const root = roots[index];
    const tabs = new Set(space.tabs.map(tab => tab.id));
    const seen = new Set(reserved);
    const rows = [];
    const pending = root ? [[root.terminal, 0]] : [];
    while (pending.length) {
      const [address, depth] = pending.pop();
      const terminal = live.get(address);
      const pane = depth ? attached.get(address) : root;
      if (depth && (seen.has(address) || (pane && !tabs.has(pane.tab)))) continue;
      seen.add(address);
      const agent = reports.get(address);
      const title = terminal?.title || pane?.title;
      const label = title && title !== address ? title : null;
      rows.push({ address, depth, pane: pane?.pane,
        name: pane?.name || terminal?.name || label || agent?.program?.name || terminal?.program?.name || address,
        title,
        status: agent?.status ?? terminal?.status,
        harness: depth ? harnessOf(agent?.program?.name || terminal?.program?.name) : undefined });
      if (!terminal) continue;
      const next = children.get(address) ?? [];
      for (let i = next.length - 1; i >= 0; i--) pending.push([next[i], depth + 1]);
    }
    return { space, rows };
  });
}
