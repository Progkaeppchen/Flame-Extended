const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  DEFAULT, normalizeUrl, validateSettings, publicSettings, createSettingsStore, testConnection, getSwitches, readSwitchState, readSwitchDetails, setSwitchState,
} = require('../utils/homeAssistant');

const url = 'http://192.168.1.2:8123';
const token = 'example.test.token';
const config = { enabled: true, url, token };

test('only base HTTP(S) addresses are accepted', () => {
  assert.equal(normalizeUrl(url + '/'), url);
  assert.equal(normalizeUrl('https://homeassistant.example/'), 'https://homeassistant.example');
  for (const invalid of ['file:///tmp/test', 'ftp://host', 'http://user:pass@host', 'http://host/api', 'http://host/?x=y', 'http://host/#x', 'bad']) {
    assert.throws(() => normalizeUrl(invalid), { statusCode: 400 });
  }
});

test('settings preserve a blank token only for the same normalized URL', () => {
  assert.deepEqual(validateSettings({ enabled: true, url: url + '/', token: '' }, config), config);
  assert.throws(() => validateSettings({ enabled: true, url: 'http://other', token: '' }, config), { statusCode: 400 });
  assert.equal(validateSettings({ enabled: false, url: 'http://other', token: '' }, config).token, '');
  assert.throws(() => validateSettings({ enabled: true, url, token: 'bad\r\nheader' }), { statusCode: 400 });
  assert.throws(() => validateSettings({ enabled: 'true', url, token }), { statusCode: 400 });
  assert.deepEqual(publicSettings(config), { enabled: true, url, hasToken: true });
});

test('settings roundtrip independently and are owner-only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flame-ha-'));
  try {
    const file = join(dir, 'home-assistant.json');
    const store = createSettingsStore(file);
    assert.deepEqual(await store.read(), DEFAULT);
    await store.write(config);
    assert.deepEqual(await store.read(), config);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    await store.write(DEFAULT);
    assert.deepEqual(await store.read(), DEFAULT);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('status request is read-only and refuses redirects', async () => {
  const result = await testConnection(config, async (address, options) => {
    assert.equal(address, url + '/api/');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    return new Response(JSON.stringify({ message: 'API running.' }));
  });
  assert.deepEqual(result, { connected: true });
});

test('connection rejects unauthorized, HTML, oversized and unexpected responses', async () => {
  for (const response of [
    new Response(token, { status: 401 }),
    new Response('<html>login</html>'),
    new Response('x'.repeat(4097)),
    new Response(JSON.stringify({ message: token })),
  ]) {
    await assert.rejects(testConnection(config, async () => response), (error) => {
      assert.equal(error.statusCode, 502);
      assert.ok(!error.message.includes(token));
      return true;
    });
  }
  await assert.rejects(testConnection(config, async () => { throw new Error(token); }), (error) => {
    assert.equal(error.statusCode, 502);
    return !error.message.includes(token);
  });
});

test('incomplete settings do not make a network request', async () => {
  await assert.rejects(testConnection(DEFAULT, async () => assert.fail('Unexpected fetch')), { statusCode: 400 });
});

test('switch discovery uses the saved origin and returns only safe switch summaries', async () => {
  const result = await getSwitches(config, async (address, options) => {
    assert.equal(address, url + '/api/states');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    return new Response(JSON.stringify([
      { entity_id: 'sensor.temperature', state: '21', attributes: { friendly_name: 'Temperature' } },
      { entity_id: 'switch.paperless', state: 'off', attributes: { friendly_name: 'Paperless', secret: token } },
      { entity_id: 'switch.jellyfin', state: 'on', attributes: { friendly_name: 'Jellyfin' }, context: { user_id: 'private' } },
      { entity_id: 'switch.missing', state: 'unavailable' },
      { entity_id: 'switch.weird', state: 'unexpected', attributes: { friendly_name: 'Weird' } },
      { entity_id: 'switch.bad/path', state: 'on' },
      null,
    ]));
  });
  assert.deepEqual(result, { enabled: true, switches: [
    { entityId: 'switch.jellyfin', name: 'Jellyfin', state: 'on' },
    { entityId: 'switch.paperless', name: 'Paperless', state: 'off' },
    { entityId: 'switch.missing', name: 'switch.missing', state: 'unavailable' },
    { entityId: 'switch.weird', name: 'Weird', state: 'unknown' },
  ] });
  assert.ok(!JSON.stringify(result).includes(token));
});

test('disabled discovery does not contact HA and errors never echo raw response', async () => {
  assert.deepEqual(await getSwitches(DEFAULT, async () => assert.fail('Unexpected fetch')),
    { enabled: false, switches: [] });
  for (const response of [
    new Response(token, { status: 401 }),
    new Response(JSON.stringify({ secret: token })),
    new Response('<html>login</html>'),
    new Response('x'.repeat(16 * 1024 * 1024 + 1)),
  ]) {
    await assert.rejects(getSwitches(config, async () => response), (error) =>
      error.statusCode === 502 && !error.message.includes(token));
  }
});

test('control calls use fixed paths and only the server-resolved switch', async () => {
  const entity = 'switch.jellyfin';
  const fetchState = async (address, options) => {
    assert.equal(address, url + '/api/states/' + entity);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify({ entity_id: entity, state: 'off', attributes: { secret: token } }));
  };
  assert.equal(await readSwitchState(config, entity, fetchState), 'off');
  for (const [target, service] of [['on', 'turn_on'], ['off', 'turn_off']]) {
    assert.equal(await setSwitchState(config, entity, target, async (address, options) => {
      assert.equal(address, url + '/api/services/switch/' + service);
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer ' + token);
      assert.equal(options.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(options.body), { entity_id: entity });
      return new Response(JSON.stringify([{ secret: token }]));
    }), undefined);
  }
  const never = async () => assert.fail('Unexpected fetch');
  await assert.rejects(setSwitchState(config, 'light.other', 'on', never), { statusCode: 400 });
  await assert.rejects(setSwitchState(config, entity, 'toggle', never), { statusCode: 400 });
  await assert.rejects(setSwitchState(DEFAULT, entity, 'on', never), { statusCode: 409 });
  await assert.rejects(readSwitchState(config, entity, async () => new Response(JSON.stringify({ entity_id: 'switch.other', state: 'on' }))), { statusCode: 502 });
  await assert.rejects(setSwitchState(config, entity, 'on', async () => { throw new Error(token); }), error => error.statusCode === 502 && !error.message.includes(token));
});

test('only allowlisted stack status is exposed, malformed or contradictory markers fail closed', async () => {
  const values = [
    ['on', 'on', 'on'], ['off', 'off', 'off'], ['on', 'partial', 'partial'],
    ['off', 'busy', 'busy'], ['on', 'busy', 'busy'], ['off', 'partial', 'unknown'],
    ['off', 'on', 'unknown'], ['on', { token }, 'unknown'], ['on', token, 'unknown'],
    ['unavailable', 'on', 'unknown'],
  ];
  for (const [state, marker, expected] of values) {
    const item = { entity_id: 'switch.paperless_stack', state, attributes: { flame_stack_state: marker, secret: token } };
    const result = await readSwitchDetails(config, item.entity_id, async () => new Response(JSON.stringify(item)));
    assert.deepEqual(result, { state, stackState: expected });
    const discovery = await getSwitches(config, async () => new Response(JSON.stringify([item])));
    assert.deepEqual(discovery.switches[0], { entityId: item.entity_id, name: item.entity_id, state, stackState: expected });
    assert.ok(!JSON.stringify(discovery).includes(token));
  }
});
