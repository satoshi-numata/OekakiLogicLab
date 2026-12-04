using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>構造検査の結果。論理的な正しさは検査しない。</summary>
public sealed record DeductionCheck
{
    /// <summary>形式違反（なければ null）。</summary>
    public DeductionError? Error { get; init; }

    /// <summary>新たに確定するマス（返された順）。</summary>
    public IReadOnlyList<CellAssignment> Changes { get; init; } = [];

    /// <summary>既に同じ値だったマス。</summary>
    public IReadOnlyList<CellAssignment> AlreadyKnown { get; init; } = [];

    /// <summary>不変の複製にした根拠（形式違反がなければ）。</summary>
    public Evidence? Evidence { get; init; }

    /// <summary>形式違反がなく、新しいマスを 1 つ以上含むか。</summary>
    public bool IsProgress => Error is null && Changes.Count > 0;
}

/// <summary>推論の形式違反。</summary>
/// <param name="Code">機械判定用のコード。</param>
/// <param name="Message">人間向けの説明。</param>
/// <param name="Cell">関係するマス（あれば）。</param>
public sealed record DeductionError(string Code, string Message, Cell? Cell = null);

/// <summary>
/// プラグインが返した <see cref="Deduction"/> の構造検査。座標・状態・既知値との衝突・重複・根拠の形式を確認する。
/// ヒントに照らした正しさ（論理的妥当性）は検査しない。
/// </summary>
public static class DeductionChecker
{
    /// <summary>board に対して deduction を検査する。プラグインが後から元のリストを変えても影響しないよう、結果は複製する。</summary>
    public static DeductionCheck Check(Board board, Deduction? deduction)
    {
        ArgumentNullException.ThrowIfNull(board);
        if (deduction is null) return Fail("deduction.null", "null の推論が返されました。");
        // Snapshot first: plugin-owned lists could otherwise change between check and apply.
        var assignments = deduction.Assignments?.ToArray();
        var evidence = deduction.Evidence;
        if (assignments is null) return Fail("deduction.assignments-null", "Assignments が null です。");
        if (evidence is null) return Fail("evidence.null", "Evidence が null です。根拠を指定してください。");
        var evidenceCells = evidence.Cells?.ToArray();
        var evidenceLines = evidence.Lines?.ToArray();
        if (evidenceCells is null) return Fail("evidence.cells-null", "Evidence.Cells が null です。なければ空にしてください。");
        if (evidenceLines is null) return Fail("evidence.lines-null", "Evidence.Lines が null です。なければ空にしてください。");
        if (evidence.Explanation is null) return Fail("evidence.explanation-null", "Evidence.Explanation が null です。");
        if (assignments.Length == 0) return Fail("deduction.empty", "確定するマスが 0 件の推論は一手として認められません。");

        var seen = new HashSet<Cell>();
        var changes = new List<CellAssignment>();
        var known = new List<CellAssignment>();
        foreach (var assignment in assignments)
        {
            var (cell, state) = assignment;
            if (state is not (CellState.Filled or CellState.Empty))
                return Fail("deduction.state", $"{cell} を {state} にはできません。黒か白だけを確定できます。", cell);
            if (!board.Contains(cell))
                return Fail("deduction.bounds", $"{cell} は盤面（{board.Width} × {board.Height}）の外です。", cell);
            if (!seen.Add(cell))
                return Fail("deduction.duplicate", $"{cell} が同じ一手の中で重複しています。", cell);
            var current = board[cell];
            if (current == CellState.Unknown) changes.Add(assignment);
            else if (current == state) known.Add(assignment);
            else return Fail("deduction.conflict", $"{cell} は既に {current} なので {state} にはできません。", cell);
        }
        foreach (var cell in evidenceCells)
            if (!board.Contains(cell))
                return Fail("evidence.cell-bounds", $"根拠のマス {cell} は盤面の外です。", cell);
        foreach (var line in evidenceLines)
        {
            var length = line.Axis switch { Axis.Row => board.Height, Axis.Column => board.Width, _ => -1 };
            if (length < 0) return Fail("evidence.line-axis", $"根拠の行・列 {line} の Axis が未定義です。");
            if ((uint)line.Index >= (uint)length) return Fail("evidence.line-bounds", $"根拠の {line} は盤面の外です。");
        }
        return new DeductionCheck
        {
            Changes = changes.AsReadOnly(),
            AlreadyKnown = known.AsReadOnly(),
            Evidence = new Evidence(Array.AsReadOnly(evidenceCells), Array.AsReadOnly(evidenceLines), evidence.Explanation),
        };
    }

    private static DeductionCheck Fail(string code, string message, Cell? cell = null) =>
        new() { Error = new DeductionError(code, message, cell) };
}
