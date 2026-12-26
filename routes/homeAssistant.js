const express = require('express');
const { auth, requireAuth } = require('../middleware');
const asyncWrapper = require('../middleware/asyncWrapper');
const { createControls } = require('../utils/homeAssistantControls');
const { DEFAULT, settingsStore, publicSettings, validateSettings, testConnection, getSwitches, getEntities } = require('../utils/homeAssistant');

const createRouter = ({ store = settingsStore, check = testConnection, list = getSwitches, listEntities = getEntities, controls = createControls({ store }) } = {}) => {
  const router = express.Router();
  router.use(auth, requireAuth);
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // Serialize configuration mutations so a simultaneous clear/save cannot
  // accidentally restore a token based on stale settings.
  let pending = Promise.resolve();
  const mutate = (operation) => {
    const next = pending.then(operation);
    pending = next.catch(() => {});
    return next;
  };

  router.get('/settings', asyncWrapper(async (req, res) => {
    res.json({ success: true, data: publicSettings(await store.read()) });
  }));

  router.put('/settings', asyncWrapper(async (req, res) => {
    const settings = await mutate(async () => {
      const next = validateSettings(req.body, await store.read());
      await store.write(next);
      return next;
    });
    res.json({ success: true, data: publicSettings(settings) });
  }));

  router.delete('/settings', asyncWrapper(async (req, res) => {
    await mutate(() => store.write({ ...DEFAULT }));
    res.json({ success: true, data: publicSettings(DEFAULT) });
  }));

  router.get('/switches', asyncWrapper(async (req, res) => {
    res.json({ success: true, data: await list(await store.read()) });
  }));

  router.get('/entities', asyncWrapper(async (req, res) => {
    res.json({ success: true, data: await listEntities(await store.read()) });
  }));

  router.post('/apps/:id/launch', asyncWrapper(async (req, res) => {
    res.json({ success: true, data: await controls.launch(req.params.id, req.body) });
  }));

  // Authenticated, read-only state check used only by an explicitly opened tab.
  router.post('/apps/:id/launch-state', asyncWrapper(async (req, res) => {
    res.json({ success: true, data: await controls.launchState(req.params.id, req.body) });
  }));

  router.get('/app-states', asyncWrapper(async (req, res) => {
    res.json({ success: true, data: await controls.snapshot() });
  }));

  router.post('/apps/:id/action', asyncWrapper(async (req, res) => {
    res.json({ success: true, data: await controls.command(req.params.id, req.body) });
  }));

  router.post('/test', asyncWrapper(async (req, res) => {
    // Test only the saved configuration, never a URL or token supplied by
    // this endpoint. Available before enabling the future integration.
    res.json({ success: true, data: await check(await store.read()) });
  }));

  return router;
};

module.exports = createRouter();
module.exports.createRouter = createRouter;
