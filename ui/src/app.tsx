import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Database } from './db';
import type { CompilerClient, DotnetWorker, ExecutionClient } from './dotnet';
import type { BatchRunner } from './experiment/batch';
import type { RunController } from './run';
import type { Settings } from './types';

export interface Services {
  db: Database;
  compilerWorker: DotnetWorker;
  executionWorker: DotnetWorker;
  compiler: CompilerClient;
  exec: ExecutionClient;
  run: RunController;
  /** Experiments; boots its own execution Worker on first use. */
  batch: BatchRunner;
}

interface AppContextValue extends Services {
  settings: Settings;
  updateSettings: (update: Partial<Settings>) => Promise<Settings>;
  notify: (message: string, kind?: 'info' | 'error') => void;
  /** Bumped when stored data changes outside the current page (import, seeding). */
  dataVersion: number;
  dataChanged: () => void;
  navigate: (route: string) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppContext is missing');
  return value;
}

export function useWorker(worker: DotnetWorker) {
  const state = useSyncExternalStore(cb => worker.subscribe(cb), () => worker.state);
  return { state, error: worker.error };
}

export function useBatch() {
  const { batch } = useApp();
  return useSyncExternalStore(cb => batch.subscribe(cb), () => batch.state);
}

export function useRun() {
  const { run } = useApp();
  return useSyncExternalStore(cb => run.subscribe(cb), () => run.state);
}

/** Loads data with `load` and reloads it whenever `deps` or the shared data version change. */
export function useData<T>(load: () => Promise<T>, deps: unknown[]): [T | undefined, () => void] {
  const { dataVersion } = useApp();
  const [value, setValue] = useState<T>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    load().then(v => { if (live) setValue(v); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, dataVersion, tick]);
  return [value, useCallback(() => setTick(t => t + 1), [])];
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty-note">{children}</p>;
}
