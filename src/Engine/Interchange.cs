using System.Text;
using System.Text.Json;
using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>保存・交換用の問題（制約＋メタデータ）。設計書 13.2 の形式に対応する。</summary>
/// <param name="Puzzle">問題の制約。</param>
public sealed record PuzzleDocument(Puzzle Puzzle)
{
    /// <summary>問題 ID（例: <c>example.cross-5</c>）。</summary>
    public string? PuzzleId { get; init; }

    /// <summary>題名。</summary>
    public string? Title { get; init; }

    /// <summary>出典と利用許諾。</summary>
    public PuzzleSource? Source { get; init; }

    /// <summary>タグ。</summary>
    public IReadOnlyList<string> Tags { get; init; } = [];
}

/// <summary>問題の出典。</summary>
/// <param name="Kind">種別（例: <c>original</c>）。</param>
/// <param name="License">利用許諾。</param>
/// <param name="Reference">書籍名・URL など。</param>
/// <param name="Author">作者。</param>
public sealed record PuzzleSource(string Kind, string? License = null, string? Reference = null, string? Author = null);

/// <summary>JSON の形式が仕様と異なる。</summary>
public sealed class InterchangeFormatException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// 問題と実行記録の JSON 入出力（schemaVersion 1）。出力は同じ入力に対して常に同じ文字列になる。
/// 読み込みは形式だけを検査し、問題の構造上の不備は <see cref="Puzzle.Validate"/> に任せる。
/// </summary>
public static class Interchange
{
    /// <summary>対応するスキーマの版。</summary>
    public const int SchemaVersion = 1;

    private static readonly JsonWriterOptions WriterOptions = new() { Indented = true };

    // ---- Puzzle ---------------------------------------------------------------------------

    /// <summary>問題 JSON を読む。外部形式の <c>[0]</c> は空ヒントとして取り込む。</summary>
    public static PuzzleDocument ParsePuzzle(string json) => Read(json, root =>
    {
        RequireSchema(root);
        if (ReadKind(root) == "line") throw Error("ラインの問題（kind: line）は盤面の問題として読めません。");
        return new PuzzleDocument(ReadPuzzle(root))
        {
            PuzzleId = OptionalString(root, "puzzleId"),
            Title = OptionalString(root, "title"),
            Source = root.TryGetProperty("source", out var source) && source.ValueKind != JsonValueKind.Null
                ? new PuzzleSource(
                    RequiredString(source, "kind"),
                    OptionalString(source, "license"),
                    OptionalString(source, "reference"),
                    OptionalString(source, "author"))
                : null,
            Tags = root.TryGetProperty("tags", out var tags) && tags.ValueKind != JsonValueKind.Null
                ? Array(tags, "tags").Select(t => t.ValueKind == JsonValueKind.String ? t.GetString()! : throw Error("tags は文字列の配列です。")).ToArray()
                : [],
        };
    });

    /// <summary>問題 JSON の種類: ラインの問題なら <c>line</c>、それ以外（<c>kind</c> なし）は <c>board</c>。</summary>
    public static string PuzzleKindOf(string json) => Read(json, ReadKind);

    /// <summary>
    /// ラインの問題 JSON を読む。形は盤面の問題と同じで、<c>"kind": "line"</c>、<c>height</c> が 1、<c>rowClues</c> が 1 本、
    /// <c>columnClues</c> が空（または省略）、初期マスの <c>y</c> が 0。<c>width</c> がラインの長さになる。
    /// </summary>
    public static LinePuzzle ParseLinePuzzle(string json) => Read(json, root =>
    {
        RequireSchema(root);
        if (ReadKind(root) != "line") throw Error("ラインの問題（kind: line）ではありません。");
        if (RequiredInt(root, "height") != 1) throw Error("ラインの問題の height は 1 です。");
        var rows = ReadClues(Property(root, "rowClues"), "rowClues");
        if (rows.Length != 1) throw Error("ラインの問題の rowClues は 1 本です。");
        if (root.TryGetProperty("columnClues", out var columns) && columns.ValueKind != JsonValueKind.Null && Array(columns, "columnClues").Any())
            throw Error("ラインの問題は列のヒント（columnClues）を持ちません。");
        var initial = root.TryGetProperty("initialCells", out var cells) && cells.ValueKind != JsonValueKind.Null
            ? ReadAssignments(cells, "initialCells")
            : [];
        if (initial.Any(c => c.Cell.Y != 0)) throw Error("ラインの問題の初期マスの y は 0 です。");
        return new LinePuzzle(RequiredInt(root, "width"), rows[0], initial.Select(c => new LineCell(c.Cell.X, c.State)));
    });

    /// <summary>問題 JSON を書く。</summary>
    public static string SerializePuzzle(PuzzleDocument document)
    {
        ArgumentNullException.ThrowIfNull(document);
        return Write(writer =>
        {
            writer.WriteStartObject();
            writer.WriteNumber("schemaVersion", SchemaVersion);
            WriteOptional(writer, "puzzleId", document.PuzzleId);
            WriteOptional(writer, "title", document.Title);
            WritePuzzleBody(writer, document.Puzzle);
            if (document.Source is { } source)
            {
                writer.WriteStartObject("source");
                writer.WriteString("kind", source.Kind);
                writer.WriteString("license", source.License);
                WriteOptional(writer, "reference", source.Reference);
                WriteOptional(writer, "author", source.Author);
                writer.WriteEndObject();
            }
            writer.WriteStartArray("tags");
            foreach (var tag in document.Tags) writer.WriteStringValue(tag);
            writer.WriteEndArray();
            writer.WriteEndObject();
        });
    }

    // ---- Run trace ------------------------------------------------------------------------

    /// <summary>実行記録 JSON を書く（設計書 13.3）。実測時間は含めない。</summary>
    public static string SerializeTrace(RunTrace trace)
    {
        ArgumentNullException.ThrowIfNull(trace);
        return Write(writer =>
        {
            writer.WriteStartObject();
            writer.WriteNumber("schemaVersion", SchemaVersion);
            writer.WriteString("strategy", trace.Strategy);
            writer.WriteString("engineVersion", trace.EngineVersion);
            writer.WriteNumber("apiVersion", trace.ApiVersion);
            writer.WriteStartObject("puzzle");
            WritePuzzleBody(writer, trace.Puzzle);
            writer.WriteEndObject();
            writer.WriteStartArray("plugins");
            foreach (var plugin in trace.Plugins)
            {
                writer.WriteStartObject();
                writer.WriteString("pluginId", plugin.PluginId);
                writer.WriteString("version", plugin.Version);
                writer.WriteString("artifactHash", plugin.ArtifactHash);
                if (plugin.Role != "deduction") writer.WriteString("role", plugin.Role);
                writer.WriteEndObject();
            }
            writer.WriteEndArray();
            writer.WriteStartObject("limits");
            WriteNullableNumber(writer, "maxSteps", trace.Options.MaxSteps);
            WriteNullableNumber(writer, "perCallMs", trace.Options.PerCallTimeLimit?.TotalMilliseconds);
            WriteNullableNumber(writer, "runMs", trace.Options.RunTimeLimit?.TotalMilliseconds);
            writer.WriteEndObject();
            if (trace.InitialBoard is { } initial)
            {
                writer.WriteStartArray("initialBoard");
                foreach (var row in initial.ToRows()) writer.WriteStringValue(row);
                writer.WriteEndArray();
                if (initial.HasTags) WriteTags(writer, "initialTags", initial.Tags);
            }
            else
            {
                writer.WriteNull("initialBoard");
            }
            writer.WriteString("status", StatusName(trace.Status));
            if (trace.Termination is { } termination) WriteTermination(writer, termination, "termination");
            else writer.WriteNull("termination");
            writer.WriteStartArray("steps");
            foreach (var step in trace.Steps) WriteStep(writer, step);
            writer.WriteEndArray();
            if (trace.Logs.Count > 0) WriteLogs(writer, "logs", trace.Logs);
            writer.WriteEndObject();
        });
    }

    /// <summary>実行記録 JSON を読む。盤面と手が整合しなければ <see cref="ReplayException"/>。</summary>
    public static RunTrace ParseTrace(string json) => Read(json, root =>
    {
        RequireSchema(root);
        var puzzle = ReadPuzzle(Property(root, "puzzle"));
        var plugins = Array(Property(root, "plugins"), "plugins").Select(p => new PluginRef(
            RequiredString(p, "pluginId"), RequiredString(p, "version"), OptionalString(p, "artifactHash")) { Role = ParseRole(OptionalString(p, "role")) }).ToArray();
        var byId = new Dictionary<string, PluginRef>(StringComparer.Ordinal);
        foreach (var plugin in plugins)
            if (!byId.TryAdd(plugin.PluginId, plugin)) throw Error($"plugins に {plugin.PluginId} が複数回あります。");
        var options = ReadLimits(Property(root, "limits"));
        Board? initial = null;
        if (Property(root, "initialBoard") is { ValueKind: not JsonValueKind.Null } rows)
        {
            try
            {
                initial = Board.Parse(puzzle, Array(rows, "initialBoard").Select(r => r.GetString() ?? throw Error("initialBoard は文字列の配列です。")));
            }
            catch (Exception ex) when (ex is FormatException or PuzzleException or InvalidOperationException)
            {
                throw Error("initialBoard を読めません: " + ex.Message, ex);
            }
            if (root.TryGetProperty("initialTags", out var tags) && tags.ValueKind != JsonValueKind.Null)
                initial = WithTags(initial, ReadTags(tags, "initialTags"), "initialTags");
        }
        var steps = Array(Property(root, "steps"), "steps").Select(s => ReadStep(s, byId)).ToArray();
        var trace = new RunTrace(
            puzzle, initial, plugins, options,
            ParseStatus(RequiredString(root, "status")),
            Property(root, "termination") is { ValueKind: not JsonValueKind.Null } t ? ReadTermination(t) : null,
            steps)
        {
            Strategy = RequiredString(root, "strategy"),
            EngineVersion = RequiredString(root, "engineVersion"),
            ApiVersion = RequiredInt(root, "apiVersion"),
            Logs = ReadLogs(root),
        };
        if (initial is not null) Replay.Apply(initial, steps); // reject traces that cannot be replayed
        return trace;
    });

    /// <summary>1 手の JSON（実行記録の steps の要素と同じ形）。</summary>
    public static string SerializeStep(Step step)
    {
        ArgumentNullException.ThrowIfNull(step);
        return Write(writer => WriteStep(writer, step));
    }

    /// <summary>ログの JSON 配列（実行記録の logs と同じ形）。</summary>
    public static string SerializeLogs(IEnumerable<LogEntry> logs)
    {
        ArgumentNullException.ThrowIfNull(logs);
        var array = logs.ToArray();
        return Write(writer => WriteLogArray(writer, array));
    }

    /// <summary>終了理由の JSON（実行記録の termination と同じ形）。</summary>
    public static string SerializeTermination(Termination termination)
    {
        ArgumentNullException.ThrowIfNull(termination);
        return Write(writer => WriteTermination(writer, termination, null));
    }

    /// <summary>問題の構造上の不備の JSON 配列。</summary>
    public static string SerializeIssues(IEnumerable<PuzzleIssue> issues)
    {
        ArgumentNullException.ThrowIfNull(issues);
        return Write(writer =>
        {
            writer.WriteStartArray();
            foreach (var issue in issues) WriteIssue(writer, issue);
            writer.WriteEndArray();
        });
    }

    /// <summary>行ごとの文字列（<c>#</c> / <c>x</c> / <c>.</c>）から盤面を読む。形式が違えば <see cref="InterchangeFormatException"/>。</summary>
    public static Board ParseBoardRows(Puzzle puzzle, IEnumerable<string> rows)
    {
        try
        {
            return Board.Parse(puzzle, rows);
        }
        catch (Exception ex) when (ex is FormatException or PuzzleException)
        {
            throw Error("盤面を読めません: " + ex.Message, ex);
        }
    }

    /// <summary>タグの JSON 配列（<c>[{ x, y, layer, tag }]</c>、実行記録の <c>initialTags</c> と同じ形）を盤面に書き込む。</summary>
    public static Board ParseBoardTags(Board board, string? json)
    {
        ArgumentNullException.ThrowIfNull(board);
        if (json is null || json.Trim() is "" or "null") return board;
        try
        {
            using var document = JsonDocument.Parse(json);
            return WithTags(board, ReadTags(document.RootElement, "tags"), "tags");
        }
        catch (JsonException ex)
        {
            throw Error("JSON として読めません: " + ex.Message, ex);
        }
    }

    /// <summary>
    /// 実行の制限 JSON（実行記録の <c>limits</c> と同じ形）を読む。欄がなければ <see cref="EngineOptions.Default"/> の値。
    /// 時間は有限で <see cref="TimeSpan"/> に収まるミリ秒でなければ <see cref="InterchangeFormatException"/>。
    /// 値の範囲（負の上限など）は検査しない。実行開始時に <see cref="ReasoningSession"/> が入力異常として記録する。
    /// </summary>
    public static EngineOptions ParseLimits(string? json) =>
        json is null || json.Trim() is "" or "null" ? EngineOptions.Default : Read(json, root => ReadLimits(root));

    // ---- Names ----------------------------------------------------------------------------

    /// <summary>状態の JSON 名（例: <c>INVALID_DEDUCTION</c>）。</summary>
    public static string StatusName(RunStatus status) => status switch
    {
        RunStatus.Running => "RUNNING",
        RunStatus.Solved => "SOLVED",
        RunStatus.Stalled => "STALLED",
        RunStatus.InvalidInput => "INVALID_INPUT",
        RunStatus.InvalidDeduction => "INVALID_DEDUCTION",
        RunStatus.Contradiction => "CONTRADICTION",
        RunStatus.PluginError => "PLUGIN_ERROR",
        RunStatus.Timeout => "TIMEOUT",
        RunStatus.LimitReached => "LIMIT_REACHED",
        RunStatus.Cancelled => "CANCELLED",
        _ => throw new ArgumentOutOfRangeException(nameof(status), status, null),
    };

    /// <summary><see cref="StatusName"/> の逆変換。</summary>
    public static RunStatus ParseStatus(string name)
    {
        foreach (var status in Enum.GetValues<RunStatus>())
            if (StatusName(status) == name) return status;
        throw Error($"未知の status: {name}");
    }

    private static string StateName(CellState state) => state switch
    {
        CellState.Black => "black",
        CellState.White => "white",
        CellState.Unknown => "unknown",
        _ => throw new ArgumentOutOfRangeException(nameof(state), state, null),
    };

    private static CellState ParseState(string? name) => name switch
    {
        "black" => CellState.Black,
        "white" => CellState.White,
        "unknown" => CellState.Unknown,
        _ => throw Error($"未知の state: {name}"),
    };

    private static string ParseRole(string? role) => role switch
    {
        null or "deduction" => "deduction",
        "completion" or "strategy" => role,
        _ => throw Error($"未知のプラグインの役割: {role}"),
    };

    private static string AxisName(Axis axis) => axis switch
    {
        Axis.Row => "row",
        Axis.Column => "column",
        _ => throw new ArgumentOutOfRangeException(nameof(axis), axis, null),
    };

    private static Axis ParseAxis(string? name) => name switch
    {
        "row" => Axis.Row,
        "column" => Axis.Column,
        _ => throw Error($"未知の axis: {name}"),
    };

    // ---- Writers --------------------------------------------------------------------------

    private static void WritePuzzleBody(Utf8JsonWriter writer, Puzzle puzzle)
    {
        writer.WriteNumber("width", puzzle.Width);
        writer.WriteNumber("height", puzzle.Height);
        WriteClues(writer, "rowClues", puzzle.RowClues);
        WriteClues(writer, "columnClues", puzzle.ColumnClues);
        WriteAssignments(writer, "initialCells", puzzle.InitialCells);
    }

    private static void WriteClues(Utf8JsonWriter writer, string name, IReadOnlyList<IReadOnlyList<int>> lines)
    {
        writer.WriteStartArray(name);
        foreach (var line in lines)
        {
            writer.WriteStartArray();
            foreach (var clue in line) writer.WriteNumberValue(clue);
            writer.WriteEndArray();
        }
        writer.WriteEndArray();
    }

    private static void WriteAssignments(Utf8JsonWriter writer, string name, IEnumerable<CellAssignment> assignments)
    {
        writer.WriteStartArray(name);
        foreach (var (cell, state) in assignments)
        {
            writer.WriteStartObject();
            writer.WriteNumber("x", cell.X);
            writer.WriteNumber("y", cell.Y);
            writer.WriteString("state", StateName(state));
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }

    private static void WriteCell(Utf8JsonWriter writer, Cell cell)
    {
        writer.WriteStartObject();
        writer.WriteNumber("x", cell.X);
        writer.WriteNumber("y", cell.Y);
        writer.WriteEndObject();
    }

    private static void WriteLine(Utf8JsonWriter writer, LineRef line)
    {
        writer.WriteStartObject();
        writer.WriteString("axis", AxisName(line.Axis));
        writer.WriteNumber("index", line.Index);
        writer.WriteEndObject();
    }

    private static void WriteTags(Utf8JsonWriter writer, string name, IEnumerable<TagAssignment> tags)
    {
        writer.WriteStartArray(name);
        foreach (var (cell, layer, tag) in tags)
        {
            writer.WriteStartObject();
            writer.WriteNumber("x", cell.X);
            writer.WriteNumber("y", cell.Y);
            writer.WriteNumber("layer", layer);
            writer.WriteString("tag", tag);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }

    /// <summary>
    /// A step: its operations in order, plus derived fields for other readers (assignments, explanation) that
    /// <see cref="ReadStep"/> ignores: it reads the operations.
    /// </summary>
    private static void WriteStep(Utf8JsonWriter writer, Step step)
    {
        writer.WriteStartObject();
        writer.WriteNumber("stepIndex", step.Number);
        writer.WriteNumber("beforeRevision", step.BeforeRevision);
        writer.WriteNumber("afterRevision", step.AfterRevision);
        writer.WriteString("pluginId", step.Plugin.PluginId);
        writer.WriteString("pluginVersion", step.Plugin.Version);
        if (step.Line is { } line)
        {
            writer.WritePropertyName("line");
            WriteLine(writer, line);
        }
        else
        {
            writer.WriteNull("line");
        }
        writer.WriteStartArray("operations");
        foreach (var operation in step.Operations)
        {
            writer.WriteStartObject();
            switch (operation)
            {
                case CellOperation(var cell, var state, var clue, var reason):
                    writer.WriteString("op", "cell");
                    writer.WriteNumber("x", cell.X);
                    writer.WriteNumber("y", cell.Y);
                    writer.WriteString("state", StateName(state));
                    if (clue is { } c)
                    {
                        // The clue the plugin named: written only when there is one.
                        writer.WriteStartObject("clue");
                        writer.WritePropertyName("line");
                        WriteLine(writer, c.Line);
                        writer.WriteNumber("index", c.Index);
                        writer.WriteEndObject();
                    }
                    if (reason is not null) writer.WriteString("reason", reason);
                    break;
                case TagOperation(var cell, var layer, var tag, var reason):
                    writer.WriteString("op", "tag");
                    writer.WriteNumber("x", cell.X);
                    writer.WriteNumber("y", cell.Y);
                    writer.WriteNumber("layer", layer);
                    writer.WriteString("tag", tag);
                    if (reason is not null) writer.WriteString("reason", reason);
                    break;
                default:
                    throw new ArgumentOutOfRangeException(nameof(step), operation, "未知の操作です。");
            }
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
        WriteAssignments(writer, "assignments", step.Changes);
        WriteAssignments(writer, "alreadyKnown", step.AlreadyKnown);
        writer.WriteString("explanation", step.Explanation);
        if (step.Logs.Count > 0) WriteLogs(writer, "logs", step.Logs);
        writer.WriteEndObject();
    }

    /// <summary>What plugins logged (written only when there is something): pluginId, message and, for a line-unit call, line.</summary>
    private static void WriteLogs(Utf8JsonWriter writer, string name, IReadOnlyList<LogEntry> logs)
    {
        writer.WritePropertyName(name);
        WriteLogArray(writer, logs);
    }

    private static void WriteLogArray(Utf8JsonWriter writer, IReadOnlyList<LogEntry> logs)
    {
        writer.WriteStartArray();
        foreach (var log in logs)
        {
            writer.WriteStartObject();
            writer.WriteString("pluginId", log.PluginId);
            if (log.Line is { } line)
            {
                writer.WritePropertyName("line");
                WriteLine(writer, line);
            }
            writer.WriteString("message", log.Message);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }

    /// <summary>The logs of a step or a trace; absent before engine 0.6 and when nothing was logged.</summary>
    private static LogEntry[] ReadLogs(JsonElement element) =>
        element.TryGetProperty("logs", out var logs) && logs.ValueKind != JsonValueKind.Null
            ? Array(logs, "logs").Select(l => new LogEntry(RequiredString(l, "pluginId"), RequiredString(l, "message"))
                { Line = l.TryGetProperty("line", out var line) && line.ValueKind != JsonValueKind.Null ? ReadLine(line) : null }).ToArray()
            : [];

    private static void WriteTermination(Utf8JsonWriter writer, Termination termination, string? name)
    {
        if (name is null) writer.WriteStartObject();
        else writer.WriteStartObject(name);
        writer.WriteString("status", StatusName(termination.Status));
        writer.WriteString("code", termination.Code);
        writer.WriteString("message", termination.Message);
        writer.WriteString("pluginId", termination.PluginId);
        writer.WriteString("exceptionType", termination.ExceptionType);
        if (termination.Cell is { } cell)
        {
            writer.WritePropertyName("cell");
            WriteCell(writer, cell);
        }
        else
        {
            writer.WriteNull("cell");
        }
        writer.WriteStartArray("lines");
        foreach (var line in termination.Lines) WriteLine(writer, line);
        writer.WriteEndArray();
        writer.WriteStartArray("puzzleIssues");
        foreach (var issue in termination.PuzzleIssues) WriteIssue(writer, issue);
        writer.WriteEndArray();
        writer.WriteEndObject();
    }

    private static void WriteIssue(Utf8JsonWriter writer, PuzzleIssue issue)
    {
        writer.WriteStartObject();
        writer.WriteString("code", issue.Code);
        writer.WriteString("message", issue.Message);
        if (issue.Line is { } line)
        {
            writer.WritePropertyName("line");
            WriteLine(writer, line);
        }
        if (issue.Cell is { } issueCell)
        {
            writer.WritePropertyName("cell");
            WriteCell(writer, issueCell);
        }
        writer.WriteEndObject();
    }

    private static void WriteOptional(Utf8JsonWriter writer, string name, string? value)
    {
        if (value is not null) writer.WriteString(name, value);
    }

    private static void WriteNullableNumber(Utf8JsonWriter writer, string name, double? value)
    {
        if (value is { } number) writer.WriteNumber(name, number);
        else writer.WriteNull(name);
    }

    private static string Write(Action<Utf8JsonWriter> body)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, WriterOptions)) body(writer);
        return Encoding.UTF8.GetString(stream.ToArray()) + "\n";
    }

    // ---- Readers --------------------------------------------------------------------------

    private static Puzzle ReadPuzzle(JsonElement element)
    {
        var width = RequiredInt(element, "width");
        var height = RequiredInt(element, "height");
        var rows = ReadClues(Property(element, "rowClues"), "rowClues");
        var columns = ReadClues(Property(element, "columnClues"), "columnClues");
        var initial = element.TryGetProperty("initialCells", out var cells) && cells.ValueKind != JsonValueKind.Null
            ? ReadAssignments(cells, "initialCells")
            : [];
        return new Puzzle(width, height, rows, columns, initial);
    }

    private static string ReadKind(JsonElement root) => OptionalString(root, "kind") switch
    {
        null or "board" => "board",
        "line" => "line",
        var other => throw Error($"問題の kind は board か line です: {other}"),
    };

    private static int[][] ReadClues(JsonElement element, string name) => Array(element, name).Select(line =>
    {
        var clues = Array(line, name).Select(c => c.ValueKind == JsonValueKind.Number && c.TryGetInt32(out var v)
            ? v
            : throw Error($"{name} のヒントは整数です: {c.GetRawText()}")).ToArray();
        return clues is [0] ? [] : clues; // external formats encode an empty line as [0]
    }).ToArray();

    private static CellAssignment[] ReadAssignments(JsonElement element, string name) =>
        Array(element, name).Select(a => new CellAssignment(
            RequiredInt(a, "x"), RequiredInt(a, "y"), ParseState(RequiredString(a, "state")))).ToArray();

    private static Cell ReadCell(JsonElement element) => new(RequiredInt(element, "x"), RequiredInt(element, "y"));

    private static LineRef ReadLine(JsonElement element) =>
        new(ParseAxis(RequiredString(element, "axis")), RequiredInt(element, "index"));

    private static Step ReadStep(JsonElement element, Dictionary<string, PluginRef> plugins)
    {
        var id = RequiredString(element, "pluginId");
        var version = RequiredString(element, "pluginVersion");
        // A step can only come from a deduction the run declared, in the declared version.
        if (!plugins.TryGetValue(id, out var plugin) || plugin.Version != version || plugin.Role != "deduction")
            throw Error($"手 {RequiredInt(element, "stepIndex")} の {id} v{version} は記録の Deduction にありません。");
        var number = RequiredInt(element, "stepIndex");
        if (RequiredInt(element, "beforeRevision") != number - 1 || RequiredInt(element, "afterRevision") != number)
            throw Error($"手番 {number} のリビジョンが手番と一致しません。");
        var known = element.TryGetProperty("alreadyKnown", out var k) ? ReadAssignments(k, "alreadyKnown") : [];
        var line = element.TryGetProperty("line", out var l) && l.ValueKind != JsonValueKind.Null ? ReadLine(l) : (LineRef?)null;
        return new Step(number, plugin, Array(Property(element, "operations"), "operations").Select(ReadOperation).OfType<Operation>().ToArray(), known) { Line = line, Logs = ReadLogs(element) };
    }

    /// <summary>
    /// One write. Engine 0.4 also recorded explanations as operations of their own ("explain"); they changed nothing
    /// on the board and are left out (null).
    /// </summary>
    private static Operation? ReadOperation(JsonElement element) => RequiredString(element, "op") switch
    {
        "cell" => new CellOperation(ReadCell(element), ParseState(RequiredString(element, "state")),
            element.TryGetProperty("clue", out var clue) && clue.ValueKind != JsonValueKind.Null
                ? new ClueRef(ReadLine(Property(clue, "line")), RequiredInt(clue, "index")) : null,
            OptionalString(element, "reason")),
        "tag" => new TagOperation(ReadCell(element), RequiredInt(element, "layer"), OptionalString(element, "tag"), OptionalString(element, "reason")),
        "explain" => null,
        var op => throw Error($"未知の操作: {op}"),
    };

    private static TagAssignment[] ReadTags(JsonElement element, string name) =>
        Array(element, name).Select(t => new TagAssignment(ReadCell(t), RequiredInt(t, "layer"), OptionalString(t, "tag"))).ToArray();

    private static Board WithTags(Board board, IEnumerable<TagAssignment> tags, string name)
    {
        try
        {
            return board.WithTags(tags);
        }
        catch (ArgumentException ex)
        {
            throw Error($"{name} を読めません: " + ex.Message, ex);
        }
    }

    private static EngineOptions ReadLimits(JsonElement limits)
    {
        if (limits.ValueKind != JsonValueKind.Object) throw Error("limits はオブジェクトです。");
        return new EngineOptions
        {
            // maxDeductionsPerCall (engine 0.2) is ignored: a call no longer lists deductions.
            MaxSteps = OptionalInt(limits, "maxSteps"),
            PerCallTimeLimit = Milliseconds(limits, "perCallMs"),
            RunTimeLimit = Milliseconds(limits, "runMs"),
        };
    }

    private static TimeSpan? Milliseconds(JsonElement element, string name)
    {
        if (OptionalDouble(element, name) is not { } ms) return null;
        if (!double.IsFinite(ms) || Math.Abs(ms) >= TimeSpan.MaxValue.TotalMilliseconds)
            throw Error($"{name} は TimeSpan で表せるミリ秒です: {ms}");
        return TimeSpan.FromMilliseconds(ms);
    }

    private static Termination ReadTermination(JsonElement element) =>
        new(ParseStatus(RequiredString(element, "status")), RequiredString(element, "code"), RequiredString(element, "message"))
        {
            PluginId = OptionalString(element, "pluginId"),
            ExceptionType = OptionalString(element, "exceptionType"),
            Cell = element.TryGetProperty("cell", out var cell) && cell.ValueKind != JsonValueKind.Null ? ReadCell(cell) : null,
            Lines = element.TryGetProperty("lines", out var lines) ? Array(lines, "lines").Select(ReadLine).ToArray() : [],
            PuzzleIssues = element.TryGetProperty("puzzleIssues", out var issues)
                ? Array(issues, "puzzleIssues").Select(i => new PuzzleIssue(RequiredString(i, "code"), RequiredString(i, "message"))
                {
                    Line = i.TryGetProperty("line", out var l) && l.ValueKind != JsonValueKind.Null ? ReadLine(l) : null,
                    Cell = i.TryGetProperty("cell", out var c) && c.ValueKind != JsonValueKind.Null ? ReadCell(c) : null,
                }).ToArray()
                : [],
        };

    private static T Read<T>(string json, Func<JsonElement, T> body)
    {
        ArgumentNullException.ThrowIfNull(json);
        try
        {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind != JsonValueKind.Object) throw Error("JSON の最上位はオブジェクトです。");
            return body(document.RootElement);
        }
        catch (JsonException ex)
        {
            throw Error("JSON として読めません: " + ex.Message, ex);
        }
    }

    private static void RequireSchema(JsonElement root)
    {
        var version = RequiredInt(root, "schemaVersion");
        if (version != SchemaVersion) throw Error($"schemaVersion {version} には対応していません（対応: {SchemaVersion}）。");
    }

    private static JsonElement Property(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object) throw Error($"{name} を含むオブジェクトが必要です。");
        return element.TryGetProperty(name, out var value) ? value : throw Error($"{name} がありません。");
    }

    private static IEnumerable<JsonElement> Array(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Array ? element.EnumerateArray().ToArray() : throw Error($"{name} は配列です。");

    private static int RequiredInt(JsonElement element, string name) =>
        Property(element, name) is { ValueKind: JsonValueKind.Number } value && value.TryGetInt32(out var number)
            ? number
            : throw Error($"{name} は整数です。");

    private static int? OptionalInt(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? RequiredInt(element, name) : null;

    private static double? OptionalDouble(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null
            ? value.ValueKind == JsonValueKind.Number ? value.GetDouble() : throw Error($"{name} は数値です。")
            : null;

    private static string RequiredString(JsonElement element, string name) =>
        Property(element, name) is { ValueKind: JsonValueKind.String } value ? value.GetString()! : throw Error($"{name} は文字列です。");

    private static string? OptionalString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? RequiredString(element, name) : null;

    private static InterchangeFormatException Error(string message, Exception? inner = null) => new(message, inner);
}
