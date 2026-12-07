// The dialog behind the explorer's "new folder" icon: a name, made inside the folder chosen in the explorer.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from './Icon';
import { folderNameError, joinPath } from '../files';

interface Props {
  parent: string;
  folders: string[];
  onCreate: (path: string) => Promise<void>;
  onClose: () => void;
}

/** Render only while the dialog is open: it opens as a modal when mounted. */
export function NewFolderDialog({ parent: initialParent, folders, onCreate, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [parent, setParent] = useState(initialParent);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    input.current?.focus();
    return () => { if (element.open) element.close(); };
  }, []);

  const error = folderNameError(name, parent, folders);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!error) await onCreate(joinPath(parent, name));
  };

  return (
    <dialog ref={dialog} className="modal new-folder" aria-labelledby="new-folder-title"
      onClose={() => { if (!dialog.current?.open) onClose(); }} onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <form method="dialog" onSubmit={submit} noValidate>
        <header>
          <h2 id="new-folder-title">新しいフォルダー</h2>
          <button type="button" className="icon-button" aria-label="閉じる" onClick={onClose}><Icon name="close" /></button>
        </header>
        <div className="modal-body">
          <label className="field">
            <span>フォルダー名</span>
            <input ref={input} value={name} onChange={e => setName(e.target.value)} onBlur={() => setTouched(true)}
              aria-label="新しいフォルダーの名前" aria-invalid={touched && error ? true : undefined} aria-describedby="new-folder-help"
              spellCheck={false} autoComplete="off" />
            <small id="new-folder-help" className={touched && error ? 'error' : undefined}>
              {touched && error ? error : !error ? <>作成先 <code>{joinPath(parent, name)}/</code></> : 'プラグインの整理に使う名前です。'}
            </small>
          </label>
          <label className="field">
            <span>作る場所</span>
            <select aria-label="新しいフォルダーの親" value={parent} onChange={e => setParent(e.target.value)}>
              <option value="">（最上位）</option>
              {folders.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        </div>
        <footer>
          <button type="button" onClick={onClose}><Icon name="close" />キャンセル</button>
          <button type="submit" className="primary" disabled={touched && error !== null}><Icon name="add" />作成</button>
        </footer>
      </form>
    </dialog>
  );
}
