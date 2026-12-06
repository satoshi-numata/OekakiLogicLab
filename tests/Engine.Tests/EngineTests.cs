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
        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Filled)]);
        var session = new ReasoningSession(puzzle, []);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal(".....\n.....\n..#..\n.....\n.....", session.Board!.ToString());
    }

    [Fact]
    public void A02_fixture_plugin_changes_only_its_cells_and_is_recorded()
    {
        var deduction = new Deduction(
            [new CellAssignment(2, 2, CellState.Filled), new CellAssignment(0, 0, CellState.Empty)],
            new Evidence([new Cell(2, 0)], [LineRef.Row(2), LineRef.Column(2)], "fixed fixture"));
        var plugin = new PluginBinding("fixture.fixed", "1.2.3", new FixedDeductions(deduction)) { ArtifactHash = "sha256:test" };
        var session = new ReasoningSession(Puzzles.Cross5(), [plugin]);

        var outcome = session.Step();
        Assert.Equal(RunStatus.Running, outcome.Status);
        var step = Assert.IsType<Step>(outcome.Step);
        Assert.Equal(1, step.Number);
        Assert.Equal(0, step.BeforeRevision);
        Assert.Equal(new PluginRef("fixture.fixed", "1.2.3", "sha256:test"), step.Plugin);
        Assert.Equal(deduction.Assignments, step.Changes);
        Assert.Empty(step.AlreadyKnown);
        Assert.Equal([new Cell(2, 0)], step.Evidence.Cells);
        Assert.Equal([LineRef.Row(2), LineRef.Column(2)], step.Evidence.Lines);
        Assert.Equal("fixed fixture", step.Evidence.Explanation);
        Assert.Equal("x....\n.....\n..#..\n.....\n.....", session.Board!.ToString());

        // The same deduction is now fully known, so it no longer counts as progress.
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Single(session.Steps);
    }

    [Fact]
    public void A03_ten_cells_clue_seven_fixture_marks_the_four_expected_cells()
    {
        // Test-only rule: the four cells are hard-coded here, the test does not derive them.
        int[] expected = [3, 4, 5, 6];
        var rule = new Scripted(board =>
        {
            var row = board.GetRow(0);
            return [new Deduction([.. expected.Select(i => row.Assign(i, CellState.Filled))], Evidence.FromLine(row.Id, "A03 fixture"))];
        });
        var session = new ReasoningSession(Puzzles.Line10Clue7(), [Bind.Fixture("a03", rule)]);
        var step = session.Step().Step!;
        Assert.Equal(expected.Select(x => new Cell(x, 0)), step.Changes.Select(c => c.Cell));
        Assert.All(step.Changes, c => Assert.Equal(CellState.Filled, c.State));
        Assert.Equal("...####...", session.Board!.ToString());
        Assert.Equal(4, session.Board.GetRow(0).Count(s => s == CellState.Filled));
        Assert.Equal([LineRef.Row(0)], step.Evidence.Lines);
    }

    public static TheoryData<string, string> InvalidDeductions => new()
    {
        { "deduction.bounds", "out-of-bounds" },
        { "deduction.bounds", "negative" },
        { "deduction.conflict", "conflict" },
        { "deduction.state", "unknown" },
        { "deduction.state", "undefined" },
        { "deduction.duplicate", "contradictory-duplicate" },
        { "deduction.duplicate", "same-duplicate" },
        { "deduction.empty", "empty" },
        { "deduction.null", "null" },
        { "deduction.assignments-null", "null-assignments" },
        { "evidence.null", "null-evidence" },
        { "evidence.explanation-null", "null-explanation" },
        { "evidence.cells-null", "null-evidence-cells" },
        { "evidence.cell-bounds", "evidence-cell" },
        { "evidence.line-bounds", "evidence-line" },
        { "evidence.line-axis", "evidence-axis" },
    };

    [Theory]
    [MemberData(nameof(InvalidDeductions))]
    public void A04_structurally_invalid_deductions_stop_the_run_without_partial_updates(string code, string kind)
    {
        var ok = new CellAssignment(1, 1, CellState.Filled);
        var why = new Evidence([], [], "bad fixture");
        Deduction? bad = kind switch
        {
            "out-of-bounds" => new([ok, new CellAssignment(5, 0, CellState.Filled)], why),
            "negative" => new([ok, new CellAssignment(0, -1, CellState.Filled)], why),
            "conflict" => new([ok, new CellAssignment(2, 2, CellState.Empty)], why),
            "unknown" => new([ok, new CellAssignment(0, 0, CellState.Unknown)], why),
            "undefined" => new([ok, new CellAssignment(0, 0, (CellState)7)], why),
            "contradictory-duplicate" => new([ok, ok with { State = CellState.Empty }], why),
            "same-duplicate" => new([ok, ok], why),
            "empty" => new([], why),
            "null" => null,
            "null-assignments" => new(null!, why),
            "null-evidence" => new([ok], null!),
            "null-explanation" => new([ok], new Evidence([], [], null!)),
            "null-evidence-cells" => new([ok], new Evidence(null!, [], "x")),
            "evidence-cell" => new([ok], new Evidence([new Cell(9, 9)], [], "x")),
            "evidence-line" => new([ok], new Evidence([], [LineRef.Column(5)], "x")),
            "evidence-axis" => new([ok], new Evidence([], [new LineRef((Axis)4, 0)], "x")),
            _ => throw new ArgumentException(kind),
        };
        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Filled)]);
        var session = new ReasoningSession(puzzle, [Bind.Fixture("bad", new FixedDeductions(bad!))]);

        var outcome = session.Step();
        Assert.Equal(RunStatus.InvalidDeduction, outcome.Status);
        Assert.Null(outcome.Step);
        Assert.Equal(code, outcome.Termination!.Code);
        Assert.Equal("fixture.bad", outcome.Termination.PluginId);
        Assert.Equal(0, outcome.Termination.DeductionIndex);
        Assert.Empty(session.Steps);
        Assert.True(session.Board!.HasSameCells(session.InitialBoard!));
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
            return board[0, 0] == CellState.Filled ? [Make.Fill((1, 0))] : [];
        });
        var second = new Scripted(board =>
        {
            log.Add("B");
            return [Make.Fill((0, 0))];
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("a", first), Bind.Fixture("b", second)]);

        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal(["fixture.b", "fixture.a"], session.Steps.Select(s => s.Plugin.PluginId));
        Assert.Equal("ABAAB", string.Concat(log));
        Assert.Equal([3, 2], session.Statistics.Select(s => s.Calls));
        Assert.Equal([1, 1], session.Statistics.Select(s => s.AcceptedSteps));
    }

    [Fact]
    public void Only_the_first_progressing_deduction_is_accepted_and_the_enumerator_is_disposed()
    {
        var disposed = false;
        var reachedThird = false;
        IEnumerable<Deduction> Lazy()
        {
            try
            {
                yield return Make.Fill((2, 2)); // already known: skipped, but still checked
                yield return Make.Blank((0, 0));
                reachedThird = true;
                yield return Make.Blank((1, 0));
            }
            finally
            {
                disposed = true;
            }
        }
        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Filled)]);
        var session = new ReasoningSession(puzzle, [Bind.Fixture("lazy", new Scripted(_ => Lazy()))]);

        var step = session.Step().Step!;
        Assert.Equal([new CellAssignment(0, 0, CellState.Empty)], step.Changes);
        Assert.False(reachedThird);
        Assert.True(disposed);
        Assert.Equal(2, session.Statistics[0].ExaminedDeductions);
    }

    [Fact]
    public void Partially_known_deductions_record_known_cells_separately()
    {
        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Filled)]);
        var session = new ReasoningSession(puzzle, [Bind.Fixture("f", new FixedDeductions(Make.Fill((2, 2), (2, 1))))]);
        var step = session.Step().Step!;
        Assert.Equal([new CellAssignment(2, 1, CellState.Filled)], step.Changes);
        Assert.Equal([new CellAssignment(2, 2, CellState.Filled)], step.AlreadyKnown);
    }

    [Fact]
    public void Invalid_deductions_are_not_skipped_even_when_a_later_one_would_progress()
    {
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("f", new FixedDeductions(Make.Fill((9, 9)), Make.Fill((0, 0))))]);
        Assert.Equal(RunStatus.InvalidDeduction, session.Step().Status);
        Assert.Empty(session.Steps);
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
        Assert.Equal(13, session.Statistics[0].NewFilled);
    }

    [Fact]
    public void A_completed_line_that_contradicts_its_clue_stops_the_run_after_the_step()
    {
        var wrong = new FixedDeductions(new Deduction(
            [.. Enumerable.Range(0, 5).Select(x => new CellAssignment(x, 0, CellState.Filled))],
            Evidence.FromLine(LineRef.Row(0), "wrong fixture")));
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
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("f", new FixedDeductions(Make.Fill((0, 0), (1, 0), (2, 0), (3, 0))))]);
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
    [InlineData("options.max-deductions")]
    public void Invalid_settings_are_reported_as_invalid_input(string code)
    {
        var silent = new Silent();
        PluginBinding[] plugins = code switch
        {
            "plugin.duplicate" => [Bind.Fixture("s", silent), Bind.Fixture("s", silent)],
            "plugin.id" => [new PluginBinding(" ", "1", silent)],
            _ => [],
        };
        var options = code == "options.max-deductions" ? new EngineOptions { MaxDeductionsPerCall = 0 } : null;
        var session = new ReasoningSession(Puzzles.Cross5(), plugins, options);
        Assert.Equal(RunStatus.InvalidInput, session.Status);
        Assert.Equal(code, session.Termination!.Code);
    }

    [Fact]
    public void Exceptions_are_plugin_errors()
    {
        static IEnumerable<Deduction> Late()
        {
            yield return Make.Fill((2, 2));
            throw new InvalidOperationException("late-fixture");
        }
        var eager = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("eager", new Scripted(_ => throw new FormatException("eager-fixture")))]);
        Assert.Equal(RunStatus.PluginError, eager.Run());
        Assert.Equal("eager-fixture", eager.Termination!.Message);
        Assert.Equal("System.FormatException", eager.Termination.ExceptionType);

        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Filled)]);
        var late = new ReasoningSession(puzzle, [Bind.Fixture("late", new Scripted(_ => Late()))]);
        Assert.Equal(RunStatus.PluginError, late.Run());
        Assert.Equal("late-fixture", late.Termination!.Message);
        Assert.Equal(0, late.Termination.DeductionIndex);
        Assert.True(late.Board!.HasSameCells(late.InitialBoard!));
    }

    [Fact]
    public void Exceptions_while_disposing_are_plugin_errors()
    {
        static IEnumerable<Deduction> Faulty()
        {
            try
            {
                yield return Make.Fill((0, 0));
            }
            finally
            {
                throw new InvalidOperationException("dispose-fixture");
            }
        }
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("faulty", new Scripted(_ => Faulty()))]);
        Assert.Equal(RunStatus.PluginError, session.Run());
        Assert.Equal("plugin.dispose", session.Termination!.Code);
        Assert.Empty(session.Steps);
    }

    [Fact]
    public void A_null_sequence_is_an_invalid_deduction()
    {
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("null", new Scripted(_ => null!))]);
        Assert.Equal(RunStatus.InvalidDeduction, session.Run());
        Assert.Equal("plugin.null-sequence", session.Termination!.Code);
    }

    [Fact]
    public void Cancellation_before_a_step_does_not_call_plugins()
    {
        var silent = new Silent();
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("s", silent)]);
        Assert.Equal(RunStatus.Cancelled, session.Run(new CancellationToken(canceled: true)));
        Assert.Equal(0, silent.Calls);
    }

    [Fact]
    public void A_stop_requested_during_a_call_is_honored_between_its_deductions()
    {
        using var stop = new CancellationTokenSource();
        var start = Board.Create(Puzzles.Cross5()).With(new CellAssignment(2, 0, CellState.Filled));
        IEnumerable<Deduction> Deductions()
        {
            stop.Cancel();
            yield return Make.Fill((2, 0)); // already known: the engine asks for the next one
            yield return Make.Fill((2, 1));
        }
        var plugin = new Scripted(_ => Deductions());
        var session = new ReasoningSession(start, [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.Cancelled, session.Run(stop.Token));
        Assert.Empty(session.Steps);
        Assert.Equal("fixture.p", session.Termination!.PluginId);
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
        IEnumerable<Deduction> Slow()
        {
            clock.Advance(TimeSpan.FromSeconds(3));
            yield return Make.Fill((0, 0));
        }
        var options = new EngineOptions { PerCallTimeLimit = TimeSpan.FromSeconds(2) };
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("slow", new Scripted(_ => Slow()))], options, clock);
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
            return key.Infer(board);
        });
        var options = new EngineOptions { RunTimeLimit = TimeSpan.FromSeconds(2.5) };
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)], options, clock);
        clock.Advance(TimeSpan.FromHours(1)); // idle time between operations is not counted
        Assert.Equal(RunStatus.Timeout, session.Run());
        Assert.Equal("timeout.run", session.Termination!.Code);
        Assert.Equal(2, session.Steps.Count);
    }

    [Fact]
    public void Endless_non_progress_is_limited()
    {
        static IEnumerable<Deduction> Endless()
        {
            while (true) yield return Make.Fill((2, 2));
        }
        var puzzle = new Puzzle(5, 5, Puzzles.Cross5().RowClues, Puzzles.Cross5().ColumnClues, [new CellAssignment(2, 2, CellState.Filled)]);
        var session = new ReasoningSession(puzzle, [Bind.Fixture("endless", new Scripted(_ => Endless()))], new EngineOptions { MaxDeductionsPerCall = 1000 });
        Assert.Equal(RunStatus.LimitReached, session.Run());
        Assert.Equal("limit.deductions-per-call", session.Termination!.Code);
        Assert.Equal(1000, session.Statistics[0].ExaminedDeductions);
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
    public void Plugins_cannot_change_the_engine_board()
    {
        var plugin = new Scripted(board =>
        {
            // A plugin may build its own hypothetical board, but the engine never sees it.
            _ = ((Board)board).With(new CellAssignment(0, 0, CellState.Filled));
            return [];
        });
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("p", plugin)]);
        Assert.Equal(RunStatus.Stalled, session.Run());
        Assert.Equal(25, session.Board!.UnknownCount);
    }

    [Fact]
    public void Steps_are_copies_of_what_the_plugin_returned()
    {
        var assignments = new List<CellAssignment> { new(0, 0, CellState.Empty) };
        var cells = new List<Cell> { new(1, 1) };
        var session = new ReasoningSession(Puzzles.Cross5(),
            [Bind.Fixture("p", new FixedDeductions(new Deduction(assignments, new Evidence(cells, [], "x"))))]);
        var step = session.Step().Step!;
        assignments[0] = new CellAssignment(4, 4, CellState.Filled);
        cells.Clear();
        Assert.Equal([new CellAssignment(0, 0, CellState.Empty)], step.Changes);
        Assert.Equal([new Cell(1, 1)], step.Evidence.Cells);
    }

    [Fact]
    public void Try_previews_without_changing_the_run()
    {
        var silent = new Silent();
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("s", silent)]);
        session.Run();
        var trial = session.Try(Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer)));
        Assert.Null(trial.Failure);
        Assert.Equal([new CellAssignment(0, 0, CellState.Empty)], trial.Deduction!.Changes);
        Assert.Equal(RunStatus.Stalled, session.Status);
        Assert.Empty(session.Steps);
        Assert.Equal(25, session.Board!.UnknownCount);
        Assert.Equal(1, session.Statistics[0].Calls);

        var failing = session.Try(Bind.Fixture("boom", new Scripted(_ => throw new InvalidOperationException("boom"))));
        Assert.Equal(RunStatus.PluginError, failing.Failure!.Status);
        Assert.Null(session.Try(Bind.Fixture("quiet", new Silent())).Deduction);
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
        steps[3] = steps[3] with { Changes = steps[1].Changes };
        Assert.Throws<ReplayException>(() => Replay.Apply(trace.InitialBoard!, steps));
        steps = [.. trace.Steps];
        steps.RemoveAt(0);
        Assert.Throws<ReplayException>(() => Replay.Apply(trace.InitialBoard!, steps));
    }
}
