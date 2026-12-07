import { Icon, type IconName } from '../components/Icon';

// The top page (#/): what Oekaki Logic Lab is for, how to get going, and how to write a plugin. The code samples show
// how to read and write through the plugin API only; they hold no reasoning (the reasoning is the user's to devise).

const SOURCE_URL = 'https://github.com/satoshi-numata/OekakiLogicLab';

const lineSample = `using System;
using System.Collections.Generic;
using System.Linq;
using OekakiLogic.Api;

public class MyLineRule : LineDeductionPlugin
{
    // 一覧と「推論の並び」に出る、このプラグインの特徴
    public override string Describe()
    {
        return "行・列を 1 本ずつ見て、確実に分かるマスを決める";
    }

    // エンジンが行を上から、次に列を左から、1 本ずつ渡してくる
    public override void DeduceLine(ILine line)
    {
        IReadOnlyList<int> clues = line.Clues; // 「3 1」なら [3, 1]。空なら黒マスなし
        int length = line.Length;              // マスの数

        for (var i = 0; i < length; i++)
        {
            if (line[i] != CellState.Unknown) continue; // 確定済みのマスは飛ばす

            // ここに自分の推論を書く。確実に言えるときだけ書き込む
            if (IsSurelyBlack(line, i))
                line.SetAnswer(i, CellState.Black, 0, "1 つ目のヒントから黒");
        }
    }

    private static bool IsSurelyBlack(ILine line, int i)
    {
        return false; // ← あなたの推論
    }
}`;

const boardSample = `public class MyBoardRule : BoardDeductionPlugin
{
    public override void Deduce(IBoard board)
    {
        for (var y = 0; y < board.Height; y++)
        {
            ILine row = board.GetRow(y);           // y 行目（ヒントは row.Clues）
            for (var x = 0; x < board.Width; x++)
            {
                CellState state = board[x, y];     // 読むだけ（Black・White・Unknown）
                ILine column = board.GetColumn(x); // x 列目
                // 行と列の両方を見て分かったときだけ書く。例:
                // board.SetAnswer(x, y, CellState.White, Axis.Row, 0, "理由");
            }
        }
    }
}`;

const writeSample = `line.SetAnswer(i, CellState.White);                  // 白に確定（ヒントの番号・理由は省略できる）
line.SetAnswer(i, CellState.Black, 0, "理由");       // 1 つ目のヒント（line.Clues[0]）から黒に確定
line.SetTag(i, 0, "A");                              // レイヤー 0 に推論タグ（消すなら null）
string? tag = line.GetTag(i, 0);                     // 前の呼出しやほかのプラグインのタグを読む
Log($"{line.Id}: ヒント {string.Join(",", line.Clues)}"); // 実行結果と履歴に出るログ
throw new InvalidOperationException("前提が崩れた");   // 続けられないとき（プラグイン例外で終わる）`;

const flow: { icon: IconName; title: string; route: string; link: string; text: string }[] = [
  { icon: 'grid_on', title: '問題を用意する', route: 'puzzles', link: '問題の作成',
    text: '行・列のヒントを入れるか、下絵を描いてヒントを作ります。見本の問題も入っています。1 本だけのラインの問題も作れます。' },
  { icon: 'code', title: 'プラグインを書く', route: 'studio', link: 'プラグインの開発',
    text: '「新しいプラグイン」で親クラスを選ぶと C# のひな形が開きます。推論を書いて「ビルド」（⌘B / Ctrl+B）します。' },
  { icon: 'science', title: '実験広場で動かす', route: 'lab', link: '実験広場',
    text: '「推論の並び」でプラグインを有効にし、「1 手進める」か「実行」で進めます。盤面の下に、いま動いたプラグインが出ます。' },
  { icon: 'history', title: '1 手ずつ見返す', route: 'lab', link: '実験広場',
    text: '履歴で各手の書込み・理由・元にしたヒント・ログを確かめます。終わった実行は記録に残り、あとから再生・検証できます。' },
];

const roles: [string, string, string][] = [
  ['LineDeductionPlugin', 'DeduceLine(ILine line)', '行・列を 1 本ずつ受け取り、その中のマスを確定する推論。まずはここから。'],
  ['BoardDeductionPlugin', 'Deduce(IBoard board)', '盤面全体を見て、行と列をまたぐ推論を書く。'],
  ['CompletionPlugin', 'Check(IReadOnlyBoard board)', '盤面が完成か・矛盾かを判定する（既定は BasicCompletion）。'],
  ['StrategyPlugin', 'SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining)', '次にどの推論を試すかを選ぶ（既定は BasicStrategy）。'],
];

const endings: [string, string][] = [
  ['SOLVED（解答完了）', 'すべてのマスが確定し、ヒントと一致した。'],
  ['STALLED（手詰まり）', 'どのプラグインも盤面を変えられなかった。推論の力の限界を示す、大切な観察結果です。'],
  ['INVALID_DEDUCTION（推論の形式違反）', '確定済みのマスを別の色にした、範囲外に書いた、など。'],
  ['PLUGIN_ERROR（プラグイン例外）', 'プラグインが例外を投げた。その呼出しの書込みは捨てられます。'],
  ['TIMEOUT・LIMIT_REACHED・CANCELLED', '時間切れ・手数などの制限に達した・停止した。'],
];

export function HomePage() {
  return (
    <div className="home">
      <section className="home-hero">
        <h1>人が考えた推論で、お絵描きロジックを解く実験室</h1>
        <p>Oekaki Logic Lab は、紙とペンで行うお絵描きロジック（Nonogram）の推論を C# のプラグインとして書き、その組合せで何が解け、どこで手詰まりになるかを 1 手ずつ観察するための実験環境です。速く解く自動ソルバーを作ることが目的ではありません。アプリが自分でマスを決めることはなく、盤面を進めるのはあなたの書いた推論だけです。</p>
        <div className="home-actions">
          <a className="home-button primary" href="#/studio"><Icon name="code" />プラグインを書く</a>
          <a className="home-button" href="#/lab"><Icon name="science" />実験広場を開く</a>
          <a className="home-button" href="#/puzzles"><Icon name="grid_on" />問題を作る</a>
        </div>
        <p className="home-note">インストールは要りません。C# のコンパイラーと実行環境はブラウザーの中（WebAssembly）で動き、データもこのブラウザーの中に保存されます。推奨は Mac・Windows の Google Chrome です。</p>
        <p className="home-source">
          <Icon name="code" />
          <span>このアプリのソースコードは GitHub で公開しています（MIT ライセンス）：<a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">{SOURCE_URL}</a></span>
        </p>
      </section>

      <section className="home-section" aria-labelledby="home-flow">
        <h2 id="home-flow">はじめての流れ</h2>
        <ol className="home-flow">
          {flow.map((s, i) => (
            <li key={s.title}>
              <span className="home-step">{i + 1}</span>
              <h3><Icon name={s.icon} />{s.title}</h3>
              <p>{s.text}</p>
              <a href={`#/${s.route}`}>{s.link}へ</a>
            </li>
          ))}
        </ol>
      </section>

      <section className="home-section" aria-labelledby="home-kinds">
        <h2 id="home-kinds">プラグインの種類</h2>
        <p>プラグインは 1 つの C# のクラスで、次のどれか 1 つを親クラスにします。ファイル名がクラス名になります。推論を書くのは最初の 2 つ（Deduction）です。親クラスを書き換えると、ファイルの種類もそれに合わせて変わります。</p>
        <div className="home-table-wrap">
          <table className="home-table">
            <thead><tr><th>親クラス</th><th>書くメソッド</th><th>役割</th></tr></thead>
            <tbody>
              {roles.map(([base, method, role]) => (
                <tr key={base}><td><code>{base}</code></td><td><code>{method}</code></td><td>{role}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>計算の部品は、親クラスなしの「一般クラス」にまとめられます。どのプラグインからも <code>Helpers.Total(line.Clues)</code> のように呼べます。</p>
      </section>

      <section className="home-section" aria-labelledby="home-code">
        <h2 id="home-code">コードの書き方</h2>
        <div className="home-columns">
          <div>
            <h3>ライン単位の推論の形</h3>
            <p><code>DeduceLine</code> は 1 本の行・列を受け取ります。<code>line.Clues</code> でヒントを、<code>line[i]</code> でマスの今の状態を読み、確実に分かったマスだけを <code>line.SetAnswer</code> で書き込みます。盤面全体は見えません。</p>
            <ul className="home-points">
              <li>盤面を変えた 1 回の呼出しが <strong>1 手</strong>です。何も書かずに戻れば「この盤面では何も言えない」という意味になります。</li>
              <li>書込みには、元にした<strong>ヒントの番号</strong>（<code>Clues</code> の 0 始まりの添字）と<strong>理由</strong>を添えられます。履歴とマスのツールチップに出ます。</li>
              <li>確定済みのマスを別の色にしたり、範囲外に書いたりすると、その場で実行が「推論の形式違反」で終わります。</li>
            </ul>
          </div>
          <pre className="home-code" aria-label="ライン単位のプラグインの例"><code>{lineSample}</code></pre>
        </div>
        <div className="home-columns">
          <div>
            <h3>ボード単位の推論の形</h3>
            <p><code>Deduce</code> は盤面全体を受け取ります。<code>board.GetRow(y)</code>・<code>board.GetColumn(x)</code> で行・列を、<code>board[x, y]</code> でマスを読みます。<code>board.Rows</code>・<code>board.Columns</code>・<code>board.Lines</code> で全部をたどれます。</p>
            <p>ボード単位で書くときは、ヒントの番号に行か列かを添えます（<code>Axis.Row</code>・<code>Axis.Column</code>）。<code>board.GetRow(y)</code> が返す行に <code>SetAnswer</code> で書くこともできます。</p>
          </div>
          <pre className="home-code" aria-label="ボード単位のプラグインの例"><code>{boardSample}</code></pre>
        </div>
        <h3>書込み・タグ・ログの早見表</h3>
        <pre className="home-code wide" aria-label="書込み・タグ・ログの例"><code>{writeSample}</code></pre>
        <p>推論タグは、マスに付ける短い文字列のメモです（レイヤーは 0〜7 の 8 枚）。呼出しが終わっても盤面に残るので、推論の途中結果を次の呼出しやほかのプラグインに渡せます。<code>Console</code> は使えないので、途中の値を見たいときは <code>Log</code> を使います。</p>
      </section>

      <section className="home-section" aria-labelledby="home-tips">
        <h2 id="home-tips">プラグインの開発で役立つこと</h2>
        <ul className="home-tips">
          <li><strong>API リファレンス</strong>：プラグインの一覧の下にあります。カーソルを API の名前に置いて <kbd>F1</kbd> を押すと、その説明に移ります。説明の例はエディターに挿入できます。</li>
          <li><strong>入力補完と整形</strong>：<kbd>Ctrl</kbd>+<kbd>Space</kbd> で補完、<kbd>Shift</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd> で整形。下書きは自動で保存されます。</li>
          <li><strong>ラインの問題でその場で試す</strong>：ライン単位のプラグインは、エディターの下の ▶（<kbd>⌘</kbd>+<kbd>↩</kbd> / <kbd>Ctrl</kbd>+<kbd>Enter</kbd>）で、ラインの問題をすぐに解かせて、手ごとの書込みと理由を確かめられます。</li>
          <li><strong>いつも最新のビルドで実行</strong>：ソースを変えたプラグインは、実行の前に自動でビルドし直されます。ビルドに失敗すると実行されず、「ビルド結果」にエラーが出ます。</li>
          <li><strong>「試す」</strong>：実験広場の推論の並びにある「試す」で、盤面を変えずに、そのプラグインが今の盤面で何を書くかを見られます。</li>
        </ul>
      </section>

      <section className="home-section" aria-labelledby="home-endings">
        <h2 id="home-endings">実行の終わり方</h2>
        <dl className="home-endings">
          {endings.map(([status, meaning]) => (
            <div key={status}><dt>{status}</dt><dd>{meaning}</dd></div>
          ))}
        </dl>
        <p className="home-note">問題が解けたかどうかとは別に、各手の書込みが本当にヒントから強制されるかは、推論とは独立した検証器で確かめられます（実験広場の記録から）。変更の内容は<a href="history/index.html" target="oekaki-logic-lab-history">改訂履歴</a>にあります。</p>
      </section>
    </div>
  );
}
