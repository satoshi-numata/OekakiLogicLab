using System.Text.Json;
using OekakiLogic.Api;
using OekakiLogic.Engine;

namespace OekakiLogic.Validator;

public sealed record CellVerdict(int X, int Y, string State, string Status, int? Witness);
public sealed record ValidationReport(string OracleVersion, int Revision, string Multiplicity,
    int SolutionsFound, string Status, string? Reason, SearchLimits Limits, int Nodes,
    IReadOnlyList<CellVerdict> Cells, IReadOnlyList<string[]> Witnesses)
{
    /// <summary>
    /// For a check of a board alone (a puzzle or a run's start, no claims): the solutions found, at most two, as rows of
    /// # and x. One for a unique solution, two examples for several, none when there is none or none was found in time.
    /// Empty for a step's check, whose witnesses are the counterexamples.
    /// </summary>
    public IReadOnlyList<string[]> Solutions { get; init; } = [];
}

public static class Oracle
{
    public const string Version = "exact-dfs-v1";
    private const int WitnessCellLimit = 1_000_000;
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // Revision zero checks the recorded start. Revision n checks step n on board n-1.
    public static ValidationReport Check(RunTrace trace, int revision, SearchLimits limits)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(revision);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(revision, trace.Steps.Count);
        if (trace.InitialBoard is null)
            return new(Version, revision, "NOT_CHECKED", 0, "NOT_CHECKED", "NO_BOARD", limits, 0, [], []);
        if (revision == 0) return Check(trace.InitialBoard, [], limits);
        var step = trace.Steps[revision - 1];
        return Check(trace.BoardAt(revision - 1), [.. step.Changes, .. step.AlreadyKnown], limits, revision);
    }

    /// <summary>
    /// Checks a line puzzle: the number of ways its line can be filled from its clues and initial cells alone (it has no
    /// columns), with the solutions found. A line with structural issues is NOT_CHECKED.
    /// </summary>
    public static ValidationReport CheckLine(LinePuzzle line, SearchLimits limits)
    {
        ArgumentNullException.ThrowIfNull(line);
        if (!line.IsValid) return new(Version, 0, "NOT_CHECKED", 0, "NOT_CHECKED", "INVALID_PUZZLE", limits, 0, [], []);
        var start = new char[line.Length];
        System.Array.Fill(start, '.');
        foreach (var (position, state) in line.InitialCells) start[position] = state == CellState.Black ? '#' : 'x';
        var search = new ExactSearch(line.Length, 1, [line.Clues], null, new string(start));
        var budget = new SearchBudget(limits);
        var solutions = search.Find(2, budget);
        return new(Version, 0, Multiplicity(solutions, budget), solutions.Count, Multiplicity(solutions, budget) switch
        {
            "NONE" => "UNSAT_PRESTATE", "UNKNOWN" when solutions.Count == 0 => "UNKNOWN", _ => "SAT",
        }, budget.Reason, limits, budget.Nodes, [], [])
        { Solutions = solutions.Select(s => new[] { s }).ToArray() };
    }

    private static string Multiplicity(List<string> solutions, SearchBudget budget) =>
        solutions.Count == 2 ? "MULTIPLE" : budget.Reason != null ? "UNKNOWN" : solutions.Count == 1 ? "UNIQUE" : "NONE";

    public static ValidationReport Check(Board board, IReadOnlyList<CellAssignment> claims, SearchLimits limits, int revision = 0)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(limits.TimeMs);
        ArgumentOutOfRangeException.ThrowIfNegative(limits.MaxNodes);
        var budget = new SearchBudget(limits);
        var search = new ExactSearch(board);
        var solutions = search.Find(2, budget);
        var multiplicity = Multiplicity(solutions, budget);
        // The solutions themselves, before witness searches add more: shown for a board checked alone.
        var shown = claims.Count == 0 ? solutions.Select(s => Rows(s, board.Width)).ToArray() : [];
        var baseStatus = multiplicity switch {
            "NONE" => "UNSAT_PRESTATE", "UNKNOWN" when solutions.Count == 0 => "UNKNOWN", _ => "SAT"
        };
        var reason = budget.Reason;
        List<CellVerdict> cells = [];
        List<string[]> witnesses = [];
        Dictionary<string, int> witnessIds = [];
        foreach (var (cell, state) in claims)
        {
            if (!board.Contains(cell) || state is not (CellState.Black or CellState.White))
                throw new ArgumentException("検証する割当の座標または状態が不正です。");
            var index = cell.Y * board.Width + cell.X;
            var opposite = state == CellState.Black ? 'x' : '#';
            int? witness = null;
            string status = baseStatus;
            if (baseStatus == "SAT")
            {
                var example = solutions.FirstOrDefault(s => s[index] == opposite);
                if (example == null && multiplicity != "UNIQUE" && board[cell] == CellState.Unknown && reason == null)
                {
                    if ((long)(solutions.Count + 1) * board.Width * board.Height > WitnessCellLimit)
                        reason = "WITNESS_LIMIT";
                    else
                    {
                        example = search.Find(1, budget, index, opposite).FirstOrDefault();
                        if (example != null) solutions.Add(example);
                        reason = budget.Reason;
                    }
                }
                if (example != null)
                {
                    status = "REFUTED";
                    if (!witnessIds.TryGetValue(example, out var id))
                    {
                        id = witnesses.Count;
                        witnesses.Add(Rows(example, board.Width));
                        witnessIds.Add(example, id);
                    }
                    witness = id;
                }
                else status = multiplicity == "UNIQUE" || board[cell] != CellState.Unknown || reason == null ? "PROVEN" : "UNKNOWN";
            }
            cells.Add(new(cell.X, cell.Y, state == CellState.Black ? "black" : "white", status, witness));
        }
        string overall = baseStatus;
        if (cells.Count > 0 && baseStatus == "SAT")
            overall = cells.Any(c => c.Status == "REFUTED") ? "REFUTED" : cells.Any(c => c.Status == "UNKNOWN") ? "UNKNOWN" : "PROVEN";
        return new(Version, revision, multiplicity, Math.Min(2, solutions.Count), overall, reason, limits, budget.Nodes, cells, witnesses) { Solutions = shown };
    }

    private static string[] Rows(string cells, int width) =>
        Enumerable.Range(0, cells.Length / width).Select(y => cells.Substring(y * width, width)).ToArray();
}
