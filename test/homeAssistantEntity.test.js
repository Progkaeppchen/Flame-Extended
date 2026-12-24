const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAppEntity, normalizeSwitchEntity } = require('../utils/homeAssistantEntity');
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
test('old backups remain valid, current backups preserve switch assignments and reject other domains', () => {
  const backup = (app) => ({ flameBackup: true, schemaVersion: SCHEMA_VERSION, data: { apps: [app] } });
  assert.equal(validateBackup(backup({ name: 'Legacy' })).ok, true);
  assert.equal(validateBackup(backup({ homeAssistantEntity: null })).ok, true);
  assert.equal(validateBackup(backup({ homeAssistantEntity: 'switch.redis' })).ok, true);
  assert.equal(validateBackup(backup({ homeAssistantEntity: 'script.untrusted' })).ok, false);
});
