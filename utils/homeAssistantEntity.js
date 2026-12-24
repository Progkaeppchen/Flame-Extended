const ErrorResponse = require('./ErrorResponse');

// Only switch entities can represent an on/off target. Reject arbitrary domains,
// path/query fragments and non-string JSON or multipart values.
const isSwitchEntity = (value) =>
  typeof value === 'string' && value.length <= 255 && value === value.trim() && /^switch\.[a-z0-9_]+$/.test(value);

const normalizeSwitchEntity = (value) => {
  if (value === null || value === '') return null;
  if (!isSwitchEntity(value)) {
    throw new ErrorResponse('Select a valid Home Assistant switch.', 400);
  }
  return value;
};

// Partial updates (pinning, visibility, app sync, older clients) must preserve
// existing assignments when the field was not sent.
const normalizeAppEntity = (body) => {
  if (Object.prototype.hasOwnProperty.call(body, 'homeAssistantEntity')) {
    body.homeAssistantEntity = normalizeSwitchEntity(body.homeAssistantEntity);
  }
  return body;
};

module.exports = { isSwitchEntity, normalizeSwitchEntity, normalizeAppEntity };
