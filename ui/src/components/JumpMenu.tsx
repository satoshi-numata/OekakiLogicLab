// The jump menu at the left of the editor's toolbar, as in the C/C++ Playground: it shows the item the caret is in
// (or 選択なし) and opens a list of the source's types, functions, variables and TODO / FIXME / MARK comments; choosing
// one moves the caret there. The list comes from outline.ts (the shape of the source text, not Roslyn), so it works
// before the compiler is ready. Choosing the item the caret is already in moves to its start as well, so this is a
// button and a list rather than a <select> (which fires no change when the same option is chosen again).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { monaco } from '../monaco';
import { outline, type OutlineItem } from '../outline';

const TITLE = '定義へ移動';

export function JumpMenu({ editor }: { editor: monaco.editor.IStandaloneCodeEditor | null }) {
  const [entries, setEntries] = useState<OutlineItem[]>([]);
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  /** The item chosen with the keyboard while the list is open (index into `items`, -1: none). */
  const [active, setActive] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // Rebuild the list at once when another plugin opens, and once typing settles while editing.
  useEffect(() => {
    if (!editor) return;
    let timer: number | undefined;
    const rebuild = () => {
      clearTimeout(timer);
      const model = editor.getModel();
      setEntries(model ? outline(model.getValue()) : []);
      setCaret(model && editor.getPosition() ? model.getOffsetAt(editor.getPosition()!) : 0);
      setOpen(false);
    };
    rebuild();
    const subscriptions = [
      editor.onDidChangeModel(rebuild),
      editor.onDidChangeModelContent(() => {
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          const model = editor.getModel();
          if (model) setEntries(outline(model.getValue()));
        }, 300);
      }),
      editor.onDidChangeCursorPosition(event => {
        const model = editor.getModel();
        if (model) setCaret(model.getOffsetAt(event.position));
      }),
    ];
    return () => {
      clearTimeout(timer);
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [editor]);

  /** The items that can be chosen (separators only are left out). */
  const items = useMemo(() => entries.filter(entry => !entry.separatorOnly), [entries]);
  // The item the caret is in; for nested items (a function in a class), the inner one.
  const current = useMemo(() => {
    let found = -1;
    items.forEach((item, index) => { if (item.from <= caret && caret <= item.to) found = index; });
    return found;
  }, [items, caret]);

  // The filter: every word (split at spaces) appears in the item's label or kind, ignoring case ("todo" lists TODOs).
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = useMemo(() => items.flatMap((item, index) =>
    words.every(word => `${item.label} ${item.kind}`.toLowerCase().includes(word)) ? [index] : []), [items, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = visible.includes(active) ? active : (visible[0] ?? -1);

  // Close when the person presses outside the menu.
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open]);
  useEffect(() => {
    if (open) document.getElementById(`jump-menu-item-${shown}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, shown]);

  const show = () => {
    if (!items.length) return;
    setFilter('');
    // Start from the caret's item (or the first).
    setActive(current >= 0 ? current : 0);
    setOpen(true);
  };
  const close = (focusButton = false) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };
  /** Moves the caret to the item's start (also when the caret is already in it) and scrolls it near the top. */
  const jump = (index: number) => {
    const item = items[index];
    const model = editor?.getModel();
    // Enter with nothing matching the filter does nothing (and the list stays open).
    if (!item || !editor || !model) return;
    close();
    const position = model.getPositionAt(item.from);
    editor.setPosition(position);
    editor.revealPositionNearTop(position);
    editor.focus();
  };
  const move = (offset: number) => {
    if (!visible.length) return;
    const at = visible.indexOf(shown);
    setActive(visible[at < 0 ? 0 : Math.min(Math.max(at + offset, 0), visible.length - 1)]);
  };
  const onFilterKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter while converting kana to kanji belongs to the conversion.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') move(1);
    else if (event.key === 'ArrowUp') move(-1);
    else if (event.key === 'PageDown') move(10);
    else if (event.key === 'PageUp') move(-10);
    else if (event.key === 'Enter') jump(shown);
    else if (event.key === 'Escape') {
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close();
      return;
    } else return;
    event.preventDefault();
  };

  const label = items[current]?.label ?? '選択なし';
  // Separators: not at the top, not twice in a row, and not while filtering.
  const rows: React.ReactNode[] = [];
  let lastWasSeparator = true;
  for (const entry of entries) {
    if ((entry.separator || entry.separatorOnly) && !lastWasSeparator && !words.length) {
      rows.push(<li key={`separator-${entry.from}`} className="jump-menu-separator" role="presentation" />);
      lastWasSeparator = true;
    }
    if (entry.separatorOnly) continue;
    const index = items.indexOf(entry);
    if (!visible.includes(index)) continue;
    lastWasSeparator = false;
    rows.push(
      <li key={index} id={`jump-menu-item-${index}`} className={`jump-menu-item${index === shown ? ' active' : ''}`} role="option"
        aria-selected={index === current} data-comment={['TODO', 'FIXME', 'MARK', '#region'].includes(entry.kind) ? entry.kind : undefined}
        style={{ '--jump-menu-depth': entry.depth } as React.CSSProperties} onClick={() => jump(index)}>
        <span className="jump-menu-item-label">{entry.label}</span>
        <span className="jump-menu-item-kind">{entry.kind}</span>
      </li>,
    );
  }

  return (
    <div ref={root} className="jump-menu">
      <button ref={button} type="button" className="jump-menu-btn" title={TITLE} aria-label={`${TITLE}: ${label}`}
        aria-haspopup="listbox" aria-expanded={open} aria-controls="jump-menu-popup" disabled={!items.length}
        onClick={() => (open ? close() : show())}
        onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); } }}>
        <span className="jump-menu-label">{label}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m7 10 5 5 5-5" />
        </svg>
      </button>
      {open && (
        <div id="jump-menu-popup" className="jump-menu-popup">
          <input autoFocus className="jump-menu-filter" type="text" role="combobox" aria-label="項目を絞り込み" aria-controls="jump-menu-list"
            aria-expanded="true" aria-autocomplete="list" aria-activedescendant={shown >= 0 ? `jump-menu-item-${shown}` : undefined}
            placeholder="入力して絞り込み" autoComplete="off" spellCheck={false}
            value={filter} onChange={event => setFilter(event.target.value)} onKeyDown={onFilterKeyDown} />
          <ul id="jump-menu-list" className="jump-menu-list" role="listbox" aria-label={TITLE}>{rows}</ul>
          {!visible.length && <p className="jump-menu-empty">一致する項目はありません</p>}
        </div>
      )}
    </div>
  );
}
