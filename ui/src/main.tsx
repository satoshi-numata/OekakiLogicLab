import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppContext, useWorker, type Services } from './app';
import { Database } from './db';
import { CompilerClient, DotnetWorker, ExecutionClient } from './dotnet';
import { setupMonaco } from './monaco';
import { SettingsPage } from './pages/SettingsPage';
import { PuzzlesPage } from './pages/PuzzlesPage';
import { RunsPage } from './pages/RunsPage';
import { SolvePage } from './pages/SolvePage';
import { StudioPage } from './pages/StudioPage';
import { RunController } from './run';
import { samplePuzzles } from './samples';
import type { Settings } from './types';
import './app.css';

const paths = ['puzzles', 'studio', 'solve', 'runs', 'settings'] as const;
type PagePath = typeof paths[number];
/** The page tabs. 実験広場 holds two views, 推論 (solve) and 記録 (runs), switched at the top of the page. */
const tabs: { href: PagePath; label: string; paths: PagePath[] }[] = [
  { href: 'puzzles', label: '問題の作成', paths: ['puzzles'] },
  { href: 'studio', label: 'プラグインの開発', paths: ['studio'] },
  { href: 'solve', label: '実験広場', paths: ['solve', 'runs'] },
  { href: 'settings', label: '設定', paths: ['settings'] },
];

function parseHash(): { path: PagePath; params: URLSearchParams } {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path: paths.find(p => p === path) ?? 'solve', params: new URLSearchParams(query) };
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
    solve: <SolvePage params={route.params} />,
    puzzles: <PuzzlesPage params={route.params} />,
    studio: <StudioPage params={route.params} />,
    runs: <RunsPage params={route.params} />,
    settings: <SettingsPage />,
  }[route.path];

  return (
    <AppContext.Provider value={value}>
      <header>
        <div className="bar">
          <span className="mark" aria-hidden="true" />
          <strong>Oekaki Logic Lab</strong>
          <nav aria-label="ページ">
            {tabs.map(t => (
              <a key={t.href} href={`#/${t.href}`} aria-current={t.paths.includes(route.path) ? 'page' : undefined}>{t.label}</a>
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
  const run = new RunController(db, exec, () => getSettings());
  setupMonaco(() => (compilerWorker.state === 'ready' ? compiler : null));
  const services: Services = { db, compilerWorker, executionWorker, compiler, exec, run };
  (window as unknown as { __lab: Services }).__lab = services; // for automated browser checks
  root.render(<StrictMode><App services={services} initialSettings={settings} /></StrictMode>);
}

boot();
