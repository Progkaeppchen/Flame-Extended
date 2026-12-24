import { useEffect, useState } from 'react';
import { InputGroup } from '../../UI';
import { http, HttpError } from '../../../utility/http';
import { applyAuth } from '../../../utility/applyAuth';
import classes from './AppForm.module.css';

interface SwitchEntity {
  entityId: string;
  name: string;
  state: 'on' | 'off' | 'unknown' | 'unavailable';
  stackState?: 'on' | 'off' | 'busy' | 'partial' | 'unknown';
}

interface SwitchList {
  enabled: boolean;
  switches: SwitchEntity[];
}

interface Props {
  value: string | null;
  onChange: (entityId: string | null) => void;
}

const stateLabel: Record<SwitchEntity['state'], string> = {
  on: 'On',
  off: 'Off',
  unknown: 'Unknown',
  unavailable: 'Unavailable',
};

export const HomeAssistantEntityPicker = ({ value, onChange }: Props): JSX.Element => {
  const [result, setResult] = useState<SwitchList | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [request, setRequest] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setResult(null);
    setError('');
    http.get<{ success: boolean; data: SwitchList }>('/api/home-assistant/switches', {
      headers: applyAuth(),
    }).then(({ data }) => {
      if (active) setResult(data.data);
    }).catch((err: unknown) => {
      if (!active) return;
      setError(err instanceof HttpError && typeof err.response.data?.error === 'string'
        ? err.response.data.error : 'Could not load Home Assistant switches.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [request]);

  const selected = result?.switches.find((item) => item.entityId === value);
  const term = query.trim().toLowerCase();
  const matches = (result?.switches || []).filter((item) =>
    item.entityId === value || item.name.toLowerCase().includes(term) ||
    item.entityId.toLowerCase().includes(term)
  );

  return (
    <InputGroup>
      <label htmlFor="ha-entity">Home Assistant switch (optional)</label>
      {result?.enabled && (
        <>
          <label htmlFor="ha-entity-search" className={classes.EntitySearchLabel}>Search switches</label>
          <input
            id="ha-entity-search"
            type="search"
            placeholder="Search name or entity ID"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </>
      )}
      <select
        id="ha-entity"
        value={value || ''}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">No switch assigned</option>
        {value && !selected && <option value={value}>{value} (saved)</option>}
        {matches.map((item) => (
          <option key={item.entityId} value={item.entityId}>
            {item.name}{item.stackState !== undefined ? ' [Stack]' : ''} ({item.entityId})
          </option>
        ))}
      </select>
      <span>Assign a switch to show start/stop controls on the dashboard.</span>
      <span role="status" aria-live="polite">
        {loading ? 'Loading switches…' : error ? error :
          result?.enabled === false ? 'Home Assistant is disabled in Settings.' :
          value ? 'State: ' + (selected ? selected.stackState === 'busy' ? 'Stack running its sequence' : selected.stackState === 'partial' ? 'Stack partially running' : stateLabel[selected.stackState || selected.state] : 'Unknown — switch not found') :
          matches.length === 0 ? 'No matching switches.' : matches.length + ' switches shown.'}
      </span>
      {value && selected && <span>State at last refresh. No automatic polling.</span>}
      <button type="button" className={classes.EntityRefresh} disabled={loading}
        onClick={() => setRequest((previous) => previous + 1)}>
        Refresh switches
      </button>
    </InputGroup>
  );
};
