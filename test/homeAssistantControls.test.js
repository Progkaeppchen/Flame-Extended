const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createControls, parseAppId, parseCommand, CONFIRM_TIMEOUT } = require('../utils/homeAssistantControls');

const entity = 'switch.jellyfin';
const start = { action: 'start', expectedEntity: entity };
const stop = { action: 'stop', expectedEntity: entity };
const fixture = () => {
  let state = 'off', time = 0, writes = [], reads = 0, lists = 0;
  let settings = { enabled: true, url: 'http://ha:8123', token: 'secret' };
  const apps = [{ id: 1, homeAssistantEntity: entity }, { id: 2, homeAssistantEntity: entity },
    { id: 3, homeAssistantEntity: null }, { id: 4, homeAssistantEntity: 'switch.missing' }];
  const deps = {
    store: { read: async () => ({ ...settings }) },
    findApp: async id => apps.find(a => a.id === id),
    findApps: async () => apps,
    list: async () => { lists++; return { switches: [{ entityId: entity, state, secret: 'private' }, { entityId: 'switch.unmapped', state: 'on' }] }; },
    readState: async () => { reads++; return state; },
    writeState: async (config, e, target) => { writes.push([e,target]); state = target; },
    now: () => time,
  };
  return { deps, apps, writes, counts: () => [reads, lists], setState: s => { state = s; },
    setSettings: s => { settings = { ...settings, ...s }; }, advance: ms => { time += ms; } };
};

test('strict IDs and command schema', () => {
  assert.equal(parseAppId('1'), 1);
  assert.deepEqual(parseCommand(start), { target: 'on', expectedEntity: entity });
  for (const id of ['0','01','-1','1e2','1\n','9007199254740992','1/2',1]) assert.throws(() => parseAppId(id), { statusCode: 400 });
  for (const body of [null, [], { ...start, service: 'toggle' }, { ...start, url: 'http://else' }, { ...start, action: 'toggle' }, { ...start, expectedEntity: 'sensor.other' }]) {
    assert.throws(() => parseCommand(body), { statusCode: 400 });
  }
});
test('snapshot is mapped, minimal, read-only and coalesced', async () => {
  const f = fixture(), c = createControls(f.deps);
  const a = c.snapshot(), b = c.snapshot();
  assert.equal(a,b);
  assert.deepEqual(await a, { enabled: true, apps: [
    { appId: 1, entityId: entity, state: 'off', pending: null },
    { appId: 2, entityId: entity, state: 'off', pending: null },
    { appId: 4, entityId: 'switch.missing', state: 'unknown', pending: null },
  ] });
  assert.deepEqual(f.counts(), [0,1]);
  f.setSettings({ enabled: false });
  assert.deepEqual(await c.snapshot(), { enabled: false, apps: [] });
  assert.deepEqual(f.counts(), [0,1]);
  f.setSettings({ enabled: true }); f.apps.splice(0);
  assert.deepEqual(await c.snapshot(), { enabled: true, apps: [] });
  assert.deepEqual(f.counts(), [0,1]);
  assert.deepEqual(f.writes, []);
});
test('explicit commands check actual state and never blindly toggle', async () => {
  const f = fixture(), c = createControls(f.deps);
  assert.deepEqual(await c.command('1', start), { appId: 1, entityId: entity, state: 'on', pending: null });
  await c.command('2', start);
  assert.deepEqual(await c.command('1', stop), { appId: 1, entityId: entity, state: 'off', pending: null });
  assert.deepEqual(f.writes, [[entity,'on'],[entity,'off']]);
  for (const state of ['unknown','unavailable']) {
    f.setState(state); await assert.rejects(c.command('1',start),{statusCode:409});
  }
  await assert.rejects(c.command('3',start),{statusCode:409});
  await assert.rejects(c.command('1',{...start,expectedEntity:'switch.other'}),{statusCode:409});
  await assert.rejects(c.command('999',start),{statusCode:404});
  f.setSettings({ enabled:false });
  await assert.rejects(c.command('1',start),{statusCode:409});
  assert.equal(f.writes.length,2);
});
test('same entity cannot receive parallel commands across cards; delayed state is confirmed', async () => {
  const f = fixture();
  let release, entered;
  const started = new Promise(resolve => { entered=resolve; });
  f.deps.writeState = async (config,e,target) => {
    f.writes.push([e,target]); entered(); await new Promise(resolve => { release=resolve; });
  };
  const c = createControls(f.deps);
  const first=c.command('1',start);
  await started;
  await assert.rejects(c.command('2',start),{statusCode:409});
  assert.equal((await c.snapshot()).apps[0].pending,'on');
  release();
  assert.equal((await first).pending,'on');
  await assert.rejects(c.command('2',stop),{statusCode:409});
  f.setState('on');
  assert.equal((await c.snapshot()).apps[0].pending,null);
  assert.equal(f.writes.length,1);
});
test('ambiguous service failure has a confirmation guard and no automatic retry', async () => {
  const f=fixture();
  f.deps.writeState=async (config,e,target)=>{ f.writes.push([e,target]); throw new Error('network error'); };
  const c=createControls(f.deps);
  await assert.rejects(c.command('1',start), /network error/);
  await assert.rejects(c.command('2',start),{statusCode:409});
  assert.equal((await c.snapshot()).apps[0].pending,'on');
  f.advance(CONFIRM_TIMEOUT+1);
  assert.equal((await c.snapshot()).apps[0].pending,null);
  assert.equal(f.writes.length,1);
});
test('changed mapping or credentials immediately before dispatch abort', async () => {
  const f=fixture();
  f.deps.readState=async()=>{ f.apps[0].homeAssistantEntity='switch.other'; return 'off'; };
  await assert.rejects(createControls(f.deps).command('1',start),{statusCode:409});
  f.apps[0].homeAssistantEntity=entity;
  f.deps.readState=async()=>{ f.setSettings({token:'new'}); return 'off'; };
  await assert.rejects(createControls(f.deps).command('1',start),{statusCode:409});
  assert.equal(f.writes.length,0);
});

test('stack busy state blocks commands even after restart and pending timeout', async () => {
  const f = fixture();
  f.deps.readState = async () => ({ state: 'on', stackState: 'busy' });
  f.deps.list = async () => ({ switches: [{ entityId: entity, state: 'on', stackState: 'busy', secret: 'private' }] });
  for (const c of [createControls(f.deps), createControls(f.deps)]) {
    const result = await c.snapshot();
    assert.deepEqual(result.apps[0], { appId: 1, entityId: entity, state: 'on', stackState: 'busy', pending: null });
    await assert.rejects(c.command('1', stop), { statusCode: 409 });
    await assert.rejects(c.command('1', start), { statusCode: 409 });
    f.advance(CONFIRM_TIMEOUT + 1);
  }
  assert.equal(f.writes.length, 0);
});

test('stack command does not confirm on first member; partial recovery only stops', async () => {
  const f = fixture();
  let current = { state: 'off', stackState: 'off' };
  f.deps.readState = async () => current;
  f.deps.list = async () => ({ switches: [{ entityId: entity, ...current }] });
  f.deps.writeState = async (config, e, target) => {
    f.writes.push([e,target]); current = { state: 'on', stackState: 'busy' };
  };
  const c = createControls(f.deps);
  assert.deepEqual(await c.command('1', start), { appId: 1, entityId: entity, state: 'on', stackState: 'busy', pending: 'on' });
  await assert.rejects(c.command('2', stop), { statusCode: 409 });
  current = { state: 'on', stackState: 'partial' };
  assert.equal((await c.snapshot()).apps[0].pending, null);
  await assert.rejects(c.command('1', start), { statusCode: 409 });
  assert.equal((await c.command('1', stop)).pending, 'off');
  current = { state: 'off', stackState: 'off' };
  assert.deepEqual((await c.snapshot()).apps[0], { appId: 1, entityId: entity, state: 'off', stackState: 'off', pending: null });
  assert.deepEqual(f.writes, [[entity,'on'],[entity,'off']]);
});

test('unknown stack marker is not actionable even with native on state', async () => {
  const f = fixture();
  f.deps.readState = async () => ({ state: 'on', stackState: 'unknown' });
  await assert.rejects(createControls(f.deps).command('1', stop), { statusCode: 409 });
  assert.equal(f.writes.length, 0);
});

test('action entities execute only their allowed action and never start/stop', async () => {
  const f = fixture();
  f.apps[0].homeAssistantEntity = 'script.example';
  f.setState('ready');
  const c = createControls(f.deps);
  const command = { action: 'execute', expectedEntity: 'script.example' };
  await c.command('1', command);
  assert.deepEqual(f.writes, [['script.example', 'execute']]);
  await assert.rejects(c.command('1', { ...command, action: 'start' }), { statusCode: 400 });
  f.setState('running');
  await assert.rejects(c.command('1', command), { statusCode: 409 });
  await assert.rejects(c.command('2', command), { statusCode: 409 });
  assert.equal(f.writes.length, 1);
});

test('opt-in launch uses current stored URL, delay and fresh state, never client URLs', async () => {
  const f = fixture(), c = createControls(f.deps);
  Object.assign(f.apps[0], { url: 'http://server:8096', homeAssistantStartupDelay: 15 });
  await assert.rejects(c.launch('1', start), { statusCode: 409 });
  f.apps[0].homeAssistantStartOnOpen = true;
  await assert.rejects(c.launch('1', { ...start, url: 'http://wrong' }), { statusCode: 400 });
  const result = await c.launch('1', start);
  assert.deepEqual(result, { appId: 1, entityId: entity, state: 'on', pending: null, url: 'http://server:8096/', delaySeconds: 15, alreadyOn: false });
  assert.equal((await c.launch('1', start)).alreadyOn, true);
  assert.equal((await c.launchState('1', start)).state, 'on');
  assert.equal(f.writes.length, 1);
  f.apps[0].homeAssistantStartOnOpen = false;
  await assert.rejects(c.launchState('1', start), { statusCode: 409 });
});
test('launch state waits for the full stack and is read-only', async () => {
  const f = fixture();
  Object.assign(f.apps[0], { url: 'server:8000', homeAssistantStartOnOpen: true, homeAssistantStartupDelay: 10 });
  let state = { state: 'off', stackState: 'off' };
  f.deps.readState = async () => state;
  f.deps.writeState = async (cfg, e, target) => { f.writes.push([e,target]); state = {state:'on',stackState:'busy'}; };
  const c = createControls(f.deps);
  assert.equal((await c.launch('1', start)).pending, 'on');
  assert.equal((await c.launchState('1', start)).stackState, 'busy');
  state = { state: 'on', stackState: 'on' };
  assert.equal((await c.launchState('1', start)).pending, null);
  assert.equal(f.writes.length, 1);
});
test('an uncertain action failure is not automatically repeated', async () => {
  const f = fixture();
  f.apps[0].homeAssistantEntity = 'button.test';
  f.setState('ready');
  f.deps.writeState = async () => { f.writes.push('dispatch'); throw new Error('network'); };
  const c = createControls(f.deps), action = { action: 'execute', expectedEntity: 'button.test' };
  await assert.rejects(c.command('1', action), /network/);
  await assert.rejects(c.command('1', action), { statusCode: 409 });
  assert.equal(f.writes.length, 1);
});
