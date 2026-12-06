# Oekaki Logic Lab

プロジェクト名は `web_oekaki-logic-lab`。人間が紙とペンで行うお絵描きロジックの推論を C# プラグインとして書き、その組合せで何が解け、どこで手詰まりになるかを観察する実験環境です。

第1段階で盤面・推論・プラグイン契約（`OekakiLogic.Api`）と推論エンジン（`OekakiLogic.Engine`、実行方式 `priority-restart-v1`）を定め、第2段階でブラウザのアプリにしました。問題を作り、C# でプラグインを書いてコンパイルし、並べた順に推論を 1 手ずつ・まとめて実行し、履歴・根拠・記録を見返せます。データはブラウザの IndexedDB に保存され、JSON で書き出し・読み込みできます。第3段階で独立した正当性検証器を加え、第4段階で問題集合に対する一括実験・組合せ探索・統計・推論の可視化を加えました。

[第6段階報告書（スタジオの UI・UX）](docs/phase-6-report.html) · [第5段階報告書（全体監査）](docs/phase-5-report.html) · [第4段階報告書](docs/phase-4-report.html) · [第3段階報告書](docs/phase-3-report.html) · [第2段階報告書](docs/phase-2-report.html) · [第1段階報告書](docs/phase-1-report.html) · [第0段階報告書](docs/phase-0-report.html) · [企画・技術設計書](docs/nonogram_reasoning_lab_project_spec.html) · [開発規則（AGENTS.md）](AGENTS.md)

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

1. **プラグイン**で、一覧（ファイルツリー）の上の「新しいプラグイン」アイコンを押し、ダイアログで種類と ID（例 `human.my-rule`。ドットの前がフォルダーになります）などを入れて作成し、C# のひな形を編集します。補完は Ctrl+Space、整形は Shift+Alt+F、下書きは自動保存です。「コンパイル」に成功すると、そのコードが実行に使われます（次のコンパイルで置き換わります）。
2. **問題**: 「ボードの問題を作成」では行・列のヒントを 1 行 1 本で入力するか、下絵を描いてヒントを作ります。「ラインの問題を作成」では、1 本のライン（長さ・ヒント・初期マス）だけの問題を作ります。一覧と編集画面には「ボード」「ライン」のバッジが付きます。構造の不備はコンパイラ Worker の検査結果として表示されます。ラインの問題は推論の画面と実験には出ず、スタジオで使います（次の項）。
   - **ラインの問題でライン単位の Deduction を試す**: スタジオでライン単位の Deduction を開くと、「コンパイル」の横にラインの問題の選択欄と「実行」ボタンが出ます。前回コンパイルしたコードでそのラインを解き、下の「ラインの実行」タブに、結果（解答完了・手詰まり・矛盾・形式違反など）、手ごとの書込みと理由、各手の後のラインを表示します。ラインは `LineRef.Row(0)`（1 本の行）として `DeduceLine` に渡され、列はありません。この実行は記録に保存しません。
3. **推論**: 問題を選び、「1 手進める」「実行」「一時停止」「停止」で進めます。並びの順序・有効/無効の切替、「試す」（盤面を変えないプレビュー）、履歴の各手の説明と操作（1 手ずつ、または 1 操作ずつ再生）、推論タグの表示（レイヤーを選ぶ）、「この盤面から分岐」、開始盤面の手動編集ができます。実行中は開始時にコンパイル済みだったコードに固定されます。
4. **記録**: 終了した実行は自動保存され、プラグインを動かさずに再生できます。
5. **データ**: バックアップの書き出し・読み込み、実行の制限と Worker の監視時間の設定。
6. **実験**: 問題の集合とプラグインの条件を決めて一括実行し、条件別の集計・組合せ・順序・手詰まりを比べます（次の節）。

### プラグインの3つの役割

| 種類 | 実装するメソッド | 実行時の選び方 |
| --- | --- | --- |
| Deduction（ボード単位） | `BoardDeductionPlugin.Deduce(board)` で盤面全体を読み、渡された盤面のマスに黒・白を書き込む（推論タグも書ける） | 「推論の並び」で複数のプラグインを有効にできる |
| Deduction（ライン単位） | `LineDeductionPlugin.DeduceLine(line)` で行・列を 1 本ずつ読み、その行・列のマスに書き込む | 同上（ボード単位と同じ並びに入る） |
| Completion | `CompletionPlugin.Check(board)` で `Incomplete`、`Complete`、`Contradiction` のいずれかを返す | 「完成判定」で1つ選ぶ。既定は `BasicCompletion` |
| Strategy | `StrategyPlugin.SelectNext(board, remaining)` で次に試す Deduction の ID、または終了を表す `null` を返す | 「選択戦略」で1つ選ぶ。既定は `BasicStrategy` |

基底クラスは共通の `Plugin` を継承します。対応するインタフェースは `IDeductionPlugin`、`ICompletionPlugin`、`IStrategyPlugin` です。各プラグインは1種類の役割を持ちます。

Deduction は推論を返さず、受け取った盤面（`IBoard`）・行・列（`ILine`）に直接書き込みます（API v8）。`line.SetAnswer(i, CellState.Black)`・`board.SetAnswer(x, y, CellState.White)` でマスを黒・白にし（添字 `line[i]`・`board[x, y]` と `GetAnswer` は読むだけです）、`SetTag(x, y, layer, "tag")` で推論タグ（短い文字列）をマスに付けます。どちらも最後の引数 `reason` に理由を書けます（例: `line.SetAnswer(i, CellState.Black, 0, "両端からの重なり")`、ヒントの番号がなければ `line.SetAnswer(i, CellState.White, reason: "…")`）。理由は書込みごとに記録され、履歴の操作の一覧・マスのツールチップ・一手の説明に出ます。推論タグはマスごとに `Board.LayerCount`（8）枚のレイヤーを持ち、呼出しが終わっても盤面に残ります（`ClearTags` で消せます）。次の呼出しやほかのプラグインは `GetTag` で読めるので、推論の途中結果を盤面に蓄えて受け渡せます。

`SetAnswer` には、その結論の元にしたヒントの番号（`Clues` の 0 始まりの添字）を渡せます。ライン単位では `line.SetAnswer(i, CellState.Black, 0)`、ボード単位では行か列かを添えて `board.SetAnswer(x, y, CellState.Black, Axis.Row, 0)` と書きます。省略（-1）なら対応するヒントはありません。番号は履歴の操作に記録され、推論のページでは操作の説明と、盤面のヒント欄の印で示されます。範囲外の番号は `INVALID_DEDUCTION`（`write.clue`）です。

盤面を変えた 1 回の呼出し（ライン単位では 1 回の `DeduceLine`）が 1 手です。タグだけを変えた呼出しも 1 手に数えます。各手は書込みの操作（マス・タグ・説明）を順に記録するので、履歴は 1 手ずつでも 1 操作ずつでも再生できます。何も変えない呼出しは進捗なしで、すでに見たタグの状態に戻るだけの呼出し（付けて外すの繰り返し）も進捗なしとして `STALLED` になります。

Deduction は 2 つの単位に分かれます。ライン単位の `DeduceLine` は 1 本の行・列（ヒントとマス）だけを受け取り、盤面全体は見えません。エンジンは行を上から、次に列を左から順に呼びます。両者の共通の基底 `DeductionPlugin` は直接継承できません。

確定済みのマスを別の値にする書込み（`write.conflict`）、範囲外（`write.bounds`）、`Unknown` の書込み（`write.state`）、存在しないレイヤー（`tag.layer`）、長すぎる・制御文字を含むタグ（`tag.invalid`）は、その場で例外になり、プラグインが例外を捕まえても実行は `INVALID_DEDUCTION` で終わります。すでに同じ値のマスへの書込みは進捗に数えません。

プラグインのメソッド（`Deduce`・`DeduceLine`・`Check`・`SelectNext`）は `CancellationToken` を受け取りません。停止と時間制限はエンジンが書込みのたびと呼出しのあとに確かめ、戻らない呼出しは Worker の監視が止めます。プラグインは、前提が崩れて続けられないときに `InvalidOperationException`（扱えない問題なら `NotSupportedException`）を投げます。実行は `PLUGIN_ERROR`（`plugin.exception`）で終わり、その呼出しの書込みは捨てられ、例外の型とメッセージが記録されます。何も導けないだけなら何も書かずに戻ります（`STALLED`）。

`BasicCompletion` は確定済みの各行・各列をヒントと照合し、すべてのマスが確定してヒントと一致すれば完成とします。自作の Completion も開始盤面と各手の適用後に呼ばれます。誤って未完成・ヒント不一致の盤面を完成と宣言すると、実行は `PLUGIN_ERROR` になります。

`BasicStrategy` は設定順に Deduction を試します。一手を受理すると、どの戦略でも新しい盤面に対して有効な全件が再び候補になります。同じ盤面で進捗がなかった ID は候補から外れます。候補を使い切るか、戦略が `null` を返すと `STALLED` です。

既存設定では両方の標準実装が選ばれます。使えるプラグイン API は最新の版（`Plugin.ApiVersion` = 9）だけです。以前の版（旧 `IAlgorithm`、`DeductionPlugin` の直接継承、`CancellationToken` を受け取るメソッド、`Deduction` を返す `Deduce`、添字に代入してマスを確定するもの、`CellState.Filled`・`Empty` を使うもの、`Explain` を呼ぶもの）でコンパイルしたプラグインは実行 Worker に読み込めない（`artifact.api`）ので、書き直してスタジオでコンパイルし直してください。自作の完成判定・戦略も実行開始時の版に固定され、「記録」と CLI の再実行で参照できます。

マスの状態は `CellState.Black`（黒）・`White`（白）・`Unknown`（未確定）で、記録の JSON でも `"black"`・`"white"`・`"unknown"` と書きます。名前を変えたとき（IndexedDB v7、バックアップ schemaVersion 4）に、保存済みの実行記録と実験は削除しました。問題の初期マスは新しい名前に直して残します。それより前のバックアップを読み込むと、問題とプラグインだけを取り込みます。

## 正当性を検証する

「問題」で **問題を検証** を押すと、入力中のヒントと初期マスで解なし・一意解・複数解・未判定を調べ、見つけた解を終了盤面として表示します（一意解ならその解、複数解なら 2 つの例）。ラインの問題では、そのラインのヒントと初期マスだけで調べます（CLI の `puzzle` も同じ）。「記録」で履歴の手を選び、**第 n 手を検証** を押すと、その手の直前の盤面で各割当が強制されるかを調べます。開始盤面の手番は 0 です。「反例を見る」で反対の割当を含む完成盤面を開けます。

記録の判定と反例は手番ごとに保存され、バックアップにも含まれます。問題編集中の判定は「検証レポートを書き出す」で保存できます。検証器は明示操作で起動する専用 Worker で動きます。既定の探索予算は 1 回につき 2 秒・100 万回です。

### CLI

プロジェクト直下で実行します。結果は標準出力に JSON で出ます。

```sh
dotnet run --project src/Cli -- puzzle tests/Engine.Tests/Fixtures/cross-5.json
dotnet run --project src/Cli -- run tests/Engine.Tests/Fixtures/cross-5.json > trace.json
dotnet run --project src/Cli -- verify trace.json
```

`run` はプラグイン 0 個で推論します。`verify` は保存済み履歴の開始盤面と全手を後処理します。例として `verify trace.json 1 5000 2000000` は第 1 手だけを 5 秒・200 万回の上限で検証します。各手の予算は独立しています。

ブラウザと同じ条件でプラグインを再実行するには、「記録」の実行記録 JSON と「データ」のバックアップを用意します。下のコマンドはバックアップにあるプラグインのソースをローカルでコンパイル・実行するため、自分が内容を確認したバックアップを指定してください。`npm run build` が生成する参照 DLL を使ってソース・成果物のハッシュを照合します。実行記録のあとにプラグインをコンパイルし直していると、成果物ハッシュが合わないので再実行できません。ネイティブ CLI のプラグイン実行は同一プロセスです。応答を返さないプラグインは Ctrl+C でプロセスを停止できます。

```sh
dotnet run --project src/Cli -- rerun trace.json --trusted-backup backup.json
```

## 実験と統計分析

「実験」で **新しい実験** を押し、問題（タグで選択、または種付きの無作為な絵から生成）、候補の Deduction（作成時のコンパイル済みのコードに固定）、計画、完成判定・選択戦略、制限を決めます。計画ごとの条件は次のとおりです。各計画には差を測る基準の条件が 1 つあります。

| 計画 | 条件 | 基準 |
| --- | --- | --- |
| 条件の比較 | 並びを手で組んだ条件 | 選んだ 1 条件 |
| 単独実験 | 何も有効にしない対照と、各プラグイン単独 | 対照（空集合） |
| 追加実験 | 基準集合 S と、S に候補を 1 つ加えた S＋a | S |
| アブレーション | 全集合と、全集合から 1 つ除いた条件 | 全集合 |
| 部分集合の全探索 | 2^n 通りすべて（候補 12 個まで） | 全集合 |
| 順序実験 | 同じ集合の順列すべて（7 個まで）、または種付きの無作為抽出 | 候補の並び順 |

実行回数は 1 実験 20,000 回までです。実行は推論画面とは別の実行 Worker で条件ごとに進み、途中で停止・再開できます。各実行には条件と履歴のハッシュ（正規化した JSON の SHA-256）が付きます。履歴を保存する設定（既定は 400 回以下のとき）では、後から次のことができます。

- **未検証の履歴を検証**: 各手を検証器で調べ、検証済みの完成数を表に出します。検証の判定は実行や集計の結果を書き換えません。
- **実行の詳細**: 履歴を読んで、各マスを確定したプラグインと手番を色と数字で盤面に重ね、確定マス数の推移を描きます。再実行して保存済みの履歴ハッシュと一致するかも確かめられます。

結果のタブは、条件別の集計（解答完了・手詰まり・制限・異常終了を区別し、基準との差・新たに解けた/解けなくなった問題を出す）、問題 × 条件、組合せ・最小集合（実際に実行した集合だけから求める「観測された」最小集合と、非単調な組）、順序の影響、手詰まり分析（未確定で残ったマスの頻度）、実行の詳細です。**結果 JSON**、**実行 CSV**（1 実行 1 行、プラグインごとの手数・確定数）、**条件 CSV**（1 条件 1 行、基準との差）で書き出せます。CSV は UTF-8（BOM 付き）です。実験はバックアップにも含まれます。

同じ定義をネイティブ CLI で一括実行できます。入力は結果 JSON（または定義だけの JSON）とバックアップです。`rerun` と同じく、バックアップにあるプラグインのソースをローカルでコンパイル・実行します。

```sh
dotnet run --project src/Cli -- experiment results.json --trusted-backup backup.json > runs.json
```

## ネイティブテスト

```sh
dotnet test --project tests/Engine.Tests
dotnet test --project tests/Validator.Tests
```

xUnit v3（Microsoft Testing Platform）で、受入試験 A01〜A04、第5段階の回帰テスト、API リファレンスと公開型の一致テストを含む 129 ケースと、検証器の 11 ケース（全列挙・生成テストを含む）を実行します。画面の型検査は `npm run check` です。実験の計画と統計（`ui/src/experiment/design.ts`、`analysis.ts`）、コンパイル記録・取り込み・実行制御（`ui/src/builds.ts`、`trace.ts`、`run.ts`）の単体テストは次のとおりです。

```sh
node --test tests/experiment-analysis.test.mjs tests/audit-regression.test.mjs
```

## 構成

| 場所 | 役割 |
| --- | --- |
| src/Contracts | 公開 API `OekakiLogic.Api`（盤面・推論一手・問題）。BCL 以外に依存しない |
| src/PluginContracts | 3種類の役割の公開契約。既存の OekakiLogic.Api を参照する |
| src/Engine | 推論エンジン `OekakiLogic.Engine`（実行方式・構造検査・履歴と再生・JSON 入出力） |
| src/Runtime | .NET WebAssembly。`CompilerService`（Roslyn の補完・診断・整形・コンパイル）と `ExecutionService`（成果物のロードと実行セッション） |
| src/Runtime/wwwroot | `index.html` と、役割ごとに .NET を起動する `dotnet-worker.js`（コンパイラ用・実行用の 2 つ） |
| src/Validator | 独立検証器。行・列制約の完全探索、解数区分、割当ごとの証明・反例 |
| src/ValidatorBrowser | 検証専用の .NET WASM Worker。検証要求を受け取ってレポートを返す |
| src/Cli | 問題検証、履歴検証、推論のネイティブ実行 |
| ui/src | React ＋ TypeScript の画面、IndexedDB、Worker クライアント、Monaco の設定 |
| ui/src/experiment | 実験の計画（条件の生成）、一括実行、履歴の一括検証、統計と CSV（画面と Node の両方から使う） |
| ui/build.mjs | esbuild による配布用ビルド |
| tests/Engine.Tests | ネイティブの単体・受入テスト（フィクスチャのみ使用） |
| tests/*.js | Chrome 上の操作試験と計測 |
| plugins/human, plugins/ai | 人間・AI の推論プラグインの置き場所（現在は空） |

## ブラウザ試験

静的配信を起動した状態で、Google Chrome と `playwright-cli`（検証版 0.1.25）を使います。プロジェクト直下から実行してください。

```sh
playwright-cli -s=oekaki-check open http://127.0.0.1:38471/ --browser=chrome
playwright-cli -s=oekaki-check run-code --filename=tests/browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/validator-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/plugin-roles-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/experiment-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/audit-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/studio-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/deduction-units-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/tags-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/line-puzzles-browser.js
dotnet build src/Cli
node tests/cli-parity.mjs
node tests/cli-parity.mjs --roles
node tests/experiment-parity.mjs
playwright-cli -s=oekaki-check run-code --filename=tests/measure.js
playwright-cli -s=oekaki-check close
```

操作試験（34 項目）と計測は、どちらも新しいブラウザコンテキスト（空の IndexedDB）を作って行うため、セッションに保存されたデータは変わりません。

第3段階の操作試験は、固定テストプラグインを使った記録・判定・バックアップを `.playwright-cli/phase3-*.json` に書き出します。CLI 一致試験はその 3 ファイルを入力にします。

第4段階の操作試験（20 項目）は、固定の答えを返す・例外を投げるテストプラグインでアブレーション・部分集合・順序の実験を行い、結果とバックアップを `.playwright-cli/phase4-*.json` に書き出します。`experiment-parity.mjs` はそれをネイティブ CLI で再実行し、履歴・履歴ハッシュ・集計の一致を確かめます。

第5段階の操作試験（`audit-browser.js`、8 項目）は、実行 Worker が成果物のハッシュを自分で照合すること、取り込みで既存の版を上書きしないこと、取り込み後のコンパイルが既存の版番号を再利用しないことを確かめます。

第6段階の操作試験（`studio-browser.js`、64 項目）は、スタジオの API リファレンス（カーソル追従・ホバー・F1・検索・例の挿入）、ウィンドウいっぱいの配置とペインの境界線（ドラッグ・折りたたみ・キーボード操作・再読み込み後の復元）、ファイルツリー形式のプラグイン一覧と新規作成ダイアログ（入力の検査・作成・フォルダーの開閉）、<kbd>⌘S</kbd>／<kbd>Ctrl+S</kbd> での自動保存の知らせ、Deduction の 2 つの単位（ダイアログ・ひな形・リファレンス・コンパイルの記録・`DeductionPlugin` を直接継承したときの説明）、一覧の行（アイコンとファイル名だけ）とごみ箱からの削除（確認ダイアログ）を確かめます。`deduction-units-browser.js`（3 項目）は、ライン単位の Deduction が実行 Worker で行・列ごとに呼ばれること、行・列の外への書込みが `INVALID_DEDUCTION`（`write.bounds`）になることを確かめます。`line-puzzles-browser.js`（17 項目）は、ラインの問題の作成（長さとヒント 1 本・構造の検査・バッジ）と問題の検証（複数解の 2 つの例・一意解の終了盤面）、推論の画面と実験に出ないこと、スタジオでの実行（解答完了・各手の書込みと理由・手の選択・コンパイル前の編集の扱い・形式違反・手詰まり）を確かめます。`tags-browser.js`（13 項目）は、推論タグが盤面に残ること、書込みごとの理由、`SetAnswer` で示したヒントが操作の説明とヒント欄の印に出ること、レイヤーの切替表示、1 操作ずつの再生、タグを引き継ぐ分岐、「試す」でのタグのプレビュー、タグの付け外しの繰り返しが手詰まりになること、不正なタグが `INVALID_DEDUCTION` になることを確かめます。
