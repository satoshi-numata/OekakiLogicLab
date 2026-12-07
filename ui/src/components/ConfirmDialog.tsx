// A modal question with Cancel and one action (e.g. deleting a plugin). Render it only while it is open: it opens as a
// modal when mounted. Cancel has the focus first, so Enter or Esc right away never confirms a destructive action.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

interface Props {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, children, confirmLabel, danger, onConfirm, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    cancel.current?.focus();
    return () => { if (element.open) element.close(); };
  }, []);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="modal confirm" aria-labelledby="confirm-title" aria-describedby="confirm-body"
      onClose={() => { if (!dialog.current?.open) onCancel(); }} onClick={e => { if (e.target === dialog.current && !busy) onCancel(); }}>
      <header>
        <h2 id="confirm-title">{title}</h2>
      </header>
      <div className="modal-body" id="confirm-body">{children}</div>
      <footer>
        <button ref={cancel} type="button" onClick={onCancel} disabled={busy}><Icon name="close" />キャンセル</button>
        <button type="button" className={danger ? 'danger-solid' : 'primary'} onClick={confirm} disabled={busy}><Icon name={danger ? 'delete' : 'check'} />{confirmLabel}</button>
      </footer>
    </dialog>
  );
}
