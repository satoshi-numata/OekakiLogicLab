using OekakiLogic.Engine;

namespace OekakiLogic.Engine.Tests;

public sealed class PluginRoleTests
{
    private sealed class FixedCell(int x) : BoardDeductionPlugin
    {
        public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken token)
        {
            yield return new Deduction([new CellAssignment(x, x, CellState.Filled)], Evidence.FromLine(LineRef.Row(x), "fixture"));
        }
    }

    /// <summary>A line-unit fixture: records the lines it is shown and returns a fixed answer (no reasoning).</summary>
    private sealed class LineFixture(Func<IReadOnlyLine, IEnumerable<Deduction>?> answer) : LineDeductionPlugin
    {
        public List<LineRef> Seen { get; } = [];

        public override IEnumerable<Deduction> InferLine(IReadOnlyLine line, CancellationToken token)
        {
            Seen.Add(line.Id);
            return answer(line)!;
        }
    }

    private sealed class Strategy(Func<IReadOnlyList<string>, string?> select) : StrategyPlugin
    {
        public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining, CancellationToken token) => select(remaining);
    }

    private sealed class Completion(CompletionStatus status) : CompletionPlugin
    {
        public override CompletionStatus Check(IReadOnlyBoard board, CancellationToken token) => status;
    }

    [Fact]
    public void A_line_unit_plugin_is_shown_every_row_then_every_column()
    {
        var plugin = new LineFixture(_ => []);
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [new("lines", "1", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal([LineRef.Row(0), LineRef.Row(1), LineRef.Column(0), LineRef.Column(1)], plugin.Seen);
        var direct = new LineFixture(_ => []);
        Assert.Empty(direct.Infer(session.Board!, default));
        Assert.Equal(plugin.Seen, direct.Seen);
    }

    [Fact]
    public void A_line_unit_deduction_on_its_line_is_accepted()
    {
        var plugin = new LineFixture(line => line.Id == LineRef.Column(1)
            ? [new Deduction([line.Assign(0, CellState.Filled)], Evidence.FromLine(line.Id, "fixture"))] : []);
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [new("lines", "1", plugin)]);
        var outcome = session.Step();
        Assert.Equal(new CellAssignment(1, 0, CellState.Filled), Assert.Single(outcome.Step!.Changes));
        Assert.Equal([LineRef.Row(0), LineRef.Row(1), LineRef.Column(0), LineRef.Column(1)], plugin.Seen);
    }

    [Fact]
    public void A_line_unit_plugin_cannot_assign_outside_its_line_or_return_null()
    {
        var outside = new ReasoningSession(Puzzles.Ambiguous2(), [new("lines", "1", new LineFixture(line =>
            [new Deduction([new CellAssignment(0, 1, CellState.Filled)], Evidence.FromLine(line.Id, "fixture"))]))]);
        Assert.Equal(RunStatus.InvalidDeduction, outside.Run());
        Assert.Equal("deduction.outside-line", outside.Termination!.Code);
        Assert.Equal(new Cell(0, 1), outside.Termination.Cell);
        Assert.Equal([LineRef.Row(0)], outside.Termination.Lines);
        Assert.Equal(0, outside.Revision);

        var nothing = new ReasoningSession(Puzzles.Ambiguous2(), [new("lines", "1", new LineFixture(line => line.Index == 1 ? null : []))]);
        Assert.Equal(RunStatus.InvalidDeduction, nothing.Run());
        Assert.Equal("plugin.null-sequence", nothing.Termination!.Code);
        Assert.Contains("2 行目", nothing.Termination.Message);
    }

    [Fact]
    public void Deduction_units_are_named_by_the_base_class()
    {
        Assert.Equal("board", PluginRoles.UnitOf(typeof(FixedCell)));
        Assert.Equal("line", PluginRoles.UnitOf(typeof(LineFixture)));
        Assert.Null(PluginRoles.UnitOf(typeof(Completion)));
        Assert.Equal("deduction", PluginRoles.Of(typeof(LineFixture)));
        // DeductionPlugin itself cannot be inherited outside the contracts assembly (API v3).
        Assert.DoesNotContain(typeof(DeductionPlugin).GetConstructors(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic),
            c => c.IsFamily || c.IsPublic || c.IsFamilyOrAssembly);
    }

    private sealed class Described : CompletionPlugin
    {
        public override string Describe() => "fixture";
        public override CompletionStatus Check(IReadOnlyBoard board, CancellationToken token) => CompletionStatus.Incomplete;
    }

    [Fact]
    public void Describe_has_a_default_and_can_be_overridden()
    {
        Assert.Equal("このプラグインの特徴", new FixedCell(0).Describe());
        Assert.Equal("このプラグインの特徴", new LineFixture(_ => []).Describe());
        Assert.Equal("fixture", new Described().Describe());
    }

    [Fact]
    public void Strategy_selects_remaining_deductions_and_restarts_after_progress()
    {
        var calls = new List<string>();
        var reverse = new Strategy(ids => { calls.Add(string.Join(",", ids)); return ids[^1]; });
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [
            new("a", "1", new FixedCell(0)), new("b", "1", new FixedCell(1)), new("reverse", "2", reverse)
        ]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal(new[] { "b", "a" }, session.Steps.Select(s => s.Plugin.PluginId));
        Assert.Equal(new[] { "a,b", "a,b", "a", "a,b", "a" }, calls);
        var trace = Interchange.ParseTrace(Interchange.SerializeTrace(session.ToTrace()));
        Assert.Equal("strategy", trace.Plugins.Last().Role);
        Assert.Equal("2", trace.Plugins.Last().Version);
        Assert.Equal("plugin-selected-v1", trace.Strategy);
    }

    [Fact]
    public void Strategy_can_stop_and_bad_ids_or_exceptions_are_attributed()
    {
        ReasoningSession With(Strategy strategy) => new(Puzzles.Ambiguous2(), [
            new("fixed", "1", new FixedCell(0)), new("s", "1", strategy)
        ]);
        var stop = With(new(_ => null));
        Assert.Equal(RunStatus.Stalled, stop.Run());
        Assert.Empty(stop.Steps);
        foreach (var strategy in new[] { new Strategy(_ => "missing"), new Strategy(_ => throw new ArgumentException()) })
        {
            var run = With(strategy);
            Assert.Equal(RunStatus.PluginError, run.Run());
            Assert.Equal("s", run.Termination!.PluginId);
        }
    }

    [Fact]
    public void False_completion_claim_never_solves_a_partial_or_wrong_board()
    {
        var puzzle = Puzzles.Ambiguous2();
        foreach (var start in new[] { Board.Create(puzzle), Board.Parse(puzzle, ["##", "xx"]) })
        {
            var session = new ReasoningSession(start, [new("judge", "1", new Completion(CompletionStatus.Complete))]);
            Assert.Equal(RunStatus.PluginError, session.Run());
            Assert.Equal("completion.invalid", session.Termination!.Code);
            Assert.Equal("judge", session.Termination.PluginId);
            Assert.Empty(session.Steps);
        }
    }

    [Theory]
    [InlineData(CompletionStatus.Complete, RunStatus.Solved)]
    [InlineData(CompletionStatus.Incomplete, RunStatus.Stalled)]
    [InlineData(CompletionStatus.Contradiction, RunStatus.Contradiction)]
    public void Custom_judge_controls_a_completed_board(CompletionStatus status, RunStatus expected)
    {
        var board = Board.Parse(Puzzles.Ambiguous2(), ["#x", "x#"]);
        var session = new ReasoningSession(board, [new("judge", "3", new Completion(status))]);
        Assert.Equal(expected, session.Run());
        Assert.Equal("completion", Assert.Single(session.ToTrace().Plugins).Role);
    }

    [Fact]
    public void Only_one_completion_and_one_strategy_can_be_active()
    {
        var judge = new Completion(CompletionStatus.Incomplete);
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [new("one", "1", judge), new("two", "2", judge)]);
        Assert.Equal(RunStatus.InvalidInput, session.Status);
        Assert.Equal("plugin.role", session.Termination!.Code);
    }
}
