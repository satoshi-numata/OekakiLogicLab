using OekakiLogic.Engine;

namespace OekakiLogic.Engine.Tests;

public sealed class PluginRoleTests
{
    private sealed class FixedCell(int x) : BoardDeductionPlugin
    {
        public override void Infer(IBoard board) => board.SetAnswer(x, x, CellState.Filled);
    }

    /// <summary>A line-unit fixture: records the lines it is shown and writes a fixed answer (no reasoning).</summary>
    private sealed class LineFixture(Action<ILine> answer) : LineDeductionPlugin
    {
        public List<LineRef> Seen { get; } = [];

        public override void InferLine(ILine line)
        {
            Seen.Add(line.Id);
            answer(line);
        }
    }

    private sealed class Strategy(Func<IReadOnlyList<string>, string?> select) : StrategyPlugin
    {
        public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining) => select(remaining);
    }

    private sealed class Completion(CompletionStatus status) : CompletionPlugin
    {
        public override CompletionStatus Check(IReadOnlyBoard board) => status;
    }

    [Fact]
    public void A_line_unit_plugin_is_shown_every_row_then_every_column()
    {
        var plugin = new LineFixture(_ => { });
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [new("lines", "1", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal([LineRef.Row(0), LineRef.Row(1), LineRef.Column(0), LineRef.Column(1)], plugin.Seen);
    }

    [Fact]
    public void A_line_unit_deduction_on_its_line_is_accepted()
    {
        var plugin = new LineFixture(line =>
        {
            if (line.Id == LineRef.Column(1)) line.SetAnswer(0, CellState.Filled);
        });
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [new("lines", "1", plugin)]);
        var outcome = session.Step();
        Assert.Equal(new CellAssignment(1, 0, CellState.Filled), Assert.Single(outcome.Step!.Changes));
        Assert.Equal(LineRef.Column(1), outcome.Step.Line);
        Assert.Equal([LineRef.Row(0), LineRef.Row(1), LineRef.Column(0), LineRef.Column(1)], plugin.Seen);
    }

    [Fact]
    public void A_line_unit_plugin_can_only_address_its_own_cells()
    {
        var outside = new ReasoningSession(Puzzles.Ambiguous2(), [new("lines", "1", new LineFixture(line => line.SetAnswer(2, CellState.Filled)))]);
        Assert.Equal(RunStatus.InvalidDeduction, outside.Run());
        Assert.Equal("write.bounds", outside.Termination!.Code);
        Assert.Equal([LineRef.Row(0)], outside.Termination.Lines);
        Assert.Contains("1 行目", outside.Termination.Message);
        Assert.Equal(0, outside.Revision);
    }

    [Fact]
    public void Deduction_units_are_named_by_the_base_class()
    {
        Assert.Equal("board", PluginRoles.UnitOf(typeof(FixedCell)));
        Assert.Equal("line", PluginRoles.UnitOf(typeof(LineFixture)));
        Assert.Null(PluginRoles.UnitOf(typeof(Completion)));
        Assert.Equal("deduction", PluginRoles.Of(typeof(LineFixture)));
        // DeductionPlugin itself cannot be inherited outside the contracts assembly.
        Assert.DoesNotContain(typeof(DeductionPlugin).GetConstructors(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic),
            c => c.IsFamily || c.IsPublic || c.IsFamilyOrAssembly);
    }

    private sealed class Described : CompletionPlugin
    {
        public override string Describe() => "fixture";
        public override CompletionStatus Check(IReadOnlyBoard board) => CompletionStatus.Incomplete;
    }

    [Fact]
    public void Describe_has_a_default_and_can_be_overridden()
    {
        Assert.Equal("このプラグインの特徴", new FixedCell(0).Describe());
        Assert.Equal("このプラグインの特徴", new LineFixture(_ => { }).Describe());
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
