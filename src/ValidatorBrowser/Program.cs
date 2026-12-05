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
        var board = Board.Create(Interchange.ParsePuzzle(json).Puzzle);
        return JsonSerializer.Serialize(Oracle.Check(board, [], new(timeMs, maxNodes)), Oracle.Json);
    }

    [JSExport]
    public static string Check(string json, int revision, int timeMs, int maxNodes)
    {
        var trace = Interchange.ParseTrace(json);
        return JsonSerializer.Serialize(Oracle.Check(trace, revision, new(timeMs, maxNodes)), Oracle.Json);
    }
}
