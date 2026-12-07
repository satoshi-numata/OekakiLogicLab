// The plugin editor's settings (the ⚙ button right of the jump menu), as in the C/C++ Playground: kept per viewer in
// localStorage. Each setting is defined once here (default, accepted values, the settings panel's control); the panel
// (components/EditorSettingsMenu.tsx) and the editor (monaco.ts applyEditorSettings) read these definitions.
import { useSyncExternalStore } from 'react';
import type { FormatStyle } from './dotnet';
import type { IconName } from './components/Icon';

const STORAGE_KEY = 'oekaki-logic-lab.editor-settings';

const isWindows = /Win/.test(navigator.platform);

/** Monospace fonts that come with the OS (Mac: Menlo / Courier New, Windows: Consolas / Cascadia Mono / Courier New). */
export type EditorFontFamily = 'Menlo' | 'Consolas' | 'Cascadia Mono' | 'Courier New';
// The Windows monospace fonts have no Japanese, so Japanese falls back to BIZ UDGothic or MS Gothic (a Mac uses Hiragino).
const WINDOWS_JAPANESE_FONTS = '"BIZ UDGothic", "MS Gothic"';
export const FONT_STACKS: Record<EditorFontFamily, string> = {
  Menlo: '"Menlo", "Courier New", monospace',
  Consolas: `"Consolas", ${WINDOWS_JAPANESE_FONTS}, monospace`,
  // Windows 10 may lack Cascadia Mono: Consolas stands in.
  'Cascadia Mono': `"Cascadia Mono", "Consolas", ${WINDOWS_JAPANESE_FONTS}, monospace`,
  'Courier New': isWindows ? `"Courier New", ${WINDOWS_JAPANESE_FONTS}, monospace` : '"Courier New", monospace',
};
/** The fonts this OS offers (the first is the default). */
export const FONT_FAMILIES: readonly EditorFontFamily[] = isWindows ? ['Consolas', 'Cascadia Mono', 'Courier New'] : ['Menlo', 'Courier New'];

/** What the panel shows for a setting: its name and an icon (named as in Material Symbols, drawn by the panel). */
type Shown = { label: string; icon: IconName };
type Choice<T extends string> = Shown & { kind: 'select'; default: T; options: readonly { value: T; label: string }[] };
type Toggle = Shown & { kind: 'checkbox'; default: boolean };
/** A number from min to max; while typing only values in range apply, and leaving the field clamps it. */
type NumberSetting = Shown & { kind: 'number'; default: number; min: number; max: number; step: number; decimals: number; unit: string };

const choice = <const T extends string>(label: string, icon: IconName, defaultValue: T, options: readonly { value: T; label: string }[]): Choice<T> =>
  ({ label, icon, kind: 'select', default: defaultValue, options });
const toggle = (label: string, icon: IconName, defaultValue: boolean): Toggle => ({ label, icon, kind: 'checkbox', default: defaultValue });
const numeric = (label: string, icon: IconName, defaultValue: number, range: Omit<NumberSetting, keyof Shown | 'kind' | 'default'>): NumberSetting =>
  ({ label, icon, kind: 'number', default: defaultValue, ...range });

/** The settings in the panel's order. `label` and `icon` are what the panel shows. */
export const SETTING_DEFINITIONS = {
  theme: choice('テーマ', 'contrast', 'light', [{ value: 'system', label: 'システム' }, { value: 'light', label: 'ライト' }, { value: 'dark', label: 'ダーク' }]),
  fontFamily: choice<EditorFontFamily>('フォント', 'title', FONT_FAMILIES[0], FONT_FAMILIES.map(f => ({ value: f, label: f }))),
  fontSizePt: numeric('文字サイズ', 'format_size', 11, { min: 8, max: 32, step: 1, decimals: 0, unit: 'pt' }),
  lineHeight: numeric('行間隔', 'format_line_spacing', 1.5, { min: 1, max: 2, step: 0.1, decimals: 1, unit: 'x' }),
  /** ↵ at the end of each line that ends with a line break (display only; the text is unchanged). */
  newlineMarks: choice('改行記号の表示', 'keyboard_return', 'none', [{ value: 'none', label: '表示しない' }, { value: 'editor', label: 'エディターで表示' }]),
  /** How far the editor scrolls past the last line, as a share of its height. */
  overscroll: choice('末尾の余白', 'vertical_align_bottom', 'medium',
    [{ value: 'none', label: 'なし' }, { value: 'small', label: '小' }, { value: 'medium', label: '中' }, { value: 'large', label: '大' }]),
  /** Where case / default labels go: used by formatting and when a label's ':' is typed. */
  switchCaseIndent: choice('switch 文の case の位置', 'format_indent_increase', 'indented',
    [{ value: 'flush', label: 'switch と揃える' }, { value: 'indented', label: 'switch より字下げする' }]),
  /** Where { goes when formatting. Allman (every { on its own line) is the C# convention and the earlier formatting. */
  braceStyle: choice('整形での括弧の位置', 'data_object', 'allman',
    [{ value: 'kr', label: 'K&R スタイル' }, { value: 'attach', label: '1TBS / Java 風' }, { value: 'allman', label: 'Allman スタイル' }]),
  /** Pasted or dropped code that spans lines is formatted to fit where it lands (in the formatting settings above). */
  formatOnPaste: toggle('貼り付けたコードを整形する', 'content_paste', true),
  /** Typing an opening bracket or quote inserts the closing one. */
  autoCloseBrackets: toggle('自動的に括弧を閉じる', 'data_object', true),
} as const;

type Definitions = typeof SETTING_DEFINITIONS;
export type EditorSettingKey = keyof Definitions;
export type EditorSettings = {
  [K in EditorSettingKey]: Definitions[K] extends Choice<infer T> ? T : Definitions[K] extends Toggle ? boolean : number;
};
export const SETTING_KEYS = Object.keys(SETTING_DEFINITIONS) as EditorSettingKey[];

export const DEFAULT_SETTINGS = Object.fromEntries(SETTING_KEYS.map(key => [key, SETTING_DEFINITIONS[key].default])) as EditorSettings;

/** Checks one stored value; undefined when it cannot be used (the default is used instead). */
function parse(key: EditorSettingKey, value: unknown): unknown {
  const definition = SETTING_DEFINITIONS[key];
  if (definition.kind === 'checkbox') return typeof value === 'boolean' ? value : undefined;
  if (definition.kind === 'select') return definition.options.some(o => o.value === value) ? value : undefined;
  const number = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(number)) return undefined;
  const scale = 10 ** definition.decimals;
  return Math.min(definition.max, Math.max(definition.min, Math.round(number * scale) / scale));
}

/** Stored settings (of unknown shape) made usable: missing or unusable values become the defaults. */
export function normalizeEditorSettings(stored: unknown): EditorSettings {
  const record = stored && typeof stored === 'object' ? stored as Record<string, unknown> : {};
  return Object.fromEntries(SETTING_KEYS.map(key => [key, parse(key, record[key]) ?? DEFAULT_SETTINGS[key]])) as EditorSettings;
}

function load(): EditorSettings {
  try {
    return normalizeEditorSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let current = load();
const listeners = new Set<() => void>();

/** The settings now (for code outside React, such as the formatter). */
export const editorSettings = () => current;

export function updateEditorSettings(patch: Partial<EditorSettings>) {
  current = normalizeEditorSettings({ ...current, ...patch });
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(current)); } catch { /* a per-viewer convenience: ignore blocked storage */ }
  for (const listener of listeners) listener();
}

export function subscribeEditorSettings(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useEditorSettings(): EditorSettings {
  return useSyncExternalStore(subscribeEditorSettings, editorSettings);
}

/** The formatter's style from the settings. */
export const formatStyle = (settings: EditorSettings = current): FormatStyle =>
  ({ braceStyle: settings.braceStyle, switchCaseIndent: settings.switchCaseIndent });

/** The scroll room below the last line, as a share of the editor's height. */
export const OVERSCROLL_RATIOS: Record<EditorSettings['overscroll'], number> = { none: 0, small: 0.25, medium: 0.5, large: 0.75 };

const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
/** "system" follows the OS (prefers-color-scheme). */
export function resolveTheme(theme: EditorSettings['theme']): 'light' | 'dark' {
  return theme === 'system' ? (darkScheme.matches ? 'dark' : 'light') : theme;
}
// With "system", the editor follows the OS switching between light and dark.
darkScheme.addEventListener('change', () => {
  if (current.theme === 'system') {
    current = { ...current };
    for (const listener of listeners) listener();
  }
});
