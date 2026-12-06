using System.Diagnostics;
using OekakiLogic.Api;

namespace OekakiLogic.Validator;

// States are prefixes of the shortest matching line (# runs separated by one x).
// Extra whites loop before a run or after the final run. A suffix shorter than
// the remaining mandatory symbols can never reach an accepting state.
internal sealed class LineMachine
{
    private readonly int[] white;
    private readonly int[] black;
    private readonly int end;

    public LineMachine(IReadOnlyList<int> clues)
    {
        end = clues.Sum() + Math.Max(0, clues.Count - 1);
        white = Enumerable.Repeat(-1, end + 1).ToArray();
        black = Enumerable.Repeat(-1, end + 1).ToArray();
        var state = 0;
        for (var group = 0; group < clues.Count; group++)
        {
            if (group > 0) { white[state] = state + 1; state++; }
            white[state] = state;
            for (var i = 0; i < clues[group]; i++, state++) black[state] = state + 1;
        }
        white[end] = end;
    }

    public int Advance(int state, bool filled, int remaining)
    {
        var next = (filled ? black : white)[state];
        return next >= 0 && end - next <= remaining ? next : -1;
    }
}

public sealed record SearchLimits(int TimeMs = 2000, int MaxNodes = 1_000_000);

internal sealed class SearchBudget(SearchLimits limits)
{
    private readonly Stopwatch clock = Stopwatch.StartNew();
    public int Nodes { get; private set; }
    public string? Reason { get; private set; }

    public bool Visit()
    {
        if (clock.Elapsed.TotalMilliseconds >= limits.TimeMs) Reason = "TIMEOUT";
        else if (Nodes >= limits.MaxNodes) Reason = "NODE_LIMIT";
        if (Reason != null) return false;
        Nodes++;
        return true;
    }
}

// Iterative depth-first traversal. At each cell both line states are recovered
// from its left and upper neighbours. No candidate lists or recursive call stack.
// A line puzzle has no columns: its single row is the only constraint.
internal sealed class ExactSearch
{
    private readonly LineMachine[] rows;
    private readonly LineMachine[]? columns;
    private readonly int width, height;
    private readonly string start;
    private readonly char[] path;
    private readonly byte[] nextChoice;
    private readonly int[] rowState, colState;

    public ExactSearch(Board board)
        : this(board.Width, board.Height, board.Puzzle.RowClues, board.Puzzle.ColumnClues, string.Concat(board.ToRows())) { }

    /// <summary>Rows (and columns, unless null) with their clues; <paramref name="start"/> is row-major # x . .</summary>
    public ExactSearch(int width, int height, IEnumerable<IReadOnlyList<int>> rowClues, IEnumerable<IReadOnlyList<int>>? columnClues, string start)
    {
        this.width = width;
        this.height = height;
        rows = rowClues.Select(c => new LineMachine(c)).ToArray();
        columns = columnClues?.Select(c => new LineMachine(c)).ToArray();
        this.start = start;
        path = new char[start.Length];
        nextChoice = new byte[start.Length];
        rowState = new int[start.Length];
        colState = new int[start.Length];
    }

    public List<string> Find(int count, SearchBudget budget, int fixedIndex = -1, char forced = '.')
    {
        List<string> found = [];
        int pos = 0;
        nextChoice[0] = 0;
        while (pos >= 0)
        {
            if (nextChoice[pos] == 2) { pos--; continue; }
            if (!budget.Visit()) break;
            bool filled = nextChoice[pos]++ == 1;
            char mark = filled ? '#' : 'x';
            if (start[pos] != '.' && start[pos] != mark || pos == fixedIndex && mark != forced) continue;
            int x = pos % width, y = pos / width;
            rowState[pos] = rows[y].Advance(x == 0 ? 0 : rowState[pos - 1], filled, width - x - 1);
            if (rowState[pos] < 0) continue;
            if (columns is not null)
            {
                colState[pos] = columns[x].Advance(y == 0 ? 0 : colState[pos - width], filled, height - y - 1);
                if (colState[pos] < 0) continue;
            }
            path[pos] = mark;
            if (pos + 1 == path.Length)
            {
                found.Add(new string(path));
                if (found.Count == count) break;
            }
            else nextChoice[++pos] = 0;
        }
        return found;
    }
}
