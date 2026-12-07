// The ⚙ button right of the jump menu and its settings panel, as in the C/C++ Playground. The panel is built from the
// definitions in editorSettings.ts; each change applies at once and is kept for this viewer.
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import {
  DEFAULT_SETTINGS, SETTING_DEFINITIONS, SETTING_KEYS, updateEditorSettings, useEditorSettings,
  type EditorSettingKey, type EditorSettings,
} from '../editorSettings';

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
        <Icon name="settings" size={20} />
      </button>
      {open && (
        <div id="editor-settings-panel" className="settings-panel" role="group" aria-label="エディターの設定">
          {SETTING_KEYS.map(key => <SettingField key={key} id={key} value={settings[key]} onChange={value => update(key, value)} />)}
          <div className="settings-panel-footer">
            <button type="button" className="panel-menu-btn" onClick={reset}><Icon name="restart_alt" /><span>デフォルト状態に戻す</span></button>
          </div>
        </div>
      )}
    </div>
  );
}

function SettingField({ id, value, onChange }: { id: EditorSettingKey; value: EditorSettings[EditorSettingKey]; onChange: (value: unknown) => void }) {
  const definition = SETTING_DEFINITIONS[id];
  const controlId = `editor-setting-${id}`;
  const icon = <Icon name={definition.icon} />;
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
