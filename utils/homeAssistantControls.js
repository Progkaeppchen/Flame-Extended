const ErrorResponse = require('./ErrorResponse');
const { isSwitchEntity } = require('./homeAssistantEntity');
const { getSwitches, readSwitchDetails, setSwitchState } = require('./homeAssistant');

const CONFIRM_TIMEOUT = 60000;
const details = (value) => typeof value === 'string' ? { state: value } : value || { state: 'unknown' };
const confirmed = (current, target) => current.stackState === undefined ? current.state === target : current.stackState === target && current.state === target;
const settled = (operation, current) => {
  if (current.stackState === 'busy') { operation.observedBusy = true; return false; }
  return confirmed(current, operation.target) || (operation.observedBusy && current.stackState !== undefined && current.stackState !== 'unknown');
};
const publicDetails = (current) => ({ state: current.state, ...(current.stackState === undefined ? {} : { stackState: current.stackState }) });

const parseAppId = (id) => {
  if (typeof id !== 'string' || !/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id)) || String(Number(id)) !== id) {
    throw new ErrorResponse('Invalid application ID.', 400);
  }
  return Number(id);
};

const parseCommand = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== 'action' && key !== 'expectedEntity') ||
      !['start', 'stop'].includes(body.action) || !isSwitchEntity(body.expectedEntity)) {
    throw new ErrorResponse('Invalid application control request.', 400);
  }
  return { target: body.action === 'start' ? 'on' : 'off', expectedEntity: body.expectedEntity };
};

const createControls = ({
  store,
  findApp = (id) => require('../models/App').findByPk(id),
  findApps = () => require('../models/App').findAll({ attributes: ['id', 'homeAssistantEntity'], raw: true }),
  list = getSwitches,
  readState = readSwitchDetails,
  writeState = setSwitchState,
  now = Date.now,
}) => {
  // A single server-side lock per entity, even when several apps are mapped
  // to it. Keep an unconfirmed target briefly after the service returns:
  // do not send a second command while HA is still starting/stopping.
  const active = new Set();
  const pending = new Map();
  const keyFor = (settings, entity) => settings.url + '|' + entity;
  const prune = () => {
    for (const [key, operation] of pending) {
      if (!active.has(operation.entity) && operation.until <= now()) pending.delete(key);
    }
  };
  const pendingState = (settings, entity, current) => {
    const key = keyFor(settings, entity);
    const operation = pending.get(key);
    if (!operation) return null;
    if (!active.has(entity) && (operation.until <= now() || settled(operation, current))) {
      pending.delete(key);
      return null;
    }
    return operation.target;
  };

  let statusRequest = null;
  const snapshot = () => {
    // Coalesce overlapping requests from multiple dashboards; no background
    // jobs or polling are run on the server.
    if (statusRequest) return statusRequest;
    statusRequest = (async () => {
      prune();
      const settings = await store.read();
      if (!settings.enabled) return { enabled: false, apps: [] };
      const apps = (await findApps()).filter((app) => isSwitchEntity(app.homeAssistantEntity));
      if (!apps.length) return { enabled: true, apps: [] };
      const { switches } = await list(settings);
      const states = new Map(switches.map((item) => [item.entityId, details(item)]));
      return {
        enabled: true,
        apps: apps.map((app) => {
          const entityId = app.homeAssistantEntity;
          const current = states.get(entityId) || { state: 'unknown' };
          return { appId: app.id, entityId, ...publicDetails(current), pending: pendingState(settings, entityId, current) };
        })
      };
    })().finally(() => { statusRequest = null; });
    return statusRequest;
  };

  const command = async (rawId, body) => {
    const id = parseAppId(rawId);
    const { target, expectedEntity } = parseCommand(body);
    prune();
    const app = await findApp(id);
    if (!app) throw new ErrorResponse('Application not found.', 404);
    const entity = app.homeAssistantEntity;
    if (!isSwitchEntity(entity) || entity !== expectedEntity) {
      throw new ErrorResponse('Switch assignment changed or is missing. Refresh the dashboard.', 409);
    }
    if (active.has(entity)) throw new ErrorResponse('A switch command is already running.', 409);
    active.add(entity);
    let operation;
    let settings;
    let observed = { state: 'unknown' };
    try {
      settings = await store.read();
      if (!settings.enabled) throw new ErrorResponse('Home Assistant integration is disabled.', 409);
      const key = keyFor(settings, entity);
      observed = details(await readState(settings, entity));
      if (observed.stackState === 'busy') throw new ErrorResponse('Home Assistant stack is still running its sequence.', 409);
      if (observed.stackState === 'unknown') throw new ErrorResponse('Home Assistant stack status is unknown.', 409);
      if (observed.stackState === 'partial' && target === 'on') throw new ErrorResponse('Stop the partially running stack before starting it again.', 409);
      const existing = pending.get(key);
      if (existing && existing.until > now() && !settled(existing, observed)) {
        throw new ErrorResponse('Waiting for the previous switch command to finish.', 409);
      }
      pending.delete(key);
      if (observed.state !== 'on' && observed.state !== 'off') {
        throw new ErrorResponse('Switch state is unknown or unavailable.', 409);
      }
      if (confirmed(observed, target)) return { appId: id, entityId: entity, ...publicDetails(observed), pending: null };

      // Recheck the assignment and settings immediately before the action.
      const current = await findApp(id);
      const latest = await store.read();
      if (!current || current.homeAssistantEntity !== entity || !latest.enabled ||
          latest.url !== settings.url || latest.token !== settings.token) {
        throw new ErrorResponse('Home Assistant configuration changed. Refresh and retry.', 409);
      }

      operation = { entity, target, until: now() + CONFIRM_TIMEOUT };
      pending.set(key, operation);
      // Even if a network error follows dispatch, a command could have reached
      // HA. Keep the pending guard; never automatically retry a service call.
      await writeState(settings, entity, target);
      try {
        observed = details(await readState(settings, entity));
      } catch {
        observed = { state: 'unknown' };
      }
      const finished = settled(operation, observed);
      if (finished) pending.delete(key);
      return { appId: id, entityId: entity, ...publicDetails(observed), pending: finished ? null : target };
    } finally {
      if (operation) operation.until = now() + CONFIRM_TIMEOUT;
      active.delete(entity);
    }
  };

  return { snapshot, command };
};

module.exports = { createControls, parseAppId, parseCommand, CONFIRM_TIMEOUT };
