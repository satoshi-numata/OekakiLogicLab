// The bounce past the top and bottom of the editor, as in the C/C++ Playground (src/editor/rubber-band.ts there) and
// Xcode: at the top (bottom), scrolling further up (down) shows a little of the room above the first line (below the
// last), and letting go bounces back. Monaco scrolls by itself and stops at the ends, so the wheel events that would
// go past an end are taken here (before Monaco sees them) and move the text and line numbers instead. The scrollbar
// stays put and its slider shortens from the pulled end, as in Xcode. The CSS (app.css) reads the custom properties
// set on the editor's container.
import { monaco } from './monaco';

const IDLE_MS = 120;        // no wheel event for this long: the finger is lifted
const NEW_GESTURE_MS = 100; // while bouncing back, an event after this long a gap starts a new pull
const MAX_LINES = 3;        // the most it can be pulled (in lines of the current line height)
const STIFFNESS = 0.55;     // how hard it is to start pulling (moved / finger travel; as macOS bounces)
// Wheel events do not tell whether a finger is on the trackpad, so momentum scrolling (after the finger is lifted) is
// told by how the travel changes: momentum slows down smoothly by a nearly constant ratio, while a finger's speed
// changes irregularly (a fast pull ends with the finger slowing down sharply).
const MOMENTUM_RATIO = 0.75;    // a travel smaller than the last but at least this ratio of it: momentum slowing down
const MOMENTUM_GAP_MS = 50;     // the longest gap between momentum events
const MOMENTUM_STEPS = 10;      // while pulled by a finger: this many momentum steps in a row mean the finger is lifted
const MOMENTUM_ENTRY_STEPS = 3; // this many momentum steps before reaching an end: momentum ran into the end
const BOUNCE_STEPS = 6;         // when momentum runs into an end: pull for this many events, then bounce back
const RETURN_MS = 350;          // how long bouncing back takes

/** Adds the bounce to the editor; returns a disposer. */
export function rubberBand(editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable {
  // The container, not the editor's own node: that one is made only when a model is shown, and made again for another.
  const node = editor.getContainerDomNode();
  let pulled = 0;           // how far it is pulled (before the resistance): positive down from the top, negative up from the bottom
  let offset = 0;           // how far the text is moved (after the resistance)
  let momentumPull = false; // momentum ran into an end and pulls (the finger is lifted)
  let pullEvents = 0;       // events since the pull started
  let releasing = false;    // bouncing back (momentum still running into the end is ignored)
  let lastTime = 0;
  let lastDelta = 0;
  let momentumSteps = 0;    // momentum steps in a row
  let idleTimer = 0;
  let returnFrame = 0;

  const lineHeight = () => editor.getOption(monaco.editor.EditorOption.lineHeight);
  const range = () => lineHeight() * MAX_LINES;

  /** Moves the text (positive down, negative up) and shortens the slider from the pulled end. */
  const setOffset = (value: number) => {
    offset = value;
    if (value === 0) {
      for (const name of ['--rubber-band-offset', '--rubber-band-scale', '--rubber-band-origin']) node.style.removeProperty(name);
      return;
    }
    const height = editor.getLayoutInfo().height;
    node.style.setProperty('--rubber-band-offset', `${value}px`);
    node.style.setProperty('--rubber-band-scale', String(Math.max(0.1, (height - Math.abs(value)) / height)));
    node.style.setProperty('--rubber-band-origin', value > 0 ? 'top' : 'bottom');
  };

  // The harder it is pulled the less it moves, nearing MAX_LINES lines.
  const resist = (value: number) => Math.sign(value) * range() * (1 - Math.exp(-Math.abs(value) * STIFFNESS / range()));
  // The inverse of resist (how far it is pulled, from how far the text is moved).
  const unresist = (value: number) => {
    const ratio = Math.min(Math.abs(value) / range(), 0.999);
    return -Math.sign(value) * range() / STIFFNESS * Math.log(1 - ratio);
  };

  const release = () => {
    clearTimeout(idleTimer);
    releasing = true;
    pulled = 0;
    // Back to the place (ease-out).
    const from = offset;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / RETURN_MS);
      setOffset(t < 1 ? from * Math.pow(1 - t, 3) : 0);
      if (t < 1) returnFrame = requestAnimationFrame(step);
    };
    cancelAnimationFrame(returnFrame);
    returnFrame = requestAnimationFrame(step);
  };

  const pull = (value: number) => {
    pulled = value;
    pullEvents++;
    setOffset(resist(value));
    clearTimeout(idleTimer);
    const released = momentumPull ? pullEvents >= BOUNCE_STEPS : momentumSteps >= MOMENTUM_STEPS;
    if (released) release();
    else idleTimer = window.setTimeout(release, IDLE_MS);
  };

  const stop = () => {
    clearTimeout(idleTimer);
    cancelAnimationFrame(returnFrame);
    pulled = 0;
    releasing = false;
    setOffset(0);
  };

  // A capturing listener on the container runs before Monaco's own (on the editor's node inside it), which then skips
  // the events taken here (it ignores events whose default is prevented). Not passive, so that it can take them.
  const onWheel = (event: WheelEvent) => {
    // Not pinching (ctrlKey) nor scrolling sideways.
    if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * lineHeight() : event.deltaY;
    const absDelta = Math.abs(delta);
    const gap = event.timeStamp - lastTime;
    const previous = lastDelta;
    // Count momentum steps also before reaching an end (an unchanged travel comes both from a steady pull and from
    // slow momentum, so it is not counted).
    if (gap >= MOMENTUM_GAP_MS || absDelta > previous || absDelta < previous * MOMENTUM_RATIO) momentumSteps = 0;
    else if (absDelta < previous) momentumSteps++;
    lastTime = event.timeStamp;
    lastDelta = absDelta;

    if (pulled !== 0) {
      // While pulled: moving back takes back the pull, and once all is taken back the editor scrolls as usual.
      event.preventDefault();
      const next = pulled - delta;
      if (Math.sign(next) !== Math.sign(pulled)) {
        clearTimeout(idleTimer);
        pulled = 0;
        setOffset(0);
        return;
      }
      pull(next);
      return;
    }

    // Judged with the offset kept, so that it can be pulled again from where it is bouncing back.
    const returning = offset;
    const scrollTop = editor.getScrollTop();
    const atTop = returning > 0 || (returning === 0 && scrollTop <= 0);
    const atBottom = returning < 0 || (returning === 0 && scrollTop >= editor.getScrollHeight() - editor.getLayoutInfo().height - 1);
    if (!((atTop && delta < 0) || (atBottom && delta > 0))) {
      // Scrolling within the ends (it left the end, so the next end is a new pull).
      releasing = false;
      if (returning !== 0) {
        cancelAnimationFrame(returnFrame);
        setOffset(0);
      }
      return;
    }

    event.preventDefault();
    if (releasing) {
      // Ignore momentum still running into the end while bouncing back; pull again when a new gesture starts.
      if (gap < NEW_GESTURE_MS && absDelta <= previous * 1.5) return;
      releasing = false;
    }
    cancelAnimationFrame(returnFrame);
    momentumPull = momentumSteps >= MOMENTUM_ENTRY_STEPS;
    pullEvents = 0;
    momentumSteps = 0;
    pull(unresist(returning) - delta);
  };

  node.addEventListener('wheel', onWheel, { capture: true, passive: false });
  // Scrolled by other means (a jump, typing, the scrollbar) or another plugin shown: drop the pull at once.
  const subscriptions = [
    editor.onDidScrollChange(e => { if (e.scrollTopChanged && offset !== 0) stop(); }),
    editor.onDidChangeModel(stop),
  ];
  return {
    dispose: () => {
      node.removeEventListener('wheel', onWheel, { capture: true });
      for (const s of subscriptions) s.dispose();
      stop();
    },
  };
}
