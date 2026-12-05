// The settings dialog behind the explorer's "new plugin" icon: the role, the ID (which also names the file and its
// folder), and the plugin information that can be changed later in the "プラグイン情報" tab.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { kindLabels, type Origin, type PluginKind } from '../types';

export const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;

/** The origin a new plugin gets from its ID's first part (ai.* → AI, test.* → fixture, otherwise human). */
export const originOf = (id: string): Origin => (id.startsWith('ai.') ? 'ai' : id.startsWith('test.') ? 'fixture' : 'human');
const originLabels: Record<Origin, string> = { human: '人間', ai: 'AI', joint: '共同', fixture: 'テスト用' };

/** The C# class name the template uses for a plugin ID ("human.edge-fill" → EdgeFillDeduction). */
export const className = (id: string, kind: PluginKind) => {
  const last = id.split('.').pop() ?? 'My';
  const name = last.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('').replace(/[^A-Za-z0-9_]/g, '');
  const suffix = { board: 'Deduction', line: 'LineDeduction', completion: 'Completion', strategy: 'Strategy' }[kind];
  return (/^[A-Za-z_]/.test(name) ? name : 'P' + name) + suffix;
};

export interface NewPlugin {
  id: string; kind: PluginKind; title: string; author: string; methodCategory: string; description: string;
}

const kindHints: Record<PluginKind, string> = {
  board: '盤面全体を読む推論（BoardDeductionPlugin）。複数の行・列にまたがる推論を書けます。',
  line: '行・列を 1 本ずつ読む推論（LineDeductionPlugin）。その行・列のヒントとマスだけから、その行・列のマスを確定します。',
  completion: '盤面が完成・未完成・矛盾のどれかを判定します（CompletionPlugin）。',
  strategy: '次に試す推論を選びます（StrategyPlugin）。',
};

interface Props {
  /** The ID field starts with this (the selected plugin's folder, e.g. "human."). */
  prefix: string;
  existing: ReadonlySet<string>;
  onCreate: (plugin: NewPlugin) => Promise<void>;
  onClose: () => void;
}

/** Render only while the dialog is open: it opens as a modal when mounted and starts from a blank form. */
export function NewPluginDialog({ prefix, existing, onCreate, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const idInput = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState<NewPlugin>(() => ({ id: prefix, kind: 'board', title: '', author: '', methodCategory: '', description: '' }));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    // Caret after the folder prefix, ready for the plugin's own name.
    const input = idInput.current;
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    return () => { if (element.open) element.close(); };
  }, []);

  const id = value.id.trim();
  const error = !ID_PATTERN.test(id)
    ? '小文字・数字・ハイフンの名前を、ドットで 2 つ以上つないでください（例: human.edge-fill）。'
    : existing.has(id) ? `${id} は既にあります。` : null;
  const parts = id.split('.');
  const file = ID_PATTERN.test(id) ? `${parts.slice(0, -1).join('/')}/${parts.at(-1)}.cs` : null;
  const patch = (p: Partial<NewPlugin>) => setValue(v => ({ ...v, ...p }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (error || busy) return;
    setBusy(true);
    try {
      await onCreate({ ...value, id, title: value.title.trim() || (parts.at(-1) ?? id) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="modal new-plugin" aria-labelledby="new-plugin-title"
      onClose={() => { if (!dialog.current?.open) onClose(); }} onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <form method="dialog" onSubmit={submit} noValidate>
        <header>
          <h2 id="new-plugin-title">新しいプラグイン</h2>
          <button type="button" className="icon-button" aria-label="閉じる" onClick={onClose}>×</button>
        </header>
        <div className="modal-body">
          <fieldset className="role-choice">
            <legend>種類</legend>
            <select aria-label="新しいプラグインの種類" value={value.kind} onChange={e => patch({ kind: e.target.value as PluginKind })}>
              {Object.entries(kindLabels).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
            </select>
            <small className="kind-hint">{kindHints[value.kind]}</small>
          </fieldset>
          <label className="field">
            <span>ID</span>
            <input ref={idInput} value={value.id} onChange={e => patch({ id: e.target.value })} onBlur={() => setTouched(true)}
              aria-label="新しいプラグインの ID" aria-invalid={touched && error ? true : undefined} aria-describedby="new-plugin-id-help"
              placeholder="human.edge-fill" spellCheck={false} autoComplete="off" />
            <small id="new-plugin-id-help" className={touched && error ? 'error' : undefined}>
              {touched && error ? error : file
                ? <>ファイル <code>{file}</code> · クラス <code>{className(id, value.kind)}</code> · 由来 {originLabels[originOf(id)]}</>
                : 'ドットの前がフォルダーになります（human. は人間、ai. は AI、test. はテスト用）。'}
            </small>
          </label>
          <div className="form-grid">
            <label className="field"><span>名前</span>
              <input value={value.title} onChange={e => patch({ title: e.target.value })} placeholder={ID_PATTERN.test(id) ? parts.at(-1) : '省略すると ID の最後の部分'} />
            </label>
            <label className="field"><span>作者</span>
              <input value={value.author} onChange={e => patch({ author: e.target.value })} />
            </label>
            <label className="field"><span>手法の分類</span>
              <input value={value.methodCategory} onChange={e => patch({ methodCategory: e.target.value })} placeholder="例: 端からの確定" />
            </label>
          </div>
          <label className="field"><span>説明（何をするルールか）</span>
            <textarea rows={2} value={value.description} onChange={e => patch({ description: e.target.value })} />
          </label>
          <p className="muted">名前・説明などは、あとから「プラグイン情報」タブで変えられます。種類と ID は作成後は変えられません。</p>
        </div>
        <footer>
          <button type="button" onClick={onClose}>キャンセル</button>
          <button type="submit" className="primary" disabled={busy || (touched && error !== null)}>作成</button>
        </footer>
      </form>
    </dialog>
  );
}
