// The dialog behind the explorer's "new plugin" icon: the parent class, the class name (which is also the file name,
// as in C#) and the folder. What the plugin does is written in the plugin itself (Describe()). "No parent class" makes
// a general class instead: helper functions and the like, compiled with every plugin.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from './Icon';
import { classNameError, fileName, joinPath } from '../files';
import { typeNames } from '../reference/apiReference';
import type { FileKind } from '../types';

/** The parent class of each kind, as the options show it. */
export const parentClasses: Record<FileKind, { name: string; label: string }> = {
  board: { name: 'BoardDeductionPlugin', label: 'ボード単位の推論' },
  line: { name: 'LineDeductionPlugin', label: 'ライン単位の推論' },
  completion: { name: 'CompletionPlugin', label: '完成判定' },
  strategy: { name: 'StrategyPlugin', label: '選択戦略' },
  class: { name: 'なし', label: '一般クラス' },
};

const hints: Record<FileKind, string> = {
  board: '盤面全体を読む推論。複数の行・列にまたがる推論を書けます。',
  line: '行・列を 1 本ずつ読む推論。その行・列のヒントとマスだけから、その行・列のマスを確定します。',
  completion: '盤面が完成・未完成・矛盾のどれかを判定します。',
  strategy: '次に試す推論を選びます。',
  class: 'ヘルパー関数などをまとめるクラス。どのプラグインからも使え、プラグインをビルドするときに一緒にコンパイルされます。',
};

export interface NewPlugin { id: string; kind: FileKind; folder: string }

interface Props {
  /** The folder chosen in the explorer; the new file goes there unless changed. */
  folder: string;
  folders: string[];
  existing: ReadonlySet<string>;
  onCreate: (plugin: NewPlugin) => Promise<void>;
  onClose: () => void;
}

/** Render only while the dialog is open: it opens as a modal when mounted and starts from a blank form. */
export function NewPluginDialog({ folder: initialFolder, folders, existing, onCreate, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<FileKind>('board');
  const [name, setName] = useState('');
  const [folder, setFolder] = useState(initialFolder);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    nameInput.current?.focus();
    return () => { if (element.open) element.close(); };
  }, []);

  const id = name.trim();
  const error = classNameError(id, existing, typeNames);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (error || busy) return;
    setBusy(true);
    try {
      await onCreate({ id, kind, folder });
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
          <button type="button" className="icon-button" aria-label="閉じる" onClick={onClose}><Icon name="close" /></button>
        </header>
        <div className="modal-body">
          <label className="field">
            <span>親クラス</span>
            <select aria-label="新しいプラグインの親クラス" value={kind} onChange={e => setKind(e.target.value as FileKind)}>
              {(Object.keys(parentClasses) as FileKind[]).map(k => <option key={k} value={k}>{parentClasses[k].name}（{parentClasses[k].label}）</option>)}
            </select>
            <small className="kind-hint">{hints[kind]}</small>
          </label>
          <label className="field">
            <span>クラス名</span>
            <input ref={nameInput} value={name} onChange={e => setName(e.target.value)} onBlur={() => setTouched(true)}
              aria-label="新しいプラグインのクラス名" aria-invalid={touched && error ? true : undefined} aria-describedby="new-plugin-name-help"
              spellCheck={false} autoComplete="off" />
            <small id="new-plugin-name-help" className={touched && error ? 'error' : undefined}>
              {touched && error ? error : !error
                ? <>ファイル <code>{joinPath(folder, fileName(id))}</code></>
                : 'C# の規則どおり、クラス名がファイル名になります（EdgeFill → EdgeFill.cs）。'}
            </small>
          </label>
          <label className="field">
            <span>フォルダー</span>
            <select aria-label="新しいプラグインのフォルダー" value={folder} onChange={e => setFolder(e.target.value)}>
              <option value="">（最上位）</option>
              {folders.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        </div>
        <footer>
          <button type="button" onClick={onClose}><Icon name="close" />キャンセル</button>
          <button type="submit" className="primary" disabled={busy || (touched && error !== null)}><Icon name="add" />作成</button>
        </footer>
      </form>
    </dialog>
  );
}
