const ErrorResponse = require('./ErrorResponse');
const { isDangerousUrl } = require('./urlSafety');

const TOGGLE_DOMAINS = new Set(['switch', 'light', 'input_boolean']);
const ACTION_DOMAINS = new Set(['script', 'scene', 'button', 'automation']);
const MAX_START_DELAY = 300;
const entityDomain = (value) => {
  if (typeof value !== 'string' || value.length > 255 || value !== value.trim() ||
      !/^[a-z_]+\.[a-z0-9_]+$/.test(value)) return null;
  const domain = value.split('.')[0];
  return TOGGLE_DOMAINS.has(domain) || ACTION_DOMAINS.has(domain) ? domain : null;
};
const isSwitchEntity = (value) => entityDomain(value) === 'switch';
const isToggleEntity = (value) => TOGGLE_DOMAINS.has(entityDomain(value));
const isActionEntity = (value) => ACTION_DOMAINS.has(entityDomain(value));
const isControlEntity = (value) => entityDomain(value) !== null;
const normalizeEntity = (value) => {
  if (value === null || value === '') return null;
  if (!isControlEntity(value)) throw new ErrorResponse('Select a supported Home Assistant entity.', 400);
  return value;
};
// Legacy API stays switch-only.
const normalizeSwitchEntity = (value) => {
  if (value === null || value === '') return null;
  if (!isSwitchEntity(value)) throw new ErrorResponse('Select a valid Home Assistant switch.', 400);
  return value;
};
const normalizeDelay = (value) => {
  if (typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)) value = Number(value);
  if (!Number.isInteger(value) || value < 0 || value > MAX_START_DELAY) {
    throw new ErrorResponse('Startup delay must be a whole number between 0 and 300 seconds.', 400);
  }
  return value;
};
const normalizeFlag = (value) => {
  if ([true, 1, '1'].includes(value)) return true;
  if ([false, 0, '0'].includes(value)) return false;
  throw new ErrorResponse('Invalid start-on-open setting.', 400);
};
// Only ordinary HTTP(S) destinations can participate in delayed navigation.
// Do not use this as a server-side fetch target.
const launchUrl = (value) => {
  if (typeof value !== 'string' || !value.trim() || isDangerousUrl(value) || /[\x00-\x20\\]/.test(value.trim())) {
    throw new ErrorResponse('Start on open requires a valid HTTP(S) application URL.', 400);
  }
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value.trim()) ? value.trim() : 'http://' + value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch {
    throw new ErrorResponse('Start on open requires a valid HTTP(S) application URL.', 400);
  }
  return url.href;
};
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const normalizeAppEntity = (body, existing = {}) => {
  if (has(body, 'homeAssistantEntity')) body.homeAssistantEntity = normalizeEntity(body.homeAssistantEntity);
  if (has(body, 'homeAssistantStartOnOpen')) body.homeAssistantStartOnOpen = normalizeFlag(body.homeAssistantStartOnOpen);
  if (has(body, 'homeAssistantStartupDelay')) body.homeAssistantStartupDelay = normalizeDelay(body.homeAssistantStartupDelay);
  const entity = has(body, 'homeAssistantEntity') ? body.homeAssistantEntity : existing.homeAssistantEntity;
  if (body.homeAssistantStartOnOpen === true && !isToggleEntity(entity)) {
    throw new ErrorResponse('Start on open requires an on/off Home Assistant entity.', 400);
  }
  // Old clients clearing/changing an assignment must disable the old launch rule.
  if (has(body, 'homeAssistantEntity') && !isToggleEntity(entity) && existing.homeAssistantStartOnOpen) {
    body.homeAssistantStartOnOpen = false;
  }
  if (has(body, 'homeAssistantStartOnOpen') ? body.homeAssistantStartOnOpen : existing.homeAssistantStartOnOpen) {
    launchUrl(has(body, 'url') ? body.url : existing.url);
  }
  return body;
};
module.exports = { entityDomain, isSwitchEntity, isToggleEntity, isActionEntity, isControlEntity, normalizeEntity, normalizeSwitchEntity, normalizeAppEntity, normalizeDelay, normalizeFlag, launchUrl, MAX_START_DELAY };
