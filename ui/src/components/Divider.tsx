// A draggable bar between two panes, modelled on the C/C++ Playground's resizers: drag to resize, double-click to
// restore the default size, and arrow keys (Shift for larger steps) and Home/End from the keyboard. A pane that can
// fold (`fold`) also folds when dragged past the edge (and reopens when dragged back), and Enter toggles it.
import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

export interface DividerProps {
  /** 'vertical': a bar between two columns, dragged left and right. 'horizontal': a bar between two rows. */
  orientation: 'vertical' | 'horizontal';
  label: string;
  /** id of the pane this bar resizes. */
  controls?: string;
  size: number;
  min: number;
  max: number;
  defaultSize: number;
  /** Size of the controlled pane for a pointer at this clientX (vertical) or clientY (horizontal). */
  sizeAt: (pointer: number) => number;
  /** 'after': the pane is right of / below the bar, so ArrowRight / ArrowDown shrink it. */
  pane: 'before' | 'after';
  onResize: (size: number) => void;
  /** For a pane that can fold: dragging it smaller than `below` folds it. Without this the pane stays at `min`. */
  fold?: { collapsed: boolean; below: number; onCollapse: (collapsed: boolean) => void };
}

const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max)));

export function Divider(props: DividerProps) {
  const latest = useRef(props);
  latest.current = props;
  const { orientation, label, controls, size, min, max, fold } = props;
  const collapsed = fold?.collapsed ?? false;
  const vertical = orientation === 'vertical';

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const bar = event.currentTarget;
    bar.setPointerCapture(event.pointerId);
    bar.focus({ preventScroll: true });
    document.body.classList.add(vertical ? 'is-resizing-columns' : 'is-resizing-rows');
    const move = (e: globalThis.PointerEvent) => {
      const p = latest.current;
      const next = p.sizeAt(vertical ? e.clientX : e.clientY);
      if (p.fold) {
        const folds = next < p.fold.below;
        if (folds !== p.fold.collapsed) p.fold.onCollapse(folds);
        if (folds) return;
      }
      p.onResize(clamp(next, p.min, p.max));
    };
    const stop = () => {
      document.body.classList.remove('is-resizing-columns', 'is-resizing-rows');
      if (bar.hasPointerCapture(event.pointerId)) bar.releasePointerCapture(event.pointerId);
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', stop);
      bar.removeEventListener('pointercancel', stop);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const p = latest.current;
    const [forward, backward] = vertical ? ['ArrowRight', 'ArrowLeft'] : ['ArrowDown', 'ArrowUp'];
    if (event.key === forward || event.key === backward) {
      event.preventDefault();
      const grow = (event.key === forward) === (p.pane === 'before');
      const step = event.shiftKey ? 40 : 10;
      if (p.fold?.collapsed) {
        if (grow) p.fold.onCollapse(false);
      } else if (!grow && p.fold && p.size <= p.min) p.fold.onCollapse(true);
      else p.onResize(clamp(p.size + (grow ? step : -step), p.min, p.max));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      p.fold?.onCollapse(false);
      p.onResize(event.key === 'Home' ? p.min : p.max);
    } else if ((event.key === 'Enter' || event.key === ' ') && p.fold) {
      event.preventDefault();
      p.fold.onCollapse(!p.fold.collapsed);
    }
  };

  return (
    <div
      className={`divider ${orientation}${collapsed ? ' collapsed' : ''}`}
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={fold ? 0 : Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={collapsed ? 0 : Math.round(size)}
      tabIndex={0}
      title={`${label}（ドラッグで変更・ダブルクリックで元の大きさ${fold ? '・端まで寄せると折りたたみ・Enter で開閉' : ''}）`}
      onPointerDown={startDrag}
      onDoubleClick={() => { props.fold?.onCollapse(false); props.onResize(clamp(props.defaultSize, min, max)); }}
      onKeyDown={onKeyDown}
    />
  );
}
