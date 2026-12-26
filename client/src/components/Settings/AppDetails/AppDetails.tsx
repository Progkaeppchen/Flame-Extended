import { Fragment, useState, useEffect, useMemo, useRef, ChangeEvent, FormEvent } from 'react';

// UI
import { Button, SettingsHeadline, InputGroup } from '../../UI';
import classes from './AppDetails.module.css';
import { useSelector, useDispatch } from 'react-redux';
import { State } from '../../../store/reducers';
import { actionCreators } from '../../../store';
import { bindActionCreators } from 'redux';

// Other
import { checkVersion, VersionStatus, applyAuth } from '../../../utility';
import { AuthForm } from './AuthForm/AuthForm';
import { AppDetailsForm } from '../../../interfaces';

type LocalAppInfo = { name?: string | null; version?: string | null; owner?: string; repo?: string; branches?: { stable?: string; dev?: string }; };

export const AppDetails = (): JSX.Element => {
  const dispatch = useDispatch();
  const isAuthenticated = useSelector((state: State) => state.auth.isAuthenticated);
  const config = useSelector((state: State) => state.config.config);
  const { updateConfig, createNotification } = bindActionCreators(actionCreators, dispatch);

  const [localData, setLocalData] = useState<LocalAppInfo>({});
  const [formData, setFormData] = useState<Partial<AppDetailsForm>>({});
  const [installedVersion, setInstalledVersion] = useState<string>('Loading...');
  const [availableVersion, setAvailableVersion] = useState<string | JSX.Element>('N/A');
  const [changelog, setChangelog] = useState<string>('Loading changelog...');
  const [changelogSource, setChangelogSource] = useState<'local' | 'remote'>('local');
  const lastLocalChangelogRef = useRef<string>('');
  const defaultUpdateUrl = useMemo(() => {
      const owner = localData.owner || 'Progkaeppchen';
      const repo = localData.repo || 'Flame-Extended';
      const isDev = localData.name === 'flame-dev';
      const branch = isDev
        ? (localData.branches?.dev || 'main')
        : (localData.branches?.stable || 'main');
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/package.json`;
    }, [localData.owner, localData.repo, localData.name, localData.branches?.dev, localData.branches?.stable]);
   
  // The remote changelog is fetched through the server (cached), not from GitHub directly.
  const tryLoadRemoteChangelog = async (rawUrl?: string) => {
    if (!rawUrl) return;
  
    const fallback = lastLocalChangelogRef.current;
    setChangelogSource('remote');
    setChangelog('Loading...');
  
    try {
      const res = await fetch('/api/version/latest/changelog', { headers: applyAuth() });
      if (!res.ok) throw new Error('bad status');
      const body = await res.json();
      const txt = String(body?.data?.changelog ?? '').trim();
      if (txt) {
        setChangelog(txt);
        return;
      }
      throw new Error('empty');
    } catch {
      // LOCAL
      setChangelogSource('local');
      if (fallback) setChangelog(fallback);
    }
  };
  
  // version ??
  const updateAvailableVersionUI = (result: VersionStatus) => {
    // custom ver url ! remote changelog
    const usedDefaults = !!result.changelogRawUrl;
    if (!usedDefaults) {
      setChangelogSource('local');
      if (lastLocalChangelogRef.current) {
        setChangelog(lastLocalChangelogRef.current);
      }
    }
  
    switch (result.status) {
      case 'new': {
        // rem changelog => default urls
        if (usedDefaults) {
          void tryLoadRemoteChangelog(result.changelogRawUrl);
        }
        const v = result.version ?? '?';
        setAvailableVersion(
          result.link ? (
            <a href={result.link} target="_blank" rel="noopener noreferrer">
              NEW! (v{v})
            </a>
          ) : (
            `NEW! (v${v})`
          )
        );
        break;
      }
      case 'current':
      case 'old':
        setAvailableVersion('Up to date');
        break;
      case 'error':
        setAvailableVersion('Error');
        break;
      default:
        setAvailableVersion('N/A');
    }
  };

  useEffect(() => {
    fetch('/api/version')
      .then((res) => res.json())
      .then((data) => {
        setInstalledVersion(data.version || 'Unknown');
        setLocalData(data);
      })
      .catch(() => {
        setInstalledVersion('Unknown');
      });
  
    setChangelog('Loading...');
    fetch('/api/changelog')
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('bad status'))))
      .then((txt) => {
        if (txt && txt.trim()) {
          setChangelog(txt);
          setChangelogSource('local');
          lastLocalChangelogRef.current = txt;
        }
      })
      .catch(() => {});
  }, []);


  useEffect(() => {
    const useDefaults = config.useDefaults ?? true;
  
    const initialUrl = useDefaults
      ? defaultUpdateUrl
      : (config.updateUrl || defaultUpdateUrl);
  
    setFormData({
      automaticUpdates: config.automaticUpdates,
      useDefaults,
      updateUrl: initialUrl,
      showPopups: config.showPopups ?? true,
    });
  
    if (config.automaticUpdates) {
      const urlOverride = useDefaults ? undefined : (config.updateUrl || undefined);
      checkVersion(false, urlOverride, false)
        .then(updateAvailableVersionUI)
        .catch((e) => {
          console.error('Auto update check failed:', e);
          setAvailableVersion('Error');
        });
    } else {
      setAvailableVersion('N/A');
    }
  }, [config, defaultUpdateUrl]);

  const inputChangeHandler = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value, type, checked } = e.target;

    // form => mutable copy
    let newFormData = { ...formData, [name]: type === 'checkbox' ? checked : value };

    if (name === 'automaticUpdates' && checked) {
      newFormData.useDefaults = true;
    }

    if (newFormData.useDefaults && (name === 'useDefaults' || name === 'automaticUpdates')) {
      newFormData.updateUrl = defaultUpdateUrl;
      newFormData.showPopups = true;
    }

    setFormData(newFormData);
  };

  const saveChanges = async () => {
    const payload = { ...config, ...formData };
    if (!payload.automaticUpdates) {
      payload.useDefaults = true;
      payload.updateUrl = '';
    }

    await updateConfig(payload);
  };

  const formSubmitHandler = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await saveChanges();
    } catch (err) {
      createNotification({
        title: 'Error',
        message: 'Failed to save settings.',
      });
    }
  };

  const [checking, setChecking] = useState(false);
  const handleUpdateCheck = async () => {
    if (checking) return;
    setChecking(true);
    try {
      setAvailableVersion('Checking...');
  
      // UNCHECKED auto-check-updates => force defaults check
      const autoChecked = formData.automaticUpdates ?? config.automaticUpdates ?? false;
      const useDefaults = autoChecked
        ? (formData.useDefaults ?? config.useDefaults ?? true)
        : true;
  
      const customUrl = formData.updateUrl ?? config.updateUrl;
      const urlOverride = useDefaults ? undefined : (customUrl || undefined);
  
      const result = await checkVersion(true, urlOverride, true);
      updateAvailableVersionUI(result);
    } catch (e) {
      console.error('Manual update check failed:', e);
      setAvailableVersion('Error');
    } finally {
      setChecking(false);
    }
  };


  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);

  const handleExport = async () => {
    try {
      const res = await fetch('/api/backup/export', { headers: applyAuth() });
      if (!res.ok) throw new Error('export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `flame-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      createNotification({ title: 'Error', message: 'Failed to export backup.' });
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file later
    if (!file) return;

    let envelope: unknown;
    try {
      envelope = JSON.parse(await file.text());
    } catch {
      createNotification({ title: 'Error', message: 'That file is not valid JSON.' });
      return;
    }

    const confirmed = window.confirm(
      'Importing will REPLACE all current apps, bookmarks, categories, themes, ' +
        'queries, and custom CSS with the contents of this file. A safety backup ' +
        'of your current data will be saved first. Continue?'
    );
    if (!confirmed) return;

    setImporting(true);
    try {
      const res = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...applyAuth() },
        body: JSON.stringify(envelope),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error || 'Import failed.');
      }
      createNotification({ title: 'Success', message: 'Backup imported. Reloading…' });
      setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      createNotification({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Import failed.',
      });
      setImporting(false);
    }
  };

  return (
    <Fragment>
      <SettingsHeadline text="Authentication" />
      <AuthForm />

      {isAuthenticated && (
        <Fragment>
          <hr className={classes.separator} />
          <form onSubmit={formSubmitHandler}>
            <div className={classes.gridContainer}>
              <div className={classes.leftColumn}>
                <SettingsHeadline text="App Version" />
                <p className={classes.text}>Installed version: <span>{installedVersion}</span></p>
                <p className={classes.text}>Available version: <span>{availableVersion}</span></p>
                
                <div className={`${classes.formGroup} ${classes.checkboxContainer}`}>
                  <input type="checkbox" id="autoUpdateCheckbox" name="automaticUpdates" checked={!!formData.automaticUpdates} onChange={inputChangeHandler} />
                  <label htmlFor="autoUpdateCheckbox">Automatically check for updates</label>
                </div>

                {formData.automaticUpdates && (
                  <div className={`${classes.formGroup} ${classes.checkboxContainer}`}>
                    <input type="checkbox" id="useDefaultsCheckbox" name="useDefaults" checked={!!formData.useDefaults} onChange={inputChangeHandler} />
                    <label htmlFor="useDefaultsCheckbox">Use default settings</label>
                  </div>
                )}

                {!formData.useDefaults && formData.automaticUpdates && (
                  <Fragment>
                    <InputGroup>
                      <label htmlFor="updateUrl">Link for version control</label>
                      <input type="text" id="updateUrl" name="updateUrl" value={formData.updateUrl || ''} onChange={inputChangeHandler} />
                    </InputGroup>
                    <div className={`${classes.formGroup} ${classes.checkboxContainer}`}>
                      <input type="checkbox" id="popupCheckbox" name="showPopups" checked={!!formData.showPopups} onChange={inputChangeHandler} />
                      <label htmlFor="popupCheckbox">Popup notifications</label>
                    </div>
                  </Fragment>
                )}
                
                <button
		  type="button"
		  onClick={handleUpdateCheck}
		  disabled={checking}
		  className={classes.checkButton}
		>
		  {checking ? 'Checking…' : 'Check for updates'}
		</button>
              </div>

              <div className={classes.rightColumn}>
		<SettingsHeadline>
		  Changelog <span className={classes.logSource}>{changelogSource === 'remote' ? 'remote' : 'local'}</span>
		</SettingsHeadline>
                <pre className={classes.changelogBox}>{changelog}</pre>
              </div>
            </div>
	    <Button type="submit" className={classes.saveButton}>Save changes</Button>
          </form>

          <hr className={classes.separator} />
          <SettingsHeadline text="Backup & Restore" />
          <p className={classes.text}>
            Export all apps, bookmarks, categories, settings, themes, queries, and
            custom CSS to a single JSON file, or restore from a previous export.
            Secrets (weather API key) are excluded from exports. Importing replaces
            all current data.
          </p>
          <div className={classes.backupButtons}>
            <button
              type="button"
              onClick={handleExport}
              className={classes.checkButton}
            >
              Export backup
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className={classes.checkButton}
            >
              {importing ? 'Importing…' : 'Import backup'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={handleImportFile}
            />
          </div>
        </Fragment>
      )}
    </Fragment>
  );
};
