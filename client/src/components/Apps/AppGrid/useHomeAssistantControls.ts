import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { App } from '../../../interfaces';
import { State } from '../../../store/reducers';
import { actionCreators } from '../../../store';
import { http, HttpError } from '../../../utility/http';
import { applyAuth } from '../../../utility/applyAuth';

export type SwitchState = 'on' | 'off' | 'unknown' | 'unavailable' | 'ready' | 'running';
export interface AppControlStatus {
  appId: number;
  entityId: string;
  state: SwitchState;
  stackState?: 'on' | 'off' | 'busy' | 'partial' | 'unknown';
  pending: 'on' | 'off' | 'execute' | null;
}
interface Snapshot {
  enabled: boolean;
  apps: AppControlStatus[];
}
export interface GridControls {
  states: Record<number, AppControlStatus>;
  busyEntities: string[];
  command: (app: App, target: 'on' | 'off' | 'execute') => void;
}

const API = '/api/home-assistant';

export const useHomeAssistantControls = (apps: App[]): GridControls => {
  const loggedIn = useSelector((state: State) => state.auth.isAuthenticated);
  const dispatch = useDispatch();
  const mappingKey = apps.filter((app) => app.homeAssistantEntity)
    .map((app) => app.id + ':' + app.homeAssistantEntity).sort().join('|');
  const active = loggedIn && Boolean(mappingKey);
  const [states, setStates] = useState<Record<number, AppControlStatus>>({});
  const [busyEntities, setBusyEntities] = useState<string[]>([]);
  const busy = useRef(new Set<string>());
  const generation = useRef(0);
  const request = useRef(0);
  const activeRef = useRef(false);
  const inFlight = useRef<{ seq: number; promise: Promise<void> } | null>(null);

  const refresh = useCallback(async () => {
    if (!activeRef.current || document.visibilityState !== 'visible') return;
    if (inFlight.current?.seq === request.current) return inFlight.current.promise;
    const seq = ++request.current;
    const promise = (async () => {
    try {
      const { data } = await http.get<{ success: boolean; data: Snapshot }>(
        API + '/app-states', { headers: applyAuth() }
      );
      if (!activeRef.current || seq !== request.current) return;
      const next: Record<number, AppControlStatus> = {};
      if (data.data.enabled) {
        for (const app of data.data.apps) next[app.appId] = app;
      }
      setStates(next);
    } catch {
      // Never retain an apparently actionable old status after a failed read.
      if (activeRef.current && seq === request.current) setStates({});
    }
    })().finally(() => { if (inFlight.current?.seq === seq) inFlight.current = null; });
    inFlight.current = { seq, promise };
    return promise;
  }, []);

  useEffect(() => {
    activeRef.current = active;
    generation.current++;
    request.current++;
    setStates({});
    if (!active) {
      busy.current.clear();
      setBusyEntities([]);
      return;
    }
    void refresh();
    return () => {
      activeRef.current = false;
      generation.current++;
      request.current++;
    };
  }, [active, mappingKey, refresh]);

  const pending = Object.values(states).some((item) => item.pending || item.stackState === 'busy') || busyEntities.length > 0;
  useEffect(() => {
    if (!active) return;
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const timer = window.setInterval(onVisible, pending ? 4000 : 15000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, pending, refresh]);

  const command = useCallback(async (app: App, target: 'on' | 'off' | 'execute') => {
    const entity = app.homeAssistantEntity;
    if (!activeRef.current || !entity || busy.current.has(entity)) return;
    const epoch = generation.current;
    busy.current.add(entity);
    setBusyEntities([...busy.current]);
    request.current++; // invalidate a pre-command snapshot
    try {
      const { data } = await http.post<{ success: boolean; data: AppControlStatus }>(
        API + '/apps/' + app.id + '/action',
        { action: target === 'execute' ? 'execute' : target === 'on' ? 'start' : 'stop', expectedEntity: entity },
        { headers: applyAuth(), timeoutMs: 55000 }
      );
      if (activeRef.current && epoch === generation.current) {
        request.current++;
        // Update duplicate mappings, too, using only the actual HA state.
        setStates((previous) => {
          const next = { ...previous, [app.id]: data.data };
          for (const item of Object.values(previous)) {
            if (item.entityId === entity) next[item.appId] = { ...data.data, appId: item.appId };
          }
          return next;
        });
      }
    } catch (error) {
      if (activeRef.current && epoch === generation.current) {
        const message = error instanceof HttpError && typeof error.response.data?.error === 'string'
          ? error.response.data.error : 'Home Assistant command failed or timed out. Check Home Assistant before retrying.';
        dispatch<any>(actionCreators.createNotification({ title: 'Home Assistant', message }));
        setStates((previous) => {
          const next = { ...previous };
          for (const item of Object.values(previous)) {
            if (item.entityId === entity) delete next[item.appId];
          }
          return next;
        });
      }
    } finally {
      if (activeRef.current && epoch === generation.current) {
        await refresh();
      }
      busy.current.delete(entity);
      setBusyEntities([...busy.current]);
    }
  }, [dispatch, refresh]);

  return { states, busyEntities, command };
};
