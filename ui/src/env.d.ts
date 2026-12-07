/** The app's version (package.json's version), put in by ui/build.mjs. */
declare const __APP_VERSION__: string;
/** The content-addressed editor Worker URL, put in by ui/build.mjs. */
declare const __EDITOR_WORKER_URL__: string;

/** Monaco's C# language configuration (brackets, comments, auto-closing pairs), extended in monaco.ts. */
declare module 'monaco-editor/esm/vs/basic-languages/csharp/csharp.js' {
  import type { languages } from 'monaco-editor';
  export const conf: languages.LanguageConfiguration;
}

/** A Material Symbols icon, bundled as its SVG text (ui/build.mjs loads .svg files as text; see components/Icon.tsx). */
declare module '*.svg' {
  const svg: string;
  export default svg;
}
