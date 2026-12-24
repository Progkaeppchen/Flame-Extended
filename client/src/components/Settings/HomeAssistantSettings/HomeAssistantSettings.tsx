import { useEffect, useState, FormEvent } from 'react';
import { applyAuth } from '../../../utility/applyAuth';
import { http, HttpError } from '../../../utility/http';
import { InputGroup, Button, SettingsHeadline } from '../../UI';
import classes from './HomeAssistantSettings.module.css';

interface Settings {
  enabled: boolean;
  url: string;
  hasToken: boolean;
}

interface Response<T> {
  success: boolean;
  data: T;
}

const API = '/api/home-assistant';
const errorMessage = (error: unknown) =>
  error instanceof HttpError && typeof error.response.data?.error === 'string'
    ? error.response.data.error
    : 'Request failed. Check your connection and sign in again if needed.';

export const HomeAssistantSettings = (): JSX.Element => {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  const updateForm = (settings: Settings) => {
    setSaved(settings);
    setEnabled(settings.enabled);
    setUrl(settings.url);
    setToken('');
  };

  const load = async () => {
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      const res = await http.get<Response<Settings>>(API + '/settings', { headers: applyAuth() });
      updateForm(res.data.data);
    } catch (error) {
      setFailed(true);
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      await operation();
    } catch (error) {
      setFailed(true);
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await http.put<Response<Settings>>(API + '/settings', { enabled, url, token }, { headers: applyAuth() });
      updateForm(res.data.data);
      setMessage('Settings saved.');
    });
  };

  const test = () => void run(async () => {
    await http.post<Response<{ connected: boolean }>>(API + '/test', {}, { headers: applyAuth() });
    setMessage('Connected to Home Assistant.');
  });

  const clear = () => {
    if (!window.confirm('Remove the saved Home Assistant URL and access token?')) return;
    void run(async () => {
      const res = await http.delete<Response<Settings>>(API + '/settings', { headers: applyAuth() });
      updateForm(res.data.data);
      setMessage('Home Assistant settings removed.');
    });
  };

  const dirty = saved && (enabled !== saved.enabled || url !== saved.url || token !== '');

  return (
    <section>
      <SettingsHeadline text="Home Assistant" />
      {saved ? (
        <form onSubmit={save} autoComplete="off">
          <fieldset disabled={busy} className={classes.Fields}>
            <InputGroup>
              <label htmlFor="ha-enabled">Enable Home Assistant integration</label>
              <select id="ha-enabled" value={enabled ? 'true' : 'false'} onChange={(e) => setEnabled(e.target.value === 'true')}>
                <option value="false">False</option>
                <option value="true">True</option>
              </select>
            </InputGroup>
            <InputGroup>
              <label htmlFor="ha-url">Home Assistant URL</label>
              <input id="ha-url" type="url" placeholder="http://192.168.1.2:8123" value={url} maxLength={2048} onChange={(e) => setUrl(e.target.value)} />
              <span>Base URL as reached from the Flame server. HTTPS is recommended.</span>
            </InputGroup>
            <InputGroup>
              <label htmlFor="ha-token">Long-lived access token</label>
              <input id="ha-token" type="password" autoComplete="new-password" maxLength={4096} value={token} placeholder={saved.hasToken ? 'Token saved' : 'Enter token'} onChange={(e) => setToken(e.target.value)} />
              <span>{saved.hasToken ? 'Leave empty to keep the saved token for the same URL. ' : ''}Create a token in your Home Assistant user profile. The saved token is never returned to the browser.</span>
            </InputGroup>
            <div className={classes.Actions}>
              <Button>Save changes</Button>
              <fieldset disabled={Boolean(dirty) || !saved.hasToken || !saved.url} className={classes.Fields}>
                <Button type="button" click={test}>Test connection</Button>
              </fieldset>
              {Boolean(saved.url || saved.hasToken) && <Button type="button" click={clear}>Remove connection</Button>}
            </div>
            {dirty && <p>Save changes before testing the connection.</p>}
          </fieldset>
        </form>
      ) : !busy ? <Button type="button" click={load}>Retry</Button> : null}
      <p role={failed ? 'alert' : 'status'} aria-live="polite">
        {busy ? 'Please wait…' : message}
      </p>
    </section>
  );
};
