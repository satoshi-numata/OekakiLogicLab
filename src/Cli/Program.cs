using System.Text.Json;
using OekakiLogic.Api;
using OekakiLogic.Engine;
using OekakiLogic.Validator;

const string usage = """
    run PUZZLE.json
    rerun TRACE.json [--trusted-backup BACKUP.json]
    experiment EXPERIMENT.json --trusted-backup BACKUP.json
    verify TRACE.json [REVISION [TIME_MS [MAX_NODES]]]
    puzzle PUZZLE.json [TIME_MS [MAX_NODES]]
    verify は手番を省略すると開始盤面と全手を検証します。
    """;

try
{
    if (args.Length < 2) throw new ArgumentException(usage);
    var json = File.ReadAllText(args[1]);
    switch (args[0])
    {
        case "verify" when args.Length <= 5:
            var trace = Interchange.ParseTrace(json);
            var limits = Limits(3);
            if (args.Length > 2)
                WriteReport(Oracle.Check(trace, int.Parse(args[2]), limits));
            else
            {
                // Stream the report array, keeping only one revision and its witnesses in memory.
                Console.WriteLine("[");
                var board = trace.InitialBoard;
                WriteReport(Oracle.Check(trace, 0, limits));
                foreach (var step in trace.Steps)
                {
                    if (board == null) throw new InvalidDataException("開始盤面のない履歴です。");
                    Console.WriteLine(",");
                    WriteReport(Oracle.Check(board, [.. step.Changes, .. step.AlreadyKnown], limits, step.Number));
                    board = board.With(step.Changes);
                }
                Console.WriteLine("]");
            }
            break;
        case "puzzle" when args.Length <= 4:
            WriteReport(Oracle.Check(Board.Create(Interchange.ParsePuzzle(json).Puzzle), [], Limits(2)));
            break;
        case "run" when args.Length == 2:
            Run(new ReasoningSession(Interchange.ParsePuzzle(json).Puzzle, []));
            break;
        case "rerun" when args.Length == 2 || args is [_, _, "--trusted-backup", _]:
            var saved = Interchange.ParseTrace(json);
            bool legacy = saved.EngineVersion == "0.1.0" && saved.ApiVersion == PluginApi.Version
                && saved.Plugins.All(p => p.Role == "deduction");
            var strategy = saved.Plugins.Any(p => p.Role == "strategy") ? "plugin-selected-v1" : EngineInfo.Strategy;
            if (saved.Strategy != strategy || !legacy && (saved.EngineVersion != EngineInfo.Version || saved.ApiVersion != Plugin.ApiVersion))
                throw new InvalidDataException("実行方式、Engine または API の版が一致しません。");
            var bindings = saved.Plugins.Count == 0 ? [] : args.Length == 4
                ? await TrustedVersions.Build(saved.Plugins, args[3])
                : throw new ArgumentException("実行する版のソースを確認して --trusted-backup を指定してください。");
            Run(saved.InitialBoard is {} start ? new ReasoningSession(start, bindings, saved.Options)
                : new ReasoningSession(saved.Puzzle, bindings, saved.Options), saved.ApiVersion, saved.EngineVersion);
            break;
        case "experiment" when args is [_, _, "--trusted-backup", _]:
            await Experiment.Run(json, args[3], Console.Out);
            break;
        case "experiment":
            throw new ArgumentException("実行する版のソースを確認して --trusted-backup を指定してください。");
        default: throw new ArgumentException(usage);
    }
    return 0;
}
catch (Exception error)
{
    Console.Error.WriteLine(error.GetBaseException().Message);
    return 1;
}

SearchLimits Limits(int offset) => new(
    args.Length > offset ? int.Parse(args[offset]) : 2000,
    args.Length > offset + 1 ? int.Parse(args[offset + 1]) : 1_000_000);

static void Run(ReasoningSession session, int apiVersion = Plugin.ApiVersion, string engineVersion = EngineInfo.Version)
{
    session.Run();
    Console.Write(Interchange.SerializeTrace(session.ToTrace() with { ApiVersion = apiVersion, EngineVersion = engineVersion }));
}

static void WriteReport(ValidationReport report) => Console.WriteLine(JsonSerializer.Serialize(report, Oracle.Json));
