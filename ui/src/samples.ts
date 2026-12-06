// Sample puzzles added to an empty database, and the skeleton for a new plugin.
// The skeleton deduces nothing: reasoning plugins are written by the person (see plugins/human/README.md).
import { cluesFromPicture, now } from './model';
import type { PluginKind, PuzzleRecord } from './types';

const picture = (rows: string[]) => cluesFromPicture(rows.map(r => [...r].map(c => c === '#')));

function sample(id: string, title: string, rows: string[], tags: string[]): PuzzleRecord {
  const { rowClues, columnClues } = picture(rows);
  const time = now();
  return {
    id, title, width: rows[0].length, height: rows.length, rowClues, columnClues, initialCells: [],
    source: { kind: 'original', license: 'CC0-1.0', author: 'Oekaki Logic Lab' }, tags, createdAt: time, updatedAt: time,
  };
}

export const samplePuzzles = (): PuzzleRecord[] => [
  sample('sample-cross', '十字', ['..#..', '.###.', '#####', '.###.', '..#..'], ['サンプル']),
  sample('sample-house', '家', ['...#...', '..###..', '.#####.', '#######', '.#...#.', '.#.#.#.', '.#.#.#.'], ['サンプル']),
  sample('sample-ambiguous', '複数解の例', ['#.', '.#'], ['サンプル', '複数解']),
];

/** A new plugin's source. The class name must be the plugin's file name. */
export function pluginTemplate(className = 'MyDeduction', kind: PluginKind = 'board') {
  if (kind === 'completion') return `using System.Threading;
using OekakiLogic.Api;

public sealed class ${className} : CompletionPlugin
{
    public override string Describe() => "このプラグインの特徴";

    public override CompletionStatus Check(IReadOnlyBoard board, CancellationToken ct)
    {
        // ヒントと盤面を調べて Complete、Incomplete、Contradiction を返します。
        return CompletionStatus.Incomplete;
    }
}
`;
  if (kind === 'strategy') return `using System.Collections.Generic;
using System.Threading;
using OekakiLogic.Api;

public sealed class ${className} : StrategyPlugin
{
    public override string Describe() => "このプラグインの特徴";

    public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining, CancellationToken ct)
    {
        // remaining はこの盤面でまだ試していない推論の ID です。
        return remaining.Count > 0 ? remaining[0] : null;
    }
}
`;
  if (kind === 'line') return `using System.Collections.Generic;
using System.Threading;
using OekakiLogic.Api;

// ライン単位の推論プラグインのひな形。行・列を 1 本ずつ受け取り、その行・列のマスだけを確定できる。
// このままでは何も推論しないので、実行すると STALLED（手詰まり）になる。
public sealed class ${className} : LineDeductionPlugin
{
    public override string Describe() => "このプラグインの特徴";

    public override IEnumerable<Deduction> InferLine(IReadOnlyLine line, CancellationToken ct)
    {
        for (var i = 0; i < line.Count; i++)
        {
            ct.ThrowIfCancellationRequested();
            // 自分の推論を書く。成立したときだけ yield return する。例:
            // yield return new Deduction([line.Assign(i, CellState.Empty)], Evidence.FromLine(line.Id, "理由"));
        }
        yield break;
    }
}
`;
  return `using System.Collections.Generic;
using System.Threading;
using OekakiLogic.Api;

// ボード単位の推論プラグインのひな形。盤面全体を読み、複数の行・列にまたがる推論も書ける。
// このままでは何も推論しないので、実行すると STALLED（手詰まり）になる。
public sealed class ${className} : BoardDeductionPlugin
{
    public override string Describe() => "このプラグインの特徴";

    public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct)
    {
        foreach (var line in board.Lines)
        {
            ct.ThrowIfCancellationRequested();
            // 自分の推論を書く。成立したときだけ yield return する。例:
            // yield return new Deduction([line.Assign(0, CellState.Empty)], Evidence.FromLine(line.Id, "理由"));
        }
        yield break;
    }
}
`;
}
