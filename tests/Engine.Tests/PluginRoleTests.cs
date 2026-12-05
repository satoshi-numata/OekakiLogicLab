using OekakiLogic.Engine;

namespace OekakiLogic.Engine.Tests;

public sealed class PluginRoleTests
{
    private sealed class FixedCell(int x) : DeductionPlugin
    {
        public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken token)
        {
            yield return new Deduction([new CellAssignment(x, x, CellState.Filled)], Evidence.FromLine(LineRef.Row(x), "fixture"));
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
