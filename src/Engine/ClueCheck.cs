using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>
/// 確定済みの行・列がヒントと一致するかを調べる純粋な検査。盤面を変更せず、未確定マスについては何も推論しない。
/// プラグインには公開しない（Contracts に置かない）。
/// </summary>
public static class ClueCheck
{
    /// <summary>行・列のマスがすべて確定しているか。</summary>
    public static bool IsComplete(IReadOnlyLine line)
    {
        ArgumentNullException.ThrowIfNull(line);
        for (var i = 0; i < line.Length; i++)
            if (line[i] == CellState.Unknown) return false;
        return true;
    }

    /// <summary>すべて確定した行・列の黒ブロック列がヒントと一致するか。未確定マスがあれば例外。</summary>
    public static bool Matches(IReadOnlyLine line)
    {
        ArgumentNullException.ThrowIfNull(line);
        var clues = line.Clues;
        var block = 0;
        var run = 0;
        for (var i = 0; i <= line.Length; i++)
        {
            var state = i < line.Length ? line[i] : CellState.Empty;
            if (state == CellState.Unknown)
                throw new InvalidOperationException($"{line.Id} には未確定のマスがあります。");
            if (state == CellState.Filled)
            {
                run++;
                continue;
            }
            if (run == 0) continue;
            if (block >= clues.Count || clues[block] != run) return false;
            block++;
            run = 0;
        }
        return block == clues.Count;
    }

    /// <summary>確定済みでヒントと一致しない行・列を、行→列の順に返す。</summary>
    public static IReadOnlyList<LineRef> FindViolations(IReadOnlyBoard board, IEnumerable<LineRef>? lines = null)
    {
        ArgumentNullException.ThrowIfNull(board);
        var result = new List<LineRef>();
        foreach (var id in lines ?? board.Lines.Select(l => l.Id))
        {
            var line = board.GetLine(id);
            if (IsComplete(line) && !Matches(line)) result.Add(id);
        }
        return result;
    }
}
