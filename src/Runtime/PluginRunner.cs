using System.Reflection;
using System.Text;
using OekakiLogic.Api;
using OekakiLogic.Engine;

namespace OekakiLogic.Runtime;

// Loads the edited plugin and runs it with the real engine on a fixed fixture puzzle.
// The fixture only demonstrates the pipeline; it is not part of any experiment set.
internal static class PluginRunner
{
    public static readonly Puzzle Fixture = new(5, 5,
        [[1], [3], [5], [3], [1]],
        [[1], [3], [5], [3], [1]]);

    public static RunReport Invoke(Assembly assembly)
    {
        var candidates = assembly.GetExportedTypes()
            .Where(type => type.IsClass && !type.IsAbstract && typeof(IAlgorithm).IsAssignableFrom(type))
            .ToArray();
        if (candidates.Length != 1 || candidates[0].GetConstructor(Type.EmptyTypes) is null)
            throw new InvalidOperationException("引数なしで生成できる public な IAlgorithm 実装を1つ定義してください。");
        var algorithm = (IAlgorithm)Activator.CreateInstance(candidates[0])!;
        var plugin = new PluginBinding("draft." + candidates[0].Name, "draft", algorithm);
        var session = new ReasoningSession(Fixture, [plugin], new EngineOptions { MaxDeductionsPerCall = 10_000 });
        session.Run();
        return new RunReport(Interchange.StatusName(session.Status), Describe(session), session.Board?.ToRows().ToArray() ?? []);
    }

    private static string Describe(ReasoningSession session)
    {
        var text = new StringBuilder();
        var board = session.Board!;
        var known = board.Width * board.Height - board.UnknownCount;
        text.AppendLine($"{Interchange.StatusName(session.Status)} · {session.Termination!.Message}");
        text.AppendLine($"{session.Steps.Count} 手 · 確定 {known} / {board.Width * board.Height} マス");
        foreach (var step in session.Steps.Take(20))
        {
            var cells = string.Join(" ", step.Changes.Select(c => $"(列{c.Cell.X + 1},行{c.Cell.Y + 1})={(c.State == CellState.Filled ? "黒" : "白")}"));
            text.AppendLine($"#{step.Number} {cells} · {step.Evidence.Explanation}");
        }
        if (session.Steps.Count > 20) text.AppendLine($"… ほか {session.Steps.Count - 20} 手");
        text.Append(board.ToString());
        return text.ToString();
    }
}

internal sealed record RunReport(string RunStatus, string Output, string[] Board);
