const { readFile, writeFile, rename, unlink } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const ErrorResponse = require('./ErrorResponse');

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

// No automatic polling and no service actions in this release. Deliberately
// disable redirects to avoid forwarding the credential to another endpoint.
// TLS verification uses Node's default trust store, never bypass it.
const testConnection = async (settings, fetchImpl = fetch) => {
  if (!settings.url || !settings.token) {
    throw new ErrorResponse('Save a Home Assistant URL and access token first.', 400);
  }
  const url = normalizeUrl(settings.url) + '/api/';
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + settings.token, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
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
  // The documented status response is tiny. Bound the bytes read and never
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
        if (length > 4096) throw new Error('Response too large');
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ErrorResponse('The server did not return a valid Home Assistant API response.', 502);
  }
  if (data?.message !== 'API running.') {
    throw new ErrorResponse('The server did not return a valid Home Assistant API response.', 502);
  }
  return { connected: true };
};

module.exports = { DEFAULT, normalizeUrl, publicSettings, validateSettings, createSettingsStore, settingsStore, testConnection };
