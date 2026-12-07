using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.Text;

namespace OekakiLogic.Runtime;

// Also compiled into the native CLI so rebuilding a saved version uses the
// browser's project options, document names and published reference assemblies.
internal static class PluginProject
{
    /// <summary>A general class (no parent class) compiled with every plugin: its file name and source.</summary>
    public sealed record ClassFile(string Name, string Source);

    /// <summary>
    /// The project a plugin is compiled in: the plugin's own document (returned, empty), then the general classes in
    /// ordinal order of their file names. The order is part of the deterministic artifact, so the CLI must match it.
    /// </summary>
    public static Document Create(AdhocWorkspace workspace, IEnumerable<MetadataReference> references, IEnumerable<ClassFile>? classes = null)
    {
        var project = workspace.AddProject("Plugin", LanguageNames.CSharp)
            .WithCompilationOptions(new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary,
                concurrentBuild: false, deterministic: true, nullableContextOptions: NullableContextOptions.Enable))
            .WithMetadataReferences(references);
        var plugin = project.AddDocument("Plugin.cs", "");
        project = plugin.Project;
        foreach (var file in (classes ?? []).OrderBy(c => c.Name, StringComparer.Ordinal))
            project = project.AddDocument(file.Name, SourceText.From(file.Source), filePath: file.Name).Project;
        return project.GetDocument(plugin.Id)!;
    }
}
