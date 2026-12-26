const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAppEntity, normalizeSwitchEntity, normalizeEntity, launchUrl } = require('../utils/homeAssistantEntity');
const { redactAppForGuest } = require('../utils/redactApp');
const { validateBackup, SCHEMA_VERSION } = require('../utils/backup/validate');

test('only canonical switch IDs or empty/null assignments are accepted', () => {
  assert.equal(normalizeSwitchEntity('switch.paperless_stack'), 'switch.paperless_stack');
  assert.equal(normalizeSwitchEntity(''), null);
  assert.equal(normalizeSwitchEntity(null), null);
  for (const invalid of ['light.kitchen', 'script.start', 'switch.', 'switch.x/y', 'switch.x?token=1', 'switch.X', 'switch.x\n', ' switch.x', undefined, true, {}, ['switch.x'], 'switch.' + 'x'.repeat(256)]) {
    assert.throws(() => normalizeSwitchEntity(invalid), { statusCode: 400 });
  }
});
test('partial app changes preserve assignment; JSON and multipart clearing normalize alike', () => {
  assert.deepEqual(normalizeAppEntity({ isPinned: true }), { isPinned: true });
  assert.deepEqual(normalizeAppEntity({ homeAssistantEntity: '' }), { homeAssistantEntity: null });
  assert.deepEqual(normalizeAppEntity({ homeAssistantEntity: null }), { homeAssistantEntity: null });
  assert.deepEqual(normalizeAppEntity({ homeAssistantEntity: 'switch.jellyfin' }), { homeAssistantEntity: 'switch.jellyfin' });
});
test('guest responses hide assigned switch IDs and do not mutate source values', () => {
  const app = { name: 'Jellyfin', homeAssistantEntity: 'switch.jellyfin' };
  assert.deepEqual(redactAppForGuest(app), { name: 'Jellyfin' });
  assert.equal(app.homeAssistantEntity, 'switch.jellyfin');
});
test('old backups remain valid, current backups preserve supported assignments and reject other domains', () => {
  const backup = (app) => ({ flameBackup: true, schemaVersion: SCHEMA_VERSION, data: { apps: [app] } });
  assert.equal(validateBackup(backup({ name: 'Legacy' })).ok, true);
  assert.equal(validateBackup(backup({ homeAssistantEntity: null })).ok, true);
  assert.equal(validateBackup(backup({ homeAssistantEntity: 'switch.redis' })).ok, true);
  assert.equal(validateBackup(backup({ homeAssistantEntity: 'script.example' })).ok, true);
  assert.equal(validateBackup(backup({ homeAssistantEntity: 'sensor.untrusted' })).ok, false);
});

test('new assignments and launch defaults are tightly validated', () => {
  for (const entity of ['light.lamp', 'input_boolean.helper', 'script.example', 'scene.example', 'automation.example', 'button.press']) assert.equal(normalizeEntity(entity), entity);
  for (const entity of ['sensor.foo', 'lock.front_door', 'switch.x/y', 'script.x?test', 'light.X']) assert.throws(() => normalizeEntity(entity), {statusCode:400});
  const app = { homeAssistantEntity:'switch.test', url: 'server:8000', homeAssistantStartOnOpen: true };
  assert.deepEqual(normalizeAppEntity({ isPinned: true }, app), {isPinned:true});
  assert.deepEqual(normalizeAppEntity({homeAssistantEntity:'script.test'}, app), {homeAssistantEntity:'script.test',homeAssistantStartOnOpen:false});
  assert.deepEqual(normalizeAppEntity({homeAssistantStartOnOpen:'1',homeAssistantStartupDelay:'15'}, app), {homeAssistantStartOnOpen:true,homeAssistantStartupDelay:15});
  for (const value of [-1,301,1.5,'1e2',null,'',true]) assert.throws(() => normalizeAppEntity({homeAssistantStartupDelay:value}), {statusCode:400});
  for (const url of ['javascript:80', 'file:///etc/passwd','https://user:pass@server','steam://run/123','http://']) assert.throws(() => launchUrl(url),{statusCode:400});
  assert.throws(() => normalizeAppEntity({homeAssistantEntity: 'scene.test', homeAssistantStartOnOpen: true, url:'http://server'}),{statusCode:400});
  assert.deepEqual(redactAppForGuest({...app,homeAssistantStartupDelay: 15}), {url:'server:8000'});
  const envelope = {flameBackup: true,schemaVersion:SCHEMA_VERSION,data:{apps:[{...app,homeAssistantStartupDelay:15}]}};
  assert.equal(validateBackup(envelope).ok,true);
  envelope.data.apps[0].homeAssistantStartupDelay=999;
  assert.equal(validateBackup(envelope).ok,false);
});
