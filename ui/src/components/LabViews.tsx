// The two views of the 実験広場 tab: running the reasoning (推論, #/solve) and the saved runs (記録, #/runs).
// Each view keeps its own address, so links to a puzzle (solve?puzzle=…) or a run (runs?id=…) still open it.
export type LabView = 'solve' | 'runs';

export function LabViews({ current }: { current: LabView }) {
  return (
    <nav className="lab-views" aria-label="実験広場の表示">
      <a href="#/solve" aria-current={current === 'solve' ? 'page' : undefined}>推論</a>
      <a href="#/runs" aria-current={current === 'runs' ? 'page' : undefined}>記録</a>
    </nav>
  );
}
