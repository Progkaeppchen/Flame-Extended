const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createRouter } = require('../routes/homeAssistant');
const signToken = require('../utils/signToken');
const { DEFAULT } = require('../utils/homeAssistant');

test('only authenticated clients can read, save, clear or test; token is write-only', async () => {
  process.env.SECRET = 'ha-test-secret';
  process.env.PASSWORD = 'ha-test-password';
  let settings = { ...DEFAULT };
  let reads = 0;
  let checks = 0;
  let lists = 0;
  let snapshots = 0, commands = 0, launches = 0, launchReads = 0, entityLists = 0;
  const app = express();
  app.use(express.json());
  app.use('/ha', createRouter({
    store: { read: async () => { reads++; return settings; }, write: async (value) => { settings = value; } },
    controls: {
      launch: async (id, body) => { launches++; assert.equal(id,'7'); assert.equal(body.expectedEntity,'switch.jellyfin'); return { appId:7, url:'http://server/', delaySeconds:10, alreadyOn:false, state:'on' }; },
      launchState: async (id, body) => { launchReads++; assert.equal(id,'7'); assert.equal(body.expectedEntity,'switch.jellyfin'); return { state:'on' }; },
      snapshot: async () => { snapshots++; return { enabled: true, apps: [] }; },
      command: async (id, body) => { commands++; assert.equal(id, '7'); assert.deepEqual(body, { action: 'start', expectedEntity: 'switch.jellyfin' }); return { appId: 7, entityId: 'switch.jellyfin', state: 'on', pending: null }; },
    },
    listEntities: async () => { entityLists++; return { enabled: true, entities: [{entityId:'script.example',state:'ready'}] }; },
    check: async (value) => { checks++; assert.equal(value.token, 'test.token'); return { connected: true }; },
    list: async (value) => {
      lists++;
      assert.equal(value.token, 'test.token');
      assert.equal(value.url, 'http://ha:8123');
      return { enabled: true, switches: [{ entityId: 'switch.jellyfin', name: 'Jellyfin', state: 'on' }] };
    },
  }));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message }));
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/ha';
  const send = (method, path, body, authenticated = false) => fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(authenticated ? { 'Authorization-Flame': 'Bearer ' + signToken() } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    const config = { enabled: true, url: 'http://ha:8123', token: 'test.token' };
    for (const [method, path, body] of [['GET', '/settings'], ['GET', '/switches'], ['GET', '/entities'], ['POST', '/apps/7/launch', { action: 'start', expectedEntity: 'switch.jellyfin' }], ['POST', '/apps/7/launch-state', { action: 'start', expectedEntity: 'switch.jellyfin' }], ['GET', '/app-states'], ['POST', '/apps/7/action', { action: 'start', expectedEntity: 'switch.jellyfin' }], ['PUT', '/settings', config], ['POST', '/test', {}], ['DELETE', '/settings']]) {
      const guest = await send(method, path, body);
      assert.equal(guest.status, 401);
      await guest.text();
    }
    assert.equal(reads, 0);
    assert.equal(checks, 0);
    assert.equal(lists, 0);
    assert.equal(snapshots, 0);
    assert.equal(commands, 0);
    assert.equal(launches+launchReads+entityLists,0);
    const saved = await send('PUT', '/settings', config, true);
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await saved.json()).data, { enabled: true, url: config.url, hasToken: true });
    const read = await send('GET', '/settings', undefined, true);
    assert.deepEqual((await read.json()).data, { enabled: true, url: config.url, hasToken: true });
    const entities = await send('GET', '/switches?url=http://wrong&token=wrong', undefined, true);
    assert.equal(entities.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await entities.json()).data, { enabled: true, switches: [{ entityId: 'switch.jellyfin', name: 'Jellyfin', state: 'on' }] });
    assert.equal(lists, 1);
    const checked = await send('POST', '/test', { url: 'http://wrong', token: 'wrong' }, true);
    assert.deepEqual((await checked.json()).data, { connected: true });
    assert.equal(checks, 1);
    const snapshot = await send('GET', '/app-states', undefined, true);
    assert.equal(snapshot.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await snapshot.json()).data, { enabled: true, apps: [] });
    assert.equal(snapshots, 1);
    const control = await send('POST', '/apps/7/action', { action: 'start', expectedEntity: 'switch.jellyfin' }, true);
    assert.equal(control.headers.get('cache-control'), 'no-store');
    assert.equal((await control.json()).data.state, 'on');
    assert.equal(commands, 1);
    const newEntities = await send('GET','/entities',undefined,true);
    assert.equal(newEntities.headers.get('cache-control'),'no-store');
    assert.equal((await newEntities.json()).data.entities[0].entityId,'script.example');
    const launchBody = { action:'start', expectedEntity:'switch.jellyfin' };
    const launched = await send('POST','/apps/7/launch',launchBody,true);
    assert.equal(launched.headers.get('cache-control'),'no-store');
    assert.equal((await launched.json()).data.delaySeconds,10);
    const launchRead = await send('POST','/apps/7/launch-state',launchBody,true);
    assert.equal(launchRead.headers.get('cache-control'),'no-store');
    assert.equal((await launchRead.json()).data.state,'on');
    assert.equal(launches+launchReads+entityLists,3);
    const cleared = await send('DELETE', '/settings', undefined, true);
    assert.deepEqual((await cleared.json()).data, { enabled: false, url: '', hasToken: false });
    assert.deepEqual(settings, DEFAULT);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
