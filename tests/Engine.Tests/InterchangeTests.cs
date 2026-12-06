using System.Reflection;

namespace OekakiLogic.Engine.Tests;

public sealed class InterchangeTests
{
    private static string Fixture(string name) => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", name));

    [Fact]
    public void The_design_document_puzzle_example_is_read()
    {
        var document = Interchange.ParsePuzzle(Fixture("cross-5.json"));
        Assert.Equal("example.cross-5", document.PuzzleId);
        Assert.Equal("Cross 5x5", document.Title);
        Assert.Equal(new PuzzleSource("original"), document.Source);
        Assert.Equal(["fixture"], document.Tags);
        Assert.Equal(5, document.Puzzle.Width);
        Assert.Equal([5], document.Puzzle.RowClues[2]);
        Assert.Empty(document.Puzzle.InitialCells);
        Assert.True(document.Puzzle.IsValid);
    }

    [Fact]
    public void Puzzles_round_trip()
    {
        var puzzle = new Puzzle(3, 2, [[1, 1], []], [[1], [], [1]], [new CellAssignment(1, 0, CellState.White)]);
        var document = new PuzzleDocument(puzzle) { PuzzleId = "t", Title = "題", Source = new("original", "CC0", "memo", "me"), Tags = ["a", "b"] };
        var json = Interchange.SerializePuzzle(document);
        var back = Interchange.ParsePuzzle(json);
        Assert.Equal(json, Interchange.SerializePuzzle(back));
        Assert.Equal([new CellAssignment(1, 0, CellState.White)], back.Puzzle.InitialCells);
        Assert.Equal(document.Tags, back.Tags);
    }

    [Fact]
    public void External_zero_clues_become_empty_lines()
    {
        var document = Interchange.ParsePuzzle("""
            {"schemaVersion":1,"width":2,"height":1,"rowClues":[[0]],"columnClues":[[0],[0]]}
            """);
        Assert.Empty(document.Puzzle.RowClues[0]);
        Assert.True(document.Puzzle.IsValid);
    }

    [Fact]
    public void Structural_problems_are_left_to_validation()
    {
        var document = Interchange.ParsePuzzle("""
            {"schemaVersion":1,"width":2,"height":1,"rowClues":[[3]],"columnClues":[[1],[1]]}
            """);
        Assert.Contains("clue.length", document.Puzzle.Validate().Select(i => i.Code));
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("[]")]
    [InlineData("""{"width":1,"height":1,"rowClues":[[]],"columnClues":[[]]}""")]
    [InlineData("""{"schemaVersion":2,"width":1,"height":1,"rowClues":[[]],"columnClues":[[]]}""")]
    [InlineData("""{"schemaVersion":1,"height":1,"rowClues":[[]],"columnClues":[[]]}""")]
    [InlineData("""{"schemaVersion":1,"width":"1","height":1,"rowClues":[[]],"columnClues":[[]]}""")]
    [InlineData("""{"schemaVersion":1,"width":1,"height":1,"rowClues":[[1.5]],"columnClues":[[]]}""")]
    [InlineData("""{"schemaVersion":1,"width":1,"height":1,"rowClues":[1],"columnClues":[[]]}""")]
    [InlineData("""{"schemaVersion":1,"width":1,"height":1,"rowClues":[[]],"columnClues":[[]],"initialCells":[{"x":0,"y":0,"state":"filled"}]}""")]
    public void Malformed_json_is_rejected(string json)
    {
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParsePuzzle(json));
    }

    [Fact]
    public void Traces_round_trip_and_replay()
    {
        var session = new ReasoningSession(Puzzles.Cross5(),
            [new PluginBinding("fixture.key", new AnswerKey(Puzzles.Cross5Answer))],
            new EngineOptions { MaxSteps = 7, PerCallTimeLimit = TimeSpan.FromMilliseconds(2000) });
        session.Run();
        var json = Interchange.SerializeTrace(session.ToTrace());
        var back = Interchange.ParseTrace(json);
        Assert.Equal(json, Interchange.SerializeTrace(back));
        Assert.Equal(RunStatus.LimitReached, back.Status);
        Assert.Equal(7, back.Steps.Count);
        Assert.Equal("fixture.key", back.Steps[0].Plugin.PluginId);
        // The record names plugins by ID (and role): no code version or artifact hash.
        Assert.DoesNotContain("\"version\"", json);
        Assert.DoesNotContain("artifactHash", json);
        Assert.DoesNotContain("pluginVersion", json);
        Assert.Equal(session.Board!.ToString(), back.FinalBoard!.ToString());
        Assert.Contains("\"strategy\": \"priority-restart-v1\"", json);
        Assert.Contains("\"status\": \"LIMIT_REACHED\"", json);
        Assert.Contains("\"state\": \"white\"", json);
    }

    [Fact]
    public void Invalid_input_traces_round_trip()
    {
        var session = new ReasoningSession(new Puzzle(2, 1, [[3]], [[1], [1]]), []);
        var json = Interchange.SerializeTrace(session.ToTrace());
        var back = Interchange.ParseTrace(json);
        Assert.Null(back.InitialBoard);
        Assert.Equal(RunStatus.InvalidInput, back.Status);
        Assert.Equal(LineRef.Row(0), back.Termination!.PuzzleIssues.Single().Line);
        Assert.Equal(json, Interchange.SerializeTrace(back));
    }

    [Fact]
    public void Traces_that_cannot_be_replayed_are_rejected()
    {
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer))], new EngineOptions { MaxSteps = 2 });
        session.Run();
        var json = Interchange.SerializeTrace(session.ToTrace());
        var tampered = json.Replace("\"x\": 1,\n", "\"x\": 0,\n");
        Assert.NotEqual(json, tampered);
        Assert.Throws<ReplayException>(() => Interchange.ParseTrace(tampered));
    }

    [Fact]
    public void Steps_and_terminations_serialize_like_trace_elements()
    {
        // The execution Worker sends steps and terminations one by one; they must match the trace's own elements.
        var session = new ReasoningSession(Puzzles.Cross5(), [Bind.Fixture("key", new AnswerKey(Puzzles.Cross5Answer))]);
        session.Run();
        var trace = System.Text.Json.Nodes.JsonNode.Parse(Interchange.SerializeTrace(session.ToTrace()))!;
        var steps = trace["steps"]!.AsArray();
        Assert.Equal(session.Steps.Count, steps.Count);
        for (var i = 0; i < steps.Count; i++)
            Assert.Equal(steps[i]!.ToJsonString(), System.Text.Json.Nodes.JsonNode.Parse(Interchange.SerializeStep(session.Steps[i]))!.ToJsonString());
        Assert.Equal(trace["termination"]!.ToJsonString(),
            System.Text.Json.Nodes.JsonNode.Parse(Interchange.SerializeTermination(session.Termination!))!.ToJsonString());
    }

    [Fact]
    public void Issues_serialize_as_an_array()
    {
        Assert.Equal("[]", Interchange.SerializeIssues([]).Trim());
        var issues = System.Text.Json.Nodes.JsonNode.Parse(Interchange.SerializeIssues(new Puzzle(2, 1, [[3]], [[1], [1]]).Validate()))!.AsArray();
        Assert.NotEmpty(issues);
        Assert.Equal("row", (string)issues[0]!["line"]!["axis"]!);
    }

    [Fact]
    public void Board_rows_are_read_or_rejected_with_a_format_error()
    {
        var board = Interchange.ParseBoardRows(Puzzles.Cross5(), ["..#..", ".....", "x....", ".....", "....."]);
        Assert.Equal(2, 25 - board.UnknownCount);
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseBoardRows(Puzzles.Cross5(), ["..#.."]));
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseBoardRows(Puzzles.Cross5(), ["..?..", ".....", ".....", ".....", "....."]));
    }

    [Fact]
    public void Every_status_has_a_stable_name()
    {
        foreach (var status in Enum.GetValues<RunStatus>())
            Assert.Equal(status, Interchange.ParseStatus(Interchange.StatusName(status)));
        Assert.Equal("INVALID_DEDUCTION", Interchange.StatusName(RunStatus.InvalidDeduction));
    }
}

/// <summary>Dependency direction and the public plugin surface (design document 6.1, 7.3).</summary>
public sealed class ArchitectureTests
{
    [Fact]
    public void Contracts_depend_only_on_the_base_class_library()
    {
        var references = typeof(Board).Assembly.GetReferencedAssemblies().Select(a => a.Name!);
        Assert.All(references, name => Assert.True(name.StartsWith("System.", StringComparison.Ordinal) || name == "netstandard", name));
    }

    [Fact]
    public void The_engine_depends_only_on_contracts_and_the_base_class_library()
    {
        var references = typeof(ReasoningSession).Assembly.GetReferencedAssemblies().Select(a => a.Name!);
        Assert.All(references, name => Assert.True(name.StartsWith("System.", StringComparison.Ordinal) || name is "OekakiLogic.Api" or "OekakiLogic.PluginContracts", name));
    }

    [Fact]
    public void The_public_plugin_surface_is_reviewed()
    {
        // Adding a public type to Contracts changes what every plugin can use; update this list only after review.
        string[] expected =
        [
            "Axis", "Board", "Cell", "CellAssignment", "CellState", "IBoard", "ILine",
            "IReadOnlyBoard", "IReadOnlyLine", "LineRef", "Puzzle", "PuzzleException", "PuzzleIssue", "TagAssignment",
        ];
        var actual = typeof(Board).Assembly.GetExportedTypes().Select(t => t.Name).Order(StringComparer.Ordinal);
        Assert.Equal(expected, actual);
        string[] roles = ["BoardDeductionPlugin", "CompletionPlugin", "CompletionStatus", "DeductionPlugin", "ICompletionPlugin", "IDeductionPlugin", "IStrategyPlugin", "LineDeductionPlugin", "Plugin", "StrategyPlugin"];
        Assert.Equal(roles, typeof(Plugin).Assembly.GetExportedTypes().Select(t => t.Name).Order(StringComparer.Ordinal));
    }

    [Fact]
    public void Board_members_never_mutate_the_instance()
    {
        var mutators = typeof(Board).GetProperties(BindingFlags.Public | BindingFlags.Instance).Where(p => p.SetMethod is { IsPublic: true });
        Assert.Empty(mutators);
    }
}
