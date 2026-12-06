using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>A cell of a line puzzle known at the start: its position (0-based) and state.</summary>
public readonly record struct LineCell(int Position, CellState State);

/// <summary>
/// A puzzle of one line: its length, its clues and the cells known at the start. It has no columns, so it is solved
/// from its own clues alone, by a line-unit Deduction (the studio runs one on it; see <see cref="LineRun"/>).
/// </summary>
public sealed class LinePuzzle
{
    private IReadOnlyList<PuzzleIssue>? issues;

    /// <summary>Makes a line puzzle. The collections are copied.</summary>
    public LinePuzzle(int length, IEnumerable<int> clues, IEnumerable<LineCell>? initialCells = null)
    {
        ArgumentNullException.ThrowIfNull(clues);
        Length = length;
        Clues = Array.AsReadOnly(clues.ToArray());
        InitialCells = Array.AsReadOnly(initialCells is null ? [] : initialCells.ToArray());
    }

    /// <summary>The number of cells.</summary>
    public int Length { get; }

    /// <summary>The clues, left to right (empty: no black cell).</summary>
    public IReadOnlyList<int> Clues { get; }

    /// <summary>The cells known at the start.</summary>
    public IReadOnlyList<LineCell> InitialCells { get; }

    /// <summary>Whether it has no structural issue.</summary>
    public bool IsValid => Validate().Count == 0;

    /// <summary>Structural issues (like <see cref="Puzzle.Validate"/>; whether the line has a solution is not checked).</summary>
    public IReadOnlyList<PuzzleIssue> Validate() => issues ??= Array.AsReadOnly(FindIssues().ToArray());

    /// <summary>
    /// The board a run uses: one row with these clues. Its columns carry clues only so that the board is well formed
    /// (one black cell in each of the first columns, as many as the clues need); a line-unit Deduction is shown the row
    /// alone and never sees them, and the run checks the row only.
    /// </summary>
    internal Board ToBoard()
    {
        if (!IsValid) throw new InvalidOperationException("ラインの問題に構造上の不備があります。");
        var black = Clues.Sum();
        var columns = Enumerable.Range(0, Length).Select(x => x < black ? new[] { 1 } : Array.Empty<int>());
        var initial = InitialCells.Select(c => new CellAssignment(c.Position, 0, c.State));
        return Board.Create(new Puzzle(Length, 1, [Clues], columns, initial));
    }

    private List<PuzzleIssue> FindIssues()
    {
        var found = new List<PuzzleIssue>();
        if (Length is < 1 or > Puzzle.MaxDimension)
            found.Add(new("line.length", $"ラインの長さ {Length} は 1 ～ {Puzzle.MaxDimension} の範囲外です。"));
        var ok = true;
        foreach (var clue in Clues)
        {
            if (clue >= 1) continue;
            found.Add(new("clue.value", $"ヒント {clue} は 1 以上の整数にしてください（黒マスがなければヒントは空）。"));
            ok = false;
        }
        var needed = Clues.Sum(c => (long)c) + Math.Max(Clues.Count - 1, 0);
        if (ok && Length >= 1 && needed > Length)
            found.Add(new("clue.length", $"ヒントには最低 {needed} マス必要ですが、ラインの長さは {Length} です。"));
        var seen = new HashSet<int>();
        foreach (var (position, state) in InitialCells)
        {
            var cell = new Cell(position, 0);
            if (state is not (CellState.Black or CellState.White))
                found.Add(new("initial.state", $"初期マス（{position + 1} マス目）の状態 {state} は使えません。黒か白を指定してください。") { Cell = cell });
            if ((uint)position >= (uint)Math.Max(Length, 0))
                found.Add(new("initial.bounds", $"初期マスの位置 {position + 1} マス目はラインの外です。") { Cell = cell });
            else if (!seen.Add(position))
                found.Add(new("initial.duplicate", $"初期マス（{position + 1} マス目）が重複しています。") { Cell = cell });
        }
        return found;
    }
}

/// <summary>Runs a line-unit Deduction on a <see cref="LinePuzzle"/>.</summary>
public static class LineRun
{
    /// <summary>
    /// A session that calls the plugin's <c>DeduceLine</c> on the line alone (given as row 0, <c>LineRef.Row(0)</c>)
    /// under the standard rules: each call that changes the line is a step; the run is SOLVED when every cell is known
    /// and matches the clues, CONTRADICTION when it does not, STALLED when a call changes nothing.
    /// </summary>
    public static ReasoningSession Start(LinePuzzle puzzle, PluginBinding plugin, EngineOptions? options = null, TimeProvider? timeProvider = null)
    {
        ArgumentNullException.ThrowIfNull(puzzle);
        ArgumentNullException.ThrowIfNull(plugin);
        if (plugin.Algorithm is not LineDeductionPlugin)
            throw new ArgumentException("ラインの問題を解けるのはライン単位の Deduction（LineDeductionPlugin）だけです。", nameof(plugin));
        return ReasoningSession.ForLine(puzzle.ToBoard(), plugin, options, timeProvider);
    }
}
