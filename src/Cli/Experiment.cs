using System.Text.Json;
using System.Text.Json.Nodes;
using OekakiLogic.Api;
using OekakiLogic.Engine;

/// <summary>
/// Native batch run of an experiment definition exported by the browser (design 6.1 Native CLI, 12).
/// Same Engine, same pinned versions rebuilt from a trusted backup, fresh plugin instances per run.
/// Writes one trace per (condition, puzzle) in the definition's order; statistics are computed from them.
/// </summary>
internal static class Experiment
{
    public static async Task Run(string json, string backup, TextWriter output)
    {
        var root = JsonNode.Parse(json)!.AsObject();
        // Either the results file ("experiment.definition") or a bare definition.
        var definition = (root["experiment"]?["definition"] ?? root).AsObject();
        if ((string?)definition["format"] != "oekaki-logic-lab-experiment" || (int?)definition["schemaVersion"] != 1)
            throw new InvalidDataException("実験の定義（oekaki-logic-lab-experiment、schemaVersion 1）ではありません。");

        var conditions = definition["conditions"]!.AsArray().Select(c => (
            Id: (string)c!["id"]!,
            Deductions: c["deductions"]!.AsArray().Select(p => Ref(p!, "deduction")).ToArray())).ToArray();
        var policies = new[] { ("completion", definition["completion"]), ("strategy", definition["strategy"]) }
            .Where(p => p.Item2 is not null).Select(p => Ref(p.Item2!, p.Item1)).ToArray();
        var distinct = conditions.SelectMany(c => c.Deductions).Concat(policies)
            .DistinctBy(p => (p.PluginId, p.Version, p.ArtifactHash, p.Role)).ToArray();
        var types = distinct.Length == 0 ? [] : await TrustedVersions.Types(distinct, backup);
        Type TypeOf(PluginRef p) => types.Single(t => t.Plugin == p).Type;

        var limits = definition["limits"]!.AsObject();
        var options = new EngineOptions
        {
            MaxSteps = (int?)limits["maxSteps"],
            MaxDeductionsPerCall = (int?)limits["maxDeductionsPerCall"] ?? EngineOptions.Default.MaxDeductionsPerCall,
            PerCallTimeLimit = (double?)limits["perCallMs"] is { } call ? TimeSpan.FromMilliseconds(call) : null,
            RunTimeLimit = (double?)limits["runMs"] is { } run ? TimeSpan.FromMilliseconds(run) : null,
        };
        var puzzles = definition["puzzles"]!.AsArray().Select(p =>
        {
            var body = p!["body"]!.DeepClone().AsObject();
            body["schemaVersion"] = 1;
            return (Id: (string)p["id"]!, Puzzle: Interchange.ParsePuzzle(body.ToJsonString()).Puzzle);
        }).ToArray();

        output.Write("{\"format\":\"oekaki-logic-lab-experiment-runs\",\"schemaVersion\":1,\"runs\":[");
        var first = true;
        foreach (var condition in conditions)
        {
            foreach (var (puzzleId, puzzle) in puzzles)
            {
                var bindings = condition.Deductions.Concat(policies).Select(p => TrustedVersions.Bind(p, TypeOf(p)));
                var session = new ReasoningSession(puzzle, bindings, options);
                session.Run();
                if (!first) output.Write(',');
                first = false;
                output.Write($"{{\"conditionId\":{JsonSerializer.Serialize(condition.Id)},\"puzzleId\":{JsonSerializer.Serialize(puzzleId)},\"trace\":");
                output.Write(Interchange.SerializeTrace(session.ToTrace()));
                output.Write('}');
            }
        }
        output.WriteLine("]}");
    }

    private static PluginRef Ref(JsonNode node, string role) =>
        new((string)node["pluginId"]!, (string)node["version"]!, (string?)node["artifactHash"]) { Role = role };
}
