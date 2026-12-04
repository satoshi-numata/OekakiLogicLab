namespace OekakiLogic.Engine.Tests;

// Test-only fixtures. None of these performs Nonogram reasoning: they return hard-coded assignments,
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
    public static PluginBinding Fixture(string id, IAlgorithm algorithm) => new("fixture." + id, "0.0.1", algorithm);
}

/// <summary>Yields the same hard-coded deductions on every call.</summary>
internal sealed class FixedDeductions(params Deduction[] deductions) : IAlgorithm
{
    public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken) => deductions;
}

/// <summary>Never deduces anything.</summary>
internal sealed class Silent : IAlgorithm
{
    public int Calls { get; private set; }

    public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken)
    {
        Calls++;
        return [];
    }
}

/// <summary>Delegates to a lambda written in the test.</summary>
internal sealed class Scripted(Func<IReadOnlyBoard, CancellationToken, IEnumerable<Deduction>> infer) : IAlgorithm
{
    public Scripted(Func<IReadOnlyBoard, IEnumerable<Deduction>> infer) : this((board, _) => infer(board)) { }

    public int Calls { get; private set; }

    public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken)
    {
        Calls++;
        return infer(board, cancellationToken);
    }
}

/// <summary>Copies an answer key written in the test, one unknown cell per deduction (row-major).</summary>
internal sealed class AnswerKey(string[] answer) : IAlgorithm
{
    public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken)
    {
        for (var y = 0; y < board.Height; y++)
        for (var x = 0; x < board.Width; x++)
        {
            if (board[x, y] != CellState.Unknown) continue;
            var state = answer[y][x] == '#' ? CellState.Filled : CellState.Empty;
            yield return new Deduction([new CellAssignment(x, y, state)], new Evidence([], [], "answer key fixture"));
        }
    }
}

/// <summary>A clock that only moves when the test (or a fixture plugin) advances it.</summary>
internal sealed class ManualTime : TimeProvider
{
    private long ticks;

    public override long TimestampFrequency => TimeSpan.TicksPerSecond;

    public override long GetTimestamp() => ticks;

    public void Advance(TimeSpan by) => ticks += by.Ticks;
}

internal static class Make
{
    public static Deduction Fill(params (int X, int Y)[] cells) =>
        new([.. cells.Select(c => new CellAssignment(c.X, c.Y, CellState.Filled))], new Evidence([], [], "fixture"));

    public static Deduction Blank(params (int X, int Y)[] cells) =>
        new([.. cells.Select(c => new CellAssignment(c.X, c.Y, CellState.Empty))], new Evidence([], [], "fixture"));
}
