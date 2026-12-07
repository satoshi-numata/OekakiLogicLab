# Oekaki Logic Lab

プロジェクト名は `web_oekaki-logic-lab`。人間が紙とペンで行うお絵描きロジックの推論を C# プラグインとして書き、その組合せで何が解け、どこで手詰まりになるかを観察する実験環境です。

第1段階で盤面・推論・プラグイン契約（`OekakiLogic.Api`）と推論エンジン（`OekakiLogic.Engine`、実行方式 `priority-restart-v1`）を定め、第2段階でブラウザのアプリにしました。問題を作り、C# でプラグインを書いてコンパイルし、並べた順に推論を 1 手ずつ・まとめて実行し、履歴・根拠・記録を見返せます。データはブラウザの IndexedDB に保存され、JSON で書き出し・読み込みできます。第3段階で独立した正当性検証器を加え、第4段階で問題集合に対する一括実験・組合せ探索・統計・推論の可視化を加えました（一括実験の画面は第6段階でなくし、推論の可視化は「記録」に残っています。以前のビルドで保存した実験は、IndexedDB v8 への移行で削除します）。

[第6段階報告書（スタジオの UI・UX）](docs/phase-6-report.html) · [第5段階報告書（全体監査）](docs/phase-5-report.html) · [第4段階報告書](docs/phase-4-report.html) · [第3段階報告書](docs/phase-3-report.html) · [第2段階報告書](docs/phase-2-report.html) · [第1段階報告書](docs/phase-1-report.html) · [第0段階報告書](docs/phase-0-report.html) · [企画・技術設計書](docs/nonogram_reasoning_lab_project_spec.html) · [開発規則（AGENTS.md）](AGENTS.md)

バージョンは `package.json` の `version` です（現在 1.0.0）。画面上部のアプリ名の右にバージョン番号と「改訂履歴」へのリンク（[ui/history/index.html](ui/history/index.html)、別のタブで開きます）が出ます。

## 起動

配布物がすでにある場合は、プロジェクト直下で次のコマンドを実行し、[Oekaki Logic Lab](http://127.0.0.1:38471/) を開きます。静的配信には Python 3 だけで足ります。

```sh
python3 ui/serve.py
```

このサーバー（`npm start` と同じ）はすべての応答に `Cache-Control: no-cache` を付け、通常の再読み込みでも HTML・Worker・参照 DLL などの更新を確認します。画面の JavaScript・CSS・エディタ Worker は、ビルド時に内容に応じたファイル名を生成します。静的ホスティングでも、HTML と固定名のファイル（`dotnet-worker.js`、`validator/check-worker.js`、`_framework/dotnet.js` など）には `Cache-Control: no-cache` を設定してください。開いたままの画面は自動更新されません。再ビルド後は通常の再読み込みで更新します。

初回ビルドには .NET SDK 10.0.300、Node.js と npm が必要です。検証した Node.js は 26.12.1、npm は 11.20.0 です。

```sh
npm ci
npm run build
npm start
```

## 使い方

最初に開くのはトップページ（`#/`）です。このアプリの目的、はじめての流れ、プラグインの種類、コードの書き方（ライン単位・ボード単位の形と、書込み・タグ・ログの早見表）、実行の終わり方を説明しています（`ui/src/pages/HomePage.tsx`）。画面左上の「Oekaki Logic Lab」を押すと、いつでもトップページに戻ります。トップページはタブには並びません。

1. **プラグインの開発**で、一覧（ファイルツリー）の上の「新しいプラグイン」アイコンを押し、ダイアログで種類と ID（例 `human.my-rule`。ドットの前がフォルダーになります）などを入れて作成し、C# のひな形を編集します。補完は Ctrl+Space、カーソル位置の API をリファレンスで開くのは F1、整形は Shift+Alt+F、下書きは自動保存です。エディタの上の並びの左端のジャンプメニューには、カーソルのある項目が出ます。押すと、ソースのクラス・関数・変数（フィールド・定数・プロパティなど）と `// TODO:`・`// FIXME:`・`// MARK:` のコメント・`#region` の一覧が開き、選んだ位置へ移ります（上の欄に入力すると絞り込み、↑↓ と Enter でも選べます）。並びの右端の「ビルド」（⌘B / Ctrl+B）を押すと、前回のビルドを削除してからコンパイルし、結果を下の「ビルド結果」タブの先頭に表示します（ソースが前回と同じでもコンパイルし直します）。成功すると、そのコードが実行に使われます。失敗したプラグインは、次に成功するまで実行できません。ビルド結果は選択してコピーできます（トリプルクリックで 1 行、続けて ⌘A / Ctrl+A ですべて）。ひな形には `using System.Collections.Generic;` と `using System.Linq;` が入っているので、`IReadOnlyList<int> clues = line.Clues;` のようにヒントを読め、`clues.Sum()` のような LINQ もそのまま使えます。プラグインの情報はすべて C# のソースに書きます: 特徴は `Describe()` が返す文字列で、一覧のツールチップと推論の並びに出ます。考え方やメモはコメントに書いてください。フォルダーは一覧でドラッグして移します。ファイルやフォルダーの名前は、行の鉛筆ボタン・ダブルクリック・F2 でその場で変えられます（Return で変更、Esc で取りやめ）。ファイルの名前はクラス名なので、ソースのクラス名も一緒に変わり（エディタで取り消せます）、実行の設定も新しい名前に付け替わります。前回のビルドは削除され、次の実行かビルドでコンパイルし直します。ヘルパー関数などをまとめるには、ダイアログの親クラスで「なし（一般クラス）」を選び、親クラスを持たない一般クラスを作ります。ファイルの種類はソースの親クラスに従うので、作った後でもソースの親クラスを書き換えれば種類が変わります（エディタが検査するたびに合わせます）。ヘルパーをプラグインとして作ってしまったときは、親クラスを消してエラーがなくなると一般クラスになります。種類が変わると前回のビルドは削除され、新しい種類に合わない実行の設定（推論の並び・完成判定・選択戦略）からは外れます。一般クラスで「ビルド」を押すと、ほかの一般クラスと一緒にコンパイルしてエラーがないかを示します（実行用のコードは作りません）。一般クラスは、どのプラグインをビルドするときにも一緒にコンパイルされるので、`Helpers.Total(line.Clues)` のように呼べます（静的フィールドはプラグインごとに別々です）。一般クラスを変えると、それを使うプラグインも次の実行の前にビルドし直されます。一般クラスのエラーはそのファイルのエディタに出て、プラグインのビルドは「一般クラス X.cs にコンパイルエラーがあります。」で止まります。一般クラスの名前を変えても、ほかのファイルの呼び出しは書き換わりません。
2. **問題の作成**: 「ボードの問題を作成」では行・列のヒントを 1 行 1 本で入力するか、ヒントのすぐ下の「絵を描いてヒントを作る」を開いて下絵からヒントを作ります。「ラインの問題を作成」では、1 本のライン（長さ・ヒント・初期マス）だけの問題を作ります。その下の盤面で、最初から確定しているマス（初期マス）を置けます（クリックで 未確定 → 黒 → 白、右クリックで白と未確定）。一覧と編集画面には「ボード」「ライン」のバッジが付きます。構造の不備はコンパイラ Worker の検査結果として表示されます。ラインの問題は推論の画面には出ず、スタジオで使います（次の項）。
   - **ラインの問題でライン単位の Deduction を試す**: スタジオでライン単位の Deduction を開くと、エディタの下の「ビルド結果／実行結果」タブのバーに、ラインの問題の選択欄と ▶ の実行ボタン（⌘↩ / Ctrl+Enter）が出ます。どちらのタブを開いていても使えるので、ビルド直後もタブを切り替えずに問題を選んで実行できます。狭い欄では操作欄がタブの下に折り返します。「実行」は、ソースが前回のビルドから変わっていれば（まだビルドしていなければ）、「ビルド」と同じく前回のビルドを削除してからコンパイルし、成功したときだけそのコードでラインを解きます。コンパイルエラーがあれば実行せず、「ビルド結果」タブにエラーを示します。結果は下の「実行結果」タブに、結果（解答完了・手詰まり・矛盾・形式違反など）、手ごとの書込みと理由、各手の後のラインと、その手までに `Log` で書いたログを表示します。ラインは `LineRef.Row(0)`（1 本の行）として `DeduceLine` に渡され、列はありません。この実行は記録に保存しません。
3. **実験広場**（「プラグインの開発」の右隣のタブ）: 推論の実行と実行記録を 1 つの画面で扱います。左の一覧の先頭の「推論」で実行中の推論を、その下の実行記録を選ぶとその記録の再生を、右側に表示します。記録を見ている間も、実行中の推論は続きます。
   - **推論**: 問題を選び、「1 手進める」「実行」「一時停止」「停止」で進めます。「実行」は、1 手の中の書込み（マスの確定とタグ）を 0.2 秒ずつ順に見せ、次の手まで 0.7 秒あけて進みます（一時停止・停止を押すと、その手の残りの書込みをまとめて表示して止まります）。盤面のすぐ下には、表示中の手を作ったプラグイン（ライン単位なら行・列も）が出ます。実行中は「実行中のプラグイン」、履歴で前の手を選ぶと「この手のプラグイン」、「試す」の結果を表示している間は「試行中のプラグイン」です。並びの順序・有効/無効の切替、「試す」（盤面を変えないプレビュー）、履歴の各手の説明と操作（1 手ずつ、または 1 操作ずつ再生）、推論タグの表示（レイヤーを選ぶ）ができます。実行を始めるとき（「1 手進める」「実行」「試す」）、ソースが前回のビルドから変わったプラグイン（まだビルドしていないものも）は、「ビルド」と同じく前回のビルドを削除してからビルドし直して使い、そのことを表示します。ビルドに失敗すると実行しません。実行中の推論が使うプラグインを「プラグインの開発」でビルドし直すと、その推論はリセットされます（記録は残りません）。こうして実行には常に最新のビルドが使われるので、実行記録にはプラグインの ID と役割だけを残し、コードの版やハッシュは表示も記録もしません。
   - **実行記録**: 終了した実行は自動保存されて一覧に加わり、プラグインを動かさずに再生できます。一覧は問題名・状態・プラグインで絞り込めます。見出しの「実行記録（クリア）」の「クリア」を押すと、確認のあと、保存されている実行記録をすべて削除します（実行中の推論は続きます）。
4. **設定**: バックアップの書き出し・読み込み、実行の制限と Worker の監視時間の設定。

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

実行中のメッセージは `Log("…")`（`Plugin` の protected メソッド、API v10）で書きます（`Console` は使えません）。たとえば `Log($"{line.Id}: ヒント {string.Join(",", line.Clues)}")`。ログは盤面を変えず、進捗にも数えません。前の手のあとに書かれたログ（何も変えなかった呼出し・完成判定・戦略・その手を作った呼出しの分）はその手に付き、履歴の行に件数が、選んだ手の詳細に本文（書いたプラグインと、ライン単位なら行・列）が出ます。最後の手のあとのログ（手詰まりや例外で終わった呼出しの分）は「最後の手のあとのログ」として表示され、実行記録の JSON（`steps[].logs`・`logs`）にも残ります。「試す」の結果とスタジオの「実行結果」タブにも出ます。例外で終わった呼出しのログも残ります。1 区切り（手と手の間）に 1000 件、1 件 2000 文字までで、それを超えた分は省略します。コンストラクタや `Describe()` で書いたログは記録されません。

`BasicCompletion` は確定済みの各行・各列をヒントと照合し、すべてのマスが確定してヒントと一致すれば完成とします。自作の Completion も開始盤面と各手の適用後に呼ばれます。誤って未完成・ヒント不一致の盤面を完成と宣言すると、実行は `PLUGIN_ERROR` になります。

`BasicStrategy` は設定順に Deduction を試します。一手を受理すると、どの戦略でも新しい盤面に対して有効な全件が再び候補になります。同じ盤面で進捗がなかった ID は候補から外れます。候補を使い切るか、戦略が `null` を返すと `STALLED` です。

既存設定では両方の標準実装が選ばれます。使えるプラグイン API は最新の版（`Plugin.ApiVersion` = 10）だけです。v9 でコンパイルしたプラグインはそのまま動きますが、`Log` を使うにはコンパイルし直してください。以前の版（旧 `IAlgorithm`、`DeductionPlugin` の直接継承、`CancellationToken` を受け取るメソッド、`Deduction` を返す `Deduce`、添字に代入してマスを確定するもの、`CellState.Filled`・`Empty` を使うもの、`Explain` を呼ぶもの）でコンパイルしたプラグインは実行 Worker に読み込めない（`artifact.api`）ので、書き直してスタジオでコンパイルし直してください。自作の完成判定・戦略も同じく、実行の開始時に最新のビルドを使います。

マスの状態は `CellState.Black`（黒）・`White`（白）・`Unknown`（未確定）で、記録の JSON でも `"black"`・`"white"`・`"unknown"` と書きます。名前を変えたとき（IndexedDB v7、バックアップ schemaVersion 4）に、保存済みの実行記録と実験は削除しました。問題の初期マスは新しい名前に直して残します。それより前のバックアップを読み込むと、問題とプラグインだけを取り込みます。

## 正当性を検証する

「問題」で **問題を検証** を押すと、入力中のヒントと初期マスで解なし・一意解・複数解・未判定を調べ、見つけた解を終了盤面として表示します（一意解ならその解、複数解なら 2 つの例）。探索は最大 10 秒で打ち切り（その場合は未判定）、検証中の「中止」で止められます。ラインの問題では、そのラインのヒントと初期マスだけで調べます（CLI の `puzzle` も同じ）。「記録」で履歴の手を選び、**第 n 手を検証** を押すと、その手の直前の盤面で各割当が強制されるかを調べます。開始盤面の手番は 0 です。「反例を見る」で反対の割当を含む完成盤面を開けます。

記録の判定と反例は手番ごとに保存され、バックアップにも含まれます。問題編集中の判定は「検証レポートを書き出す」で保存できます。検証器は明示操作で起動する専用 Worker で動きます。既定の探索予算は 1 回につき 2 秒・100 万回です。

### CLI

プロジェクト直下で実行します。結果は標準出力に JSON で出ます。

```sh
dotnet run --project src/Cli -- puzzle tests/Engine.Tests/Fixtures/cross-5.json
dotnet run --project src/Cli -- run tests/Engine.Tests/Fixtures/cross-5.json > trace.json
dotnet run --project src/Cli -- verify trace.json
```

`run` はプラグイン 0 個で推論します。`verify` は保存済み履歴の開始盤面と全手を後処理します。例として `verify trace.json 1 5000 2000000` は第 1 手だけを 5 秒・200 万回の上限で検証します。各手の予算は独立しています。

ブラウザと同じ条件でプラグインを再実行するには、「実験広場」で開いた実行記録の JSON と「設定」のバックアップを用意します。下のコマンドはバックアップにあるプラグインのソースをローカルでコンパイル・実行するため、自分が内容を確認したバックアップを指定してください。実行記録はプラグインを ID だけで記録するので、再実行にはバックアップにある各プラグインのビルド（番号付きの版を持つ古いバックアップでは最新の版）を使い、それが記録した実行と同じコードかは確かめません。`npm run build` が生成する参照 DLL でソースをコンパイルし直し、その結果がバックアップのビルドの成果物ハッシュと一致することは確かめます。Engine 0.6 以前の実行記録（プラグインの版とハッシュを含むもの）は表示・検証できますが、Engine の版が違うので再実行はできません。ネイティブ CLI のプラグイン実行は同一プロセスです。応答を返さないプラグインは Ctrl+C でプロセスを停止できます。

```sh
dotnet run --project src/Cli -- rerun trace.json --trusted-backup backup.json
```

## ネイティブテスト

```sh
dotnet test --project tests/Engine.Tests
dotnet test --project tests/Validator.Tests
```

xUnit v3（Microsoft Testing Platform）で、受入試験 A01〜A04、第5段階の回帰テスト、API リファレンスと公開型の一致テストを含む 129 ケースと、検証器の 11 ケース（全列挙・生成テストを含む）を実行します。画面の型検査は `npm run check` です。履歴の再生（`ui/src/trace.ts`）、コンパイル記録・取り込み・実行制御（`ui/src/builds.ts`、`run.ts`）の単体テストは次のとおりです。

```sh
node --test tests/trace.test.mjs tests/audit-regression.test.mjs tests/outline.test.mjs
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
| ui/build.mjs | esbuild による配布用ビルド。`package.json` のバージョンを画面に埋め込み、改訂履歴を `dist/wwwroot/history/` に、ライセンス文を `dist/wwwroot/licenses/` に置く |
| .github/workflows | `verification.yml`（ネイティブテスト）と `pages.yml`（GitHub Pages へのデプロイ） |
| ui/history | 改訂履歴のページ（`index.html`・`history.css`・`history.js`。C/C++ Playground の改訂履歴と同じ作り） |
| tests/Engine.Tests | ネイティブの単体・受入テスト（フィクスチャのみ使用） |
| tests/*.js | Chrome 上の操作試験と計測 |
| plugins/human, plugins/ai | 人間・AI の推論プラグインの置き場所（現在は空） |

## GitHub Pages で公開する

`v1.2.0` のようなバージョンのタグ（`v` と 3 つの数字）を push したときだけ、`.github/workflows/pages.yml` がそのタグのコミットをまっさらな環境で `npm ci` と `npm run build` し、`dist/wwwroot` を GitHub Pages に公開します（<https://satoshi-numata.github.io/OekakiLogicLab/>）。ブランチへの push では、`main` も含めてビルドできることだけを確かめ、公開はしません。リポジトリの Settings → Pages の Source は「GitHub Actions」にし、Settings → Environments → `github-pages` の Deployment branches and tags はタグ `v*.*.*` だけを許可しておきます。

```sh
git tag v1.2.0
git push origin v1.2.0
```

タグはワークフロー（`pages.yml`）を含むコミットに付けます。それより前のコミットのタグ（`v1.0.0`・`v1.1.0`）を push しても公開されません。

- `dist/` はコミットしません。.NET は内容に応じたファイル名を作るので、手元の `dist/` に上書きでビルドすると古いファイルが残ります。公開するのはワークフローのビルドだけです。
- Jekyll は通しません（`_framework/` は Jekyll では公開されないため）。
- アプリの URL はすべて相対パスなので、`/OekakiLogicLab/` の下でそのまま動きます。
- GitHub Pages の応答は `Cache-Control: max-age=600` で、変えられません。デプロイの直後は、固定名のファイル（`index.html`、`dotnet-worker.js`、`_framework/dotnet.js` など）が最大 10 分ほど前の版のままになることがあります。
- 保存先の IndexedDB と localStorage は、閲覧した人のブラウザの `satoshi-numata.github.io` に属します。データは人ごとに別で、共有されません。

## ライセンス

Oekaki Logic Lab のソースコードは [MIT License](LICENSE) で公開しています（Copyright (c) 2026 Satoshi Numata）。

配布物（`dist/wwwroot`、GitHub Pages のサイト）には、次の第三者のソフトウェアが含まれます。それぞれの著作権表示とライセンスの全文は [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) にまとめ、`npm run build` で配布物の `licenses/` にも置きます。

| ソフトウェア | ライセンス | 配布物での使われ方 |
| --- | --- | --- |
| .NET Runtime 10.0.8 | MIT | WebAssembly の実行環境と基本ライブラリ（`_framework/`） |
| Roslyn（Microsoft.CodeAnalysis 5.0.0） | MIT | ブラウザ内での C# プラグインのコンパイル・補完・診断 |
| System.Composition 9.0.0、Humanizer.Core 2.14.1 | MIT | Roslyn の Workspaces が使う |
| React・React DOM 19.3.1 | MIT | 画面 |
| Monaco Editor 0.55.1 | MIT | コードエディタ（同梱の DOMPurify は Apache-2.0 または MPL-2.0） |
| Codicons | CC BY 4.0 | Monaco Editor のアイコンフォント（© Microsoft Corporation、改変なし） |
| Material Symbols 0.50.0 | Apache-2.0 | タブとボタンのアイコン（© Google） |

ビルドにだけ使うもの（esbuild・TypeScript・xUnit など）は配布物に含まれません。依存の正確な版は `package-lock.json` と各プロジェクトの `packages.lock.json` にあります。

## バージョンを上げる

1. `package.json` と `package-lock.json` の `version` を上げます（修正は 3 桁目、機能の追加は 2 桁目）。
2. `ui/history/index.html` の先頭（「1.0.0 より前の開発」より上）に、そのバージョンの `<section class="release">` を追加し、前のバージョンから「最新」の印と `open` を外します。
3. `npm run build` でビルドし直すと、画面上部の番号が変わります。
4. コミットしたら、そのコミットに `v` を付けたバージョンのタグ（例 `v1.2.0`）を付けて push すると、GitHub Pages に公開されます（「GitHub Pages で公開する」）。

## ブラウザ試験

静的配信を起動した状態で、Google Chrome と `playwright-cli`（検証版 0.1.25）を使います。プロジェクト直下から実行してください。

```sh
playwright-cli -s=oekaki-check open http://127.0.0.1:38471/ --browser=chrome
playwright-cli -s=oekaki-check run-code --filename=tests/browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/validator-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/plugin-roles-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/audit-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/studio-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/studio-selection-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/jump-menu-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/editor-settings-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/deduction-units-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/tags-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/line-puzzles-browser.js
playwright-cli -s=oekaki-check run-code --filename=tests/general-classes-browser.js
dotnet build src/Cli
node tests/cli-parity.mjs
node tests/cli-parity.mjs --roles
playwright-cli -s=oekaki-check run-code --filename=tests/measure.js
playwright-cli -s=oekaki-check close
```

操作試験（35 項目）と計測は、どちらも新しいブラウザコンテキスト（空の IndexedDB）を作って行うため、セッションに保存されたデータは変わりません。

第3段階の操作試験は、固定テストプラグインを使った記録・判定・バックアップを `.playwright-cli/phase3-*.json` に書き出します。CLI 一致試験はその 3 ファイルを入力にします。

第5段階の操作試験（`audit-browser.js`、8 項目）は、実行 Worker が成果物のハッシュを自分で照合すること、取り込みで既存の版を上書きしないこと、取り込み後のコンパイルが既存の版番号を再利用しないことを確かめます。

第6段階の操作試験（`studio-browser.js`、77 項目）は、スタジオの API リファレンス（カーソル追従・ホバー・F1・検索・例の挿入）、ウィンドウいっぱいの配置とペインの境界線（ドラッグ・折りたたみ・キーボード操作・再読み込み後の復元）、ファイルツリー形式のプラグイン一覧と新規作成ダイアログ（入力の検査・作成・フォルダーの開閉）、<kbd>⌘S</kbd>／<kbd>Ctrl+S</kbd> での自動保存の知らせ、Deduction の 2 つの単位（ダイアログ・ひな形・リファレンス・コンパイルの記録・`DeductionPlugin` を直接継承したときの説明）、一覧の行（アイコンとファイル名だけ）とごみ箱からの削除（確認ダイアログ）、ファイルとフォルダーの名前の変更（その場の入力欄・名前の検査・ソースのクラス名・取り消し）を確かめます。`jump-menu-browser.js`（11 項目）は、エディタの上の並び（左端のジャンプメニュー、右端の「実行」と「ビルド」）、ジャンプメニューの一覧（クラス・定数・変数・関数・TODO・FIXME）・絞り込み・キーボードとマウスでの移動・カーソルのある項目の印、⌘↩／Ctrl+Enter での実行（エディタに改行を入れない）を確かめます。`deduction-units-browser.js`（3 項目）は、ライン単位の Deduction が実行 Worker で行・列ごとに呼ばれること、行・列の外への書込みが `INVALID_DEDUCTION`（`write.bounds`）になることを確かめます。`line-puzzles-browser.js`（27 項目）は、ラインの問題の作成（長さとヒント 1 本・構造の検査・バッジ・ヒントの下の「絵を描いてヒントを作る」と初期マス・問題の JSON の書き出し・読み込みボタンがないこと）と問題の検証（複数解の 2 つの例・一意解の終了盤面）、推論の画面に出ないこと、スタジオでの実行（解答完了・各手の書込みと理由・手の選択・ソースを変えたときにビルドしてから実行すること・コンパイルエラーで前回のビルドが消え実行しないこと・形式違反・手詰まり）を確かめます。`tags-browser.js`（13 項目）は、推論タグが盤面に残ること、書込みごとの理由、`SetAnswer` で示したヒントが操作の説明とヒント欄の印に出ること、レイヤーの切替表示、1 操作ずつの再生、「試す」でのタグのプレビュー、タグの付け外しの繰り返しが手詰まりになること、不正なタグが `INVALID_DEDUCTION` になること、実行記録を確認のあとクリアできること、開始盤面の編集と分岐のボタンがないことを確かめます。`general-classes-browser.js`（32 項目）は、ダイアログの「なし（一般クラス）」から一般クラスを作れること（ひな形・アイコン・リファレンスの書き方）、一般クラスの「ビルド」がコンパイルだけを行いエラーの有無と名前の食い違いを示すこと、プラグインのビルドで一般クラスが一緒にコンパイルされ記録されること、一般クラスを変えるとプラグインが新しいコードでビルドし直されること、種類がソースの親クラスに従うこと（ヘルパーをプラグインとして作っても親クラスがなくエラーもなければ一般クラスになり呼び出し側のエラーが消えること・親クラスを書き換える途中では変わらないこと・推論でなくなったものが並びから外れること・ビルドでも合わせること）、一般クラスのエラーがそのファイルにだけ出てプラグインのビルドがその名前を示して止まることを確かめます。
