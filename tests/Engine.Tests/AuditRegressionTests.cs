using System.Text.Json.Nodes;

namespace OekakiLogic.Engine.Tests;

/// <summary>
/// Regression tests for the design problems found in the phase 5 audit. Every plugin here is a fixture
/// (answer key, fixed cell, counting judge); none of them reasons about clues.
/// </summary>
public sealed class AuditRegressionTests
{
    private static string CrossTrace(Func<JsonObject, JsonObject>? edit = null)
    {
        var session = new ReasoningSession(Puzzles.Cross5(),
            [new PluginBinding("fixture.key", new AnswerKey(Puzzles.Cross5Answer))],
            new EngineOptions { MaxSteps = 3 });
        session.Run();
        var json = JsonNode.Parse(Interchange.SerializeTrace(session.ToTrace()))!.AsObject();
        return (edit?.Invoke(json) ?? json).ToJsonString();
    }

    // ---- Trace import: every malformed record is a format error, never a stray runtime exception ----

    [Fact]
    public void A_trace_with_duplicate_plugin_ids_is_a_format_error()
    {
        var json = CrossTrace(t =>
        {
            t["plugins"]!.AsArray().Add(t["plugins"]![0]!.DeepClone());
            return t;
        });
        var error = Assert.Throws<InterchangeFormatException>(() => Interchange.ParseTrace(json));
        Assert.Contains("fixture.key", error.Message);
    }

    [Theory]
    [InlineData("perCallMs", 1e300)]
    [InlineData("runMs", -1e300)]
    public void Time_limits_outside_TimeSpan_are_a_format_error(string field, double value)
    {
        var json = CrossTrace(t =>
        {
            t["limits"]![field] = value;
            return t;
        });
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseTrace(json));
    }

    [Fact]
    public void A_step_must_come_from_a_declared_deduction()
    {
        var json = CrossTrace(t =>
        {
            t["steps"]![0]!["pluginId"] = "fixture.other"; // a plugin the run never declared
            return t;
        });
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseTrace(json));
    }

    [Fact]
    public void A_record_of_Engine_0_6_with_code_versions_is_still_read()
    {
        // Engine 0.6 and before recorded each plugin's code (version, artifactHash, pluginVersion); they are ignored.
        var json = CrossTrace(t =>
        {
            t["plugins"]![0]!["version"] = "abababababab";
            t["plugins"]![0]!["artifactHash"] = "sha256:ab";
            t["steps"]![0]!["pluginVersion"] = "something else";
            return t;
        });
        var trace = Interchange.ParseTrace(json);
        Assert.Equal("fixture.key", trace.Plugins[0].PluginId);
        Assert.DoesNotContain("artifactHash", Interchange.SerializeTrace(trace));
    }

    [Fact]
    public void A_step_cannot_be_attributed_to_a_policy_plugin()
    {
        var json = CrossTrace(t =>
        {
            t["plugins"]![0]!["role"] = "completion";
            return t;
        });
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseTrace(json));
    }

    [Fact]
    public void An_unknown_plugin_role_is_a_format_error()
    {
        var json = CrossTrace(t =>
        {
            t["plugins"]![0]!["role"] = "oracle";
            return t;
        });
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseTrace(json));
    }

    [Fact]
    public void Replay_rejects_a_cell_recorded_twice_in_one_step()
    {
        var duplicate = CrossTrace(t =>
        {
            var operations = t["steps"]![0]!["operations"]!.AsArray();
            operations.Add(operations[0]!.DeepClone());
            return t;
        });
        Assert.Throws<ReplayException>(() => Interchange.ParseTrace(duplicate));

        // A cell listed both as new and as already known is the same defect.
        var overlap = CrossTrace(t =>
        {
            var step = t["steps"]![0]!;
            step["alreadyKnown"] = new JsonArray(step["assignments"]![0]!.DeepClone());
            return t;
        });
        Assert.Throws<ReplayException>(() => Interchange.ParseTrace(overlap));
    }

    [Fact]
    public void Traces_written_by_the_engine_still_parse()
    {
        var json = CrossTrace();
        Assert.Equal(json, JsonNode.Parse(Interchange.SerializeTrace(Interchange.ParseTrace(json)))!.ToJsonString());
    }

    // ---- One reader for run limits (browser Worker, native CLI and trace files) ---------------------

    [Fact]
    public void Limits_default_like_engine_options()
    {
        Assert.Equal(EngineOptions.Default, Interchange.ParseLimits(null));
        Assert.Equal(EngineOptions.Default, Interchange.ParseLimits("null"));
        Assert.Equal(EngineOptions.Default, Interchange.ParseLimits("{}"));
        // maxDeductionsPerCall was a limit of engine 0.2; it is read and ignored.
        var parsed = Interchange.ParseLimits("""{"maxSteps":4,"maxDeductionsPerCall":7,"perCallMs":2000,"runMs":null}""");
        Assert.Equal(new EngineOptions { MaxSteps = 4, PerCallTimeLimit = TimeSpan.FromSeconds(2) }, parsed);
    }

    [Fact]
    public void Limits_round_trip_through_a_trace()
    {
        var options = new EngineOptions { MaxSteps = 9, PerCallTimeLimit = TimeSpan.FromMilliseconds(250), RunTimeLimit = TimeSpan.FromSeconds(3) };
        var trace = new ReasoningSession(Puzzles.Ambiguous2(), [], options).ToTrace();
        var limits = JsonNode.Parse(Interchange.SerializeTrace(trace))!["limits"]!.ToJsonString();
        Assert.Equal(options, Interchange.ParseLimits(limits));
    }

    [Theory]
    [InlineData("""{"maxSteps":1.5}""")]
    [InlineData("""{"perCallMs":1e300}""")]
    [InlineData("""{"runMs":"30s"}""")]
    [InlineData("[]")]
    [InlineData("not json")]
    public void Malformed_limits_are_a_format_error(string json)
    {
        Assert.Throws<InterchangeFormatException>(() => Interchange.ParseLimits(json));
    }

    [Fact]
    public void Out_of_range_limits_are_kept_for_the_session_to_report()
    {
        // Range checks belong to the session, which records them as INVALID_INPUT with a code.
        var options = Interchange.ParseLimits("""{"maxSteps":-1}""");
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [], options);
        Assert.Equal(RunStatus.InvalidInput, session.Status);
        Assert.Equal("options.max-steps", session.Termination!.Code);
    }

    // ---- Execution method name has one source --------------------------------------------------

    [Fact]
    public void The_recorded_strategy_name_follows_the_recorded_plugins()
    {
        var strategy = new PluginBinding("s", new BasicStrategyCopy());
        var withStrategy = new ReasoningSession(Puzzles.Ambiguous2(), [strategy]).ToTrace();
        var without = new ReasoningSession(Puzzles.Ambiguous2(), []).ToTrace();
        Assert.Equal(EngineInfo.PluginSelectedStrategy, withStrategy.Strategy);
        Assert.Equal(EngineInfo.StrategyFor(withStrategy.Plugins), withStrategy.Strategy);
        Assert.Equal(EngineInfo.Strategy, without.Strategy);
        Assert.Equal(EngineInfo.StrategyFor(without.Plugins), without.Strategy);
    }

    private sealed class BasicStrategyCopy : StrategyPlugin
    {
        public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining) =>
            remaining.Count == 0 ? null : remaining[0];
    }

    // ---- A stop is attributed only to a plugin that was actually running ----------------------------

    private sealed class CountingJudge : CompletionPlugin
    {
        public int Calls { get; private set; }

        public override CompletionStatus Check(IReadOnlyBoard board)
        {
            Calls++;
            return CompletionStatus.Incomplete;
        }
    }

    [Fact]
    public void Cancelling_before_a_custom_judge_runs_does_not_blame_it()
    {
        var judge = new CountingJudge();
        var session = new ReasoningSession(Puzzles.Ambiguous2(), [new("judge", judge)]);
        var outcome = session.Step(new CancellationToken(canceled: true));
        Assert.Equal(RunStatus.Cancelled, outcome.Status);
        Assert.Equal(0, judge.Calls);
        Assert.Null(session.Termination!.PluginId);
    }

    // ---- Artifact hashes use one notation everywhere ------------------------------------------

    [Fact]
    public void Artifact_hash_is_lowercase_sha256_with_prefix()
    {
        // FIPS 180-2 test vector for "abc".
        Assert.Equal("sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", ArtifactHash.Compute("abc"u8));
        Assert.Equal("sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", ArtifactHash.Compute([]));
    }
}
