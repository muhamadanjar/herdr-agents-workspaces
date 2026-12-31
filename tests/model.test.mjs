import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeAgents, buildGroups, subagentsForHarness } from '../mods/agents-workers/model.js';

const space = (id, ...tabs) => ({ id, name: 'same', tabs: tabs.map(id => ({ id })) });
const pane = (tab, terminal) => ({ tab, terminal, pane: 'p-' + terminal });
const live = (address, parent, status) => ({ address, parent, state: 'live', status });
const addresses = groups => groups.map(g => g.rows.map(r => r.address));

test('agents include working, blocked and idle but not done or unknown', () => {
  const agents = ['working', 'blocked', 'idle', 'done', 'unknown'].map(status => ({ address: status, status }));
  assert.deepEqual(activeAgents(agents).map(agent => agent.address), ['working', 'blocked', 'idle']);
});

test('quick actions include active unkept descendants without duplicating reported agents', () => {
  const agents = [{ address: 'root', status: 'working' }, { address: 'kept', status: 'blocked', pane: 'p-kept' }];
  const groups = [{ space: { id: 's', name: 'Space' }, rows: [
    { address: 'root', depth: 0, status: 'working' },
    { address: 'kept', depth: 1, status: 'blocked', pane: 'p-kept' },
    { address: 'child', depth: 2, status: 'working', name: 'Child' },
    { address: 'idle', depth: 1, status: 'idle' }
  ] }];
  const result = activeAgents(agents, groups);
  assert.deepEqual(result.map(agent => agent.address), ['root', 'kept', 'child', 'idle']);
  assert.equal(result.find(agent => agent.address === 'kept').isSubagent, true);
  assert.deepEqual([result[2].name, result[2].space_name, result[2].pane], ['Child', 'Space', undefined]);
});

test('first terminal pane wins over focus, mod tabs, split agents and unrelated reports', () => {
  const groups = buildGroups([space('a', 'mod', 'first', 'other')],
    [pane('mod', null), pane('first', 'r'), pane('first', 'split'), pane('other', 'a')],
    [live('r'), live('split'), live('a'), live('x', 'a'), live('child', 'r', 'done'),
      live('nested', 'child', 'error'), live('orphan', 'missing'), live('unknown'),
      {address: 'dead', state: 'finished', parent: 'r'}, live('hidden', 'dead')],
    [{address:'split', status:'working'}, {address:'a', status:'blocked'}]);
  assert.deepEqual(groups[0].rows.map(r => [r.address, r.depth, r.status]),
    [['r', 0, undefined], ['child', 1, 'done'], ['nested', 2, 'error']]);
  assert.equal(groups[0].rows[0].pane, 'p-r');
});

test('equal names, exact remote addresses, other roots and cross-space attachments', () => {
  const groups = buildGroups([space('A', 'a'), space('B', 'b', 'kept')],
    [pane('a', 't1'), pane('b', 'remote:t1'), pane('kept', 'remote:t2')],
    [live('t1'), live('remote:t1', 't1'), live('remote:t2','remote:t1'),
      live('remote:t3', 't1'), live('remote:t4', 'unknown:t1'), live('t5','remote:t2')]);
  assert.deepEqual(addresses(groups), [['t1','remote:t3'], ['remote:t1','remote:t2','t5']]);
  assert.equal(groups[1].rows[1].pane, 'p-remote:t2');
});

test('missing roots, absent parent data and unknown states never invent edges', () => {
  assert.deepEqual(buildGroups([], [], []), []);
  const groups = buildGroups([space('empty'), space('shell','a'), space('offline','b')],
    [pane('a','shell'), pane('b','offline')],
    [live('shell'), live('other'), { address:'maybe', parent:'shell' }, live('child','offline')]);
  assert.deepEqual(addresses(groups), [[], ['shell'], ['offline']]);
});

test('cycles cannot repeat a root, orphan cycles stay disconnected', () => {
  const groups = buildGroups([space('a','tab')], [pane('tab','a')],
    [live('a','c'), live('b','a'), live('c','b'), live('d','e'), live('e','d')]);
  assert.deepEqual(addresses(groups), [['a','b','c']]);
});

test('split drag keeps the original pane, stale pins are ignored', () => {
  const args = [[space('a','tab')], [pane('tab','new'), pane('tab','root')],
    [live('root'), live('new'), live('child','root')], []];
  assert.deepEqual(addresses(buildGroups(...args, {tab:'p-root'})), [['root','child']]);
  assert.deepEqual(addresses(buildGroups(...args, {tab:'p-old'})), [['new']]);
});
test('live descendants expose normalized harnesses from reported programs', () => {
  const groups = buildGroups([space('s', 'tab')], [pane('tab', 'root')], [
    live('root'),
    { ...live('omp', 'root', 'working'), program: { name: 'OMP' } },
    { ...live('codex', 'root', 'blocked'), program: { name: 'Other' } },
    { ...live('opencode', 'root', 'idle'), program: { name: 'oPeNcOdE' } },
    { ...live('unknown', 'root', 'working'), program: { name: 'notcodex' } },
    live('unreported', 'root', 'working'),
  ], [{ address: 'codex', program: { name: 'Codex' } }]);
  assert.deepEqual(groups[0].rows.map(({ depth, address, harness }) => [depth, address, harness]), [
    [0, 'root', undefined],
    [1, 'omp', 'omp'],
    [1, 'codex', 'codex'],
    [1, 'opencode', 'opencode'],
    [1, 'unknown', undefined],
    [1, 'unreported', undefined],
  ]);
});
test('harness views include only live descendants matching the selected harness', () => {
  const groups = [
    { space: space('a'), rows: [
      { address: 'root', depth: 0 },
      { address: 'omp', depth: 1, harness: 'omp' },
      { address: 'codex', depth: 1, harness: 'codex' },
      { address: 'unknown', depth: 1 },
    ] },
    { space: space('b'), rows: [{ address: 'opencode', depth: 2, harness: 'opencode' }] },
  ];
  const addressesByGroup = view => subagentsForHarness(groups, view).map(group => group.rows.map(row => row.address));
  assert.deepEqual(addressesByGroup('all'), [['omp', 'codex', 'unknown'], ['opencode']]);
  assert.deepEqual(addressesByGroup('omp'), [['omp']]);
  assert.deepEqual(addressesByGroup('codex'), [['codex']]);
  assert.deepEqual(addressesByGroup('opencode'), [['opencode']]);
});
