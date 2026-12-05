using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Text;
using OekakiLogic.Api;
using OekakiLogic.Engine;
using OekakiLogic.Runtime;

internal static class TrustedVersions
{
    private sealed record SavedVersion(string PluginId, string Version, string Source, string SourceHash,
        string ArtifactHash, string EntryType, int ApiVersion);

    public static async Task<List<PluginBinding>> Build(IReadOnlyList<PluginRef> plugins, string backup)
    {
        using var json = JsonDocument.Parse(File.ReadAllText(backup));
        var versions = json.RootElement.GetProperty("pluginVersions").Deserialize<SavedVersion[]>(new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        string[] names = ["System.Collections", "System.Linq", "System.Runtime", "OekakiLogic.Api"];
        var dir = Path.Combine("dist", "wwwroot", "refs");
        // Metadata reference order contributes to the deterministic artifact. Match the published manifest.
        var manifest = File.ReadAllLines(Path.Combine(dir, "list.txt"));
        if (!manifest.Order().SequenceEqual(names.Select(n => n + ".dll").Order()))
            throw new InvalidDataException("プラグイン用参照 DLL の一覧が一致しません。");
        var references = manifest.Select(file => MetadataReference.CreateFromImage(File.ReadAllBytes(Path.Combine(dir, file)))).ToArray();
        List<(PluginRef Plugin, byte[] Image, string Entry)> checkedImages = [];
        foreach (var plugin in plugins)
        {
            var v = versions.Single(v => v.PluginId == plugin.PluginId && v.Version == plugin.Version);
            if (v.ApiVersion != PluginApi.Version || Hash(Encoding.UTF8.GetBytes(v.Source)) != v.SourceHash || v.ArtifactHash != plugin.ArtifactHash)
                throw new InvalidDataException($"{v.PluginId} の版・ソース・成果物の記録が一致しません。");
            using var workspace = new AdhocWorkspace();
            var doc = PluginProject.Create(workspace, references).WithText(SourceText.From(v.Source));
            var name = "Plugin_" + Regex.Replace(v.PluginId, "[^A-Za-z0-9_]", "_") + "_v" + v.Version;
            var compilation = await doc.Project.GetCompilationAsync() ?? throw new InvalidDataException("コンパイルできません。");
            using var output = new MemoryStream();
            var result = compilation.WithAssemblyName(name).Emit(output);
            if (!result.Success) throw new InvalidDataException(string.Join("\n", result.Diagnostics));
            var bytes = output.ToArray();
            if (Hash(bytes) != v.ArtifactHash) throw new InvalidDataException($"{v.PluginId} の再コンパイル結果が一致しません。");
            checkedImages.Add((plugin, bytes, v.EntryType));
        }
        List<PluginBinding> bindings = [];
        foreach (var (plugin, image, entry) in checkedImages)
        {
            var type = Assembly.Load(image).GetType(entry, throwOnError: true)!;
            if (!typeof(IAlgorithm).IsAssignableFrom(type)) throw new InvalidDataException("IAlgorithm の実装が必要です。");
            bindings.Add(new(plugin.PluginId, plugin.Version, (IAlgorithm)Activator.CreateInstance(type)!) { ArtifactHash = plugin.ArtifactHash });
        }
        return bindings;
    }

    private static string Hash(byte[] bytes) => "sha256:" + Convert.ToHexStringLower(SHA256.HashData(bytes));
}
