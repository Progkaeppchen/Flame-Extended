import { useEffect, useState } from 'react';
import { InputGroup } from '../../UI';
import { http, HttpError } from '../../../utility/http';
import { applyAuth } from '../../../utility/applyAuth';
import classes from './AppForm.module.css';

interface ControlEntity {
  entityId: string;
  name: string;
  state: 'on' | 'off' | 'unknown' | 'unavailable' | 'ready' | 'running';
  stackState?: 'on' | 'off' | 'busy' | 'partial' | 'unknown';
}

interface EntityList {
  enabled: boolean;
  entities: ControlEntity[];
}

interface Props {
  value: string | null;
  onChange: (entityId: string | null) => void;
}

const stateLabel: Record<ControlEntity['state'], string> = {
  ready: 'Ready',
  running: 'Running',
  on: 'On',
  off: 'Off',
  unknown: 'Unknown',
  unavailable: 'Unavailable',
};

export const HomeAssistantEntityPicker = ({ value, onChange }: Props): JSX.Element => {
  const [result, setResult] = useState<EntityList | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [request, setRequest] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setResult(null);
    setError('');
    http.get<{ success: boolean; data: EntityList }>('/api/home-assistant/entities', {
      headers: applyAuth(),
    }).then(({ data }) => {
      if (active) setResult(data.data);
    }).catch((err: unknown) => {
      if (!active) return;
      setError(err instanceof HttpError && typeof err.response.data?.error === 'string'
        ? err.response.data.error : 'Could not load Home Assistant entities.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [request]);

  const selected = result?.entities.find((item) => item.entityId === value);
  const term = query.trim().toLowerCase();
  const matches = (result?.entities || []).filter((item) =>
    item.entityId === value || item.name.toLowerCase().includes(term) ||
    item.entityId.toLowerCase().includes(term)
  );

  return (
    <InputGroup>
      <label htmlFor="ha-entity">Home Assistant entity (optional)</label>
      {result?.enabled && (
        <>
          <label htmlFor="ha-entity-search" className={classes.EntitySearchLabel}>Search entities</label>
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
        <option value="">No entity assigned</option>
        {value && !selected && <option value={value}>{value} (saved)</option>}
        {matches.map((item) => (
          <option key={item.entityId} value={item.entityId}>
            {item.name}{item.stackState !== undefined ? ' [Stack]' : ''} ({item.entityId})
          </option>
        ))}
      </select>
      <span>Assign a switch, light or helper for on/off controls, or a script, scene, button or automation for a single action.</span>
      <span role="status" aria-live="polite">
        {loading ? 'Loading entities…' : error ? error :
          result?.enabled === false ? 'Home Assistant is disabled in Settings.' :
          value ? 'State: ' + (selected ? selected.stackState === 'busy' ? 'Stack running its sequence' : selected.stackState === 'partial' ? 'Stack partially running' : stateLabel[selected.stackState || selected.state] : 'Unknown — entity not found') :
          matches.length === 0 ? 'No matching entities.' : matches.length + ' entities shown.'}
      </span>
      {value && selected && <span>State at last refresh. No automatic polling.</span>}
      <button type="button" className={classes.EntityRefresh} disabled={loading}
        onClick={() => setRequest((previous) => previous + 1)}>
        Refresh entities
      </button>
    </InputGroup>
  );
};
