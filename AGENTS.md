# AGENTS.md — Oekaki Logic Lab 開発規則

AI エージェント（Codex・Claude Code など）向けの日常の遵守事項。長期仕様は [企画・技術設計書](docs/nonogram_reasoning_lab_project_spec.html)、スタジオの改善の記録は [第6段階報告書](docs/phase-6-report.html)、全体監査の結果は [第5段階報告書](docs/phase-5-report.html)、実験と統計は [第4段階報告書](docs/phase-4-report.html)、検証基盤は [第3段階報告書](docs/phase-3-report.html)、アプリの設計は [第2段階報告書](docs/phase-2-report.html)（エンジンと API は [第1段階報告書](docs/phase-1-report.html)）を参照する。

## 目的

人間が自ら実装するお絵描きロジック（Nonogram）の推論アルゴリズムを、独立して検証・組み合わせ・可視化できる実験装置を作る。高速な自動ソルバーを作ることではない。手詰まり（STALLED）は正当な観測結果である。

## 優先する方針

- **プラグインの開発ページ（スタジオ、`ui/src/pages/StudioPage.tsx`）がこのアプリの主画面である。** 人間が推論を発案・実装・試す場所なので、ここをもっと分かりやすく拡充することを最も重要な作業とする。
- **プラグイン API のドキュメントを、スタジオから分かりやすく参照できるようにする。** プラグインが使える公開型（`OekakiLogic.Api`・`OekakiLogic.PluginContracts`）の説明と使用例を、エディタを離れずに引けるようにする。説明は `ui/src/reference/plugin-api.json` にあり、公開型を変えたらここも更新する（`ApiReferenceTests` が一致を確かめる）。

## 守ること

- `plugins/human/` の推論の発案・実装は人間が行う。AI は許可なく作成・修正しない。人間がベースラインを固定し、明示的に依頼するまで新しい推論を提案しない。
- 基盤確認用のプラグインは `tests/` 内のフィクスチャ（固定の割当・テスト内の答え）に限り、推論ロジックを書かない。既定の推論の並びに入れない。
- `src/Contracts`（`OekakiLogic.Api`）は人間とAIで合意した公開 API。配置候補の生成・強制マス抽出・ヒント照合など解法に当たる処理を入れない。公開型を変えるときは理由・移行方法を示して承認を得る（`ArchitectureTests` の一覧も更新）。
- エンジンはヒントと既知の盤面以外からマスを確定しない。プラグインが 0 個なら盤面は不変。完全探索への自動フォールバックは禁止。
- 検証ソルバー（第3段階）は独立プロジェクトとし、Engine・Contracts・プラグインから参照しない。正解・配置候補・確定マスを推論側へ返さない。
- 例外・矛盾・タイムアウト・制限・未検証を区別して記録する。
- 未信頼コードを安全に実行できると主張しない。Worker は暴走を止めるための分離で、セキュリティ境界ではない。
- 取り込んだ（第三者の）コードを自動でコンパイル・実行しない。取り込んだプラグインは、人がスタジオでコンパイルするまで実行に使わない。
- UI（`ui/src`）にマスの推論やヒント照合を書かない。問題の構造検査は Contracts（コンパイラ Worker 経由）に任せる。
- プラグインに版はない。各プラグインは最後に成功したビルド（`PluginRecord.build`）だけを持ち、次のビルドで置き換わる（前回のビルドを削除してからコンパイルする。`ui/src/pluginBuild.ts`）。スタジオでも実験広場でも、実行の前にソースが前回のビルドから変わったプラグインをビルドし直し、実行中の推論が使うプラグインがビルドし直されたらその推論をリセットする。だから実行には常に最新のビルドが使われ、コードの版やハッシュは表示も記録もしない（実行記録はプラグインの ID と役割だけを持つ）。実行 Worker は読み込む成果物のハッシュを自分で計算して照合する。
- 検証の判定で実行結果や記録の状態を書き換えない。

## 構成と依存方向

| 場所 | 役割 | 参照してよいもの |
| --- | --- | --- |
| `src/Contracts` | 公開 API（盤面・推論・プラグイン契約） | BCL のみ |
| `src/PluginContracts` | Deduction・Completion・Strategy の公開契約 | Contracts |
| `src/Engine` | 実行方式・標準の完成判定と戦略・構造検査・履歴・JSON | Contracts、PluginContracts |
| `src/Runtime` | .NET WebAssembly。コンパイラ Worker（Roslyn、プラグインは実行しない）と実行 Worker（ロード・セッション） | Contracts、Engine |
| `src/Validator` | 独立検証。Engine の履歴を読み、独自の行列制約で検査 | Contracts、Engine |
| `src/ValidatorBrowser`、`src/Cli` | 検証 Worker とネイティブ CLI | Validator、Contracts、Engine |
| `ui/src` | React ＋ TypeScript の画面、IndexedDB、Worker クライアント | — |
| `tests/Engine.Tests` | xUnit v3（ネイティブ） | Contracts、Engine |
| `tests/*.js` | Chrome 上の操作試験と計測 | — |

プラグイン API は最新の版（`Plugin.ApiVersion`）だけを扱い、以前の版の契約や互換の経路は残さない。プラグインのコンパイル参照は `OekakiLogic.PluginContracts`・`OekakiLogic.Api`・`System.Runtime`・`System.Collections`・`System.Linq` だけ（`src/Runtime/Runtime.csproj` の `PublishPluginReferences`）。Engine はプラグインから参照できない。

## コマンド

```sh
dotnet test --project tests/Validator.Tests # 検証器・全列挙照合
dotnet test --project tests/Engine.Tests          # ネイティブテスト
npm run check                           # TypeScript の型検査
node --test tests/trace.test.mjs tests/audit-regression.test.mjs tests/outline.test.mjs # 履歴の再生、コンパイル記録・取込・実行制御、ジャンプメニューの一覧の単体テスト
npm run build                           # dist/ を再生成（NuGet はロックファイル固定）
npm start                               # http://127.0.0.1:38471/
```

ブラウザ試験は README の手順（`playwright-cli`、専用セッション名）で行い、作ったセッションだけを閉じる。`tests/browser.js` のテスト用プラグインは固定の答え・故障を返すだけのものに限る。IndexedDB のスキーマを変えるときは `DB_VERSION` を上げ、既存データを消さない移行を書く。依存の追加・版変更はロックファイル（`packages.lock.json`、`package-lock.json`）を更新し、`Directory.Packages.props` で版を管理する。

## バージョン

バージョンは `package.json` の `version`（1.0.0 から）。上げるときは `package-lock.json` も合わせ、改訂履歴（`ui/history/index.html`）の先頭にそのバージョンの変更を利用者向けの言葉で書く（手順は README の「バージョンを上げる」）。

## 段階の終わりに

実装した機能、テスト結果、未解決点、仕様からの変更、次の作業を `docs/phase-N-report.html` にまとめる。
