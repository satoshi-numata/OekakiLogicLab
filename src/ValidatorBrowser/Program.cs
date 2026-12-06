using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using OekakiLogic.Api;
using OekakiLogic.Engine;
using OekakiLogic.Validator;

namespace OekakiLogic.ValidationHost;

[System.Runtime.Versioning.SupportedOSPlatform("browser")]
public static partial class Program
{
    public static void Main() { }

    [JSExport]
    public static string CheckPuzzle(string json, int timeMs, int maxNodes)
    {
        var limits = new SearchLimits(timeMs, maxNodes);
        var report = Interchange.PuzzleKindOf(json) == "line"
            ? Oracle.CheckLine(Interchange.ParseLinePuzzle(json), limits)
            : Oracle.Check(Board.Create(Interchange.ParsePuzzle(json).Puzzle), [], limits);
        return JsonSerializer.Serialize(report, Oracle.Json);
    }

    [JSExport]
    public static string Check(string json, int revision, int timeMs, int maxNodes)
    {
        var trace = Interchange.ParseTrace(json);
        return JsonSerializer.Serialize(Oracle.Check(trace, revision, new(timeMs, maxNodes)), Oracle.Json);
    }
}
