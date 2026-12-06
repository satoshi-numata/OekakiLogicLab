namespace OekakiLogic.Engine.Tests;

/// <summary>
/// Plugin.Log (API 10): what plugins log goes with the step it led to (or stays in the trace when no step follows), is kept
/// for calls that changed nothing or threw, never changes the board, and is limited in number and length. The fixtures log
/// and write only what the tests give them.
/// </summary>
public sealed class LogTests
{
    /// <summary>A board-unit fixture: the test's script gets the board and the plugin's Log.</summary>
    private sealed class BoardScript(Action<IBoard, Action<string>> script) : BoardDeductionPlugin
    {
        public BoardScript() : this((_, _) => { }) { }
        public override void Deduce(IBoard board) => script(board, Log);
        public override string Describe()
        {
            Log("outside a call");
            return "logging fixture";
        }
    }

    private sealed class LineScript(Action<ILine, Action<string>> script) : LineDeductionPlugin
    {
        public override void DeduceLine(ILine line) => script(line, Log);
    }

    private sealed class LoggingCompletion : CompletionPlugin
    {
        public override CompletionStatus Check(IReadOnlyBoard board)
        {
            Log("check");
            return CompletionStatus.Incomplete;
        }
    }

    private sealed class LoggingStrategy : StrategyPlugin
    {
        public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining)
        {
            Log("select " + string.Join(",", remaining));
            return remaining.Count > 0 ? remaining[0] : null;
        }
    }

    private static PluginBinding Bound(string id, object plugin) => new(id, "1", plugin);

    [Fact]
    public void Logs_of_calls_that_changed_nothing_and_of_the_changing_call_go_with_the_step()
    {
        var quiet = new BoardScript((_, log) => log("nothing here"));
        var writer = new BoardScript((board, log) =>
        {
            log("writing (0,0)");
            if (board[0, 0] == CellState.Unknown) board.SetAnswer(0, 0, CellState.Black);
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bound("Quiet", quiet), Bound("Writer", writer)]);
        var step = session.Step().Step!;
        Assert.Equal([("Quiet", "nothing here"), ("Writer", "writing (0,0)")], step.Logs.Select(l => (l.PluginId, l.Message)));
        Assert.All(step.Logs, l => Assert.Null(l.Line));
        Assert.Empty(session.PendingLogs);
        // The next search logs again; nothing changes, so the run stalls and those logs stay with the trace.
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal([("Quiet", "nothing here"), ("Writer", "writing (0,0)")], session.ToTrace().Logs.Select(l => (l.PluginId, l.Message)));
        Assert.Equal(step.Changes, session.Steps.Single().Changes); // logging changed nothing on the board
    }

    [Fact]
    public void A_line_unit_log_names_its_line()
    {
        var plugin = new LineScript((line, log) =>
        {
            log($"clues {string.Join(",", line.Clues)}");
            if (line.Id == LineRef.Column(1)) line.SetAnswer(0, CellState.Black);
        });
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [Bound("Lines", plugin)]);
        var step = session.Step().Step!;
        Assert.Equal([LineRef.Row(0), LineRef.Row(1), LineRef.Column(0), LineRef.Column(1)], step.Logs.Select(l => l.Line!.Value));
        Assert.All(step.Logs, l => Assert.Equal("clues 1", l.Message));
    }

    [Fact]
    public void Logs_of_a_call_that_throws_are_kept_with_the_trace()
    {
        var plugin = new BoardScript((board, log) =>
        {
            log("before the failure");
            board.SetAnswer(0, 0, CellState.Black);
            throw new InvalidOperationException("broken");
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bound("Throws", plugin)]);
        Assert.Equal(RunStatus.PluginError, session.Run());
        Assert.Empty(session.Steps);
        Assert.Equal("before the failure", Assert.Single(session.ToTrace().Logs).Message);
    }

    [Fact]
    public void Completion_and_strategy_log_too()
    {
        var writer = new BoardScript((board, log) =>
        {
            log("deduce");
            if (board[0, 0] == CellState.Unknown) board.SetAnswer(0, 0, CellState.Black);
        });
        var session = new ReasoningSession(Puzzles.Cross5(),
            [Bound("Writer", writer), Bound("Completion", new LoggingCompletion()), Bound("Strategy", new LoggingStrategy())]);
        var step = session.Step().Step!;
        // The completion check of the start, then the strategy's choice, then the call it chose.
        Assert.Equal(["Completion: check", "Strategy: select Writer", "Writer: deduce"], step.Logs.Select(l => $"{l.PluginId}: {l.Message}"));
        Assert.Equal(["Completion: check"], session.PendingLogs.Select(l => $"{l.PluginId}: {l.Message}")); // the check after the step
    }

    [Fact]
    public void Trying_a_plugin_returns_its_logs_and_leaves_the_run_alone()
    {
        var session = new ReasoningSession(Puzzles.Cross5(), [Bound("Quiet", new BoardScript((_, log) => log("run")))]);
        var trial = session.Try(Bound("Tried", new BoardScript((_, log) => log("tried"))));
        Assert.Null(trial.Step);
        Assert.Equal("tried", Assert.Single(trial.Logs).Message);
        Assert.Empty(session.PendingLogs);
    }

    [Fact]
    public void Logging_outside_a_call_is_ignored()
    {
        var plugin = new BoardScript();
        Assert.Equal("logging fixture", plugin.Describe());
        var session = new ReasoningSession(Puzzles.Cross5(), [Bound("Outside", plugin)]);
        session.Run();
        Assert.Empty(session.ToTrace().Logs);
    }

    [Fact]
    public void Logs_are_limited_in_number_and_length()
    {
        var plugin = new BoardScript((_, log) =>
        {
            log(new string('a', 2500));
            for (var i = 0; i < 1200; i++) log("line " + i);
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bound("Chatty", plugin)]);
        session.Run();
        var logs = session.ToTrace().Logs;
        Assert.Equal(1001, logs.Count);
        Assert.Equal(new string('a', 2000) + "…（省略）", logs[0].Message);
        Assert.Equal("line 998", logs[999].Message);
        Assert.Contains("1000 件", logs[1000].Message);
    }

    [Fact]
    public void Logs_are_written_to_the_trace_json_and_read_back()
    {
        var plugin = new LineScript((line, log) =>
        {
            log("seen " + line.Id.Index);
            if (line.Id == LineRef.Row(0) && line.GetAnswer(0) == CellState.Unknown) line.SetAnswer(0, CellState.Black);
        });
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [Bound("Lines", plugin)]);
        session.Run();
        var trace = session.ToTrace();
        var json = Interchange.SerializeTrace(trace);
        Assert.Contains("\"logs\"", json);
        var read = Interchange.ParseTrace(json);
        Assert.Equal(trace.Steps[0].Logs, read.Steps[0].Logs);
        Assert.Equal(trace.Logs, read.Logs);
        Assert.Equal(LineRef.Row(0), read.Steps[0].Logs[0].Line);
        // A trace without logs (engine 0.5 and earlier, or nothing logged) writes none and reads as empty.
        var silent = new ReasoningSession(Puzzles.Ambiguous2(), [Bound("Silent", new BoardScript())]);
        silent.Run();
        var silentJson = Interchange.SerializeTrace(silent.ToTrace());
        Assert.DoesNotContain("\"logs\"", silentJson);
        Assert.Empty(Interchange.ParseTrace(silentJson).Logs);
    }
}
