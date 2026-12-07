using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Formatting;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.FindSymbols;
using Microsoft.CodeAnalysis.Formatting;
using Microsoft.CodeAnalysis.Recommendations;
using Microsoft.CodeAnalysis.Text;
using OekakiLogic.Engine;

namespace OekakiLogic.Runtime;

/// <summary>
/// Language services and compilation. Runs in the compiler Worker only; it never loads or executes plugin code,
/// so a runaway plugin cannot take the editor down with it.
/// </summary>
[System.Runtime.Versioning.SupportedOSPlatform("browser")]
public static partial class CompilerService
{
    private static readonly (string Type, string Role)[] Contracts = [
        ("OekakiLogic.Api.IDeductionPlugin", "deduction"), ("OekakiLogic.Api.ICompletionPlugin", "completion"),
        ("OekakiLogic.Api.IStrategyPlugin", "strategy")
    ];
    private static readonly List<MetadataReference> References = [];
    private static Document? document;
    private static string? previousSource;
    private static string? previousClasses;

    [JSExport]
    public static void AddReference(byte[] bytes) =>
        References.Add(MetadataReference.CreateFromImage(bytes));

    /// <summary>
    /// The edited source's document. <paramref name="classes"/> is the general classes compiled with it, as JSON
    /// (<c>[{"name":"Helpers.cs","source":"…"}]</c>, without the edited file itself); null keeps the last ones.
    /// </summary>
    private static Document GetDocument(string source, string? classes = null)
    {
        if (document is null || (classes is not null && classes != previousClasses))
        {
            var files = classes is null ? [] : ClassFiles(classes);
            document = PluginProject.Create(new AdhocWorkspace(), References, files);
            previousClasses = classes ?? previousClasses;
            previousSource = null;
        }
        if (source != previousSource)
        {
            document = document.WithText(SourceText.From(source));
            previousSource = source;
        }
        return document;
    }

    private static PluginProject.ClassFile[] ClassFiles(string json)
    {
        using var parsed = JsonDocument.Parse(json);
        return parsed.RootElement.EnumerateArray()
            .Select(e => new PluginProject.ClassFile(e.GetProperty("name").GetString()!, e.GetProperty("source").GetString()!)).ToArray();
    }

    private static async Task<(Compilation Compilation, SyntaxTree Tree)> Compile(string source, string? classes = null)
    {
        var doc = GetDocument(source, classes);
        var compilation = await doc.Project.GetCompilationAsync()
            ?? throw new InvalidOperationException("Roslyn could not create a compilation.");
        return (compilation, await doc.GetSyntaxTreeAsync() ?? throw new InvalidOperationException("Roslyn could not parse the source."));
    }

    /// <summary>The edited file's own problems (those in the general classes compiled with it are not shown in its editor).</summary>
    private static IEnumerable<Diagnostic> InFile(IEnumerable<Diagnostic> diagnostics, SyntaxTree tree) =>
        diagnostics.Where(d => !d.Location.IsInSource || d.Location.SourceTree == tree);

    /// <summary>The general classes (file names) that have compile errors.</summary>
    private static string[] ClassesWithErrors(IEnumerable<Diagnostic> diagnostics, SyntaxTree tree) =>
        diagnostics.Where(d => d.Severity == DiagnosticSeverity.Error && d.Location.IsInSource && d.Location.SourceTree != tree)
            .Select(d => d.Location.SourceTree!.FilePath).Distinct().Order(StringComparer.Ordinal).ToArray();

    private static object[] Markers(IEnumerable<Diagnostic> diagnostics) =>
        diagnostics.Where(d => d.Severity is DiagnosticSeverity.Error or DiagnosticSeverity.Warning)
            .Select(d =>
            {
                var span = d.Location.GetLineSpan();
                return (object)new
                {
                    id = d.Id, message = Explain(d), severity = d.Severity.ToString(),
                    line = span.StartLinePosition.Line + 1, column = span.StartLinePosition.Character + 1,
                    endLine = span.EndLinePosition.Line + 1, endColumn = span.EndLinePosition.Character + 1
                };
            }).ToArray();

    /// <summary>
    /// Says what to write instead of only "inaccessible" (DeductionPlugin cannot be inherited directly), "no suitable
    /// method found to override" (no plugin method takes a CancellationToken; Deduce and DeduceLine take a writable board
    /// or line, and were named Infer and InferLine before API 9), "type not found" (Deduction and Evidence are gone),
    /// "indexer is read only" (cells are set with SetAnswer),
    /// "no member Explain" (reasons go with each write), "Console does not exist" (plugins write messages with Log) or
    /// "type not found" for a collection type such as
    /// IReadOnlyList&lt;T&gt; (line.Clues is one; it needs using System.Collections.Generic).
    /// </summary>
    private static string Explain(Diagnostic d) =>
        d.Id is "CS0122" or "CS1729" && DirectDeductionBase().IsMatch(d.GetMessage())
            ? "DeductionPlugin は直接継承できません。BoardDeductionPlugin（ボード単位: 盤面全体を読む）か LineDeductionPlugin（ライン単位: 行・列を 1 本ずつ読む）を継承してください。"
            : d.Id == "CS0115" && InferWithToken().IsMatch(d.GetMessage())
            ? "プラグインのメソッド（Deduce・DeduceLine・Check・SelectNext）は CancellationToken を受け取りません。引数から除いてください。続けられない問題が起きたときは例外（InvalidOperationException など）を投げます。"
            : d.Id == "CS0115" && ReadOnlyInfer().IsMatch(d.GetMessage())
            ? "Deduction は推論を返さず、渡された盤面に書き込みます。public override void DeduceLine(ILine line)（ライン単位）か public override void Deduce(IBoard board)（ボード単位）と書き、line.SetAnswer(i, CellState.Black) のように確定し、line.SetTag(i, layer, \"1\") でタグを書きます。"
            : d.Id == "CS0115" && RenamedInfer().IsMatch(d.GetMessage())
            ? "Infer と InferLine は Deduce と DeduceLine に名前が変わりました。public override void DeduceLine(ILine line)（ライン単位）か public override void Deduce(IBoard board)（ボード単位）と書いてください。中身はそのままで動きます。"
            : d.Id is "CS0246" && DeductionTypes().IsMatch(d.GetMessage())
            ? "Deduction と Evidence はなくなりました。推論は渡された盤面（IBoard・ILine）に直接書き込みます。理由は SetAnswer・SetTag の最後の引数 reason に書きます。"
            : d.Id == "CS0200" && CellIndexer().IsMatch(d.GetMessage())
            ? "添字（line[i]・board[x, y]）は読むだけです。マスを確定するときは line.SetAnswer(i, CellState.Black) か board.SetAnswer(x, y, CellState.Black) と書きます。元にしたヒントがあれば、その番号も渡せます（line.SetAnswer(i, CellState.Black, 0)、board.SetAnswer(x, y, CellState.Black, Axis.Row, 0)）。"
            : d.Id == "CS1061" && ExplainCall().IsMatch(d.GetMessage())
            ? "Explain はなくなりました。理由は書込みごとに、SetAnswer・SetTag の最後の引数 reason に書きます（例: line.SetAnswer(i, CellState.Black, 0, \"両端からの重なり\")、ヒントの番号がなければ line.SetAnswer(i, CellState.White, reason: \"…\")）。"
            : d.Id is "CS0103" or "CS0234" && ConsoleName().IsMatch(d.GetMessage())
            ? "Console はプラグインからは使えません。実行中のメッセージは Log(\"…\") で書きます（例: Log($\"{line.Id}: ヒント {string.Join(\",\", line.Clues)}\")）。書いたものはその手のログとして、推論の履歴とスタジオの実行結果に表示されます。"
            : d.Id == "CS0246" && GenericCollection().Match(d.GetMessage()) is { Success: true } collection
            ? $"{collection.Groups[1].Value} は System.Collections.Generic の型です。ファイルの先頭に using System.Collections.Generic; を加えてください（line.Clues は IReadOnlyList<int> です。var clues = line.Clues; と書けば using は要りません）。"
            : d.GetMessage();

    [System.Text.RegularExpressions.GeneratedRegex(@"'((?:IReadOnlyList|IReadOnlyCollection|IReadOnlyDictionary|IEnumerable|IEnumerator|IList|ICollection|IDictionary|ISet|IReadOnlySet|List|Dictionary|HashSet|SortedSet|SortedDictionary|Queue|Stack|LinkedList|KeyValuePair|PriorityQueue|Comparer|EqualityComparer)<,*>)'")]
    private static partial System.Text.RegularExpressions.Regex GenericCollection();

    [System.Text.RegularExpressions.GeneratedRegex(@"'Console'")]
    private static partial System.Text.RegularExpressions.Regex ConsoleName();

    [System.Text.RegularExpressions.GeneratedRegex(@"'(IBoard|ILine)'.*'Explain'")]
    private static partial System.Text.RegularExpressions.Regex ExplainCall();

    [System.Text.RegularExpressions.GeneratedRegex(@"(IReadOnlyBoard|IReadOnlyList<CellState>|IReadOnlyLine|IBoard|ILine)\.this\[")]
    private static partial System.Text.RegularExpressions.Regex CellIndexer();

    [System.Text.RegularExpressions.GeneratedRegex(@"\.(Infer|InferLine|Deduce|DeduceLine)\(IReadOnly(Board|Line)\)")]
    private static partial System.Text.RegularExpressions.Regex ReadOnlyInfer();

    [System.Text.RegularExpressions.GeneratedRegex(@"'(Deduction|Evidence)'")]
    private static partial System.Text.RegularExpressions.Regex DeductionTypes();

    [System.Text.RegularExpressions.GeneratedRegex(@"(?<![A-Za-z_])DeductionPlugin(?![A-Za-z_])")]
    private static partial System.Text.RegularExpressions.Regex DirectDeductionBase();

    [System.Text.RegularExpressions.GeneratedRegex(@"\.(Infer|InferLine)\((IBoard|ILine)\)")]
    private static partial System.Text.RegularExpressions.Regex RenamedInfer();

    [System.Text.RegularExpressions.GeneratedRegex(@"\.(Infer|InferLine|Deduce|DeduceLine|Check|SelectNext)\([^)]*CancellationToken\)")]
    private static partial System.Text.RegularExpressions.Regex InferWithToken();

    /// <summary>
    /// The source's problems as markers, and the kind its parent class gives the file named <paramref name="name"/>
    /// (see <see cref="KindOf"/>): the studio follows the source, so a file changes kind when its parent class does.
    /// </summary>
    [JSExport]
    public static async Task<string> Diagnose(string source, string classes, string name)
    {
        var (compilation, tree) = await Compile(source, classes);
        var diagnostics = InFile(compilation.GetDiagnostics(), tree).ToArray();
        return JsonSerializer.Serialize(new { markers = Markers(diagnostics), kind = KindOf(compilation, tree, name, diagnostics) });
    }

    /// <summary>
    /// The kind of the file named <paramref name="name"/>, from the parent class of the type it declares with that name
    /// (outside other types): "board" or "line" for a Deduction (by its base class), "completion" or "strategy", or
    /// "class" for a general class, which implements no plugin contract. Null when the source does not say yet: no
    /// such type, a parent class or interface that does not resolve (being typed), or a Deduction that inherits
    /// DeductionPlugin directly. A file becomes a general class only when it has no errors, so that taking away a plugin's
    /// parent class to write another one does not make it a general class on the way (its overrides fail to compile).
    /// </summary>
    private static string? KindOf(Compilation compilation, SyntaxTree tree, string name, IEnumerable<Diagnostic> diagnostics)
    {
        if (string.IsNullOrEmpty(name)) return null;
        var declarations = tree.GetRoot().DescendantNodes(n => n is CompilationUnitSyntax or BaseNamespaceDeclarationSyntax)
            .OfType<TypeDeclarationSyntax>().Where(d => d.Identifier.ValueText == name).ToArray();
        if (declarations.Length != 1 || compilation.GetSemanticModel(tree).GetDeclaredSymbol(declarations[0]) is not INamedTypeSymbol type)
            return null;
        for (var t = type.BaseType; t is not null; t = t.BaseType)
            if (t.TypeKind == TypeKind.Error) return null;
        if (type.Interfaces.Any(i => i.TypeKind == TypeKind.Error)) return null;
        var role = Contracts.Select(c => (Type: compilation.GetTypeByMetadataName(c.Type), c.Role))
            .FirstOrDefault(c => c.Type is not null && type.AllInterfaces.Contains(c.Type, SymbolEqualityComparer.Default)).Role;
        if (role == "deduction") return UnitOf(type);
        if (role is not null) return role;
        return diagnostics.Any(d => d.Severity == DiagnosticSeverity.Error) ? null : "class";
    }

    /// <summary>Formats the whole source in the editor's style (see <see cref="FormattingOptions"/>).</summary>
    [JSExport]
    public static async Task<string> Format(string source, string braceStyle, string switchCase)
    {
        var doc = GetDocument(source);
        var formatted = await Formatter.FormatAsync(doc, FormattingOptions(doc, braceStyle, switchCase));
        return (await formatted.GetTextAsync()).ToString();
    }

    /// <summary>
    /// Formats the text between <paramref name="start"/> and <paramref name="end"/> (pasted code, a typed case label or a
    /// selection) and returns the changes as JSON [{ start, end, text }] in offsets of the given source.
    /// </summary>
    [JSExport]
    public static async Task<string> FormatRange(string source, int start, int end, string braceStyle, string switchCase)
    {
        var doc = GetDocument(source);
        var root = await doc.GetSyntaxRootAsync() ?? throw new InvalidOperationException("Roslyn could not parse the source.");
        start = Math.Clamp(start, 0, source.Length);
        end = Math.Clamp(end, start, source.Length);
        var changes = Formatter.GetFormattedTextChanges(root, TextSpan.FromBounds(start, end), doc.Project.Solution.Workspace,
            FormattingOptions(doc, braceStyle, switchCase));
        return JsonSerializer.Serialize(changes.Select(c => new { start = c.Span.Start, end = c.Span.End, text = c.NewText ?? "" }));
    }

    /// <summary>
    /// The editor's formatting settings. <paramref name="braceStyle"/>: "allman" puts every { on its own line (the C#
    /// default), "kr" only those of types, methods, properties and accessors (K&amp;R; blocks and lambdas keep theirs on the
    /// line, and else / catch / finally follow the }), "attach" none (1TBS / Java style). <paramref name="switchCase"/>:
    /// "indented" indents case labels one level from the switch, "flush" lines them up with it.
    /// </summary>
    private static Microsoft.CodeAnalysis.Options.OptionSet FormattingOptions(Document doc, string braceStyle, string switchCase)
    {
        var declarations = braceStyle != "attach";
        var blocks = braceStyle == "allman";
        return doc.Project.Solution.Options
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInTypes, declarations)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInMethods, declarations)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInProperties, declarations)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInAccessors, declarations)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInControlBlocks, blocks)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInAnonymousMethods, blocks)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInAnonymousTypes, blocks)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInObjectCollectionArrayInitializers, blocks)
            .WithChangedOption(CSharpFormattingOptions.NewLinesForBracesInLambdaExpressionBody, blocks)
            .WithChangedOption(CSharpFormattingOptions.NewLineForElse, blocks)
            .WithChangedOption(CSharpFormattingOptions.NewLineForCatch, blocks)
            .WithChangedOption(CSharpFormattingOptions.NewLineForFinally, blocks)
            .WithChangedOption(CSharpFormattingOptions.IndentSwitchSection, switchCase != "flush");
    }

    [JSExport]
    public static async Task<string> Complete(string source, int offset, string classes)
    {
        var doc = GetDocument(source, classes);
        var start = offset;
        var end = offset;
        while (start > 0 && SyntaxFacts.IsIdentifierPartCharacter(source[start - 1])) start--;
        while (end < source.Length && SyntaxFacts.IsIdentifierPartCharacter(source[end])) end++;
        var symbols = await Recommender.GetRecommendedSymbolsAtPositionAsync(doc, start);
        var items = symbols.Where(s => s.CanBeReferencedByName)
            .DistinctBy(s => (s.Name, s.Kind))
            .Select(s => new {
                label = s.Name, kind = s is INamedTypeSymbol type ? type.TypeKind.ToString() : s.Kind.ToString(),
                insertText = SyntaxFacts.GetKeywordKind(s.Name) == SyntaxKind.None ? s.Name : "@" + s.Name,
                detail = s.ToDisplayString(SymbolDisplayFormat.CSharpShortErrorMessageFormat),
                api = ApiMember(s)
            });
        return JsonSerializer.Serialize(new { start, end, items }, Json);
    }

    // ---- API reference lookup ------------------------------------------------------------------
    // The studio shows the reference entry for the API symbol under the caret. This only names symbols; it never
    // inspects what the plugin deduces.

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>A public API type (<see cref="Member"/> null) or member; <see cref="Variable"/> names a local typed by it.</summary>
    private sealed record ApiSymbol(string Type, string? Member, string? Variable = null);

    /// <summary>
    /// The public API type or member at <paramref name="offset"/> (also just after an identifier), or null.
    /// Overrides resolve to the base member, and the person's locals, parameters, fields and properties to their API type.
    /// </summary>
    [JSExport]
    public static async Task<string> SymbolAt(string source, int offset, string classes)
    {
        var doc = GetDocument(source, classes);
        var position = Math.Clamp(offset, 0, source.Length);
        if (position > 0 && SyntaxFacts.IsIdentifierPartCharacter(source[position - 1])
            && (position == source.Length || !SyntaxFacts.IsIdentifierPartCharacter(source[position])))
            position--;
        var symbol = await SymbolFinder.FindSymbolAtPositionAsync(doc, position);
        if (symbol is null) return "null";
        var found = ApiMember(symbol) ?? Declared(symbol) ?? await Receiver(doc, position, symbol);
        return found is null ? "null" : JsonSerializer.Serialize(found, Json);
    }

    private static bool IsApi(INamedTypeSymbol type) =>
        type.ContainingAssembly?.Name is "OekakiLogic.Api" or "OekakiLogic.PluginContracts"
        && type.DeclaredAccessibility == Accessibility.Public;

    private static string MemberName(ISymbol symbol) => symbol switch
    {
        IPropertySymbol { IsIndexer: true } => "Item",
        IMethodSymbol { MethodKind: MethodKind.Constructor } => ".ctor",
        _ => symbol.Name,
    };

    /// <summary>An API type, an API type's member, or the API member that the person's member overrides.</summary>
    private static ApiSymbol? ApiMember(ISymbol symbol)
    {
        symbol = symbol.OriginalDefinition;
        if (symbol is INamedTypeSymbol type) return IsApi(type) ? new(type.Name, null) : null;
        if (symbol.ContainingType is { } container && IsApi(container)) return new(container.Name, MemberName(symbol));
        if (symbol is IMethodSymbol { OverriddenMethod: { } overridden }) return ApiMember(overridden);
        if (symbol is IMethodSymbol method && method.ContainingType is { } owner)
            foreach (var api in owner.AllInterfaces.Where(IsApi))
                foreach (var candidate in api.GetMembers().OfType<IMethodSymbol>())
                    if (SymbolEqualityComparer.Default.Equals(owner.FindImplementationForInterfaceMember(candidate), method))
                        return new(api.Name, candidate.Name);
        return null;
    }

    /// <summary>The person's variable, parameter, field or property whose type is (or contains) an API type.</summary>
    private static ApiSymbol? Declared(ISymbol symbol)
    {
        var type = symbol switch
        {
            ILocalSymbol local => local.Type,
            IParameterSymbol parameter => parameter.Type,
            IFieldSymbol field => field.Type,
            IPropertySymbol property => property.Type,
            _ => null,
        };
        return type is not null && ApiTypeIn(type) is { } api ? new(api.Name, null, symbol.Name) : null;
    }

    private static INamedTypeSymbol? ApiTypeIn(ITypeSymbol type) => type switch
    {
        INamedTypeSymbol named when IsApi(named) => named,
        INamedTypeSymbol { IsGenericType: true } generic => generic.TypeArguments.Select(ApiTypeIn).FirstOrDefault(t => t is not null),
        IArrayTypeSymbol array => ApiTypeIn(array.ElementType),
        _ => null,
    };

    /// <summary>A collection member read through an API type, such as <c>line.Count</c> on an IReadOnlyLine.</summary>
    private static async Task<ApiSymbol?> Receiver(Document doc, int position, ISymbol symbol)
    {
        var root = await doc.GetSyntaxRootAsync();
        var model = await doc.GetSemanticModelAsync();
        if (root is null || model is null) return null;
        if (root.FindToken(position).Parent is not SimpleNameSyntax name
            || name.Parent is not MemberAccessExpressionSyntax access || access.Name != name) return null;
        return model.GetTypeInfo(access.Expression).Type is INamedTypeSymbol receiver && IsApi(receiver)
            ? new(receiver.Name, MemberName(symbol)) : null;
    }

    /// <summary>
    /// Emits a deterministic DLL of the plugin and the general classes (<paramref name="classes"/>, as for
    /// <see cref="GetDocument"/>). The entry type is found from symbols (the assembly is not loaded here): exactly one
    /// public, concrete class with one supported role and a public parameterless constructor. Markers are the plugin's
    /// own; general classes with errors are named in <c>classErrors</c>.
    /// </summary>
    [JSExport]
    public static Task<string> Build(string source, string assemblyName, string classes) => Emit(source, assemblyName, classes);

    /// <summary>
    /// Compiles a general class with the other general classes (<paramref name="classes"/>, as for
    /// <see cref="GetDocument"/>) to check it, keeping no code: <c>ok</c> when the compilation emits. Markers are the
    /// file's own; the other general classes with errors are named in <c>classErrors</c>, and <c>types</c> lists the
    /// types the file declares outside other types.
    /// </summary>
    [JSExport]
    public static async Task<string> CheckClass(string source, string classes)
    {
        var (compilation, tree) = await Compile(source, classes);
        var emit = compilation.Emit(Stream.Null);
        var root = await tree.GetRootAsync();
        var types = root.DescendantNodes(n => n is CompilationUnitSyntax or BaseNamespaceDeclarationSyntax)
            .OfType<BaseTypeDeclarationSyntax>().Select(t => t.Identifier.ValueText).Distinct().ToArray();
        return JsonSerializer.Serialize(new
        {
            ok = emit.Success, markers = Markers(InFile(emit.Diagnostics, tree)), classErrors = ClassesWithErrors(emit.Diagnostics, tree), types,
        });
    }

    private static async Task<string> Emit(string source, string assemblyName, string classes)
    {
        var (compiled, tree) = await Compile(source, classes);
        var compilation = compiled.WithAssemblyName(assemblyName);
        var contracts = Contracts.Select(c => (Type: compilation.GetTypeByMetadataName(c.Type), c.Role)).ToArray();
        using var image = new MemoryStream();
        var emit = compilation.Emit(image);
        if (!emit.Success)
            return JsonSerializer.Serialize(new
            {
                status = "compile", markers = Markers(InFile(emit.Diagnostics, tree)), classErrors = ClassesWithErrors(emit.Diagnostics, tree),
            });
        var entries = AllTypes(compilation.Assembly.GlobalNamespace)
            .Where(t => t.TypeKind == TypeKind.Class && !t.IsAbstract && !t.IsGenericType && IsPublic(t)
                && t.InstanceConstructors.Any(c => c.Parameters.Length == 0 && c.DeclaredAccessibility == Accessibility.Public))
            .SelectMany(t => contracts.Where(c => c.Type != null && t.AllInterfaces.Contains(c.Type, SymbolEqualityComparer.Default))
                .Select(c => (Type: t, c.Role))).ToArray();
        if (entries.Length != 1)
            return JsonSerializer.Serialize(new
            {
                status = "contract",
                message = entries.Length == 0
                    ? "Deduction・Completion・Strategy のいずれかを実装した、引数なしで生成できる public クラスを1つ定義してください。ヘルパー関数などをまとめる一般クラスにするなら、ファイル名と同じ名前のクラスを親クラスなしで宣言してください（エラーがなくなると一般クラスになり、ほかのプラグインから使えます）。"
                    : "1 つの版に指定できる実装クラスと役割は各 1 つです。",
                markers = Markers(InFile(emit.Diagnostics, tree)),
            });
        // A Deduction names its unit by its base class.
        var unit = entries[0].Role != "deduction" ? null : UnitOf(entries[0].Type);
        if (entries[0].Role == "deduction" && unit is null)
            return JsonSerializer.Serialize(new
            {
                status = "contract",
                message = "Deduction は BoardDeductionPlugin（ボード単位）か LineDeductionPlugin（ライン単位）を継承してください。",
                markers = Markers(InFile(emit.Diagnostics, tree)),
            });
        return JsonSerializer.Serialize(new
        {
            status = "ok",
            entryType = MetadataName(entries[0].Type), role = entries[0].Role, unit,
            image = Convert.ToBase64String(image.ToArray()),
            markers = Markers(InFile(emit.Diagnostics, tree)),
        });
    }

    private static string? UnitOf(INamedTypeSymbol type)
    {
        for (var t = type.BaseType; t is not null; t = t.BaseType)
            if (t.ContainingAssembly?.Name == "OekakiLogic.PluginContracts")
                switch (t.Name)
                {
                    case "LineDeductionPlugin": return "line";
                    case "BoardDeductionPlugin": return "board";
                }
        return null;
    }

    /// <summary>Reads puzzle JSON and returns its structural issues. Puzzle validation lives in Contracts, not in the UI.</summary>
    [JSExport]
    public static string ValidatePuzzle(string json)
    {
        try
        {
            var issues = Interchange.PuzzleKindOf(json) == "line"
                ? Interchange.ParseLinePuzzle(json).Validate()
                : Interchange.ParsePuzzle(json).Puzzle.Validate();
            return "{\"ok\":true,\"issues\":" + Interchange.SerializeIssues(issues) + "}";
        }
        catch (InterchangeFormatException ex)
        {
            return JsonSerializer.Serialize(new { ok = false, message = ex.Message });
        }
    }

    // Type.GetType-compatible name: Namespace.Outer+Inner.
    private static string MetadataName(INamedTypeSymbol type)
    {
        var name = type.MetadataName;
        for (var outer = type.ContainingType; outer is not null; outer = outer.ContainingType) name = outer.MetadataName + "+" + name;
        var ns = type.ContainingNamespace;
        return ns is null || ns.IsGlobalNamespace ? name : ns.ToDisplayString() + "." + name;
    }

    private static IEnumerable<INamedTypeSymbol> AllTypes(INamespaceSymbol ns)
    {
        foreach (var type in ns.GetTypeMembers())
            foreach (var nested in WithNested(type)) yield return nested;
        foreach (var child in ns.GetNamespaceMembers())
            foreach (var type in AllTypes(child)) yield return type;
    }

    private static IEnumerable<INamedTypeSymbol> WithNested(INamedTypeSymbol type)
    {
        yield return type;
        foreach (var nested in type.GetTypeMembers())
            foreach (var inner in WithNested(nested)) yield return inner;
    }

    private static bool IsPublic(INamedTypeSymbol type)
    {
        for (INamedTypeSymbol? t = type; t is not null; t = t.ContainingType)
            if (t.DeclaredAccessibility != Accessibility.Public) return false;
        return true;
    }
}
