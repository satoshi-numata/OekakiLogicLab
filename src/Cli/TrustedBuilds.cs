using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Text;
using OekakiLogic.Api;
using OekakiLogic.Engine;
using OekakiLogic.Runtime;

/// <summary>
/// Rebuilds the plugins a record names from the sources in a backup the person trusts, and uses them only when the
/// rebuilt artifact has the recorded hash. A backup of schemaVersion 2 holds each plugin's last compile
/// (<c>plugins[].build</c>); one of schemaVersion 1 holds numbered versions (<c>pluginVersions</c>).
/// </summary>
internal static class TrustedBuilds
{
    private sealed record SavedBuild(string PluginId, string? Version, string Source, string SourceHash,
        string ArtifactHash, string EntryType, int ApiVersion, string? Role)
    {
        /// <summary>The assembly name the browser compiled with (part of the artifact).</summary>
        public string AssemblyName => "Plugin_" + Regex.Replace(PluginId, "[^A-Za-z0-9_]", "_")
            + (Version is null ? "_" + SourceHash.Replace("sha256:", "")[..12] : "_v" + Version);
    }

    private sealed record StoredBuild(string Source, string SourceHash, string ArtifactHash, string EntryType, int ApiVersion, string? Role);
    private sealed record SavedPlugin(string Id, StoredBuild? Build);

    public static async Task<List<PluginBinding>> Build(IReadOnlyList<PluginRef> plugins, string backup) =>
        (await Types(plugins, backup)).Select(t => Bind(t.Plugin, t.Type)).ToList();

    /// <summary>A fresh instance per run, as the browser creates one per Start.</summary>
    public static PluginBinding Bind(PluginRef plugin, Type type) =>
        new(plugin.PluginId, plugin.Version, Activator.CreateInstance(type)!) { ArtifactHash = plugin.ArtifactHash };

    private static SavedBuild[] Read(string backup)
    {
        var web = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        using var json = JsonDocument.Parse(File.ReadAllText(backup));
        var root = json.RootElement;
        if (root.TryGetProperty("pluginVersions", out var versions))
            return versions.Deserialize<SavedBuild[]>(web)!;
        return root.GetProperty("plugins").Deserialize<SavedPlugin[]>(web)!
            .Where(p => p.Build is not null)
            .Select(p => new SavedBuild(p.Id, null, p.Build!.Source, p.Build.SourceHash, p.Build.ArtifactHash, p.Build.EntryType, p.Build.ApiVersion, p.Build.Role))
            .ToArray();
    }

    /// <summary>Recompiles each plugin from the backup, checks its hashes and loads its entry type.</summary>
    public static async Task<List<(PluginRef Plugin, Type Type)>> Types(IReadOnlyList<PluginRef> plugins, string backup)
    {
        var builds = Read(backup);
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
            // The record names the code it ran by its artifact hash (numbered versions also by version).
            var matches = builds.Where(b => b.PluginId == plugin.PluginId && b.ArtifactHash == plugin.ArtifactHash
                && (b.Version is null || b.Version == plugin.Version)).ToArray();
            if (matches.Length != 1)
                throw new InvalidDataException(matches.Length == 0
                    ? builds.Any(b => b.PluginId == plugin.PluginId)
                        ? $"バックアップの {plugin.PluginId} は、記録の実行のあとにコンパイルし直されています（成果物ハッシュが異なります）。"
                        : $"バックアップに {plugin.PluginId} のコンパイル済みのコードがありません。"
                    : $"バックアップに {plugin.PluginId} の同じコードが複数あります。");
            var v = matches[0];
            if ((v.Role ?? "deduction") != plugin.Role)
                throw new InvalidDataException($"{v.PluginId} の役割が記録と一致しません。");
            if (v.ApiVersion is not (PluginApi.Version or Plugin.ApiVersion) || Hash(Encoding.UTF8.GetBytes(v.Source)) != v.SourceHash)
                throw new InvalidDataException($"{v.PluginId} のソース・API の記録が一致しません。");
            using var workspace = new AdhocWorkspace();
            var references = manifest.Where(file => v.ApiVersion != PluginApi.Version || file != "OekakiLogic.PluginContracts.dll").Select(file => images[file]);
            var doc = PluginProject.Create(workspace, references).WithText(SourceText.From(v.Source));
            var name = v.AssemblyName;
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
