// No application URL is fetched, only same-origin authenticated HA status.
// Injectable clock/wait/request/navigation keeps the cold-start flow testable.
export const readIntent = (storage, now = Date.now()) => {
  const raw = storage.getItem('flame-launch-intent');
  storage.removeItem('flame-launch-intent');
  if (!raw) throw new Error('Open the application from your signed-in dashboard.');
  let intent;
  try { intent = JSON.parse(raw); } catch { throw new Error('Invalid startup request.'); }
  if (!Number.isSafeInteger(intent?.id) || intent.id <= 0 ||
      typeof intent.entity !== 'string' || intent.entity.length > 255 ||
      !/^(switch|light|input_boolean)\.[a-z0-9_]+$/.test(intent.entity) ||
      !Number.isFinite(intent.createdAt) || intent.createdAt > now ||
      now - intent.createdAt > 60000) throw new Error('Startup request expired or invalid. Return to the dashboard.');
  return intent;
};

const safeDestination = (value) => {
  const parsed = new URL(value);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Invalid application URL.');
  }
  return parsed.href;
};
const ready = (data) => data.state === 'on' && !data.pending &&
  (data.stackState === undefined || data.stackState === 'on');
const assertUsable = (data) => {
  if (['unknown', 'unavailable'].includes(data.state) || data.stackState === 'unknown') {
    throw new Error('Home Assistant could not confirm the service state.');
  }
  if (data.stackState === 'partial' && !data.pending) {
    throw new Error('Only part of the stack is running. Stop it and check Home Assistant before retrying.');
  }
  if (data.pending === 'off') throw new Error('The service is being stopped.');
};

export async function launchFlow({ intent, request, wait, now = Date.now, progress, navigate, cancelled = () => false, timeoutMs = 120000 }) {
  const checkCancelled = () => { if (cancelled()) throw new Error('Opening cancelled. A service already started will remain running.'); };
  const path = '/api/home-assistant/apps/' + intent.id;
  const body = { action: 'start', expectedEntity: intent.entity };
  checkCancelled();
  const first = await request(path + '/launch', body);
  checkCancelled();
  const destination = safeDestination(first.url);
  const delaySeconds = first.delaySeconds;
  if (!Number.isInteger(delaySeconds) || delaySeconds < 0 || delaySeconds > 300) throw new Error('Invalid startup delay.');
  const validate = (data) => {
    if (data.appId !== intent.id || data.entityId !== intent.entity || safeDestination(data.url) !== destination || data.delaySeconds !== delaySeconds) {
      throw new Error('Application settings changed. Return to the dashboard and try again.');
    }
  };
  validate(first);
  if (first.alreadyOn && ready(first)) { navigate(destination); return; }
  let current = first;
  const deadline = now() + timeoutMs;
  while (!ready(current)) {
    checkCancelled();
    assertUsable(current);
    if (!current.pending && current.stackState !== 'busy') throw new Error('Home Assistant did not confirm a successful start.');
    if (now() >= deadline) throw new Error('Startup timed out. Check Home Assistant before retrying.');
    progress('Waiting for Home Assistant to confirm startup…');
    await wait(2000);
    checkCancelled();
    current = await request(path + '/launch-state', body);
    validate(current);
  }
  const until = now() + delaySeconds * 1000;
  while (now() < until) {
    checkCancelled();
    progress('Opening in ' + Math.ceil((until - now()) / 1000) + ' seconds…');
    await wait(Math.min(1000, Math.max(0, until - now())));
  }
  checkCancelled();
  // Verify the same assignment, URL and HA state after the delay; do not
  // open a service that was stopped or whose configuration changed meanwhile.
  if (delaySeconds > 0) {
    current = await request(path + '/launch-state', body);
    validate(current);
    if (!ready(current)) throw new Error('The service is no longer confirmed running.');
  }
  checkCancelled();
  navigate(destination);
}
