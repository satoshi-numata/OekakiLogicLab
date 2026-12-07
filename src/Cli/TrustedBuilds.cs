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
/// Rebuilds the plugins a record names (by ID) from the sources in a backup the person trusts. The record does not say
/// which code ran: as in the app, the rerun uses each plugin's latest build, here the one in the backup. A backup of
/// schemaVersion 2 holds each plugin's last compile (<c>plugins[].build</c>); one of schemaVersion 1 holds numbered
/// versions (<c>pluginVersions</c>), of which the latest is used. The rebuilt artifact must have the hash the backup
/// recorded for that build, so the source compiled is the one the backup's build came from. A build also records the
/// general classes (files with no parent class) it was compiled with (<c>build.classes</c>); they are compiled with it.
/// </summary>
internal static class TrustedBuilds
{
    private sealed record SavedBuild(string PluginId, string? Version, string Source, string SourceHash,
        string ArtifactHash, string EntryType, int ApiVersion, string? Role, SavedClass[]? Classes = null)
    {
        /// <summary>The assembly name the browser compiled with (part of the artifact).</summary>
        public string AssemblyName => "Plugin_" + Regex.Replace(PluginId, "[^A-Za-z0-9_]", "_")
            + (Version is null ? "_" + SourceHash.Replace("sha256:", "")[..12] : "_v" + Version);
    }

    /// <summary>A general class compiled with a build: its ID (class and file name without .cs) and source.</summary>
    private sealed record SavedClass(string Id, string Source);
    private sealed record StoredBuild(string Source, string SourceHash, string ArtifactHash, string EntryType, int ApiVersion, string? Role, SavedClass[]? Classes);
    private sealed record SavedPlugin(string Id, StoredBuild? Build);

    public static async Task<List<PluginBinding>> Build(IReadOnlyList<PluginRef> plugins, string backup) =>
        (await Types(plugins, backup)).Select(t => Bind(t.Plugin, t.Type)).ToList();

    /// <summary>A fresh instance, as the browser creates one per Start.</summary>
    private static PluginBinding Bind(PluginRef plugin, Type type) =>
        new(plugin.PluginId, Activator.CreateInstance(type)!);

    private static SavedBuild[] Read(string backup)
    {
        var web = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        using var json = JsonDocument.Parse(File.ReadAllText(backup));
        var root = json.RootElement;
        if (root.TryGetProperty("pluginVersions", out var versions))
            return versions.Deserialize<SavedBuild[]>(web)!;
        return root.GetProperty("plugins").Deserialize<SavedPlugin[]>(web)!
            .Where(p => p.Build is not null)
            .Select(p => new SavedBuild(p.Id, null, p.Build!.Source, p.Build.SourceHash, p.Build.ArtifactHash, p.Build.EntryType, p.Build.ApiVersion, p.Build.Role, p.Build.Classes))
            .ToArray();
    }

    /// <summary>Recompiles each plugin's latest build from the backup, checks its hashes and loads its entry type.</summary>
    private static async Task<List<(PluginRef Plugin, Type Type)>> Types(IReadOnlyList<PluginRef> plugins, string backup)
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
            // The record names the plugin only: use its build (the latest numbered version in an old backup).
            var v = builds.Where(b => b.PluginId == plugin.PluginId)
                .MaxBy(b => int.TryParse(b.Version, out var number) ? number : 0)
                ?? throw new InvalidDataException($"バックアップに {plugin.PluginId} のコンパイル済みのコードがありません。");
            if ((v.Role ?? "deduction") != plugin.Role)
                throw new InvalidDataException($"{v.PluginId} の役割が記録と一致しません。");
            if (v.ApiVersion != Plugin.ApiVersion || Hash(Encoding.UTF8.GetBytes(v.Source)) != v.SourceHash)
                throw new InvalidDataException($"{v.PluginId} のソース・API の記録が一致しません。");
            using var workspace = new AdhocWorkspace();
            var references = manifest.Select(file => images[file]);
            var classes = (v.Classes ?? []).Select(c => new PluginProject.ClassFile(c.Id + ".cs", c.Source));
            var doc = PluginProject.Create(workspace, references, classes).WithText(SourceText.From(v.Source));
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
