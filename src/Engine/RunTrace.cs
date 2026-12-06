using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>
/// 実行の記録。初期盤面と順序付きの差分（<see cref="Step"/>）から、任意の時点の盤面（タグを含む）を再生できる。
/// 再生ではプラグインを一切実行しない。
/// </summary>
/// <param name="Puzzle">問題。</param>
/// <param name="InitialBoard">開始時の盤面（入力異常なら null）。</param>
/// <param name="Plugins">有効なプラグイン（優先順）。</param>
/// <param name="Options">実行の制限。</param>
/// <param name="Status">記録時点の状態。</param>
/// <param name="Termination">終了理由。</param>
/// <param name="Steps">受理した手。</param>
public sealed record RunTrace(
    Puzzle Puzzle,
    Board? InitialBoard,
    IReadOnlyList<PluginRef> Plugins,
    EngineOptions Options,
    RunStatus Status,
    Termination? Termination,
    IReadOnlyList<Step> Steps)
{
    /// <summary>実行方式。</summary>
    public string Strategy { get; init; } = EngineInfo.Strategy;

    /// <summary>エンジンの版。</summary>
    public string EngineVersion { get; init; } = EngineInfo.Version;

    /// <summary>プラグイン API の版。</summary>
    public int ApiVersion { get; init; } = Plugin.ApiVersion;

    /// <summary>最後の手のあとに書かれたログ（実行を終えた呼出しのものなど）。各手のログは <see cref="Step.Logs"/>。</summary>
    public IReadOnlyList<LogEntry> Logs { get; init; } = [];

    /// <summary>リビジョン revision（0 = 開始時）の盤面を再生する。</summary>
    public Board BoardAt(int revision)
    {
        if (InitialBoard is null) throw new InvalidOperationException("入力異常の記録には盤面がありません。");
        ArgumentOutOfRangeException.ThrowIfNegative(revision);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(revision, Steps.Count);
        return Replay.Apply(InitialBoard, Steps.Take(revision));
    }

    /// <summary>最後の盤面。</summary>
    public Board? FinalBoard => InitialBoard is null ? null : BoardAt(Steps.Count);
}

/// <summary>記録された手を盤面に再適用する。プラグインは実行しない。</summary>
public static class Replay
{
    /// <summary>initial に steps を順に適用した盤面。記録と盤面が食い違えば <see cref="ReplayException"/>。</summary>
    public static Board Apply(Board initial, IEnumerable<Step> steps)
    {
        ArgumentNullException.ThrowIfNull(initial);
        ArgumentNullException.ThrowIfNull(steps);
        var board = initial;
        foreach (var step in Boards(initial, steps)) board = step;
        return board;
    }

    /// <summary>各手を適用した直後の盤面を順に返す（開始時の盤面は含まない）。</summary>
    public static IEnumerable<Board> Boards(Board initial, IEnumerable<Step> steps)
    {
        ArgumentNullException.ThrowIfNull(initial);
        ArgumentNullException.ThrowIfNull(steps);
        var board = initial;
        var expected = 1;
        foreach (var step in steps)
        {
            if (step.Number != expected)
                throw new ReplayException($"手番 {expected} の位置に手番 {step.Number} の記録があります。");
            var changes = step.Changes;
            var tags = step.TagChanges;
            if (changes.Count == 0 && tags.Count == 0)
                throw new ReplayException($"手番 {step.Number} にマスの確定もタグの変化もありません。");
            // The engine records each cell once per step (later writes of the same value are not operations),
            // so a duplicate means the record was not produced by it.
            var seen = new HashSet<Cell>();
            foreach (var assignment in changes.Concat(step.AlreadyKnown))
            {
                if (!seen.Add(assignment.Cell))
                    throw new ReplayException($"手番 {step.Number} で {assignment.Cell} が重複しています。");
            }
            foreach (var change in changes)
            {
                if (!board.Contains(change.Cell) || board[change.Cell] != CellState.Unknown)
                    throw new ReplayException($"手番 {step.Number} の {change.Cell} は未確定ではないため再生できません。");
            }
            // A clue must be one of the clues of a line through the cell.
            foreach (var operation in step.Operations.OfType<CellOperation>())
            {
                if (operation.Clue is not { } clue || !board.Contains(operation.Cell)) continue;
                var through = clue.Line.Axis switch
                {
                    Axis.Row => clue.Line.Index == operation.Cell.Y,
                    Axis.Column => clue.Line.Index == operation.Cell.X,
                    _ => false,
                };
                if (!through || (uint)clue.Index >= (uint)board.GetLine(clue.Line).Clues.Count)
                    throw new ReplayException($"手番 {step.Number} の {operation.Cell} が示すヒント（{clue.Line} の {clue.Index} 番）はこのマスの行・列にありません。");
            }
            foreach (var known in step.AlreadyKnown)
            {
                if (!board.Contains(known.Cell) || board[known.Cell] != known.State)
                    throw new ReplayException($"手番 {step.Number} の既知マス {known.Cell} が記録と一致しません。");
            }
            Board next;
            try
            {
                next = board.With(changes).WithTags(tags);
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                throw new ReplayException($"手番 {step.Number} を再生できません: {ex.Message}");
            }
            if (changes.Count == 0 && next.HasSameTags(board))
                throw new ReplayException($"手番 {step.Number} はタグを書き換えていますが、盤面は変わっていません。");
            board = next;
            expected++;
            yield return board;
        }
    }
}

/// <summary>記録が盤面と整合せず再生できない。</summary>
public sealed class ReplayException(string message) : Exception(message);
