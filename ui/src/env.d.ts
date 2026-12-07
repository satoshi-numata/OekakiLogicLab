/** The app's version (package.json's version), put in by ui/build.mjs. */
declare const __APP_VERSION__: string;

/** Monaco's C# language configuration (brackets, comments, auto-closing pairs), extended in monaco.ts. */
declare module 'monaco-editor/esm/vs/basic-languages/csharp/csharp.js' {
  import type { languages } from 'monaco-editor';
  export const conf: languages.LanguageConfiguration;
}
