const { readFile, writeFile, rename, unlink } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const ErrorResponse = require('./ErrorResponse');
const { isSwitchEntity, isToggleEntity, isActionEntity, isControlEntity, entityDomain } = require('./homeAssistantEntity');

const DEFAULT = { enabled: false, url: '', token: '' };
const CONFIG_PATH = join(__dirname, '../data/home-assistant.json');

const normalizeUrl = (value) => {
  if (typeof value !== 'string' || value.length > 2048) {
    throw new ErrorResponse('Enter a valid Home Assistant URL.', 400);
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new ErrorResponse('Enter a valid Home Assistant URL.', 400);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username ||
      url.password || url.search || url.hash || url.pathname !== '/') {
    throw new ErrorResponse('Use the Home Assistant base URL (http:// or https://), without a path, query or login details.', 400);
  }
  return url.origin;
};

const publicSettings = ({ enabled, url, token }) => ({
  enabled,
  url,
  hasToken: Boolean(token),
});

// Empty token retains the saved token only for the same server. Never send
// an existing credential to a new host simply because its address changed.
const validateSettings = (body, current = DEFAULT) => {
  if (!body || typeof body.enabled !== 'boolean' || typeof body.url !== 'string' ||
      (body.token !== undefined && typeof body.token !== 'string')) {
    throw new ErrorResponse('Invalid Home Assistant settings.', 400);
  }
  const enabled = body.enabled;
  const url = body.url.trim() ? normalizeUrl(body.url) : '';
  const token = (body.token || '').trim() || (url === current.url ? current.token : '');
  if (token && (token.length > 4096 || !/^[\x21-\x7e]+$/.test(token))) {
    throw new ErrorResponse('Invalid access token.', 400);
  }
  if ((enabled || token) && !url) {
    throw new ErrorResponse('A Home Assistant URL is required.', 400);
  }
  if (enabled && !token) {
    throw new ErrorResponse('Enter a long-lived access token.', 400);
  }
  return { enabled, url, token };
};

const createSettingsStore = (file = CONFIG_PATH) => ({
  async read() {
    try {
      return validateSettings(JSON.parse(await readFile(file, 'utf8')));
    } catch (error) {
      if (error.code === 'ENOENT') return { ...DEFAULT };
      // Never forward parsing errors: they can contain credential fragments.
      throw new ErrorResponse('Could not read Home Assistant settings.', 500);
    }
  },
  async write(settings) {
    // Separate from the normal config/export. Atomic replacement, owner-only
    // permissions even on filesystems where the process umask is permissive.
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify(settings), { mode: 0o600, flag: 'wx' });
      await rename(temp, file);
    } catch {
      throw new ErrorResponse('Could not save Home Assistant settings.', 500);
    } finally {
      await unlink(temp).catch(() => {});
    }
  },
});

const settingsStore = createSettingsStore();

// Requests are on demand. Deliberately disable redirects to avoid forwarding
// the credential to another endpoint.
// TLS verification uses Node's default trust store, never bypass it.
const requestJson = async (settings, path, maxBytes, fetchImpl, { method = 'GET', body, timeout = 8000 } = {}) => {
  if (!settings.url || !settings.token) {
    throw new ErrorResponse('Save a Home Assistant URL and access token first.', 400);
  }
  const url = normalizeUrl(settings.url) + path;
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers: { Authorization: 'Bearer ' + settings.token, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new ErrorResponse('Could not reach Home Assistant. Check the URL, network and TLS certificate.', 502);
  }
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel().catch(() => {});
    throw new ErrorResponse('Home Assistant rejected the access token.', 502);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new ErrorResponse('Home Assistant returned an unexpected HTTP status.', 502);
  }
  // Bound the bytes read and never
  // reflect response bodies (or fetch error details) to the browser or logs.
  let data;
  try {
    const reader = res.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > maxBytes) throw new Error('Response too large');
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ErrorResponse('The server did not return a valid Home Assistant API response.', 502);
  }
  return data;
};

const testConnection = async (settings, fetchImpl = fetch) => {
  const data = await requestJson(settings, '/api/', 4096, fetchImpl);
  if (data?.message !== 'API running.') {
    throw new ErrorResponse('The server did not return a valid Home Assistant API response.', 502);
  }
  return { connected: true };
};

// The browser never supplies a URL, token or API path. HA's states API returns
// all readable entities; project only the switch ID, friendly name and state.
// No service calls from discovery; no raw HA attributes or context.
// Template switches can explicitly advertise a bounded stack status. Never
// expose other HA attributes, and fail closed for an invalid advertised value.
const switchDetails = (item) => {
  const state = ['on', 'off', 'unavailable', 'unknown'].includes(item?.state) ? item.state : 'unknown';
  if (!Object.prototype.hasOwnProperty.call(item?.attributes || {}, 'flame_stack_state')) return { state };
  const raw = item.attributes.flame_stack_state;
  const stackState = ['on', 'off', 'busy', 'partial', 'unknown'].includes(raw) &&
    (raw === 'busy' || raw === 'unknown' || raw === state || (raw === 'partial' && state === 'on'))
    ? raw : 'unknown';
  return { state, stackState };
};

const entityDetails = (item) => {
  const domain = entityDomain(item?.entity_id);
  if (domain === 'switch') return switchDetails(item);
  if (domain === 'light' || domain === 'input_boolean') {
    return { state: ['on', 'off', 'unavailable', 'unknown'].includes(item.state) ? item.state : 'unknown' };
  }
  if (item.state === 'unavailable') return { state: 'unavailable' };
  // An unpressed button or unused scene may legitimately have state 'unknown'.
  if (domain === 'scene' || domain === 'button') return { state: typeof item.state === 'string' ? 'ready' : 'unknown' };
  if (domain === 'script') return { state: item.state === 'on' ? 'running' : item.state === 'off' ? 'ready' : 'unknown' };
  // Only trigger enabled automations, preserving their conditions.
  if (domain === 'automation') return { state: item.state === 'on' ? 'ready' : item.state === 'off' ? 'unavailable' : 'unknown' };
  return { state: 'unknown' };
};

const discoverEntities = async (settings, fetchImpl, predicate) => {
  if (!settings.enabled) return [];
  const data = await requestJson(settings, '/api/states', 16 * 1024 * 1024, fetchImpl);
  if (!Array.isArray(data)) {
    throw new ErrorResponse('The server did not return valid Home Assistant states.', 502);
  }
  const unique = new Map();
  for (const item of data) {
    if (!predicate(item?.entity_id)) continue;
    const entityId = item.entity_id;
    const friendly = item.attributes?.friendly_name;
    const name = typeof friendly === 'string' && friendly.trim()
      ? friendly.trim().slice(0, 255) : entityId;
    unique.set(entityId, { entityId, name, ...entityDetails(item) });
  }
  return [...unique.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.entityId.localeCompare(b.entityId));
};
const getSwitches = async (settings, fetchImpl = fetch) => ({
  enabled: settings.enabled, switches: await discoverEntities(settings, fetchImpl, isSwitchEntity)
});
const getEntities = async (settings, fetchImpl = fetch) => ({
  enabled: settings.enabled, entities: await discoverEntities(settings, fetchImpl, isControlEntity)
});

const ensureSwitch = (settings, entityId) => {
  if (!settings.enabled) throw new ErrorResponse('Home Assistant integration is disabled.', 409);
  if (!isSwitchEntity(entityId)) throw new ErrorResponse('Invalid Home Assistant switch assignment.', 400);
};

const readEntityDetails = async (settings, entityId, fetchImpl = fetch) => {
  if (!settings.enabled) throw new ErrorResponse('Home Assistant integration is disabled.', 409);
  if (!isControlEntity(entityId)) throw new ErrorResponse('Invalid Home Assistant entity assignment.', 400);
  const data = await requestJson(settings, '/api/states/' + encodeURIComponent(entityId), 1024 * 1024, fetchImpl);
  if (data?.entity_id !== entityId) throw new ErrorResponse('Invalid Home Assistant state response.', 502);
  return entityDetails(data);
};

const readSwitchDetails = async (settings, entityId, fetchImpl = fetch) => {
  ensureSwitch(settings, entityId);
  return readEntityDetails(settings, entityId, fetchImpl);
};

const readSwitchState = async (...args) => (await readSwitchDetails(...args)).state;

const setSwitchState = async (settings, entityId, target, fetchImpl = fetch) => {
  ensureSwitch(settings, entityId);
  if (target !== 'on' && target !== 'off') throw new ErrorResponse('Invalid switch action.', 400);
  // Only these two fixed services are allowed. The caller resolves the entity
  // from the stored application, not from an arbitrary client target.
  await requestJson(settings, '/api/services/switch/' + (target === 'on' ? 'turn_on' : 'turn_off'),
    16 * 1024 * 1024, fetchImpl, { method: 'POST', body: { entity_id: entityId }, timeout: 25000 });
};

const setEntityState = async (settings, entityId, target, fetchImpl = fetch) => {
  if (!settings.enabled) throw new ErrorResponse('Home Assistant integration is disabled.', 409);
  const domain = entityDomain(entityId);
  let service;
  const body = { entity_id: entityId };
  if (isToggleEntity(entityId) && ['on', 'off'].includes(target)) {
    service = target === 'on' ? 'turn_on' : 'turn_off';
  } else if (isActionEntity(entityId) && target === 'execute') {
    service = { script: 'turn_on', scene: 'turn_on', button: 'press', automation: 'trigger' }[domain];
    if (domain === 'automation') body.skip_condition = false;
  } else throw new ErrorResponse('Invalid Home Assistant entity action.', 400);
  await requestJson(settings, '/api/services/' + domain + '/' + service,
    16 * 1024 * 1024, fetchImpl, { method: 'POST', body, timeout: 25000 });
};

module.exports = { getEntities, readEntityDetails, setEntityState, DEFAULT, normalizeUrl, publicSettings, validateSettings, createSettingsStore, settingsStore, testConnection, getSwitches, readSwitchState, readSwitchDetails, setSwitchState };
