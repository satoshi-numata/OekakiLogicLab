# Third-party notices

Oekaki Logic Lab itself is released under the MIT License (see `LICENSE`).
The built application (`dist/wwwroot`, also published on GitHub Pages) bundles the third-party
components below. `npm run build` copies their license texts into `dist/wwwroot/licenses/`.

| Component | Version | License | Copyright | License text in `licenses/` |
| --- | --- | --- | --- | --- |
| .NET Runtime (WebAssembly runtime and base class libraries in `_framework/`) | 10.0.8 | MIT | .NET Foundation and Contributors | `dotnet-runtime-LICENSE.txt`, `dotnet-runtime-THIRD-PARTY-NOTICES.txt` |
| Roslyn (`Microsoft.CodeAnalysis`, `Microsoft.CodeAnalysis.CSharp`, `Microsoft.CodeAnalysis.Workspaces`, `Microsoft.CodeAnalysis.CSharp.Workspaces`) | 5.0.0 | MIT | Microsoft Corporation | MIT text below; `roslyn-ThirdPartyNotices.rtf` |
| System.Composition | 9.0.0 | MIT | Microsoft Corporation / .NET Foundation and Contributors | `dotnet-runtime-LICENSE.txt` |
| Humanizer (`Humanizer.Core`) | 2.14.1 | MIT | .NET Foundation and Contributors | MIT text below |
| React, React DOM, Scheduler | 19.3.1 (Scheduler 0.28.0) | MIT | Meta Platforms, Inc. and affiliates | `react-LICENSE.txt`, `react-dom-LICENSE.txt`, `scheduler-LICENSE.txt` |
| Monaco Editor | 0.55.1 | MIT | Microsoft Corporation | `monaco-editor-LICENSE.txt`, `monaco-editor-ThirdPartyNotices.txt` |
| DOMPurify (bundled inside Monaco Editor) | 3.2.7 | Apache-2.0 or MPL-2.0 | Cure53 and other contributors | license comment kept at the end of the app bundle |
| Codicons (`codicon-*.ttf`, the icon font bundled inside Monaco Editor) | — | CC BY 4.0 | Microsoft Corporation | see below |
| Material Symbols (`@material-symbols/svg-400`, inline SVG icons) | 0.50.0 | Apache-2.0 | Google LLC (icons) | `material-symbols-svg-400-LICENSE.txt` |

## Codicons

The Codicons icon font is © Microsoft Corporation, from <https://github.com/microsoft/vscode-codicons>,
licensed under the Creative Commons Attribution 4.0 International License
(<https://creativecommons.org/licenses/by/4.0/>). It is redistributed unmodified as part of Monaco Editor.

## MIT License text (Roslyn, Humanizer)

```
Copyright (c) Microsoft Corporation. (Roslyn)
Copyright (c) .NET Foundation and Contributors. (Humanizer)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Exact versions of every dependency are recorded in `package-lock.json` and the NuGet `packages.lock.json` files.
