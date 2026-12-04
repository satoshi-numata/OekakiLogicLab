using System.Reflection;
using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.Recommendations;
using Microsoft.CodeAnalysis.Formatting;
using Microsoft.CodeAnalysis.Text;

namespace OekakiLogic.Runtime;

[System.Runtime.Versioning.SupportedOSPlatform("browser")]
public static partial class Compiler
{
    private static readonly List<MetadataReference> References = [];
    private static Document? document;
    private static string? previousSource;

    [JSExport]
    public static void AddReference(byte[] bytes) =>
        References.Add(MetadataReference.CreateFromImage(bytes));

    private static Document GetDocument(string source)
    {
        if (document is null)
        {
            var workspace = new AdhocWorkspace();
            var project = workspace.AddProject("Plugin", LanguageNames.CSharp)
                .WithCompilationOptions(new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary,
                    concurrentBuild: false, nullableContextOptions: NullableContextOptions.Enable))
                .WithMetadataReferences(References);
            document = project.AddDocument("Plugin.cs", "");
        }
        if (source != previousSource)
        {
            document = document.WithText(SourceText.From(source));
            previousSource = source;
        }
        return document;
    }

    private static async Task<Compilation> Compile(string source) =>
        await GetDocument(source).Project.GetCompilationAsync()
        ?? throw new InvalidOperationException("Roslyn could not create a compilation.");

    private static object[] Markers(IEnumerable<Diagnostic> diagnostics) =>
        diagnostics.Where(d => d.Severity is DiagnosticSeverity.Error or DiagnosticSeverity.Warning)
            .Select(d =>
            {
                var span = d.Location.GetLineSpan();
                return (object)new
                {
                    id = d.Id, message = d.GetMessage(), severity = d.Severity.ToString(),
                    line = span.StartLinePosition.Line + 1, column = span.StartLinePosition.Character + 1,
                    endLine = span.EndLinePosition.Line + 1, endColumn = span.EndLinePosition.Character + 1
                };
            }).ToArray();

    [JSExport]
    public static async Task<string> Diagnose(string source) =>
        JsonSerializer.Serialize(Markers((await Compile(source)).GetDiagnostics()));

    [JSExport]
    public static async Task<string> Format(string source)
    {
        var formatted = await Formatter.FormatAsync(GetDocument(source));
        return (await formatted.GetTextAsync()).ToString();
    }

    [JSExport]
    public static async Task<string> Complete(string source, int offset)
    {
        var doc = GetDocument(source);
        var start = offset;
        var end = offset;
        while (start > 0 && SyntaxFacts.IsIdentifierPartCharacter(source[start - 1])) start--;
        while (end < source.Length && SyntaxFacts.IsIdentifierPartCharacter(source[end])) end++;
        var symbols = await Recommender.GetRecommendedSymbolsAtPositionAsync(doc, start);
        var items = symbols.Where(s => s.CanBeReferencedByName)
            .DistinctBy(s => (s.Name, s.Kind))
            .Select(s => new {
                label = s.Name, kind = s is INamedTypeSymbol type ? type.TypeKind.ToString() : s.Kind.ToString(),
                insertText = SyntaxFacts.GetKeywordKind(s.Name) == SyntaxKind.None ? s.Name : "@" + s.Name
            });
        return JsonSerializer.Serialize(new { start, end, items });
    }

    [JSExport]
    public static async Task<string> Run(string source)
    {
        using var image = new MemoryStream();
        var compilation = (await Compile(source)).WithAssemblyName($"Plugin_{Guid.NewGuid():N}");
        var emit = compilation.Emit(image);
        if (!emit.Success)
            return JsonSerializer.Serialize(new { status = "compile", markers = Markers(emit.Diagnostics) });
        try
        {
            var assembly = Assembly.Load(image.ToArray());
            var report = PluginRunner.Invoke(assembly);
            return JsonSerializer.Serialize(new
            {
                status = "ok", assembly = assembly.GetName().Name,
                runStatus = report.RunStatus, output = report.Output, board = report.Board,
            });
        }
        catch (Exception ex)
        {
            return JsonSerializer.Serialize(new { status = "runtime", message = ex.GetBaseException().Message });
        }
    }
}
