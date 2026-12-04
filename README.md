# Oekaki Logic Lab

プロジェクト名は `web_oekaki-logic-lab`。人間が紙とペンで行うお絵描きロジックの推論を C# プラグインとして書き、その組合せで何が解け、どこで手詰まりになるかを観察する実験環境です。

第1段階で盤面・推論・プラグイン契約（`OekakiLogic.Api`）と推論エンジン（`OekakiLogic.Engine`、実行方式 `priority-restart-v1`）を定め、第2段階でブラウザのアプリにしました。問題を作り、C# でプラグインを書いて版を保存し、並べた順に推論を 1 手ずつ・まとめて実行し、履歴・根拠・記録を見返せます。データはブラウザの IndexedDB に保存され、JSON で書き出し・読み込みできます。

[第2段階報告書](docs/phase-2-report.html) · [第1段階報告書](docs/phase-1-report.html) · [第0段階報告書](docs/phase-0-report.html) · [企画・技術設計書](docs/nonogram_reasoning_lab_project_spec.html) · [開発規則（AGENTS.md）](AGENTS.md)

## 起動

配布物がすでにある場合は、プロジェクト直下で次のコマンドを実行し、[Oekaki Logic Lab](http://127.0.0.1:38471/) を開きます。静的配信には Python 3 だけで足ります。

```sh
python3 -m http.server 38471 --bind 127.0.0.1 --directory dist/wwwroot
```

初回ビルドには .NET SDK 10.0.300、Node.js と npm が必要です。検証した Node.js は 26.12.1、npm は 11.20.0 です。

```sh
npm ci
npm run build
npm start
```

## 使い方

1. **プラグイン**: ID（例 `human.my-rule`）を入れて新規作成し、C# で `IAlgorithm` を書きます（補完 Ctrl+Space、整形、診断）。下書きは自動保存されます。「コンパイルして版を保存」で v1, v2… の版ができ、推論の並びに入ります。
2. **問題**: ヒントを 1 行 1 本で入力するか、下絵を描いてヒントを作ります。構造の不備は Contracts の検査結果として表示されます。
3. **推論**: 問題を選び、「1 手進める」「実行」「一時停止」「停止」で進めます。並びの順序・版・有効/無効の切替、「試す」（盤面を変えないプレビュー）、履歴の各手の根拠、「この盤面から分岐」、開始盤面の手動編集ができます。実行中は開始時の版に固定されます。
4. **記録**: 終了した実行は自動保存され、プラグインを動かさずに再生できます。
5. **データ**: バックアップの書き出し・読み込み、実行の制限と Worker の監視時間の設定。

新規プラグインのひな形は何も推論しないので、そのまま実行すると STALLED（手詰まり）になります。

## ネイティブテスト

```sh
dotnet test tests/Engine.Tests
```

xUnit v3（Microsoft Testing Platform）で、受入試験 A01〜A04 を含む 98 ケースを実行します。画面の型検査は `npm run check` です。

## 構成

| 場所 | 役割 |
| --- | --- |
| src/Contracts | 公開 API `OekakiLogic.Api`（盤面・推論一手・`IAlgorithm`・問題）。BCL 以外に依存しない |
| src/Engine | 推論エンジン `OekakiLogic.Engine`（実行方式・構造検査・履歴と再生・JSON 入出力） |
| src/Runtime | .NET WebAssembly。`CompilerService`（Roslyn の補完・診断・整形・コンパイル）と `ExecutionService`（成果物のロードと実行セッション） |
| src/Runtime/wwwroot | `index.html` と、役割ごとに .NET を起動する `dotnet-worker.js`（コンパイラ用・実行用の 2 つ） |
| ui/src | React ＋ TypeScript の画面、IndexedDB、Worker クライアント、Monaco の設定 |
| ui/build.mjs | esbuild による配布用ビルド |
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

操作試験（31 項目）と計測は、どちらも新しいブラウザコンテキスト（空の IndexedDB）を作って行うため、セッションに保存されたデータは変わりません。
