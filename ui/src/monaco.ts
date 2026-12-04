// Monaco setup. Language services come from Roslyn in the compiler Worker; Monaco only displays them.
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/esm/vs/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/esm/vs/editor/contrib/format/browser/formatActions.js';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController.js';
import 'monaco-editor/esm/vs/editor/contrib/comment/browser/comment.js';
import 'monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution.js';
import type { CompilerClient, Marker } from './dotnet';

export { monaco };

let registered = false;

export function setupMonaco(getCompiler: () => CompilerClient | null) {
  if (registered) return;
  registered = true;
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
        suggestions: response.items.map(item => ({
          label: item.label, insertText: item.insertText, range, kind: kinds[item.kind] ?? kinds.Text,
        })),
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
