namespace OekakiLogic.Engine.Tests;

// Test-only fixtures. None of these performs Nonogram reasoning: they write hard-coded assignments,
// read an answer key written in the test, or follow a script. They are never part of an experiment set.

internal static class Puzzles
{
    public static Puzzle Cross5() => new(5, 5,
        [[1], [3], [5], [3], [1]],
        [[1], [3], [5], [3], [1]]);

    public static readonly string[] Cross5Answer =
    [
        "xx#xx",
        "x###x",
        "#####",
        "x###x",
        "xx#xx",
    ];

    // 1 x 10 board whose single row has the clue 7 (design document A03).
    public static Puzzle Line10Clue7() => new(10, 1,
        [[7]],
        [[1], [1], [1], [1], [1], [1], [1], [], [], []]);

    // 2 x 2 with every clue 1: two solutions (design document A09).
    public static Puzzle Ambiguous2() => new(2, 2, [[1], [1]], [[1], [1]]);

    public static Puzzle AllEmpty(int width, int height) => new(width, height,
        Enumerable.Repeat(Array.Empty<int>(), height),
        Enumerable.Repeat(Array.Empty<int>(), width));
}

/// <summary>Builds a fixture binding with a fixed id and version.</summary>
internal static class Bind
{
    public static PluginBinding Fixture(string id, IDeductionPlugin algorithm) => new("fixture." + id, "0.0.1", algorithm);
}

//// <summary>Writes the same hard-coded cells on every call.</summary>
internal sealed class FixedWrites(params CellAssignment[] writes) : IDeductionPlugin
{
    public void Infer(IBoard board)
    {
        foreach (var (cell, state) in writes) board.SetAnswer(cell, state);
    }
}

/// <summary>Never writes anything.</summary>
internal sealed class Silent : IDeductionPlugin
{
    public int Calls { get; private set; }

    public void Infer(IBoard board) => Calls++;
}

/// <summary>Delegates to a lambda written in the test.</summary>
internal sealed class Scripted(Action<IBoard> infer) : IDeductionPlugin
{
    public int Calls { get; private set; }

    public void Infer(IBoard board)
    {
        Calls++;
        infer(board);
    }
}

/// <summary>A line-unit fixture that delegates each line to a lambda written in the test.</summary>
internal sealed class ScriptedLine(Action<ILine> infer) : LineDeductionPlugin
{
    public int Calls { get; private set; }

    public override void InferLine(ILine line)
    {
        Calls++;
        infer(line);
    }
}

/// <summary>Copies an answer key written in the test: the first unknown cell (row-major) per call.</summary>
internal sealed class AnswerKey(string[] answer) : IDeductionPlugin
{
    public void Infer(IBoard board)
    {
        for (var y = 0; y < board.Height; y++)
        for (var x = 0; x < board.Width; x++)
        {
            if (board[x, y] != CellState.Unknown) continue;
            board.SetAnswer(x, y, answer[y][x] == '#' ? CellState.Filled : CellState.Empty);
            board.Explain("answer key fixture");
            return;
        }
    }
}

// <summary>A clock that only moves when the test (or a fixture plugin) advances it.</summary>
internal sealed class ManualTime : TimeProvider
{
    private long ticks;

    public override long TimestampFrequency => TimeSpan.TicksPerSecond;

    public override long GetTimestamp() => ticks;

    public void Advance(TimeSpan by) => ticks += by.Ticks;
}

internal static class Make
{
    public static CellAssignment[] Fill(params (int X, int Y)[] cells) =>
        [.. cells.Select(c => new CellAssignment(c.X, c.Y, CellState.Filled))];

    public static CellAssignment[] Blank(params (int X, int Y)[] cells) =>
        [.. cells.Select(c => new CellAssignment(c.X, c.Y, CellState.Empty))];

    /// <summary>Cross5 with its center already black.</summary>
    public static Puzzle CrossWithCenter() =>
        new(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Filled)]);
}
