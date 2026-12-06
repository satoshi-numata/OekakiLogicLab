namespace OekakiLogic.Engine.Tests;

/// <summary>Acceptance tests A01–A04 from the design document (section 15.2).</summary>
public sealed class AcceptanceTests
{
    [Fact]
    public void A01_no_plugins_never_changes_the_board()
    {
        var session = new ReasoningSession(Puzzles.Cross5(), []);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Empty(session.Steps);
        Assert.True(session.Board!.HasSameCells(session.InitialBoard!));
        Assert.Equal(25, session.Board.UnknownCount);
    }

    [Fact]
    public void A01_empty_clues_are_not_resolved_automatically()
    {
        var silent = new Silent();
        var session = new ReasoningSession(Puzzles.AllEmpty(4, 3), [Bind.Fixture("silent", silent)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Empty(session.Steps);
        Assert.Equal(12, session.Board!.UnknownCount);
        Assert.Equal(1, silent.Calls);
    }

    [Fact]
    public void A01_initial_cells_are_kept_but_not_extended()
    {
        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Black)]);
        var session = new ReasoningSession(puzzle, []);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal(".....\n.....\n..#..\n.....\n.....", session.Board!.ToString());
    }

    [Fact]
    public void A02_fixture_plugin_changes_only_its_cells_and_is_recorded()
    {
        var fixture = new Scripted(board =>
        {
            board.SetAnswer(2, 2, CellState.Black, "fixed fixture");
            board.SetAnswer(0, 0, CellState.White, "fixed fixture");
        });
        var plugin = new PluginBinding("fixture.fixed", "1.2.3", fixture) { ArtifactHash = "sha256:test" };
        var session = new ReasoningSession(Puzzles.Cross5(), [plugin]);

        var outcome = session.Step();
        Assert.Equal(RunStatus.Running, outcome.Status);
        var step = Assert.IsType<Step>(outcome.Step);
        Assert.Equal(1, step.Number);
        Assert.Equal(0, step.BeforeRevision);
        Assert.Equal(new PluginRef("fixture.fixed", "1.2.3", "sha256:test"), step.Plugin);
        Assert.Equal<Operation>([new CellOperation(new Cell(2, 2), CellState.Black, null, "fixed fixture"),
            new CellOperation(new Cell(0, 0), CellState.White, null, "fixed fixture")], step.Operations);
        Assert.Equal([new CellAssignment(2, 2, CellState.Black), new CellAssignment(0, 0, CellState.White)], step.Changes);
        Assert.Empty(step.AlreadyKnown);
        Assert.Null(step.Line);
        Assert.Equal("fixed fixture", step.Explanation);
        Assert.Equal("x....\n.....\n..#..\n.....\n.....", session.Board!.ToString());

        // The same writes now change nothing, so the call is not a step.
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Single(session.Steps);
    }

    [Fact]
    public void A03_ten_cells_clue_seven_fixture_marks_the_four_expected_cells()
    {
        // Test-only rule: the four cells are hard-coded here, the test does not derive them.
        int[] expected = [3, 4, 5, 6];
        var rule = new ScriptedLine(line =>
        {
            if (line.Id != LineRef.Row(0)) return;
            foreach (var i in expected) line.SetAnswer(i, CellState.Black, reason: "A03 fixture");
        });
        var session = new ReasoningSession(Puzzles.Line10Clue7(), [new PluginBinding("fixture.a03", "0.0.1", rule)]);
        var step = session.Step().Step!;
        Assert.Equal(expected.Select(x => new Cell(x, 0)), step.Changes.Select(c => c.Cell));
        Assert.All(step.Changes, c => Assert.Equal(CellState.Black, c.State));
        Assert.Equal("...####...", session.Board!.ToString());
        Assert.Equal(4, session.Board.GetRow(0).Count(s => s == CellState.Black));
        Assert.Equal(LineRef.Row(0), step.Line);
    }

    public static TheoryData<string, string> InvalidWrites => new()
    {
        { "write.bounds", "out-of-bounds" },
        { "write.bounds", "negative" },
        { "write.bounds", "line-position" },
        { "write.bounds", "tag-out-of-bounds" },
        { "write.conflict", "conflict" },
        { "write.conflict", "contradictory-rewrite" },
        { "write.conflict", "caught" },
        { "write.state", "unknown" },
        { "write.state", "undefined" },
        { "tag.layer", "tag-layer" },
        { "tag.layer", "tag-negative-layer" },
        { "tag.layer", "clear-layer" },
        { "tag.invalid", "tag-too-long" },
        { "tag.invalid", "tag-control" },
        { "write.clue", "clue-index" },
        { "write.clue", "clue-negative" },
        { "write.clue", "clue-axis" },
        { "write.clue", "line-clue" },
    };

    [Theory]
    [MemberData(nameof(InvalidWrites))]
    public void A04_invalid_writes_stop_the_run_without_partial_updates(string code, string kind)
    {
        var bad = new Scripted(board =>
        {
            board.SetAnswer(1, 1, CellState.Black);
            board.SetTag(1, 1, 0, "ok");
            switch (kind)
            {
                case "out-of-bounds": board.SetAnswer(5, 0, CellState.Black); break;
                case "negative": board.SetAnswer(0, -1, CellState.Black); break;
                case "line-position": board.GetRow(0).SetAnswer(5, CellState.Black); break;
                case "tag-out-of-bounds": board.SetTag(5, 0, 0, "a"); break;
                case "conflict": board.SetAnswer(2, 2, CellState.White); break;
                case "contradictory-rewrite": board.SetAnswer(1, 1, CellState.White); break;
                case "caught":
                    // Catching the exception does not hide the invalid write.
                    try { board.SetAnswer(2, 2, CellState.White); } catch (InvalidOperationException) { }
                    break;
                case "unknown": board.SetAnswer(0, 0, CellState.Unknown); break;
                case "undefined": board.SetAnswer(0, 0, (CellState)7); break;
                case "tag-layer": board.SetTag(0, 0, Board.LayerCount, "a"); break;
                case "tag-negative-layer": board.SetTag(0, 0, -1, "a"); break;
                case "clear-layer": board.ClearTags(Board.LayerCount); break;
                case "tag-too-long": board.SetTag(0, 0, 0, new string('a', Board.MaxTagLength + 1)); break;
                case "tag-control": board.SetTag(0, 0, 0, "a\nb"); break;
                case "clue-index": board.SetAnswer(0, 0, CellState.White, Axis.Row, 1); break; // row 1 has one clue
                case "clue-negative": board.SetAnswer(0, 0, CellState.White, Axis.Column, -2); break;
                case "clue-axis": board.SetAnswer(0, 0, CellState.White, (Axis)5, 0); break;
                case "line-clue": board.GetColumn(0).SetAnswer(0, CellState.White, 1); break;
                default: throw new ArgumentException(kind);
            }
        });
        var session = new ReasoningSession(Make.CrossWithCenter(), [Bind.Fixture("bad", bad)]);

        var outcome = session.Step();
        Assert.Equal(RunStatus.InvalidDeduction, outcome.Status);
        Assert.Null(outcome.Step);
        Assert.Equal(code, outcome.Termination!.Code);
        Assert.Equal("fixture.bad", outcome.Termination.PluginId);
        Assert.Empty(session.Steps);
        Assert.True(session.Board!.HasSameCells(session.InitialBoard!));
        Assert.False(session.Board.HasTags);
    }
}

public sealed class SchedulingTests
{
    [Fact]
    public void Each_step_restarts_from_the_first_plugin()
    {
        var log = new List<string>();
        var first = new Scripted(board =>
        {
            log.Add("A");
            if (board[0, 0] == CellState.Black) board.SetAnswer(1, 0, CellState.Black);
        });
        var second = new Scripted(board =>
        {
            log.Add("B");
            board.SetAnswer(0, 0, CellState.Black);
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("a", first), Bind.Fixture("b", second)]);

        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal(["fixture.b", "fixture.a"], session.Steps.Select(s => s.Plugin.PluginId));
        Assert.Equal("ABAAB", string.Concat(log));
        Assert.Equal([3, 2], session.Statistics.Select(s => s.Calls));
        Assert.Equal([1, 1], session.Statistics.Select(s => s.AcceptedSteps));
    }

    [Fact]
    public void Everything_one_call_writes_is_one_step_in_the_order_written()
    {
        var plugin = new Scripted(board =>
        {
            board.SetAnswer(0, 0, CellState.White, "first");
            board.SetTag(0, 1, 2, "1", "first");
            board.GetColumn(4).SetAnswer(0, CellState.White);
            board.GetRow(4).SetTag(0, 0, "2", "second");
            board.SetAnswer(4, 4, CellState.White, "");
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        var step = session.Step().Step!;
        Assert.Equal<Operation>([
            new CellOperation(new Cell(0, 0), CellState.White, null, "first"), new TagOperation(new Cell(0, 1), 2, "1", "first"),
            new CellOperation(new Cell(4, 0), CellState.White), new TagOperation(new Cell(0, 4), 0, "2", "second"),
            new CellOperation(new Cell(4, 4), CellState.White)], step.Operations);
        // The step's explanation lists each reason once, in the order written; an empty reason is none.
        Assert.Equal("first\nsecond", step.Explanation);
        Assert.Equal([new TagAssignment(new Cell(0, 1), 2, "1"), new TagAssignment(new Cell(0, 4), 0, "2")], step.TagChanges);
        Assert.Equal("1", session.Board!.GetTag(0, 1, 2));
        Assert.Equal(2, session.Statistics[0].TagWrites);
    }

    [Fact]
    public void Writes_that_change_nothing_are_not_operations()
    {
        var plugin = new Scripted(board =>
        {
            board.SetAnswer(2, 2, CellState.Black); // known before the call
            board.SetAnswer(2, 1, CellState.Black);
            board.SetAnswer(2, 1, CellState.Black); // set by this call already
            board.SetAnswer(2, 2, CellState.Black);
            board.SetTag(0, 0, 0, "a");
            board.SetTag(0, 0, 0, "a");
            board.SetTag(1, 0, 0, null); // no tag there
        });
        var session = new ReasoningSession(Make.CrossWithCenter(), [Bind.Fixture("f", plugin)]);
        var step = session.Step().Step!;
        Assert.Equal([new CellAssignment(2, 1, CellState.Black)], step.Changes);
        Assert.Equal([new CellAssignment(2, 2, CellState.Black)], step.AlreadyKnown);
        Assert.Equal(2, step.Operations.Count);
    }

    [Fact]
    public void A_plugin_reads_its_own_writes_during_the_call()
    {
        var seen = new List<string?>();
        var plugin = new Scripted(board =>
        {
            board.SetAnswer(0, 0, CellState.White);
            board.GetRow(1).SetTag(3, 4, "t");
            seen.Add(board.GetRow(0)[0].ToString());
            seen.Add(board.GetColumn(0)[0].ToString());
            seen.Add(board.GetTag(3, 1, 4));
            seen.Add(board.GetColumn(3).GetTag(1, 4));
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        session.Step();
        Assert.Equal(["White", "White", "t", "t"], seen);
    }

    [Fact]
    public void A_later_plugin_is_not_called_once_an_earlier_one_progresses()
    {
        var later = new Silent();
        var session = new ReasoningSession(Puzzles.Cross5(),
            [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer)), Bind.Fixture("later", later)]);
        Assert.Equal(RunStatus.Solved, session.Run());
        Assert.Equal(0, later.Calls);
    }

    [Fact]
    public void Terminal_sessions_do_not_call_plugins_again()
    {
        var silent = new Silent();
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("s", silent)]);
        session.Run();
        var outcome = session.Step();
        Assert.Equal(RunStatus.Stalled, outcome.Status);
        Assert.Equal(1, silent.Calls);
    }

    [Fact]
    public void A_line_unit_plugin_makes_one_step_per_changing_line_and_restarts_from_the_first_row()
    {
        var lines = new List<LineRef>();
        var plugin = new ScriptedLine(line =>
        {
            lines.Add(line.Id);
            if (line.Id == LineRef.Row(0) || line.Id == LineRef.Row(4)) line.SetAnswer(0, CellState.White);
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [new PluginBinding("fixture.line", "0.0.1", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal([LineRef.Row(0), LineRef.Row(4)], session.Steps.Select(s => s.Line!.Value));
        // Row 0; rows 0..4; then all ten lines without a change.
        Assert.Equal(1 + 5 + 10, plugin.Calls);
        Assert.Equal(lines.Take(6), [LineRef.Row(0), LineRef.Row(0), LineRef.Row(1), LineRef.Row(2), LineRef.Row(3), LineRef.Row(4)]);
        Assert.Equal(3, session.Statistics[0].Calls);
    }
}

/// <summary>SetAnswer records the clue a conclusion was drawn from. The fixtures name fixed clues; they do not reason.</summary>
public sealed class ClueTests
{
    [Fact]
    public void A_line_records_the_clue_index_it_was_given_and_none_by_default()
    {
        var rule = new ScriptedLine(line =>
        {
            if (line.Id != LineRef.Row(0)) return;
            line.SetAnswer(3, CellState.Black, 0);
            line.SetAnswer(4, CellState.Black);
        });
        var step = new ReasoningSession(Puzzles.Line10Clue7(), [Bind.Fixture("line", rule)]).Step().Step!;
        var cells = step.Operations.OfType<CellOperation>().ToArray();
        Assert.Equal(new ClueRef(LineRef.Row(0), 0), cells[0].Clue);
        Assert.Null(cells[1].Clue);
    }

    [Fact]
    public void A_board_names_the_row_or_the_column_of_the_clue()
    {
        var rule = new Scripted(board =>
        {
            board.SetAnswer(2, 0, CellState.Black, Axis.Row, 0);
            board.SetAnswer(new Cell(2, 1), CellState.Black, Axis.Column, 0);
            board.SetAnswer(0, 0, CellState.White, Axis.Row, -1);
            board.SetAnswer(new Cell(1, 0), CellState.White);
        });
        var step = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("board", rule)]).Step().Step!;
        Assert.Equal(
            [new ClueRef(LineRef.Row(0), 0), new ClueRef(LineRef.Column(2), 0), null, null],
            step.Operations.OfType<CellOperation>().Select(o => o.Clue));
    }

    [Fact]
    public void A_line_without_clues_takes_no_clue_index()
    {
        var rule = new ScriptedLine(line =>
        {
            if (line.Id == LineRef.Column(8)) line.SetAnswer(0, CellState.White, 0);
        });
        var session = new ReasoningSession(Puzzles.Line10Clue7(), [Bind.Fixture("none", rule)]);
        Assert.Equal(RunStatus.InvalidDeduction, session.Run());
        Assert.Equal("write.clue", session.Termination!.Code);
        Assert.Contains("9 列目", session.Termination.Message);
    }

    [Fact]
    public void GetAnswer_reads_the_same_state_as_the_indexer()
    {
        var board = Board.Create(Make.CrossWithCenter());
        Assert.Equal(CellState.Black, board.GetAnswer(2, 2));
        Assert.Equal(board[1, 2], board.GetAnswer(new Cell(1, 2)));
        Assert.Equal(CellState.Black, board.GetRow(2).GetAnswer(2));
        CellState? seen = null;
        var rule = new Scripted(b =>
        {
            b.SetAnswer(0, 0, CellState.White);
            seen = b.GetRow(0).GetAnswer(0);
        });
        new ReasoningSession(Make.CrossWithCenter(), [Bind.Fixture("read", rule)]).Step();
        Assert.Equal(CellState.White, seen);
    }

    [Fact]
    public void Clues_survive_the_trace_and_are_omitted_when_there_is_none()
    {
        var rule = new Scripted(board =>
        {
            board.SetAnswer(2, 0, CellState.Black, Axis.Column, 0, "column 3");
            board.SetAnswer(0, 0, CellState.White);
            board.SetTag(1, 0, 0, "t", "tagged");
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("trace", rule)], new EngineOptions { MaxSteps = 1 });
        session.Run();
        var json = Interchange.SerializeTrace(session.ToTrace());
        var operations = System.Text.Json.Nodes.JsonNode.Parse(json)!["steps"]![0]!["operations"]!.AsArray();
        Assert.Equal("""{"line":{"axis":"column","index":2},"index":0}""", operations[0]!["clue"]!.ToJsonString());
        Assert.Equal("column 3", (string?)operations[0]!["reason"]);
        Assert.Null(operations[1]!["clue"]);
        Assert.Null(operations[1]!["reason"]);
        Assert.Equal("tagged", (string?)operations[2]!["reason"]);
        var read = Interchange.ParseTrace(json).Steps[0];
        Assert.Equal([new ClueRef(LineRef.Column(2), 0), null], read.Operations.OfType<CellOperation>().Select(o => o.Clue));
        Assert.Equal(["column 3", null, "tagged"], read.Operations.Select(o => o.Reason));

        // Engine 0.4 recorded explanations as operations of their own; reading leaves them out.
        var old = System.Text.Json.Nodes.JsonNode.Parse(json)!;
        old["steps"]![0]!["operations"]!.AsArray().Add(System.Text.Json.Nodes.JsonNode.Parse("""{"op":"explain","text":"old"}"""));
        Assert.Equal(3, Interchange.ParseTrace(old.ToJsonString()).Steps[0].Operations.Count);
    }

    [Theory]
    [InlineData("row", 1, 0)] // row 2 does not pass through (2, 0)
    [InlineData("column", 2, 1)] // column 3 has one clue
    public void Replay_rejects_a_clue_that_is_not_on_the_cell_s_lines(string axis, int index, int clue)
    {
        var rule = new Scripted(board => board.SetAnswer(2, 0, CellState.Black, Axis.Row, 0));
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("bad", rule)], new EngineOptions { MaxSteps = 1 });
        session.Run();
        var node = System.Text.Json.Nodes.JsonNode.Parse(Interchange.SerializeTrace(session.ToTrace()))!;
        node["steps"]![0]!["operations"]![0]!["clue"] = System.Text.Json.Nodes.JsonNode.Parse(
            $$"""{"line":{"axis":"{{axis}}","index":{{index}}},"index":{{clue}}}""");
        Assert.Throws<ReplayException>(() => Interchange.ParseTrace(node.ToJsonString()));
    }
}

public sealed class TagTests
{
    [Fact]
    public void A_call_that_only_writes_tags_is_a_step_and_the_tags_stay_on_the_board()
    {
        var plugin = new Scripted(board =>
        {
            board.SetTag(0, 0, 0, "1");
            board.SetTag(4, 0, 1, "1");
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        var step = Assert.Single(session.Steps);
        Assert.Empty(step.Changes);
        Assert.Equal(2, step.TagChanges.Count);
        Assert.Equal("1", session.Board!.GetTag(0, 0, 0));
        Assert.Equal("1", session.Board.GetRow(0).GetTag(4, 1));
        Assert.Null(session.Board.GetTag(0, 0, 1));
        Assert.Equal(25, session.Board.UnknownCount);
    }

    [Fact]
    public void Tags_written_and_cleared_in_the_same_call_change_nothing()
    {
        var plugin = new Scripted(board =>
        {
            board.SetTag(0, 0, 0, "1");
            board.GetRow(0).ClearTags();
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Empty(session.Steps);
    }

    [Fact]
    public void Tags_can_be_cleared_by_layer_by_line_or_all()
    {
        var start = Board.Create(Puzzles.Cross5()).WithTags([
            new(new Cell(0, 0), 0, "a"), new(new Cell(1, 0), 1, "b"), new(new Cell(0, 1), 0, "c"), new(new Cell(3, 3), 2, "d")]);
        var calls = 0;
        var plugin = new Scripted(board =>
        {
            switch (calls++)
            {
                case 0: board.GetRow(0).ClearTags(0); break; // only "a"
                case 1: board.ClearTags(1); break;          // only "b"
                case 2: board.ClearTags(); break;           // the rest
            }
        });
        var session = new ReasoningSession(start, [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal([1, 1, 2], session.Steps.Select(s => s.TagChanges.Count));
        Assert.False(session.Board!.HasTags);
        Assert.Equal(["(0, 0)[0] = null"], session.Steps[0].TagChanges.Select(t => t.ToString()));
    }

    [Fact]
    public void A_tag_state_seen_since_the_last_cell_change_is_no_progress()
    {
        // Toggles one tag: on, off, on, ... Turning it off returns to the starting tags, so the run stalls.
        var toggle = new Scripted(board => board.SetTag(0, 0, 0, board.GetTag(0, 0, 0) is null ? "on" : null));
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("t", toggle)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Single(session.Steps);
        Assert.Equal(2, toggle.Calls);
    }

    [Fact]
    public void A_cell_change_makes_earlier_tag_states_new_again()
    {
        var answer = new AnswerKey(Puzzles.Cross5Answer);
        var plugin = new Scripted(board =>
        {
            if (board.GetTag(0, 0, 0) is null) board.SetTag(0, 0, 0, "on");
            else
            {
                board.SetTag(0, 0, 0, null);
                answer.Deduce(board);
            }
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)], new EngineOptions { MaxSteps = 6 });
        Assert.Equal(RunStatus.LimitReached, session.Run());
        Assert.Equal([0, 1, 0, 1, 0, 1], session.Steps.Select(s => s.Changes.Count));
    }

    [Fact]
    public void Tags_that_keep_changing_are_stopped_by_the_step_limit()
    {
        var count = 0;
        var counter = new Scripted(board => board.SetTag(0, 0, 0, (count++).ToString()));
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("c", counter)], new EngineOptions { MaxSteps = 50 });
        Assert.Equal(RunStatus.LimitReached, session.Run());
        Assert.Equal("limit.steps", session.Termination!.Code);
        Assert.Equal(50, session.Steps.Count);
    }

    [Fact]
    public void An_empty_tag_clears_like_null()
    {
        var start = Board.Create(Puzzles.Cross5()).WithTags([new(new Cell(0, 0), 0, "a")]);
        var session = new ReasoningSession(start, [Bind.Fixture("p", new Scripted(board => board.SetTag(0, 0, 0, "")))]);
        session.Run();
        Assert.Equal<Operation>([new TagOperation(new Cell(0, 0), 0, null)], session.Steps[0].Operations);
        Assert.False(session.Board!.HasTags);
    }

    [Fact]
    public void Completion_and_strategy_plugins_read_the_tags()
    {
        string? seen = null;
        var strategy = new TagReadingStrategy(board => seen = board.GetTag(0, 0, 3));
        var start = Board.Create(Puzzles.Cross5()).WithTags([new(new Cell(0, 0), 3, "x")]);
        var session = new ReasoningSession(start, [Bind.Fixture("s", new Silent()), new PluginBinding("strategy", "1", strategy)]);
        session.Run();
        Assert.Equal("x", seen);
    }

    private sealed class TagReadingStrategy(Action<IReadOnlyBoard> read) : StrategyPlugin
    {
        public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining)
        {
            read(board);
            return remaining.Count == 0 ? null : remaining[0];
        }
    }
}

public sealed class TerminationTests
{
    [Fact]
    public void Solved_requires_every_cell_and_every_clue()
    {
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer))]);
        Assert.Equal(RunStatus.Solved, session.Run());
        Assert.Equal(25, session.Steps.Count);
        Assert.Equal(string.Join("\n", Puzzles.Cross5Answer), session.Board!.ToString());
        Assert.Equal("solved", session.Termination!.Code);
        Assert.Equal(13, session.Statistics[0].NewBlack);
    }

    [Fact]
    public void A_completed_line_that_contradicts_its_clue_stops_the_run_after_the_step()
    {
        var wrong = new FixedWrites([.. Enumerable.Range(0, 5).Select(x => new CellAssignment(x, 0, CellState.Black))]);
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("wrong", wrong)]);
        var outcome = session.Step();
        Assert.Equal(RunStatus.Contradiction, outcome.Status);
        Assert.NotNull(outcome.Step);
        Assert.Single(session.Steps);
        Assert.Equal([LineRef.Row(0)], session.Termination!.Lines);
    }

    [Fact]
    public void Partial_lines_are_not_judged()
    {
        // Filling four cells of a [1] row is wrong but not yet structurally detectable: no inference is made.
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("f", new FixedWrites(Make.Fill((0, 0), (1, 0), (2, 0), (3, 0))))]);
        Assert.Equal(RunStatus.Stalled, session.Run());
    }

    [Fact]
    public void Complete_start_boards_are_judged_immediately()
    {
        var puzzle = Puzzles.Cross5();
        var right = new ReasoningSession(Board.Parse(puzzle, Puzzles.Cross5Answer), []);
        Assert.Equal(RunStatus.Solved, right.Status);
        var wrong = new ReasoningSession(Board.Parse(puzzle, "#####\n#####\n#####\n#####\n#####"), []);
        Assert.Equal(RunStatus.Contradiction, wrong.Status);
        // Only the [5] row and column match an all-black board.
        Assert.Equal(8, wrong.Termination!.Lines.Count);
    }

    [Fact]
    public void Invalid_puzzles_are_reported_as_invalid_input()
    {
        var silent = new Silent();
        var session = new ReasoningSession(new Puzzle(2, 2, [[3], []], [[1], []]), [Bind.Fixture("s", silent)]);
        Assert.Equal(RunStatus.InvalidInput, session.Status);
        Assert.Null(session.Board);
        Assert.Contains("clue.length", session.Termination!.PuzzleIssues.Select(i => i.Code));
        Assert.Equal(RunStatus.InvalidInput, session.Step().Status);
        Assert.Equal(0, silent.Calls);
    }

    [Theory]
    [InlineData("plugin.duplicate")]
    [InlineData("plugin.id")]
    [InlineData("options.max-steps")]
    public void Invalid_settings_are_reported_as_invalid_input(string code)
    {
        var silent = new Silent();
        PluginBinding[] plugins = code switch
        {
            "plugin.duplicate" => [Bind.Fixture("s", silent), Bind.Fixture("s", silent)],
            "plugin.id" => [new PluginBinding(" ", "1", silent)],
            _ => [],
        };
        var options = code == "options.max-steps" ? new EngineOptions { MaxSteps = -1 } : null;
        var session = new ReasoningSession(Puzzles.Cross5(), plugins, options);
        Assert.Equal(RunStatus.InvalidInput, session.Status);
        Assert.Equal(code, session.Termination!.Code);
    }

    [Fact]
    public void Exceptions_are_plugin_errors_and_discard_what_the_call_wrote()
    {
        var eager = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("eager", new Scripted(_ => throw new FormatException("eager-fixture")))]);
        Assert.Equal(RunStatus.PluginError, eager.Run());
        Assert.Equal("eager-fixture", eager.Termination!.Message);
        Assert.Equal("System.FormatException", eager.Termination.ExceptionType);

        var late = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("late", new Scripted(board =>
        {
            board.SetAnswer(0, 0, CellState.White);
            board.SetTag(1, 1, 0, "a");
            throw new InvalidOperationException("late-fixture");
        }))]);
        Assert.Equal(RunStatus.PluginError, late.Run());
        Assert.Equal("late-fixture", late.Termination!.Message);
        Assert.Empty(late.Steps);
        Assert.True(late.Board!.HasSameCells(late.InitialBoard!));
        Assert.False(late.Board.HasTags);
    }

    [Fact]
    public void An_exception_from_a_line_names_the_line()
    {
        var plugin = new ScriptedLine(line =>
        {
            if (line.Id == LineRef.Column(2)) throw new NotSupportedException("column fixture");
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [new PluginBinding("fixture.line", "0.0.1", plugin)]);
        Assert.Equal(RunStatus.PluginError, session.Run());
        Assert.Equal([LineRef.Column(2)], session.Termination!.Lines);
        Assert.Equal(typeof(NotSupportedException).FullName, session.Termination.ExceptionType);
    }

    [Fact]
    public void Cancellation_before_a_step_does_not_call_plugins()
    {
        var silent = new Silent();
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("s", silent)]);
        Assert.Equal(RunStatus.Cancelled, session.Run(new CancellationToken(canceled: true)));
        Assert.Equal(0, silent.Calls);
    }

    [Theory]
    [InlineData("next-write")]
    [InlineData("caught")]
    [InlineData("after-call")]
    public void A_stop_requested_during_a_call_is_honored_at_the_next_write_or_when_it_returns(string kind)
    {
        using var stop = new CancellationTokenSource();
        var plugin = new Scripted(board =>
        {
            board.SetAnswer(2, 1, CellState.Black);
            stop.Cancel();
            if (kind == "next-write") board.SetAnswer(2, 2, CellState.Black);
            else if (kind == "caught")
                try { board.SetAnswer(2, 2, CellState.Black); } catch (OperationCanceledException) { }
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.Cancelled, session.Run(stop.Token));
        Assert.Empty(session.Steps);
        Assert.Equal("fixture.p", session.Termination!.PluginId);
        Assert.Equal(25, session.Board!.UnknownCount);
    }

    [Fact]
    public void An_exception_thrown_by_a_plugin_is_recorded_as_plugin_error()
    {
        var plugin = new Scripted(_ => throw new InvalidOperationException("assumption broken"));
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.PluginError, session.Run());
        Assert.Equal("plugin.exception", session.Termination!.Code);
        Assert.Equal(typeof(InvalidOperationException).FullName, session.Termination.ExceptionType);
        Assert.Equal("assumption broken", session.Termination.Message);
    }

    [Fact]
    public void Slow_calls_time_out()
    {
        var clock = new ManualTime();
        var slow = new Scripted(board =>
        {
            clock.Advance(TimeSpan.FromSeconds(3));
            board.SetAnswer(0, 0, CellState.White);
        });
        var options = new EngineOptions { PerCallTimeLimit = TimeSpan.FromSeconds(2) };
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("slow", slow)], options, clock);
        Assert.Equal(RunStatus.Timeout, session.Run());
        Assert.Equal("timeout.call", session.Termination!.Code);
        Assert.Empty(session.Steps);
    }

    [Fact]
    public void The_run_budget_counts_plugin_time_across_steps()
    {
        var clock = new ManualTime();
        var key = new AnswerKey(Puzzles.Cross5Answer);
        var plugin = new Scripted(board =>
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            key.Deduce(board);
        });
        var options = new EngineOptions { RunTimeLimit = TimeSpan.FromSeconds(2.5) };
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)], options, clock);
        clock.Advance(TimeSpan.FromHours(1)); // idle time between operations is not counted
        Assert.Equal(RunStatus.Timeout, session.Run());
        Assert.Equal("timeout.run", session.Termination!.Code);
        Assert.Equal(2, session.Steps.Count);
    }

    [Fact]
    public void The_step_limit_stops_after_the_given_number_of_steps()
    {
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer))], new EngineOptions { MaxSteps = 3 });
        Assert.Equal(RunStatus.LimitReached, session.Run());
        Assert.Equal(3, session.Steps.Count);
        Assert.Equal("limit.steps", session.Termination!.Code);
    }
}

public sealed class IsolationTests
{
    [Fact]
    public void A_board_kept_after_the_call_cannot_be_written()
    {
        IBoard? kept = null;
        var plugin = new Scripted(board => kept = board);
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Throws<InvalidOperationException>(() => kept!.SetAnswer(0, 0, CellState.Black));
        Assert.Throws<InvalidOperationException>(() => kept!.SetTag(0, 0, 0, "a"));
        Assert.Equal(25, session.Board!.UnknownCount);
        Assert.False(session.Board.HasTags);
    }

    [Fact]
    public void Try_previews_without_changing_the_run()
    {
        var silent = new Silent();
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("s", silent)]);
        session.Run();
        var trial = session.Try(Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer)));
        Assert.Null(trial.Failure);
        Assert.Equal([new CellAssignment(0, 0, CellState.White)], trial.Step!.Changes);
        Assert.Equal(1, trial.Step.Number);
        Assert.Equal(RunStatus.Stalled, session.Status);
        Assert.Empty(session.Steps);
        Assert.Equal(25, session.Board!.UnknownCount);
        Assert.Equal(1, session.Statistics[0].Calls);

        var failing = session.Try(Bind.Fixture("boom", new Scripted(_ => throw new InvalidOperationException("boom"))));
        Assert.Equal(RunStatus.PluginError, failing.Failure!.Status);
        Assert.Null(session.Try(Bind.Fixture("quiet", new Silent())).Step);
    }
}

public sealed class HistoryTests
{
    private static ReasoningSession SolvedCross() =>
        Run(new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer))]));

    private static ReasoningSession Run(ReasoningSession session)
    {
        session.Run();
        return session;
    }

    [Fact]
    public void Replay_reconstructs_every_revision_without_running_plugins()
    {
        var observed = new List<string>();
        var silent = new Silent();
        var session = new ReasoningSession(Puzzles.Cross5(),
            [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer)), Bind.Fixture("silent", silent)]);
        observed.Add(session.Board!.ToString());
        while (session.Status == RunStatus.Running)
        {
            session.Step();
            observed.Add(session.Board.ToString());
        }
        var trace = session.ToTrace();
        var calls = silent.Calls;
        Assert.Equal(observed, Enumerable.Range(0, trace.Steps.Count + 1).Select(r => trace.BoardAt(r).ToString()));
        Assert.Equal(calls, silent.Calls);
        Assert.Equal(session.Board.ToString(), trace.FinalBoard!.ToString());
    }

    [Fact]
    public void Runs_with_the_same_conditions_produce_identical_traces()
    {
        Assert.Equal(Interchange.SerializeTrace(SolvedCross().ToTrace()), Interchange.SerializeTrace(SolvedCross().ToTrace()));
    }

    [Fact]
    public void A_branch_starts_from_a_past_revision_without_touching_the_original()
    {
        var original = SolvedCross();
        var trace = original.ToTrace();
        var branch = new ReasoningSession(trace.BoardAt(10), [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer))]);
        Assert.Equal(15, branch.Board!.UnknownCount);
        Assert.Equal(RunStatus.Solved, branch.Run());
        Assert.Equal(15, branch.Steps.Count);
        Assert.Equal(25, original.Steps.Count);
    }

    [Fact]
    public void Replay_rejects_steps_that_do_not_fit_the_board()
    {
        var trace = SolvedCross().ToTrace();
        var steps = trace.Steps.ToList();
        steps[3] = steps[3] with { Operations = steps[1].Operations };
        Assert.Throws<ReplayException>(() => Replay.Apply(trace.InitialBoard!, steps));
        steps = [.. trace.Steps];
        steps.RemoveAt(0);
        Assert.Throws<ReplayException>(() => Replay.Apply(trace.InitialBoard!, steps));
        steps = [.. trace.Steps];
        steps[0] = steps[0] with { Operations = [] };
        Assert.Throws<ReplayException>(() => Replay.Apply(trace.InitialBoard!, steps));
        steps[0] = steps[0] with { Operations = [new TagOperation(new Cell(0, 0), 0, null)] };
        Assert.Throws<ReplayException>(() => Replay.Apply(trace.InitialBoard!, steps));
    }

    [Fact]
    public void Replay_reconstructs_tags_at_every_revision_and_a_branch_keeps_them()
    {
        var key = new AnswerKey(Puzzles.Cross5Answer);
        var plugin = new Scripted(board =>
        {
            // Marks the cell it is about to fill on layer 0 and clears the previous mark (test bookkeeping, no reasoning).
            board.ClearTags(0);
            for (var i = 0; i < 25; i++)
                if (board[i % 5, i / 5] == CellState.Unknown)
                {
                    board.SetTag(i % 5, i / 5, 0, $"step-{i}");
                    break;
                }
            key.Deduce(board);
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        var observed = new List<Board> { session.Board! };
        while (session.Status == RunStatus.Running)
        {
            session.Step();
            observed.Add(session.Board!);
        }
        var trace = Interchange.ParseTrace(Interchange.SerializeTrace(session.ToTrace()));
        for (var r = 0; r <= trace.Steps.Count; r++)
            Assert.Equal(observed[r].Tags, trace.BoardAt(r).Tags);
        Assert.Equal("step-7", trace.BoardAt(8).GetTag(2, 1, 0));

        var branch = new ReasoningSession(trace.BoardAt(8), []).ToTrace();
        var reread = Interchange.ParseTrace(Interchange.SerializeTrace(branch));
        Assert.Equal("step-7", reread.InitialBoard!.GetTag(2, 1, 0));
    }
}
