import { ValidationPanel } from '../components/ValidationPanel';
import { useEffect, useMemo, useState } from 'react';
import { Empty, Field, useApp, useData, useWorker } from '../app';
import { BoardView } from '../components/BoardView';
import {
  applyAssignments, cellKey, clueText, cluesFromPicture, download, emptyRows, fileSafe, formatTime, newId, now, parseClueText,
  puzzleJson, readFile, readPuzzleJson, setCell,
} from '../model';
import { puzzleKindLabels, puzzleKindOf, type Assignment, type PuzzleIssue, type PuzzleKind, type PuzzleRecord } from '../types';

const MAX = 100;

interface Draft {
  kind: PuzzleKind;
  id: string;
  title: string;
  width: number;
  height: number;
  rowText: string;
  columnText: string;
  tags: string;
  sourceKind: string;
  license: string;
  reference: string;
  author: string;
  initialCells: Assignment[];
  createdAt: string;
  isNew: boolean;
}

const toDraft = (p: PuzzleRecord, isNew = false): Draft => ({
  kind: puzzleKindOf(p), id: p.id, title: p.title, width: p.width, height: p.height, rowText: clueText(p.rowClues), columnText: clueText(p.columnClues),
  tags: p.tags.join(', '), sourceKind: p.source?.kind ?? '', license: p.source?.license ?? '', reference: p.source?.reference ?? '',
  author: p.source?.author ?? '', initialCells: p.initialCells, createdAt: p.createdAt, isNew,
});

function blank(kind: PuzzleKind): Draft {
  const time = now();
  const common = { id: newId('puzzle'), initialCells: [], source: { kind: 'original', license: null }, tags: [], createdAt: time, updatedAt: time };
  return toDraft(kind === 'line'
    ? { ...common, kind, title: '新しいラインの問題', width: 10, height: 1, rowClues: [[]], columnClues: [] }
    : { ...common, title: '新しい問題', width: 10, height: 10, rowClues: Array(10).fill([]), columnClues: Array(10).fill([]) }, true);
}

type Mode = 'picture' | 'initial';

export function PuzzlesPage({ params }: { params: URLSearchParams }) {
  const { db, compiler, compilerWorker, notify, navigate, settings, dataChanged } = useApp();
  const compilerReady = useWorker(compilerWorker).state === 'ready';
  const [puzzles, reload] = useData(() => db.all('puzzles'), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<Mode>('picture');
  const [picture, setPicture] = useState<string[]>([]);
  const [issues, setIssues] = useState<PuzzleIssue[] | null>(null);
  const [formatError, setFormatError] = useState<string | null>(null);

  const sorted = useMemo(() => [...(puzzles ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [puzzles]);

  const open = (d: Draft) => {
    setDraft(d);
    setDirty(false);
    setPicture(emptyRows(d.width, d.height));
    setIssues(null);
  };

  useEffect(() => {
    if (!puzzles || draft) return;
    const wanted = params.get('id');
    const found = puzzles.find(p => p.id === wanted) ?? sorted[0];
    if (found) open(toDraft(found));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzles]);

  const isLine = draft?.kind === 'line';
  const parsedRows = draft ? parseClueText(draft.rowText, draft.height, isLine ? 'ライン' : '行') : null;
  const parsedColumns = draft ? (isLine ? { clues: [], errors: [] } : parseClueText(draft.columnText, draft.width, '列')) : null;
  const parseErrors = [...(parsedRows?.errors ?? []), ...(parsedColumns?.errors ?? [])];

  const record = (d: Draft): PuzzleRecord => ({
    ...(d.kind === 'line' ? { kind: 'line' as const } : {}),
    id: d.id, title: d.title.trim() || '無題の問題', width: d.width, height: d.height,
    rowClues: parsedRows!.clues, columnClues: parsedColumns!.clues,
    initialCells: d.initialCells.filter(c => c.x < d.width && c.y < d.height),
    source: d.sourceKind ? { kind: d.sourceKind, license: d.license || null, ...(d.reference ? { reference: d.reference } : {}), ...(d.author ? { author: d.author } : {}) } : null,
    tags: d.tags.split(/[,、]/).map(t => t.trim()).filter(Boolean), createdAt: d.createdAt, updatedAt: now(),
  });

  // Structural validation by Contracts (compiler Worker), debounced.
  const json = draft && parseErrors.length === 0 ? puzzleJson(record(draft)) : null;
  useEffect(() => {
    setIssues(null);
    setFormatError(null);
    if (!json || !compilerReady) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const result = await compiler.validatePuzzle(json);
        if (!live) return;
        if (result.ok) setIssues(result.issues);
        else setFormatError(result.message);
      } catch (error) {
        if (live) setFormatError(String(error));
      }
    }, 250);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [json, compilerReady]);

  const change = (patch: Partial<Draft>) => {
    setDraft(d => (d ? { ...d, ...patch } : d));
    setDirty(true);
  };

  const resize = (width: number, height: number) => {
    if (!draft) return;
    width = Math.max(1, Math.min(MAX, Math.round(width) || 1));
    height = draft.kind === 'line' ? 1 : Math.max(1, Math.min(MAX, Math.round(height) || 1));
    setPicture(p => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => p[y]?.[x] ?? '.').join('')));
    change({ width, height });
  };

  const confirmLeave = () => !dirty || confirm('保存していない変更があります。破棄しますか？');

  const save = async () => {
    if (!draft || parseErrors.length) return;
    const value = record(draft);
    await db.put('puzzles', value);
    setDraft(toDraft(value));
    setDirty(false);
    reload();
    dataChanged();
    notify(`「${value.title}」を保存しました。`);
  };

  const remove = async () => {
    if (!draft) return;
    if (!confirm(`「${draft.title}」を削除しますか？ 実行記録は残ります。`)) return;
    await db.delete('puzzles', draft.id);
    setDraft(null);
    reload();
    dataChanged();
  };

  const importJson = async () => {
    if (!confirmLeave()) return;
    const text = await readFile('.json,application/json');
    if (text === null) return;
    try {
      const parsed = readPuzzleJson(text);
      const time = now();
      let value: PuzzleRecord = { ...parsed, createdAt: time, updatedAt: time };
      if (await db.get('puzzles', value.id)) {
        if (!confirm(`ID「${value.id}」の問題が既にあります。上書きしますか？（キャンセルで別 ID として追加）`)) value = { ...value, id: newId('puzzle') };
      }
      const check = await compiler.validatePuzzle(puzzleJson(value)).catch(() => null);
      if (check && !check.ok) throw new Error(check.message);
      await db.put('puzzles', value);
      reload();
      dataChanged();
      open(toDraft(value));
      notify(`「${value.title}」を読み込みました。` + (check?.ok && check.issues.length ? `構造上の問題が ${check.issues.length} 件あります。` : ''));
    } catch (error) {
      notify('問題 JSON を読み込めません: ' + (error instanceof Error ? error.message : String(error)), 'error');
    }
  };

  const board = useMemo(() => {
    if (!draft) return null;
    if (mode === 'picture') return picture;
    return applyAssignments(emptyRows(draft.width, draft.height), draft.initialCells.filter(c => c.x < draft.width && c.y < draft.height));
  }, [draft, mode, picture]);

  const issueCells = new Set((issues ?? []).flatMap(i => (i.cell ? [cellKey(i.cell)] : [])));
  const issueLines = (issues ?? []).flatMap(i => (i.line ? [i.line] : []));

  return (
    <section className="page puzzles">
      <div className="page-head">
        <h1>問題</h1>
        <button onClick={() => confirmLeave() && open(blank('board'))}>ボードの問題を作成</button>
        <button onClick={() => confirmLeave() && open(blank('line'))} title="1 本のラインとそのヒントだけの問題。スタジオでライン単位の Deduction を試すのに使います">ラインの問題を作成</button>
        <button onClick={importJson}>JSON を読み込む</button>
      </div>
      <div className="split">
        <nav className="list" aria-label="問題の一覧">
          {sorted.length === 0 && <Empty>問題がありません。</Empty>}
          {sorted.map(p => (
            <button key={p.id} aria-current={draft?.id === p.id ? 'true' : undefined} onClick={() => draft?.id !== p.id && confirmLeave() && open(toDraft(p))}>
              <span className="list-title">
                <span className={`kind-badge ${puzzleKindOf(p)}`}>{puzzleKindLabels[puzzleKindOf(p)]}</span>
                <strong>{p.title}</strong>
              </span>
              <small>{puzzleKindOf(p) === 'line' ? `長さ ${p.width} · ヒント ${p.rowClues[0]?.join(' ') || '0'}` : `${p.width}×${p.height}`}{p.tags.length ? ' · ' + p.tags.join('、') : ''} · {formatTime(p.updatedAt)}</small>
            </button>
          ))}
        </nav>

        {draft && parsedRows && parsedColumns && board ? (
          <div className="editor-pane">
            <p className="puzzle-kind">
              <span className={`kind-badge ${draft.kind}`}>{puzzleKindLabels[draft.kind]}</span>
              <span className="muted">{isLine
                ? '1 本のラインとそのヒントだけの問題です。スタジオで、ライン単位の Deduction の「コンパイル」の横から選んで実行します。'
                : '行と列のヒントを持つ盤面の問題です。'}</span>
            </p>
            <div className="form-grid">
              <Field label="題名"><input value={draft.title} onChange={e => change({ title: e.target.value })} /></Field>
              {isLine ? (
                <Field label="長さ（マス数）"><input type="number" min={1} max={MAX} value={draft.width} onChange={e => resize(Number(e.target.value), 1)} /></Field>
              ) : (
                <>
                  <Field label="幅（列数）"><input type="number" min={1} max={MAX} value={draft.width} onChange={e => resize(Number(e.target.value), draft.height)} /></Field>
                  <Field label="高さ（行数）"><input type="number" min={1} max={MAX} value={draft.height} onChange={e => resize(draft.width, Number(e.target.value))} /></Field>
                </>
              )}
              <Field label="タグ" hint="カンマ区切り"><input value={draft.tags} onChange={e => change({ tags: e.target.value })} /></Field>
            </div>
            {isLine ? (
              <Field label="ヒント" hint="数字を空白で区切る（左から）。空または 0 は黒マスなし。">
                <input value={draft.rowText} spellCheck={false} onChange={e => change({ rowText: e.target.value.replace(/\r?\n/g, ' ') })} aria-label="ラインのヒント" />
              </Field>
            ) : <div className="clue-editors">
              <Field label={`行ヒント（上から ${draft.height} 行）`} hint="1 行に 1 本。数字を空白で区切る。空行または 0 は黒マスなし。">
                <textarea rows={Math.min(14, draft.height + 1)} value={draft.rowText} spellCheck={false} onChange={e => change({ rowText: e.target.value })} aria-label="行ヒント" />
              </Field>
              <Field label={`列ヒント（左から ${draft.width} 列）`} hint="1 行に 1 列分。上から下の順に書く。">
                <textarea rows={Math.min(14, draft.width + 1)} value={draft.columnText} spellCheck={false} onChange={e => change({ columnText: e.target.value })} aria-label="列ヒント" />
              </Field>
            </div>}
            <details className="source">
              <summary>出典・ライセンス</summary>
              <div className="form-grid">
                <Field label="種類" hint="original / licensed / reference など"><input value={draft.sourceKind} onChange={e => change({ sourceKind: e.target.value })} /></Field>
                <Field label="ライセンス"><input value={draft.license} onChange={e => change({ license: e.target.value })} /></Field>
                <Field label="作者"><input value={draft.author} onChange={e => change({ author: e.target.value })} /></Field>
                <Field label="参照（URL・書誌）"><input value={draft.reference} onChange={e => change({ reference: e.target.value })} /></Field>
              </div>
            </details>

            <div className="validation" aria-live="polite">
              {parseErrors.length > 0 ? <ul className="errors">{parseErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                : formatError ? <p className="error">{formatError}</p>
                : issues === null ? <p className="muted">{compilerReady ? '検査中…' : 'コンパイラ Worker の起動後に構造を検査します。'}</p>
                : issues.length === 0 ? <p className="ok">構造上の問題はありません。</p>
                : <ul className="errors">{issues.map((i, n) => <li key={n}><code>{i.code}</code> {i.message}</li>)}</ul>}
            </div>

            <div className="toolbar">
              <button className="primary" onClick={save} disabled={parseErrors.length > 0 || !dirty}>保存</button>
              {!isLine && <button onClick={() => confirmLeave() && navigate(`solve?puzzle=${encodeURIComponent(draft.id)}`)} disabled={draft.isNew}>推論で開く</button>}
              <button onClick={() => download(fileSafe(draft.title || draft.id) + '.puzzle.json', puzzleJson(record(draft)))} disabled={parseErrors.length > 0}>JSON を書き出す</button>
              <button onClick={() => { if (confirmLeave()) open({ ...toDraft(record(draft)), id: newId('puzzle'), title: draft.title + ' のコピー', isNew: true, createdAt: now() }); }} disabled={parseErrors.length > 0}>複製</button>
              <button className="danger" onClick={remove} disabled={draft.isNew}>削除</button>
              {dirty && <span className="muted">未保存の変更があります</span>}
            </div>

            {!isLine && json && issues?.length === 0 && <ValidationPanel key={json} puzzle={record(draft)} json={json} />}
            <div className="mode-tabs" role="tablist" aria-label="盤面の編集">
              <button role="tab" aria-selected={mode === 'picture'} onClick={() => setMode('picture')}>絵を描いてヒントを作る</button>
              <button role="tab" aria-selected={mode === 'initial'} onClick={() => setMode('initial')}>初期マスを置く</button>
            </div>
            {mode === 'picture' ? (
              <div className="toolbar">
                <span className="muted">クリック・ドラッグで黒を塗る（右クリックで消す）。絵は保存されず、ヒントだけが問題になります。</span>
                <button onClick={() => {
                  const { rowClues, columnClues } = cluesFromPicture(picture.map(r => [...r].map(c => c === '#')));
                  change(isLine ? { rowText: clueText(rowClues) } : { rowText: clueText(rowClues), columnText: clueText(columnClues) });
                }}>絵からヒントを作る</button>
                <button onClick={() => setPicture(emptyRows(draft.width, draft.height))}>絵を消す</button>
              </div>
            ) : (
              <p className="muted">初期マスは問題の一部として最初から確定しているマスです（未確定 → 黒 → 白）。推論の開始盤面に使われます。</p>
            )}
            <div className="board-scroll">
              <BoardView
                width={draft.width} height={draft.height} rowClues={parsedRows.clues} columnClues={parsedColumns.clues} line={isLine}
                rows={board} cellSize={settings.cellSize} label={mode === 'picture' ? '下絵' : '初期マス'}
                highlights={{ problemCells: issueCells, problemLines: issueLines }}
                paint={mode === 'picture' ? {
                  next: (current, secondary) => (secondary || current === 'black' ? 'unknown' : 'black'),
                  apply: (cell, s) => setPicture(p => setCell(p, cell, s)),
                } : {
                  next: (current, secondary) => secondary ? (current === 'white' ? 'unknown' : 'white') : current === 'unknown' ? 'black' : current === 'black' ? 'white' : 'unknown',
                  apply: (cell, s) => {
                    setDraft(d => {
                      if (!d) return d;
                      const others = d.initialCells.filter(c => c.x !== cell.x || c.y !== cell.y);
                      return { ...d, initialCells: s === 'unknown' ? others : [...others, { ...cell, state: s }] };
                    });
                    setDirty(true);
                  },
                }}
              />
            </div>
            {mode === 'initial' && <p className="muted">初期マス: {draft.initialCells.length} 個</p>}
          </div>
        ) : (
          <Empty>左の一覧から問題を選ぶか、新規作成してください。</Empty>
        )}
      </div>
    </section>
  );
}
