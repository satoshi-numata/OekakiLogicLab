// Monaco setup. Language services come from Roslyn in the compiler Worker; Monaco only displays them.
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/esm/vs/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/esm/vs/editor/contrib/format/browser/formatActions.js';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController.js';
import 'monaco-editor/esm/vs/editor/contrib/comment/browser/comment.js';
import 'monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution.js';
import type { CompilerClient, Marker } from './dotnet';
import { markdownOf, resolve } from './reference/apiReference';

export { monaco };

let registered = false;

export function setupMonaco(getCompiler: () => CompilerClient | null) {
  if (registered) return;
  registered = true;
  // Monaco cancels its pending work with a "Canceled" error when an editor is disposed while that work waits, as when
  // the studio is left right after typing. Monaco ignores the error itself, but the promise it rejected can still reach
  // the page as an unhandled rejection: ignore that one here too.
  window.addEventListener('unhandledrejection', event => {
    const reason: unknown = event.reason;
    if (reason instanceof Error && reason.name === 'Canceled' && reason.message === 'Canceled') event.preventDefault();
  });
  (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
    getWorker: () => new Worker('./assets/editor-worker.js', { type: 'module' }),
  };
  monaco.languages.registerCompletionItemProvider('csharp', {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position, _context, token) {
      const compiler = getCompiler();
      if (!compiler) return undefined;
      const version = model.getVersionId();
      const response = await compiler.complete(model.getValue(), model.getOffsetAt(position));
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
      const entry = resolve(await compiler.symbolAt(model.getValue(), model.getOffsetAt(position)));
      if (!entry || version !== model.getVersionId() || token.isCancellationRequested) return undefined;
      return {
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
        contents: [{ value: markdownOf(entry) }],
      };
    },
  });
  monaco.languages.registerDocumentFormattingEditProvider('csharp', {
    async provideDocumentFormattingEdits(model) {
      const compiler = getCompiler();
      if (!compiler) return [];
      const version = model.getVersionId();
      const text = await compiler.format(model.getValue());
      return model.getVersionId() === version ? [{ range: model.getFullModelRange(), text }] : [];
    },
  });
}

export function setMarkers(model: monaco.editor.ITextModel, markers: Marker[]) {
  monaco.editor.setModelMarkers(model, 'roslyn', markers.map(m => ({
    startLineNumber: m.line, startColumn: m.column, endLineNumber: m.endLine, endColumn: m.endColumn,
    message: `${m.id} ${m.message}`, severity: m.severity === 'Error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
  })));
}

export const editorOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
  language: 'csharp', automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false,
  fontSize: 14, lineHeight: 23, tabSize: 4, fontFamily: 'Menlo, Consolas, monospace', padding: { top: 12 },
  overviewRulerBorder: false, lineNumbersMinChars: 3, wordBasedSuggestions: 'off', fixedOverflowWidgets: true,
};
