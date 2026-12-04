import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/esm/vs/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/esm/vs/editor/contrib/format/browser/formatActions.js';
import 'monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution.js';
import sample from './Plugin.cs';
import { CompilerHost } from './host.js';

self.MonacoEnvironment = { getWorker: () => new Worker('./assets/editor-worker.js', { type: 'module' }) };
const byId = id => document.getElementById(id);
const run = byId('run'), stop = byId('stop'), format = byId('format'), complete = byId('complete');
const editor = monaco.editor.create(byId('editor'), {
  value: sample, language: 'csharp', ariaLabel: 'C# プラグインエディタ',
  automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false,
  fontSize: 14, lineHeight: 23, tabSize: 4, fontFamily: 'Menlo, Consolas, monospace',
  padding: { top: 14 }, overviewRulerBorder: false, lineNumbersMinChars: 3,
  wordBasedSuggestions: 'off', fixedOverflowWidgets: true,
});
const model = editor.getModel();
let running = false;
let diagnoseTimer;
const host = new CompilerHost((state, message) => {
  const ready = state === 'ready';
  byId('status').textContent = { ready: 'ブラウザ内で実行可能', loading: '実行環境を準備中…', error: '起動失敗' }[state];
  run.disabled = format.disabled = complete.disabled = !ready || running;
  if (ready) scheduleDiagnostics();
  if (state === 'error') byId('diagnostics').textContent = message;
});

function showDiagnostics(items) {
  monaco.editor.setModelMarkers(model, 'roslyn', items.map(item => ({
    startLineNumber: item.line, startColumn: item.column, endLineNumber: item.endLine, endColumn: item.endColumn,
    message: item.id + ' ' + item.message, severity: monaco.MarkerSeverity[item.severity],
  })));
  const panel = byId('diagnostics');
  panel.replaceChildren();
  if (!items.length) panel.textContent = 'エラー・警告なし';
  for (const item of items) {
    const button = document.createElement('button');
    button.className = 'diagnostic';
    button.textContent = item.line + ' 行 ' + item.column + ' 列 · ' + item.id + ' ' + item.message;
    button.onclick = () => {
      editor.setPosition({ lineNumber: item.line, column: item.column });
      editor.revealLineInCenter(item.line);
      editor.focus();
    };
    panel.append(button);
  }
}
function scheduleDiagnostics() {
  clearTimeout(diagnoseTimer);
  byId('diagnostics').textContent = '解析中…';
  const version = model.getVersionId();
  diagnoseTimer = setTimeout(async () => {
    if (!host.ready || running) return;
    try {
      const items = await host.request('Diagnose', model.getValue());
      if (version === model.getVersionId()) showDiagnostics(items);
    } catch (e) {
      if (host.ready && version === model.getVersionId()) byId('diagnostics').textContent = e.message;
    }
  }, 220);
}
model.onDidChangeContent(scheduleDiagnostics);

monaco.languages.registerCompletionItemProvider('csharp', {
  triggerCharacters: ['.'],
  async provideCompletionItems(doc, position, context, token) {
    if (!host.ready || running) return;
    const version = doc.getVersionId();
    const response = await host.request('Complete', doc.getValue(), doc.getOffsetAt(position));
    if (version !== doc.getVersionId() || token.isCancellationRequested) return;
    const range = monaco.Range.fromPositions(doc.getPositionAt(response.start), doc.getPositionAt(response.end));
    const kinds = monaco.languages.CompletionItemKind;
    return { suggestions: response.items.map(item => ({
      label: item.label, insertText: item.insertText, range, kind: kinds[item.kind] ?? kinds.Text,
    })) };
  }
});
monaco.languages.registerDocumentFormattingEditProvider('csharp', {
  async provideDocumentFormattingEdits(doc) {
    if (!host.ready || running) return [];
    const version = doc.getVersionId();
    const text = await host.request('Format', doc.getValue());
    return doc.getVersionId() === version ? [{ range: doc.getFullModelRange(), text }] : [];
  }
});
complete.onclick = () => { editor.focus(); editor.trigger('button', 'editor.action.triggerSuggest'); };
format.onclick = () => { editor.focus(); editor.getAction('editor.action.formatDocument').run(); };

const timeoutMessage = '時間制限に達したため、実行を停止しました。';
const stopMessage = '操作により実行を停止しました。';
stop.onclick = () => host.restart(stopMessage);
run.onclick = async () => {
  const version = model.getVersionId();
  const source = model.getValue();
  running = true;
  run.disabled = format.disabled = complete.disabled = true;
  stop.disabled = false;
  const meta = byId('run-meta'), result = byId('result');
  meta.textContent = '編集版 ' + version + ' · 実行中';
  result.textContent = 'コンパイル中…';
  const started = performance.now();
  const watchdog = setTimeout(() => host.restart(timeoutMessage), 10000);
  try {
    const response = await host.request('Run', source);
    const ms = Math.round(performance.now() - started);
    let status;
    if (response.status === 'ok') {
      status = '実行完了 ' + response.runStatus;
      result.textContent = response.output;
    } else if (response.status === 'compile') {
      status = 'コンパイルエラー';
      result.textContent = response.markers.map(m => m.id + ' ' + m.message).join('\n');
      if (model.getVersionId() === version) showDiagnostics(response.markers);
    } else {
      status = '実行エラー';
      result.textContent = response.message;
    }
    meta.textContent = '編集版 ' + version + ' · ' + status + ' · ' + ms + ' ms';
  } catch (e) {
    meta.textContent = '編集版 ' + version + ' · 中断';
    result.textContent = e.message;
  } finally {
    clearTimeout(watchdog);
    running = false;
    stop.disabled = true;
    run.disabled = format.disabled = complete.disabled = !host.ready;
    if (host.ready) scheduleDiagnostics();
  }
};
