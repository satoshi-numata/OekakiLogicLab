namespace OekakiLogic.Engine.Tests;

public sealed class CoordinateTests
{
    [Fact]
    public void Row_positions_run_left_to_right_and_column_positions_top_to_bottom()
    {
        Assert.Equal(new Cell(3, 1), LineRef.Row(1).CellAt(3));
        Assert.Equal(new Cell(1, 3), LineRef.Column(1).CellAt(3));
    }

    [Fact]
    public void Lines_read_the_same_cells_as_the_board_indexer()
    {
        var board = Board.Parse(Puzzles.Cross5(), "#x...\n.#...\n..x..\n.....\n....#");
        foreach (var line in board.Lines)
            for (var i = 0; i < line.Length; i++)
                Assert.Equal(board[line.ToCell(i)], line[i]);
        Assert.Equal(CellState.Empty, board.GetRow(0)[1]);
        Assert.Equal(CellState.Empty, board.GetColumn(1)[0]);
        Assert.Equal(CellState.Filled, board.GetColumn(4)[4]);
    }

    [Fact]
    public void Lines_enumerate_rows_then_columns_with_their_clues()
    {
        var puzzle = new Puzzle(3, 2, [[1], [1, 1]], [[1], [], [2]]);
        var board = Board.Create(puzzle);
        Assert.Equal(
            [LineRef.Row(0), LineRef.Row(1), LineRef.Column(0), LineRef.Column(1), LineRef.Column(2)],
            board.Lines.Select(l => l.Id));
        Assert.Equal([1, 1], board.GetRow(1).Clues);
        Assert.Empty(board.GetColumn(1).Clues);
        Assert.Equal([2], board.GetLine(LineRef.Column(2)).Clues);
        Assert.Equal(3, board.GetRow(0).Length);
        Assert.Equal(2, board.GetColumn(0).Count);
    }

    [Fact]
    public void Lines_support_linq_and_map_positions_to_cells()
    {
        var board = Board.Parse(Puzzles.Cross5(), "#x#..\n.....\n.....\n.....\n.....");
        var row = board.GetRow(0);
        Assert.Equal(2, row.Count(s => s == CellState.Filled));
        Assert.Equal(new Cell(3, 0), row.ToCell(3));
        Assert.Equal(new Cell(0, 3), board.GetColumn(0).ToCell(3));
    }

    [Fact]
    public void Tags_are_immutable_per_board_and_validated()
    {
        var board = Board.Create(Puzzles.Cross5());
        var tagged = board.WithTags([new(new Cell(1, 2), 0, "1"), new(new Cell(1, 2), 7, "end"), new(new Cell(3, 3), 0, "")]);
        Assert.False(board.HasTags);
        Assert.Null(board.GetTag(1, 2, 0));
        Assert.Equal("1", tagged.GetTag(1, 2, 0));
        Assert.Equal("1", tagged.GetRow(2).GetTag(1, 0));
        Assert.Equal("end", tagged.GetColumn(1).GetTag(2, 7));
        Assert.Equal(2, tagged.Tags.Count());
        Assert.True(tagged.HasSameCells(board));
        Assert.False(tagged.HasSameTags(board));
        var cleared = tagged.WithTags([new(new Cell(1, 2), 0, null), new(new Cell(1, 2), 7, null)]);
        Assert.False(cleared.HasTags);
        Assert.True(cleared.HasSameTags(board));
        // Setting cells keeps the tags.
        Assert.Equal("1", tagged.With(new CellAssignment(0, 0, CellState.Empty)).GetTag(1, 2, 0));
        Assert.Throws<ArgumentOutOfRangeException>(() => board.GetTag(0, 0, Board.LayerCount));
        Assert.Throws<ArgumentOutOfRangeException>(() => board.WithTags([new(new Cell(0, 0), -1, "a")]));
        Assert.Throws<ArgumentOutOfRangeException>(() => board.WithTags([new(new Cell(5, 0), 0, "a")]));
        Assert.Throws<ArgumentException>(() => board.WithTags([new(new Cell(0, 0), 0, new string('a', Board.MaxTagLength + 1))]));
        Assert.Throws<ArgumentException>(() => board.WithTags([new(new Cell(0, 0), 0, "a\tb")]));
    }

    [Fact]
    public void Out_of_range_reads_throw()
    {
        var board = Board.Create(Puzzles.Cross5());
        Assert.Throws<ArgumentOutOfRangeException>(() => board[5, 0]);
        Assert.Throws<ArgumentOutOfRangeException>(() => board[0, -1]);
        Assert.Throws<ArgumentOutOfRangeException>(() => board.GetRow(5));
        Assert.Throws<ArgumentOutOfRangeException>(() => board.GetRow(0)[5]);
        Assert.Throws<ArgumentOutOfRangeException>(() => board.GetLine(new LineRef((Axis)9, 0)));
        Assert.False(board.Contains(new Cell(-1, 0)));
        Assert.True(board.Contains(new Cell(4, 4)));
    }
}

public sealed class BoardTests
{
    [Fact]
    public void Create_applies_only_the_initial_cells()
    {
        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues,
            [new CellAssignment(2, 2, CellState.Filled), new CellAssignment(0, 0, CellState.Empty)]);
        var board = Board.Create(puzzle);
        Assert.Equal("x....\n.....\n..#..\n.....\n.....", board.ToString());
        Assert.Equal(23, board.UnknownCount);
        Assert.False(board.IsComplete);
    }

    [Fact]
    public void With_returns_a_new_board_and_leaves_the_original_unchanged()
    {
        var before = Board.Create(Puzzles.Cross5());
        var after = before.With([new CellAssignment(1, 0, CellState.Empty), new CellAssignment(2, 0, CellState.Filled)]);
        Assert.Equal(".....", before.ToRows()[0]);
        Assert.Equal(".x#..", after.ToRows()[0]);
        Assert.Same(before.Puzzle, after.Puzzle);
        Assert.Equal(25, before.UnknownCount);
        Assert.Equal(23, after.UnknownCount);
    }

    [Fact]
    public void With_rejects_non_monotone_changes_without_partial_application()
    {
        var board = Board.Create(Puzzles.Cross5()).With(new CellAssignment(0, 0, CellState.Filled));
        Assert.Throws<InvalidOperationException>(() =>
            board.With([new CellAssignment(1, 1, CellState.Filled), new CellAssignment(0, 0, CellState.Empty)]));
        Assert.Throws<ArgumentException>(() => board.With(new CellAssignment(1, 1, CellState.Unknown)));
        Assert.Throws<ArgumentOutOfRangeException>(() => board.With(new CellAssignment(5, 0, CellState.Empty)));
        Assert.Equal("#....", board.ToRows()[0]);
        Assert.Equal(".....", board.ToRows()[1]);
        Assert.Equal(CellState.Filled, board.With(new CellAssignment(0, 0, CellState.Filled))[0, 0]);
    }

    [Fact]
    public void Text_round_trips()
    {
        var text = "#x...\n.#...\n..x..\n.....\n....#";
        var board = Board.Parse(Puzzles.Cross5(), text);
        Assert.Equal(text, board.ToString());
        Assert.True(board.HasSameCells(Board.Parse(board.Puzzle, board.ToRows())));
        Assert.Throws<FormatException>(() => Board.Parse(Puzzles.Cross5(), "#x?..\n.....\n.....\n.....\n....."));
        Assert.Throws<FormatException>(() => Board.Parse(Puzzles.Cross5(), "....\n.....\n.....\n.....\n....."));
        Assert.Throws<FormatException>(() => Board.Parse(Puzzles.Cross5(), "....."));
    }

    [Fact]
    public void Puzzle_copies_its_inputs()
    {
        var row = new List<int> { 1 };
        var rows = new List<IEnumerable<int>> { row };
        var initial = new List<CellAssignment> { new(0, 0, CellState.Filled) };
        var puzzle = new Puzzle(1, 1, rows, [[1]], initial);
        row.Add(9);
        rows.Add([3]);
        initial.Clear();
        Assert.Equal([1], puzzle.RowClues[0]);
        Assert.Single(puzzle.RowClues);
        Assert.Single(puzzle.InitialCells);
        Assert.Throws<NotSupportedException>(() => ((IList<int>)puzzle.RowClues[0])[0] = 5);
    }
}

public sealed class PuzzleValidationTests
{
    public static TheoryData<string, Puzzle> Invalid => new()
    {
        { "size.width", new Puzzle(0, 1, [[]], []) },
        { "size.height", new Puzzle(1, 101, Enumerable.Repeat(Array.Empty<int>(), 101), [[]]) },
        { "clues.row-count", new Puzzle(2, 2, [[1]], [[1], []]) },
        { "clues.column-count", new Puzzle(2, 2, [[1], []], [[1]]) },
        { "clue.value", new Puzzle(2, 1, [[0]], [[], []]) },
        { "clue.value", new Puzzle(2, 1, [[-1]], [[], []]) },
        { "clue.length", new Puzzle(3, 1, [[2, 1]], [[1], [1], [1]]) },
        { "clues.total", new Puzzle(2, 2, [[1], [1]], [[1], []]) },
        { "initial.bounds", new Puzzle(1, 1, [[1]], [[1]], [new CellAssignment(1, 0, CellState.Filled)]) },
        { "initial.state", new Puzzle(1, 1, [[1]], [[1]], [new CellAssignment(0, 0, CellState.Unknown)]) },
        { "initial.duplicate", new Puzzle(1, 1, [[1]], [[1]], [new CellAssignment(0, 0, CellState.Filled), new CellAssignment(0, 0, CellState.Filled)]) },
    };

    [Theory]
    [MemberData(nameof(Invalid))]
    public void Structural_problems_are_reported_and_block_board_creation(string code, Puzzle puzzle)
    {
        Assert.Contains(code, puzzle.Validate().Select(i => i.Code));
        Assert.False(puzzle.IsValid);
        var error = Assert.Throws<PuzzleException>(() => Board.Create(puzzle));
        Assert.Contains(code, error.Issues.Select(i => i.Code));
    }

    [Fact]
    public void Valid_puzzles_have_no_issues()
    {
        Assert.Empty(Puzzles.Cross5().Validate());
        Assert.Empty(Puzzles.Line10Clue7().Validate());
        Assert.Empty(Puzzles.AllEmpty(3, 4).Validate());
        Assert.Empty(new Puzzle(100, 100, Enumerable.Repeat(new[] { 100 }, 100), Enumerable.Repeat(new[] { 100 }, 100)).Validate());
    }

    [Fact]
    public void Issues_point_at_the_line()
    {
        var issue = Assert.Single(new Puzzle(3, 1, [[2, 1]], [[1], [1], [1]]).Validate());
        Assert.Equal(LineRef.Row(0), issue.Line);
    }
}
