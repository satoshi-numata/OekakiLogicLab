# Oekaki Logic Lab

プロジェクト名は `web_oekaki-logic-lab`。人間が紙とペンで行うお絵描きロジックの推論を C# プラグインとして書き、その組合せで何が解け、どこで手詰まりになるかを観察する実験環境です。

第1段階で、盤面・推論・プラグイン契約（`OekakiLogic.Api`）と、標準の実行方式 `priority-restart-v1` の推論エンジン（`OekakiLogic.Engine`）を定めました。ブラウザの画面では、エディタで書いたプラグインをエンジンで固定の 5×5 問題に適用し、終了状態・推論の履歴・最終盤面を表示します。

[第1段階報告書](docs/phase-1-report.html) · [第0段階報告書](docs/phase-0-report.html) · [企画・技術設計書](docs/nonogram_reasoning_lab_project_spec.html) · [開発規則（AGENTS.md）](AGENTS.md)

## 起動

配布物がすでにある場合は、プロジェクト直下で次のコマンドを実行し、[プラグイン実験室](http://127.0.0.1:38471/) を開きます。静的配信には Python 3 だけで足ります。

```sh
python3 -m http.server 38471 --bind 127.0.0.1 --directory dist/wwwroot
```

初回ビルドには .NET SDK 10.0.300、Node.js と npm が必要です。検証した Node.js は 26.12.1、npm は 11.20.0 です。

```sh
npm ci
npm run build
npm start
```

ブラウザに「エラー・警告なし」と表示されたら「コンパイルして実行」を押します。初期ソースは何も推論しないひな形なので、結果は「STALLED · 0 手」です。盤面の記号は `#` = 黒、`x` = 白、`.` = 未確定。編集中のコードはページを再読み込みすると初期ソースに戻ります。

## ネイティブテスト

```sh
dotnet test tests/Engine.Tests
```

xUnit v3（Microsoft Testing Platform）で、受入試験 A01〜A04 を含む 95 ケースを実行します。

## 構成

| 場所 | 役割 |
| --- | --- |
| src/Contracts | 公開 API `OekakiLogic.Api`（盤面・推論一手・`IAlgorithm`・問題）。BCL 以外に依存しない |
| src/Engine | 推論エンジン `OekakiLogic.Engine`（実行方式・構造検査・履歴と再生・JSON 入出力） |
| src/Runtime | .NET WebAssembly、Roslyn、動的ロード、エンジンの呼び出し |
| src/Runtime/wwwroot | 静的ページとコンパイラの Web Worker |
| ui | Monaco と Worker の接続、初期ソース、配布用ビルド |
| tests/Engine.Tests | ネイティブの単体・受入テスト（フィクスチャのみ使用） |
| tests/*.js | Chrome 上の操作試験と計測 |
| plugins/human, plugins/ai | 人間・AI の推論プラグインの置き場所（現在は空） |

## ブラウザ試験

静的配信を起動した状態で、Google Chrome と `playwright-cli`（検証版 0.1.25）を使います。プロジェクト直下から実行してください。

```sh
playwright-cli -s=oekaki-check open http://127.0.0.1:38471/ --browser=chrome
playwright-cli -s=oekaki-check run-code --filename=tests/browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/measure.js
playwright-cli -s=oekaki-check close
```

操作試験（20 項目）は専用セッションのソースを書き換えます。計測は新しいブラウザコンテキストを作成し、初回読込とウォーム時の20試行を別々に返します。
