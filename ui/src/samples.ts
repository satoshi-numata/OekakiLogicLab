// Sample puzzles added to an empty database, and the skeleton for a new plugin or general class.
// The skeleton deduces nothing: reasoning plugins are written by the person (see plugins/human/README.md).
import { cluesFromPicture, now } from './model';
import type { FileKind, PuzzleRecord } from './types';

const picture = (rows: string[]) => cluesFromPicture(rows.map(r => [...r].map(c => c === '#')));

function sample(id: string, title: string, rows: string[], tags: string[]): PuzzleRecord {
  const { rowClues, columnClues } = picture(rows);
  const time = now();
  return {
    id, title, width: rows[0].length, height: rows.length, rowClues, columnClues, initialCells: [], tags, createdAt: time, updatedAt: time,
  };
}

export const samplePuzzles = (): PuzzleRecord[] => [
  sample('sample-cross', '十字', ['..#..', '.###.', '#####', '.###.', '..#..'], ['サンプル']),
  sample('sample-house', '家', ['...#...', '..###..', '.#####.', '#######', '.#...#.', '.#.#.#.', '.#.#.#.'], ['サンプル']),
  sample('sample-ambiguous', '複数解の例', ['#.', '.#'], ['サンプル', '複数解']),
];

/** A new plugin's source. The class name must be the plugin's file name. */
export function pluginTemplate(className = 'MyDeduction', kind: FileKind = 'board') {
  if (kind === 'class') return `using System;
using System.Collections.Generic;
using System.Linq;
using OekakiLogic.Api;

// 一般クラスのひな形。親クラスを持たないクラスで、ヘルパー関数などをまとめ、どのプラグインからも使える。
// 「ビルド」でコンパイルしてエラーがないか確かめられる（実行用のコードは作らない）。プラグインをビルドするときに、すべての一般クラスが一緒にコンパイルされる。
public static class ${className}
{
    // 例: プラグインから ${className}.Total(line.Clues) のように呼ぶ。
    // public static int Total(IReadOnlyList<int> clues) => clues.Sum();
}
`;
  if (kind === 'completion') return `using System.Linq;
using OekakiLogic.Api;

public class ${className} : CompletionPlugin
{
    public override string Describe()
    {
        return "このプラグインの特徴";
    }

    public override CompletionStatus Check(IReadOnlyBoard board)
    {
        // ヒントと盤面を調べて Complete、Incomplete、Contradiction を返します。
        return CompletionStatus.Incomplete;
    }
}
`;
  if (kind === 'strategy') return `using System.Collections.Generic;
using System.Linq;
using OekakiLogic.Api;

public class ${className} : StrategyPlugin
{
    public override string Describe()
    {
        return "このプラグインの特徴";
    }

    public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining)
    {
        // remaining はこの盤面でまだ試していない推論の ID です。
        return remaining.Count > 0 ? remaining[0] : null;
    }
}
`;
  if (kind === 'line') return `using System;
using System.Collections.Generic;
using System.Linq;
using OekakiLogic.Api;

// ライン単位の推論プラグインのひな形。行・列を 1 本ずつ受け取り、その行・列のマスを確定し、推論タグを書き込める。
// 書いた内容は呼出しが終わると盤面に反映され、一手になる。このままでは何も書かないので、実行すると STALLED（手詰まり）になる。
public class ${className} : LineDeductionPlugin
{
    public override string Describe()
    {
        return "このプラグインの特徴";
    }

    public override void DeduceLine(ILine line)
    {
        // ヒントは line.Clues で読む（黒のかたまりの長さを左から・上から順に並べたもの。空なら黒マスなし）。例:
        // IReadOnlyList<int> clues = line.Clues; // 「3 1」なら [3, 1]
        // var count = line.Clues.Count;          // ヒントの個数
        // var first = line.Clues[0];             // 1 つ目のヒント（Count が 0 のときは読めない）
        // line.Id はこの行・列（LineRef.Row(y)・LineRef.Column(x)）、line.Length はマスの数
        for (var i = 0; i < line.Length; i++)
        {
            // 自分の推論を書く。成立したときだけ盤面に書き込む。例:
            // line.SetAnswer(i, CellState.White);             // 白に確定（黒なら CellState.Black）
            // line.SetAnswer(i, CellState.Black, 0, "理由"); // 1 つ目のヒント（line.Clues[0]）から黒に確定。理由は履歴に出る
            // line.SetTag(i, 0, "1");                         // レイヤー 0 に推論タグ（呼出しの後も残る。消すなら null）
            // Log($"{i} 番目のマスを調べた");                 // 実行結果と履歴に出るログ（盤面は変えない）
            // 前提が崩れて続けられないときは例外を投げる。例:
            // throw new InvalidOperationException("理由");
        }
    }
}
`;
  return `using System;
using System.Collections.Generic;
using System.Linq;
using OekakiLogic.Api;

// ボード単位の推論プラグインのひな形。盤面全体を読み、複数の行・列にまたがる推論も書ける。
// 書いた内容は呼出しが終わると盤面に反映され、一手になる。このままでは何も書かないので、実行すると STALLED（手詰まり）になる。
public class ${className} : BoardDeductionPlugin
{
    public override string Describe()
    {
        return "このプラグインの特徴";
    }

    public override void Deduce(IBoard board)
    {
        // 行・列のヒントは各行・各列の Clues で読む（黒のかたまりの長さを左から・上から順に並べたもの。空なら黒マスなし）。例:
        // IReadOnlyList<int> rowClues = board.GetRow(y).Clues;       // y 行目のヒント（「3 1」なら [3, 1]）
        // IReadOnlyList<int> columnClues = board.GetColumn(x).Clues; // x 列目のヒント
        // var count = board.GetRow(y).Clues.Count;                   // y 行目のヒントの個数
        // 盤面の大きさは board.Width・board.Height、行は board.Rows、列は board.Columns
        foreach (var line in board.Lines)
        {
            // line.Clues がこの行・列（line.Id）のヒント。例: var first = line.Clues[0]; // 1 つ目（Count が 0 のときは読めない）
            // 自分の推論を書く。成立したときだけ盤面に書き込む。例:
            // line.SetAnswer(0, CellState.White);             // 白に確定（黒なら CellState.Black）
            // line.SetAnswer(0, CellState.Black, 0, "理由"); // この行・列の 1 つ目のヒントから黒に確定。理由は履歴に出る
            // line.SetTag(0, 0, "1");                         // レイヤー 0 に推論タグ（呼出しの後も残る。消すなら null）
            // Log($"{line.Id} を調べた");                     // 実行結果と履歴に出るログ（盤面は変えない）
            // 前提が崩れて続けられないときは例外を投げる。例:
            // throw new InvalidOperationException("理由");
        }
    }
}
`;
}
