import { readIntent, launchFlow } from './launch-flow.mjs';
const status = document.getElementById('status');
const detail = document.getElementById('detail');
const cancel = document.getElementById('cancel');
let cancelled = false;
const controller = new AbortController();
const progress = text => { status.textContent = text; };
cancel.addEventListener('click', () => {
  cancelled = true;
  controller.abort();
  progress('Opening cancelled.');
  detail.textContent = 'A service already started will remain running.';
  cancel.disabled = true;
});
async function request(path, body) {
  const token = localStorage.getItem('token');
  if (!token) throw new Error('Sign in to Flame before starting an application.');
  const timeout = setTimeout(() => controller.abort(), 55000);
  try {
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization-Flame': 'Bearer ' + token },
      body: JSON.stringify(body), cache: 'no-store', signal: controller.signal,
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(typeof data.error === 'string' ? data.error : 'Home Assistant request failed.');
    }
    return data.data;
  } finally { clearTimeout(timeout); }
}
async function run() {
  try {
    const intent = readIntent(sessionStorage);
    await launchFlow({ intent, request, progress, cancelled: () => cancelled,
      wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
      navigate: url => location.replace(url) });
  } catch (error) {
    if (!cancelled) {
      progress(error instanceof Error ? error.message : 'Startup failed.');
      detail.textContent = 'The application was not opened. Check Home Assistant before retrying.';
    }
    cancel.disabled = true;
  }
}
void run();
