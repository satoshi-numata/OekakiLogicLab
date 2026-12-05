using System.Reflection;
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
        string ArtifactHash, string EntryType, int ApiVersion, string? Role);

    public static async Task<List<PluginBinding>> Build(IReadOnlyList<PluginRef> plugins, string backup) =>
        (await Types(plugins, backup)).Select(t => Bind(t.Plugin, t.Type)).ToList();

    /// <summary>A fresh instance per run, as the browser creates one per Start.</summary>
    public static PluginBinding Bind(PluginRef plugin, Type type) =>
        new(plugin.PluginId, plugin.Version, Activator.CreateInstance(type)!) { ArtifactHash = plugin.ArtifactHash };

    /// <summary>Recompiles each version from the backup, checks its hashes and loads its entry type.</summary>
    public static async Task<List<(PluginRef Plugin, Type Type)>> Types(IReadOnlyList<PluginRef> plugins, string backup)
    {
        using var json = JsonDocument.Parse(File.ReadAllText(backup));
        var versions = json.RootElement.GetProperty("pluginVersions").Deserialize<SavedVersion[]>(new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        string[] names = ["System.Collections", "System.Linq", "System.Runtime", "OekakiLogic.Api", "OekakiLogic.PluginContracts"];
        var dir = Path.Combine("dist", "wwwroot", "refs");
        // Metadata reference order contributes to the deterministic artifact. Match the published manifest.
        if (!File.Exists(Path.Combine(dir, "list.txt")))
            throw new InvalidDataException($"{dir} にプラグイン用参照 DLL がありません。プロジェクト直下で npm run build の後に実行してください。");
        var manifest = File.ReadAllLines(Path.Combine(dir, "list.txt"));
        if (!manifest.Order().SequenceEqual(names.Select(n => n + ".dll").Order()))
            throw new InvalidDataException("プラグイン用参照 DLL の一覧が一致しません。");
        var images = manifest.ToDictionary(file => file, file => MetadataReference.CreateFromImage(File.ReadAllBytes(Path.Combine(dir, file))));
        List<(PluginRef Plugin, byte[] Image, string Entry)> checkedImages = [];
        foreach (var plugin in plugins)
        {
            var matches = versions.Where(v => v.PluginId == plugin.PluginId && v.Version == plugin.Version).ToArray();
            if (matches.Length != 1)
                throw new InvalidDataException(matches.Length == 0
                    ? $"バックアップに {plugin.PluginId} v{plugin.Version} の版がありません。"
                    : $"バックアップに {plugin.PluginId} v{plugin.Version} の版が複数あります。");
            var v = matches[0];
            if ((v.Role ?? "deduction") != plugin.Role)
                throw new InvalidDataException($"{v.PluginId} の版と記録の役割が一致しません。");
            if (v.ApiVersion is not (PluginApi.Version or Plugin.ApiVersion) || Hash(Encoding.UTF8.GetBytes(v.Source)) != v.SourceHash || v.ArtifactHash != plugin.ArtifactHash)
                throw new InvalidDataException($"{v.PluginId} の版・ソース・成果物の記録が一致しません。");
            using var workspace = new AdhocWorkspace();
            var references = manifest.Where(file => v.ApiVersion != PluginApi.Version || file != "OekakiLogic.PluginContracts.dll").Select(file => images[file]);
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
        List<(PluginRef, Type)> types = [];
        foreach (var (plugin, image, entry) in checkedImages)
        {
            var type = Assembly.Load(image).GetType(entry, throwOnError: true)!;
            if (PluginRoles.Of(type) != plugin.Role) throw new InvalidDataException("記録とプラグインの役割が一致しません。");
            types.Add((plugin, type));
        }
        return types;
    }

    private static string Hash(byte[] bytes) => ArtifactHash.Compute(bytes);
}
