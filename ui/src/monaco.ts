// Monaco setup. Language services come from Roslyn in the compiler Worker; Monaco only displays them.
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/esm/vs/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/esm/vs/editor/contrib/format/browser/formatActions.js';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController.js';
import 'monaco-editor/esm/vs/editor/contrib/comment/browser/comment.js';
import 'monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution.js';
import { conf as csharpConfiguration } from 'monaco-editor/esm/vs/basic-languages/csharp/csharp.js';
import type { CompilerClient, Marker, TextChange } from './dotnet';
import type { ClassSource } from './types';
import { markdownOf, resolve } from './reference/apiReference';
import { editorSettings, FONT_STACKS, formatStyle, OVERSCROLL_RATIOS, resolveTheme, type EditorSettings } from './editorSettings';

export { monaco };

let registered = false;
/** The compiler when it is ready (null while it starts or restarts). */
let currentCompiler: () => CompilerClient | null = () => null;
/** The general classes compiled with the file a model holds (set by the studio), so completion and hover know them. */
let classesOf: (model: monaco.editor.ITextModel) => ClassSource[] = () => [];
export function setClassesProvider(provider: (model: monaco.editor.ITextModel) => ClassSource[]) {
  classesOf = provider;
}

export function setupMonaco(getCompiler: () => CompilerClient | null) {
  if (registered) return;
  registered = true;
  currentCompiler = getCompiler;
  // Monaco cancels its pending work with a "Canceled" error when an editor is disposed while that work waits, as when
  // the studio is left right after typing. Monaco ignores the error itself, but the promise it rejected can still reach
  // the page as an unhandled rejection: ignore that one here too.
  window.addEventListener('unhandledrejection', event => {
    const reason: unknown = event.reason;
    if (reason instanceof Error && reason.name === 'Canceled' && reason.message === 'Canceled') event.preventDefault();
  });
  (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
    getWorker: () => new Worker(__EDITOR_WORKER_URL__, { type: 'module' }),
  };
  monaco.languages.registerCompletionItemProvider('csharp', {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position, _context, token) {
      const compiler = getCompiler();
      if (!compiler) return undefined;
      const version = model.getVersionId();
      const response = await compiler.complete(model.getValue(), model.getOffsetAt(position), classesOf(model));
      if (version !== model.getVersionId() || token.isCancellationRequested) return undefined;
      const range = monaco.Range.fromPositions(model.getPositionAt(response.start), model.getPositionAt(response.end));
      const kinds = monaco.languages.CompletionItemKind as unknown as Record<string, monaco.languages.CompletionItemKind>;
      return {
        suggestions: response.items.map(item => {
          // API members carry the Japanese reference text; everything else shows Roslyn's signature only.
          const entry = resolve(item.api);
          return {
            label: item.label, insertText: item.insertText, range, kind: kinds[item.kind] ?? kinds.Text, detail: item.detail,
            documentation: entry ? { value: markdownOf(entry) } : undefined,
          };
        }),
      };
    },
  });
  // Hovering a public API name (or a variable of an API type) shows its reference entry. Roslyn names the symbol.
  monaco.languages.registerHoverProvider('csharp', {
    async provideHover(model, position, token) {
      const compiler = getCompiler();
      const word = model.getWordAtPosition(position);
      if (!compiler || !word) return undefined;
      const version = model.getVersionId();
      const entry = resolve(await compiler.symbolAt(model.getValue(), model.getOffsetAt(position), classesOf(model)));
      if (!entry || version !== model.getVersionId() || token.isCancellationRequested) return undefined;
      return {
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
        contents: [{ value: markdownOf(entry) }],
      };
    },
  });
  // Formatting follows the settings 整形での括弧の位置 and switch 文の case の位置.
  monaco.languages.registerDocumentFormattingEditProvider('csharp', {
    async provideDocumentFormattingEdits(model) {
      const compiler = getCompiler();
      if (!compiler) return [];
      const version = model.getVersionId();
      const text = await compiler.format(model.getValue(), formatStyle());
      return model.getVersionId() === version ? [{ range: model.getFullModelRange(), text }] : [];
    },
  });
  monaco.languages.registerDocumentRangeFormattingEditProvider('csharp', {
    async provideDocumentRangeFormattingEdits(model, range) {
      const compiler = getCompiler();
      return compiler ? formatRangeEdits(compiler, model, range) : [];
    },
  });
  // Typing the ':' of a case or default label puts the label where the setting switch 文の case の位置 says (the
  // formatter places it). Lines after the label are indented one level (onEnterRules below).
  monaco.languages.registerOnTypeFormattingEditProvider('csharp', {
    autoFormatTriggerCharacters: [':'],
    async provideOnTypeFormattingEdits(model, position) {
      const compiler = getCompiler();
      if (!compiler || !CASE_LABEL.test(model.getLineContent(position.lineNumber))) return [];
      const line = new monaco.Range(position.lineNumber, 1, position.lineNumber, model.getLineMaxColumn(position.lineNumber));
      return formatRangeEdits(compiler, model, line);
    },
  });
  monaco.languages.setLanguageConfiguration('csharp', {
    ...csharpConfiguration,
    onEnterRules: [{ beforeText: CASE_LABEL, action: { indentAction: monaco.languages.IndentAction.Indent } }],
  });
  for (const [name, base, slider, hover] of [
    ['oekaki-light', 'vs', '#d0d7de', '#afb8c1'], ['oekaki-dark', 'vs-dark', '#30363d', '#484f58'],
  ] as const) {
    // Scrollbars as in the C/C++ Playground: a plain rounded slider (CSS: app.css), darker while hovered or dragged.
    monaco.editor.defineTheme(name, {
      base, inherit: true, rules: [],
      colors: { 'scrollbarSlider.background': slider, 'scrollbarSlider.hoverBackground': hover, 'scrollbarSlider.activeBackground': hover, 'scrollbar.shadow': '#00000000' },
    });
  }
}

/** A line that is a case or default label (ending at its ':'). */
const CASE_LABEL = /^\s*(case\b.*|default\s*):\s*$/;

/** The formatter's changes for the whole lines of `range`, as Monaco edits; none if the text changed meanwhile. */
async function formatRangeEdits(compiler: CompilerClient, model: monaco.editor.ITextModel, range: monaco.IRange) {
  const version = model.getVersionId();
  const start = model.getOffsetAt({ lineNumber: range.startLineNumber, column: 1 });
  const end = model.getOffsetAt({ lineNumber: range.endLineNumber, column: model.getLineMaxColumn(range.endLineNumber) });
  let changes: TextChange[];
  try {
    changes = await compiler.formatRange(model.getValue(), start, end, formatStyle());
  } catch {
    return [];  // The compiler Worker may be restarting: leave the text as it is.
  }
  if (model.isDisposed() || model.getVersionId() !== version) return [];
  return changes.map(change => ({
    range: monaco.Range.fromPositions(model.getPositionAt(change.start), model.getPositionAt(change.end)), text: change.text,
  }));
}

/** Formats code pasted (or dropped) across lines, when the setting 貼り付けたコードを整形する is on. */
export function formatOnPaste(editor: monaco.editor.IStandaloneCodeEditor) {
  return editor.onDidPaste(async ({ range }) => {
    const model = editor.getModel();
    const compiler = currentCompiler();
    if (!model || !compiler || !editorSettings().formatOnPaste || range.startLineNumber === range.endLineNumber) return;
    if (editor.getSelections()?.length !== 1) return;
    const edits = await formatRangeEdits(compiler, model, range);
    if (edits.length && editor.getModel() === model) {
      editor.executeEdits('format-on-paste', edits);
      editor.pushUndoStop();
    }
  });
}

export function setMarkers(model: monaco.editor.ITextModel, markers: Marker[]) {
  monaco.editor.setModelMarkers(model, 'roslyn', markers.map(m => ({
    startLineNumber: m.line, startColumn: m.column, endLineNumber: m.endLine, endColumn: m.endColumn,
    message: `${m.id} ${m.message}`, severity: m.severity === 'Error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
  })));
}

// Scrollbars as in the C/C++ Playground: 8px wide, shown while the text does not fit and hidden while it does. The
// overview ruler under the vertical scrollbar marks only problems (no caret line), so it is blank while there are none.
export const editorOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
  language: 'csharp', automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false,
  tabSize: 4, overviewRulerBorder: false, hideCursorInOverviewRuler: true,
  scrollbar: { vertical: 'visible', horizontal: 'visible', verticalScrollbarSize: 8, horizontalScrollbarSize: 8, useShadows: false },
  lineNumbersMinChars: 3, wordBasedSuggestions: 'off', fixedOverflowWidgets: true, formatOnType: true,
  // No sticky scroll: the lines that open the enclosing blocks are not kept at the top while scrolling.
  stickyScroll: { enabled: false },
};

/**
 * Applies the settings to the editor; returns a disposer. Formatting (括弧の位置・case の位置・貼り付け) reads the settings
 * when it runs. The bottom room (末尾の余白) follows the editor's height, and the ↵ marks follow the text.
 */
export function applyEditorSettings(editor: monaco.editor.IStandaloneCodeEditor, settings: EditorSettings): monaco.IDisposable {
  monaco.editor.setTheme(resolveTheme(settings.theme) === 'dark' ? 'oekaki-dark' : 'oekaki-light');
  const fontSize = Math.round(settings.fontSizePt * 4 / 3 * 10) / 10;
  const autoClose = settings.autoCloseBrackets ? 'languageDefined' : 'never';
  editor.updateOptions({
    fontFamily: FONT_STACKS[settings.fontFamily], fontSize, lineHeight: Math.round(fontSize * settings.lineHeight),
    autoClosingBrackets: autoClose, autoClosingQuotes: autoClose,
  });
  const padBottom = () => {
    const bottom = Math.round(editor.getLayoutInfo().height * OVERSCROLL_RATIOS[settings.overscroll]);
    if (editor.getOption(monaco.editor.EditorOption.padding).bottom !== bottom) editor.updateOptions({ padding: { top: 12, bottom } });
  };
  padBottom();
  const disposables = [editor.onDidLayoutChange(padBottom)];
  if (settings.newlineMarks === 'editor') disposables.push(showNewlineMarks(editor));
  return { dispose: () => { for (const d of disposables) d.dispose(); } };
}

/** ↵ after each line that ends with a line break (decorations only: the text is unchanged and the caret skips them). */
function showNewlineMarks(editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable {
  const marks = editor.createDecorationsCollection();
  const update = () => {
    const model = editor.getModel();
    if (!model) return marks.clear();
    const lines = model.getLineCount();
    const decorations: monaco.editor.IModelDeltaDecoration[] = [];
    for (let line = 1; line < lines; line++) {
      const column = model.getLineMaxColumn(line);
      decorations.push({
        range: new monaco.Range(line, column, line, column),
        options: { showIfCollapsed: true, after: { content: '↵', inlineClassName: 'newline-mark', cursorStops: monaco.editor.InjectedTextCursorStops.Left } },
      });
    }
    marks.set(decorations);
  };
  update();
  const subscriptions = [editor.onDidChangeModel(update), editor.onDidChangeModelContent(update)];
  return { dispose: () => { for (const s of subscriptions) s.dispose(); marks.clear(); } };
}
