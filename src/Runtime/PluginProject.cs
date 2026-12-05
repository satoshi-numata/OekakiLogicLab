using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace OekakiLogic.Runtime;

// Also compiled into the native CLI so rebuilding a saved version uses the
// browser's project options, document name and published reference assemblies.
internal static class PluginProject
{
    public static Document Create(AdhocWorkspace workspace, IEnumerable<MetadataReference> references)
    {
        var project = workspace.AddProject("Plugin", LanguageNames.CSharp)
            .WithCompilationOptions(new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary,
                concurrentBuild: false, deterministic: true, nullableContextOptions: NullableContextOptions.Enable))
            .WithMetadataReferences(references);
        return project.AddDocument("Plugin.cs", "");
    }
}
