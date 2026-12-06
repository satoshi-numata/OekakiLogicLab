using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using System.Text.Json.Nodes;
using OekakiLogic.Api;
using OekakiLogic.Engine;

namespace OekakiLogic.Runtime;

/// <summary>
/// Loads compiled plugin artifacts and drives one <see cref="ReasoningSession"/>. Runs in the execution Worker,
/// which the page terminates and recreates when a plugin does not return (watchdog).
/// The session is the authoritative board and history; the page only keeps a display copy.
/// </summary>
[System.Runtime.Versioning.SupportedOSPlatform("browser")]
public static partial class ExecutionService
{
    private static readonly Dictionary<string, Type> Artifacts = new(StringComparer.Ordinal);
    private static ReasoningSession? session;

    /// <summary>
    /// Loads an artifact once per hash. The hash is recomputed from the image here, so a run's recorded
    /// artifactHash always names the code that ran. Loading does not run plugin code; instantiation happens per run.
    /// </summary>
    [JSExport]
    public static string Load(byte[] image, string artifactHash, string entryType)
    {
        try
        {
            if (ArtifactHash.Compute(image) != artifactHash)
                return Error("artifact.hash", "成果物の内容が指定されたハッシュと一致しません。");
            if (Artifacts.TryGetValue(artifactHash, out var loaded))
                return loaded.FullName == entryType ? Ok(new JsonObject()) : Error("artifact.contract", $"{artifactHash} の実装クラスは {loaded.FullName} です。");
            var type = Assembly.Load(image).GetType(entryType, throwOnError: false);
            if (type is null || PluginRoles.Of(type) is null || type.IsAbstract || type.GetConstructor(Type.EmptyTypes) is null)
                return Error("artifact.contract", $"{entryType} は引数なしで生成できる 単一役割のプラグインではありません。");
            // A build of an earlier API overrides members the current base classes no longer have (Infer with a
            // CancellationToken), so the current abstract members stay unimplemented. Reflection only: no plugin code runs.
            if (type.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic).Any(m => m.IsAbstract))
                return Outdated(entryType);
            Artifacts[artifactHash] = type;
            return Ok(new JsonObject());
        }
        catch (TypeLoadException)
        {
            // A build of an earlier API names types the current contracts no longer have (IAlgorithm).
            return Outdated(entryType);
        }
        catch (Exception ex) when (ex is BadImageFormatException or FileLoadException)
        {
            return Error("artifact.load", ex.Message);
        }
    }

    private static string Outdated(string entryType) =>
        Error("artifact.api", $"{entryType} は以前のプラグイン API でコンパイルされています。現在の API（v{Plugin.ApiVersion}）に合わせて書き直し、スタジオでコンパイルし直してください。");

    [JSExport]
    public static bool IsLoaded(string artifactHash) => Artifacts.ContainsKey(artifactHash);

    /// <summary>
    /// Starts a run. Config: { puzzle: &lt;puzzle JSON&gt;, startBoard: [rows] | null,
    /// plugins: [{ pluginId, version, artifactHash }], limits: { maxSteps, maxDeductionsPerCall, perCallMs, runMs } }.
    /// Returns the trace header (the trace with no steps yet).
    /// </summary>
    [JSExport]
    public static string Start(string configJson)
    {
        session = null;
        try
        {
            var config = JsonNode.Parse(configJson)!.AsObject();
            var puzzle = Interchange.ParsePuzzle(config["puzzle"]!.ToJsonString()).Puzzle;
            var bindings = new List<PluginBinding>();
            foreach (var node in config["plugins"]!.AsArray())
            {
                var id = (string)node!["pluginId"]!;
                var hash = (string)node["artifactHash"]!;
                if (!Artifacts.TryGetValue(hash, out var type))
                    return Error("artifact.missing", $"{id} の成果物が読み込まれていません。");
                if (PluginRoles.Of(type) != ((string?)node["role"] ?? "deduction"))
                    return Error("artifact.role", $"{id} の役割が実行設定と一致しません。");
                object algorithm;
                try
                {
                    algorithm = Activator.CreateInstance(type)!;
                }
                catch (Exception ex) when (ex is TargetInvocationException or MemberAccessException or TypeLoadException)
                {
                    return Error("plugin.create", $"{id} を生成できません: {ex.GetBaseException().Message}");
                }
                bindings.Add(new PluginBinding(id, (string)node["version"]!, algorithm) { ArtifactHash = hash });
            }
            var options = Interchange.ParseLimits(config["limits"]?.ToJsonString());
            var rows = config["startBoard"] is JsonArray array ? array.Select(r => (string)r!).ToArray() : null;
            session = rows is null || !puzzle.IsValid
                ? new ReasoningSession(puzzle, bindings, options)
                : new ReasoningSession(Interchange.ParseBoardRows(puzzle, rows), bindings, options);
            return Ok(new JsonObject { ["trace"] = JsonNode.Parse(Interchange.SerializeTrace(session.ToTrace())) });
        }
        catch (Exception ex) when (ex is InterchangeFormatException or JsonException or InvalidOperationException or NullReferenceException or FormatException)
        {
            return Error("config.invalid", ex.Message);
        }
    }

    /// <summary>
    /// Advances until the run ends, <paramref name="maxSteps"/> steps are accepted, or <paramref name="budgetMs"/> elapses,
    /// so the page can pause between chunks and keep the UI responsive.
    /// </summary>
    [JSExport]
    public static string Step(int maxSteps, int budgetMs)
    {
        if (session is null) return Error("session.none", "実行が開始されていません。");
        var watch = Stopwatch.StartNew();
        var steps = new JsonArray();
        while (session.Status == RunStatus.Running && steps.Count < maxSteps)
        {
            var outcome = session.Step();
            if (outcome.Step is { } step) steps.Add(JsonNode.Parse(Interchange.SerializeStep(step)));
            if (watch.ElapsedMilliseconds >= budgetMs) break;
        }
        return Ok(Snapshot(steps));
    }

    /// <summary>Records a stop request as CANCELLED (between steps; a stuck plugin is handled by terminating the Worker).</summary>
    [JSExport]
    public static string Cancel()
    {
        if (session is null) return Error("session.none", "実行が開始されていません。");
        session.Step(new CancellationToken(canceled: true));
        return Ok(Snapshot([]));
    }

    /// <summary>Previews one plugin on the current board without changing the run (Try selected).</summary>
    [JSExport]
    public static string Try(string pluginId, string version, string artifactHash)
    {
        if (session is null) return Error("session.none", "実行が開始されていません。");
        if (!Artifacts.TryGetValue(artifactHash, out var type)) return Error("artifact.missing", $"{pluginId} の成果物が読み込まれていません。");
        if (PluginRoles.Of(type) != "deduction") return Error("artifact.role", "試行の対象は Deduction です。");
        try
        {
            var algorithm = Activator.CreateInstance(type)!;
            var trial = session.Try(new PluginBinding(pluginId, version, algorithm) { ArtifactHash = artifactHash });
            var result = new JsonObject
            {
                ["failure"] = trial.Failure is null ? null : JsonNode.Parse(Interchange.SerializeTermination(trial.Failure)),
                ["deduction"] = null,
            };
            if (trial.Deduction is { } check)
            {
                var preview = new Step(session.Revision + 1, trial.Plugin, check.Changes, check.AlreadyKnown, check.Evidence!);
                result["deduction"] = JsonNode.Parse(Interchange.SerializeStep(preview));
            }
            return Ok(result);
        }
        catch (Exception ex) when (ex is TargetInvocationException or TypeLoadException)
        {
            return Error("plugin.create", $"{pluginId} を生成できません: {ex.GetBaseException().Message}");
        }
        catch (InvalidOperationException ex)
        {
            return Error("session.invalid", ex.Message);
        }
    }

    /// <summary>
    /// Calls <see cref="Plugin.Describe"/> on a new instance of a loaded artifact: the plugin's own description. A class
    /// that implements a role interface without inheriting <see cref="Plugin"/> has none.
    /// </summary>
    [JSExport]
    public static string Describe(string artifactHash)
    {
        if (!Artifacts.TryGetValue(artifactHash, out var type)) return Error("artifact.missing", "成果物が読み込まれていません。");
        if (!typeof(Plugin).IsAssignableFrom(type)) return Ok(new JsonObject { ["description"] = null });
        Plugin plugin;
        try
        {
            plugin = (Plugin)Activator.CreateInstance(type)!;
        }
        catch (Exception ex) when (ex is TargetInvocationException or MemberAccessException or TypeLoadException)
        {
            return Error("plugin.create", $"{type.Name} を生成できません: {ex.GetBaseException().Message}");
        }
        try
        {
            return Ok(new JsonObject { ["description"] = plugin.Describe() });
        }
        catch (Exception ex)
        {
            return Error("plugin.describe", $"{type.Name}.Describe() が {ex.GetType().Name} を投げました: {ex.Message}");
        }
    }

    [JSExport]
    public static string Trace() =>
        session is null ? Error("session.none", "実行が開始されていません。") : Interchange.SerializeTrace(session.ToTrace());

    private static JsonObject Snapshot(JsonArray steps) => new()
    {
        ["status"] = Interchange.StatusName(session!.Status),
        ["revision"] = session.Revision,
        ["steps"] = steps,
        ["termination"] = session.Termination is null ? null : JsonNode.Parse(Interchange.SerializeTermination(session.Termination)),
        ["computeMs"] = session.ComputeTime.TotalMilliseconds,
        ["statistics"] = new JsonArray(session.Statistics.Select(s => (JsonNode)new JsonObject
        {
            ["pluginId"] = s.PluginId,
            ["calls"] = s.Calls,
            ["acceptedSteps"] = s.AcceptedSteps,
            ["examinedDeductions"] = s.ExaminedDeductions,
            ["newCells"] = s.NewCells,
            ["newFilled"] = s.NewFilled,
            ["elapsedMs"] = s.Elapsed.TotalMilliseconds,
        }).ToArray()),
    };

    private static string Ok(JsonObject body)
    {
        body["ok"] = true;
        return body.ToJsonString();
    }

    private static string Error(string code, string message) =>
        new JsonObject { ["ok"] = false, ["code"] = code, ["message"] = message }.ToJsonString();
}
