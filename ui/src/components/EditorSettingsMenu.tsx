// The ⚙ button right of the jump menu and its settings panel, as in the C/C++ Playground. The panel is built from the
// definitions in editorSettings.ts; each change applies at once and is kept for this viewer.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  DEFAULT_SETTINGS, SETTING_DEFINITIONS, SETTING_KEYS, updateEditorSettings, useEditorSettings,
  type EditorSettingKey, type EditorSettings,
} from '../editorSettings';

const svg = (children: ReactNode, size = 16) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

/** Line drawings in the spirit of the Material Symbols the Playground shows beside each setting. */
const ICONS: Record<string, ReactNode> = {
  contrast: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" /></>,
  title: <path d="M5 6h14M12 6v13" />,
  format_size: <path d="M3 7V5h11v2M8.5 5v14M13 12v-1.5h8V12M17 10.5V19" />,
  format_line_spacing: <path d="M6 4v16M3 7l3-3 3 3M3 17l3 3 3-3M12 6h9M12 12h9M12 18h9" />,
  keyboard_return: <path d="M20 5v6a3 3 0 0 1-3 3H5M9 10l-4 4 4 4" />,
  vertical_align_bottom: <path d="M12 4v11M8 11l4 4 4-4M5 20h14" />,
  format_indent_increase: <path d="M3 5h18M11 10h10M11 14h10M3 19h18M3 9.5l3.5 2.5L3 14.5" />,
  data_object: <path d="M8 4H7a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h1M16 4h1a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-1" />,
  content_paste: <><path d="M9 4H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2" /><rect x="9" y="2.5" width="6" height="3.5" rx="1" /></>,
  restart_alt: <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5M3.5 3.5v5h5" />,
};

const GEAR = (
  <>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </>
);

export function EditorSettingsMenu() {
  const settings = useEditorSettings();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // Close on a press outside the menu, or on Esc (focus returns to the button).
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const update = (key: EditorSettingKey, value: unknown) => updateEditorSettings({ [key]: value } as Partial<EditorSettings>);
  const reset = () => {
    if (confirm('エディターの設定をすべてデフォルトに戻しますか？')) updateEditorSettings({ ...DEFAULT_SETTINGS });
  };

  return (
    <div ref={root} className="editor-settings">
      <button ref={button} type="button" className="editor-settings-btn" title="エディターの設定" aria-label="エディターの設定"
        aria-expanded={open} aria-controls="editor-settings-panel" onClick={() => setOpen(o => !o)}>
        {svg(GEAR, 20)}
      </button>
      {open && (
        <div id="editor-settings-panel" className="settings-panel" role="group" aria-label="エディターの設定">
          {SETTING_KEYS.map(key => <SettingField key={key} id={key} value={settings[key]} onChange={value => update(key, value)} />)}
          <div className="settings-panel-footer">
            <button type="button" className="panel-menu-btn" onClick={reset}>{svg(ICONS.restart_alt, 18)}<span>デフォルト状態に戻す</span></button>
          </div>
        </div>
      )}
    </div>
  );
}

function SettingField({ id, value, onChange }: { id: EditorSettingKey; value: EditorSettings[EditorSettingKey]; onChange: (value: unknown) => void }) {
  const definition = SETTING_DEFINITIONS[id];
  const controlId = `editor-setting-${id}`;
  const icon = svg(ICONS[definition.icon]);
  if (definition.kind === 'checkbox') {
    return (
      <div className="settings-field">
        <label className="settings-check-label" htmlFor={controlId}>
          <input id={controlId} type="checkbox" checked={Boolean(value)} onChange={e => onChange(e.target.checked)} />
          {icon}<span>{definition.label}</span>
        </label>
      </div>
    );
  }
  return (
    <div className="settings-field">
      <label htmlFor={controlId}>{icon}<span>{definition.label}</span></label>
      {definition.kind === 'select' ? (
        <select id={controlId} value={String(value)} onChange={e => onChange(e.target.value)}>
          {definition.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      ) : (
        <NumberField id={controlId} value={Number(value)} definition={definition} onChange={onChange} />
      )}
    </div>
  );
}

/** While typing, only values in range apply; leaving the field (or Enter) clamps what is there and shows the result. */
function NumberField({ id, value, definition, onChange }: {
  id: string; value: number; definition: { min: number; max: number; step: number; decimals: number; unit: string };
  onChange: (value: unknown) => void;
}) {
  const shown = value.toFixed(definition.decimals);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const number = Number(text);
    if (text.trim() !== '' && Number.isFinite(number)) onChange(number);
    setText(shown);
  };
  return (
    <div className="number-with-unit">
      <input id={id} type="number" min={definition.min} max={definition.max} step={definition.step} value={text}
        onChange={e => {
          setText(e.target.value);
          const number = Number(e.target.value);
          if (e.target.value.trim() !== '' && number >= definition.min && number <= definition.max) onChange(number);
        }}
        onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }} />
      <span>{definition.unit}</span>
    </div>
  );
}
