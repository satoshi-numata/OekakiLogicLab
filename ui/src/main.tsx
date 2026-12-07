import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppContext, useWorker, type Services } from './app';
import { Icon } from './components/Icon';
import { Database } from './db';
import { CompilerClient, DotnetWorker, ExecutionClient } from './dotnet';
import { setupMonaco } from './monaco';
import { SettingsPage } from './pages/SettingsPage';
import { HomePage } from './pages/HomePage';
import { PuzzlesPage } from './pages/PuzzlesPage';
import { LabPage } from './pages/LabPage';
import { StudioPage } from './pages/StudioPage';
import { RunController } from './run';
import { samplePuzzles } from './samples';
import type { Settings } from './types';
import './app.css';

/** The page tabs. 実験広場 (lab) runs the reasoning and shows the saved runs on one screen. */
const routes = [
  { path: 'puzzles', label: '問題の作成', icon: 'grid_on' },
  { path: 'studio', label: 'プラグインの開発', icon: 'code' },
  { path: 'lab', label: '実験広場', icon: 'science' },
  { path: 'settings', label: '設定', icon: 'settings' },
] as const;
/** The top page (#/) is not a tab: the app's name at the top left links to it. */
type PagePath = typeof routes[number]['path'] | 'home';

function parseHash(): { path: PagePath; params: URLSearchParams } {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path: routes.find(r => r.path === path)?.path ?? 'home', params: new URLSearchParams(query) };
}

/**
 * A Worker's state. Starting and ready need no badge (pages say when they wait for a Worker); only a Worker that
 * failed to start is shown. The state is also kept on <html data-compiler / data-execution> for styling and tests.
 */
function WorkerStatus({ worker, label, name }: { worker: DotnetWorker; label: string; name: 'compiler' | 'execution' }) {
  const { state, error } = useWorker(worker);
  useEffect(() => { document.documentElement.dataset[name] = state; }, [name, state]);
  if (state !== 'failed') return null;
  return <span className="badge failed" role="alert" title={error || undefined}>{label}: 起動失敗</span>;
}

function App({ services, initialSettings }: { services: Services; initialSettings: Settings }) {
  const [settings, setSettings] = useState(initialSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [route, setRoute] = useState(parseHash);
  const [toasts, setToasts] = useState<{ id: number; message: string; kind: 'info' | 'error' }[]>([]);
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const notify = useCallback((message: string, kind: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t.slice(-3), { id, message, kind }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), kind === 'error' ? 9000 : 4000);
  }, []);

  const updateSettings = useCallback(async (update: Partial<Settings>) => {
    const next = await services.db.saveSettings(update);
    settingsRef.current = next;
    setSettings(next);
    return next;
  }, [services.db]);

  const value = useMemo(() => ({
    ...services, settings, updateSettings, notify, dataVersion,
    dataChanged: () => setDataVersion(v => v + 1),
    navigate: (to: string) => { location.hash = '#/' + to; },
  }), [services, settings, updateSettings, notify, dataVersion]);

  // The run controller reads the latest settings when a run starts.
  useEffect(() => { getSettings = () => settingsRef.current; }, []);

  const page = {
    home: <HomePage />,
    puzzles: <PuzzlesPage params={route.params} />,
    studio: <StudioPage params={route.params} />,
    lab: <LabPage params={route.params} />,
    settings: <SettingsPage />,
  }[route.path];

  return (
    <AppContext.Provider value={value}>
      <header>
        <div className="bar">
          <a className="brand" href="#/" aria-current={route.path === 'home' ? 'page' : undefined} title="トップページへ">
            <span className="mark" aria-hidden="true" />
            <strong>Oekaki Logic Lab</strong>
          </a>
          <span className="app-version" title={`バージョン ${__APP_VERSION__}`}>{__APP_VERSION__}</span>
          <span className="app-history">（<a href="history/index.html" target="oekaki-logic-lab-history" title="改訂履歴を別タブで開く">改訂履歴</a>）</span>
          <nav aria-label="ページ">
            {routes.map(r => (
              <a key={r.path} href={`#/${r.path}`} aria-current={route.path === r.path ? 'page' : undefined}><Icon name={r.icon} />{r.label}</a>
            ))}
          </nav>
          <div className="workers">
            <WorkerStatus worker={services.compilerWorker} label="コンパイラ" name="compiler" />
            <WorkerStatus worker={services.executionWorker} label="実行" name="execution" />
          </div>
        </div>
      </header>
      <main id="page">{page}</main>
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map(t => <div key={t.id} className={`toast ${t.kind}`}>{t.message}</div>)}
      </div>
    </AppContext.Provider>
  );
}

let getSettings: () => Settings;

async function boot() {
  const root = createRoot(document.getElementById('root')!);
  let db: Database;
  try {
    db = await Database.open();
  } catch (error) {
    root.render(<main className="fatal"><h1>保存領域を開けません</h1><p>{String(error)}</p></main>);
    return;
  }
  const firstRun = !(await db.get('settings', 'settings'));
  let settings = await db.settings();
  if (firstRun) {
    if ((await db.all('puzzles')).length === 0) await db.batch(put => samplePuzzles().forEach(p => put('puzzles', p)));
    settings = await db.saveSettings({ lastPuzzleId: 'sample-cross' });
  }
  getSettings = () => settings;
  const compilerWorker = new DotnetWorker('compiler');
  const executionWorker = new DotnetWorker('execution');
  const compiler = new CompilerClient(compilerWorker);
  const exec = new ExecutionClient(executionWorker);
  const run = new RunController(db, compiler, exec, () => getSettings());
  setupMonaco(() => (compilerWorker.state === 'ready' ? compiler : null));
  const services: Services = { db, compilerWorker, executionWorker, compiler, exec, run };
  (window as unknown as { __lab: Services }).__lab = services; // for automated browser checks
  root.render(<StrictMode><App services={services} initialSettings={settings} /></StrictMode>);
}

boot();
