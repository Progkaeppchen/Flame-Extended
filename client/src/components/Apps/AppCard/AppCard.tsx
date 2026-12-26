import { memo } from 'react';
import { isToggleEntity, isActionEntity } from '../../../utility/homeAssistantEntity';
import classes from './AppCard.module.css';
import { Icon } from '../../UI';
import { SafeSvgIcon } from '../../UI/Icons/SafeSvgIcon/SafeSvgIcon';
import {
  dashboardIconUrl,
  iconParser,
  isImage,
  isSvg,
  isUrl,
  urlParser,
} from '../../../utility';

import { App } from '../../../interfaces';
import { useSelector } from 'react-redux';
import { State } from '../../../store/reducers';
import type { AppControlStatus } from '../AppGrid/useHomeAssistantControls';

interface Props {
  app: App;
  control?: AppControlStatus;
  busy?: boolean;
  onControl?: (app: App, target: 'on' | 'off' | 'execute') => void;
}

const AppCardComponent = ({ app, control, busy, onControl }: Props): JSX.Element => {
  // Select only the field this card reads, so unrelated config changes don't
  // re-render every card.
  const appsSameTab = useSelector(
    (state: State) => state.config.config.appsSameTab
  );

  const loggedIn = useSelector((state: State) => state.auth.isAuthenticated);
  const hasControl = loggedIn && Boolean(app.homeAssistantEntity) && Boolean(onControl);
  const validControl = control?.entityId === app.homeAssistantEntity ? control : undefined;
  const stack = validControl?.stackState;
  const state = stack === 'unknown' ? 'unknown' : validControl?.state || 'unknown';
  const partial = stack === 'partial';
  const singleAction = isActionEntity(app.homeAssistantEntity);
  const waiting = Boolean(busy || validControl?.pending || stack === 'busy' || state === 'running');
  const actionable = !waiting && (singleAction ? state === 'ready' : state === 'on' || state === 'off');
  const label = waiting ? app.name + ': waiting for Home Assistant' :
    singleAction && state === 'ready' ? 'Execute ' + app.name :
    partial ? 'Stop ' + app.name + ' (stack partially running)' :
    state === 'on' ? 'Stop ' + app.name + ' (on)' :
    state === 'off' ? 'Start ' + app.name + ' (off)' :
    app.name + ': ' + (state === 'unavailable' ? 'entity unavailable' : 'entity status unknown');

  const [displayUrl, redirectUrl] = urlParser(app.url);

  let iconEl: JSX.Element;
  const { icon } = app;

  const dashUrl = dashboardIconUrl(icon);

  if (dashUrl) {
    iconEl = (
      <img
        src={dashUrl}
        alt={`${app.name} logo`}
        className={classes.CustomIcon}
        draggable={false}
      />
    );
  } else if (isImage(icon)) {
    const source = isUrl(icon) ? icon : `/uploads/${icon}`;

    iconEl = (
      <img
        src={source}
        alt={`${app.name} icon`}
        className={classes.CustomIcon}
        draggable={false}
      />
    );
  } else if (isSvg(icon)) {
    const source = isUrl(icon) ? icon : `/uploads/${icon}`;

    iconEl = (
      <div className={classes.CustomIcon}>
        <SafeSvgIcon src={source} className={classes.CustomIcon} />
      </div>
    );
  } else {
    iconEl = <Icon icon={iconParser(icon)} />;
  }

  const link = (
    <a
      href={redirectUrl}
      target={appsSameTab ? '' : '_blank'}
      rel="noreferrer"
      className={classes.AppCard}
      // Disable the browser's native link/image drag. In Firefox a draggable
      // <a> hijacks the mousedown for native drag-and-drop, starving dnd-kit's
      // PointerSensor so the reorder never starts and the release lands as a
      // navigation (the card opens). Chromium doesn't hijack it the same way.
      draggable={false}
      onClick={(event) => {
        if (!loggedIn || !app.homeAssistantStartOnOpen || !isToggleEntity(app.homeAssistantEntity) ||
            event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        // Allocate the new tab while the user gesture is still active. The tab
        // itself owns the request/wait, so a hidden opener (iOS) cannot stall it.
        const tab = window.open('', '_blank');
        if (!tab) {
          window.alert('Please allow pop-ups for Flame to start and open this application.');
          return;
        }
        try {
          tab.opener = null;
          tab.sessionStorage.setItem('flame-launch-intent', JSON.stringify({
            id: app.id, entity: app.homeAssistantEntity, createdAt: Date.now()
          }));
          tab.location.replace('/launch.html');
        } catch {
          tab.close();
          window.alert('Could not open the startup tab. Please retry.');
        }
      }}
    >
      <div className={classes.AppCardIcon}>{iconEl}</div>
      <div className={classes.AppCardDetails}>
        <h5>{app.name}</h5>
        <span>{!app.description.length ? displayUrl : app.description}</span>
      </div>
      {!!app.statusCheckEnabled && app.status && (
        <span
          className={`${classes.StatusDot} ${
            app.status === 'online' ? classes.online : classes.offline
          }`}
          title={`Status: ${app.status}`}
        />
      )}
    </a>
  );

  // Share the same row layout for all apps, including guest/unassigned apps.
  // The independent native button remains a sibling, not a nested link.
  return (
    <div className={classes.CardRow}>
      {link}
      {hasControl && <button
        type="button"
        className={`${classes.ControlButton} ${waiting ? classes.ControlWaiting :
          partial ? classes.ControlPartial : singleAction && state === 'ready' ? classes.ControlStart : state === 'on' ? classes.ControlStop : state === 'off' ? classes.ControlStart : classes.ControlUnknown}`}
        aria-label={label}
        title={label}
        disabled={!actionable}
        aria-busy={waiting}
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (actionable) onControl?.(app, singleAction ? 'execute' : state === 'on' ? 'off' : 'on');
        }}
      >
        <span className={classes.ControlFace} aria-hidden="true">
          {waiting ? <span className={classes.ControlSpinner} /> :
            <span>{singleAction && state === 'ready' ? '▷' : state === 'on' ? '■' : state === 'off' ? '▶' : '?'}</span>}
        </span>
      </button>}
    </div>
  );
};

// Memoized: when the parent grid re-renders (e.g. on every search keystroke, or
// a config change), cards whose `app` reference is unchanged skip re-rendering.
export const AppCard = memo(AppCardComponent);
