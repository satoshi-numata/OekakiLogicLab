namespace OekakiLogic.Engine.Tests;

/// <summary>Line puzzles: one line with its clues, run by a line-unit Deduction alone. The fixtures copy answers written here.</summary>
public sealed class LineRunTests
{
    private static LinePuzzle Clue3In5(params LineCell[] initial) => new(5, [3], initial);

    /// <summary>Writes the answer written in the test, one cell per call, left to right.</summary>
    private static ScriptedLine OneCellPerCall(string answer) => new(line =>
    {
        for (var i = 0; i < line.Length; i++)
        {
            if (line.GetAnswer(i) != CellState.Unknown) continue;
            line.SetAnswer(i, answer[i] == '#' ? CellState.Black : CellState.White, reason: "fixture " + i);
            return;
        }
    });

    [Fact]
    public void Structure_is_checked_with_line_messages()
    {
        Assert.True(Clue3In5().IsValid);
        Assert.Equal(["line.length"], new LinePuzzle(0, []).Validate().Select(i => i.Code));
        Assert.Equal(["line.length"], new LinePuzzle(Puzzle.MaxDimension + 1, []).Validate().Select(i => i.Code));
        Assert.Equal(["clue.value"], new LinePuzzle(5, [0]).Validate().Select(i => i.Code));
        var tooLong = Assert.Single(new LinePuzzle(5, [3, 2]).Validate());
        Assert.Equal("clue.length", tooLong.Code);
        Assert.Equal("ヒントには最低 6 マス必要ですが、ラインの長さは 5 です。", tooLong.Message);
        Assert.Equal(["initial.bounds", "initial.duplicate", "initial.state"],
            Clue3In5(new LineCell(5, CellState.Black), new LineCell(1, CellState.Black), new LineCell(1, CellState.White), new LineCell(2, CellState.Unknown)).Validate().Select(i => i.Code).Order());
    }

    [Fact]
    public void Each_changing_call_on_the_line_is_a_step_until_it_is_solved()
    {
        var plugin = OneCellPerCall("x###x");
        var run = LineRun.Start(Clue3In5(new LineCell(2, CellState.Black)), Bind.Fixture("line", plugin));
        Assert.Equal(RunStatus.Solved, run.Run());
        Assert.Equal(4, run.Steps.Count);
        Assert.All(run.Steps, s => Assert.Equal(LineRef.Row(0), s.Line));
        Assert.Equal(["fixture 0", "fixture 1", "fixture 3", "fixture 4"], run.Steps.Select(s => s.Explanation));
        Assert.Equal(4, plugin.Calls); // only the line is ever shown: no column call
        Assert.Contains("ライン", run.Termination!.Message);
    }

    [Fact]
    public void A_known_line_that_does_not_match_its_clues_is_a_contradiction()
    {
        var run = LineRun.Start(Clue3In5(), Bind.Fixture("line", OneCellPerCall("##x#x")));
        Assert.Equal(RunStatus.Contradiction, run.Run());
        Assert.Equal("contradiction.line", run.Termination!.Code);
        Assert.Equal([LineRef.Row(0)], run.Termination.Lines);
    }

    [Fact]
    public void A_line_known_from_the_start_ends_before_any_call()
    {
        var plugin = OneCellPerCall("");
        var cells = "###xx".Select((c, i) => new LineCell(i, c == '#' ? CellState.Black : CellState.White)).ToArray();
        var run = LineRun.Start(Clue3In5(cells), Bind.Fixture("line", plugin));
        Assert.Equal(RunStatus.Solved, run.Status);
        Assert.Equal(0, plugin.Calls);
    }

    [Fact]
    public void A_line_that_does_not_change_stalls_and_the_engine_sets_nothing()
    {
        var plugin = new ScriptedLine(_ => { });
        var run = LineRun.Start(Clue3In5(), Bind.Fixture("line", plugin));
        Assert.Equal(RunStatus.Stalled, run.Run());
        Assert.Equal(5, run.Board!.UnknownCount);
        Assert.Equal(1, plugin.Calls);
    }

    [Fact]
    public void A_write_past_the_end_names_the_line()
    {
        var run = LineRun.Start(Clue3In5(), Bind.Fixture("line", new ScriptedLine(line => line.SetAnswer(5, CellState.Black))));
        Assert.Equal(RunStatus.InvalidDeduction, run.Run());
        Assert.Equal("write.bounds", run.Termination!.Code);
        Assert.StartsWith("ラインの DeduceLine: ラインの位置 5", run.Termination.Message);
    }

    [Fact]
    public void Only_a_line_unit_Deduction_runs_a_line_puzzle()
    {
        Assert.Throws<ArgumentException>(() => LineRun.Start(Clue3In5(), Bind.Fixture("board", new Silent())));
        Assert.Throws<InvalidOperationException>(() => LineRun.Start(new LinePuzzle(5, [9]), Bind.Fixture("line", new ScriptedLine(_ => { }))));
    }

    [Fact]
    public void Line_puzzle_json_has_the_puzzle_shape_with_kind_line()
    {
        const string json = """
            { "schemaVersion": 1, "kind": "line", "title": "3 in 5", "width": 5, "height": 1, "rowClues": [[3]], "columnClues": [],
              "initialCells": [{ "x": 2, "y": 0, "state": "black" }] }
            """;
        Assert.Equal("line", Interchange.PuzzleKindOf(json));
        Assert.Equal("board", Interchange.PuzzleKindOf("""{ "schemaVersion": 1 }"""));
        var line = Interchange.ParseLinePuzzle(json);
        Assert.Equal(5, line.Length);
        Assert.Equal([3], line.Clues);
        Assert.Equal([new LineCell(2, CellState.Black)], line.InitialCells);
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParsePuzzle(json));
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseLinePuzzle(json.Replace("\"height\": 1", "\"height\": 2")));
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseLinePuzzle(json.Replace("\"columnClues\": []", "\"columnClues\": [[1]]")));
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseLinePuzzle(json.Replace("\"line\"", "\"strip\"")));
    }
}
