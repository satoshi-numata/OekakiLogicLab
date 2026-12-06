using System.Reflection;
using System.Text.Json;

namespace OekakiLogic.Engine.Tests;

/// <summary>
/// The studio's API reference (ui/src/reference/plugin-api.json) must describe exactly the public plugin surface:
/// every exported type and member is documented, and nothing documented is missing from the assemblies.
/// </summary>
public sealed class ApiReferenceTests
{
    // Members the compiler generates for records and every object; documenting them is optional.
    private static readonly HashSet<string> Optional = ["Equals", "GetHashCode", "ToString", "Deconstruct", "GetType"];

    private static readonly Assembly[] Assemblies = [typeof(Board).Assembly, typeof(Plugin).Assembly];

    private static JsonElement Reference()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "AGENTS.md"))) directory = directory.Parent;
        Assert.NotNull(directory);
        using var stream = File.OpenRead(Path.Combine(directory.FullName, "ui", "src", "reference", "plugin-api.json"));
        return JsonDocument.Parse(stream).RootElement.Clone();
    }

    private static Dictionary<string, (string Assembly, HashSet<string> Members)> Documented() =>
        Reference().GetProperty("types").EnumerateArray().ToDictionary(
            t => t.GetProperty("name").GetString()!,
            t => (t.GetProperty("assembly").GetString()!,
                t.GetProperty("members").EnumerateArray().Select(m => m.GetProperty("name").GetString()!).ToHashSet()));

    /// <summary>
    /// Public and protected members declared by the type (a plugin's class can call protected ones, such as Plugin.Log),
    /// named as the reference names them (.ctor, Item for indexers).
    /// </summary>
    private static HashSet<string> Required(Type type)
    {
        const BindingFlags flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;
        if (type.IsEnum) return type.GetFields(BindingFlags.Public | BindingFlags.Static).Select(f => f.Name).ToHashSet();
        var names = type.GetMembers(flags)
            .Where(Visible)
            .Where(m => m is not MethodInfo { IsSpecialName: true } and not ConstructorInfo and not Type)
            .Select(m => m.Name)
            .Where(n => !n.StartsWith('<') && !Optional.Contains(n))
            .ToHashSet();
        if (type.GetConstructors().Length > 0) names.Add(".ctor");
        return names;
    }

    /// <summary>Whether a plugin's code can see the member: public, or protected (not internal or private protected).</summary>
    private static bool Visible(MemberInfo member) => member switch
    {
        MethodBase m => m.IsPublic || m.IsFamily || m.IsFamilyOrAssembly,
        FieldInfo f => f.IsPublic || f.IsFamily || f.IsFamilyOrAssembly,
        PropertyInfo p => (p.GetMethod ?? p.SetMethod) is { } accessor && Visible(accessor),
        EventInfo e => e.AddMethod is { } add && Visible(add),
        Type t => t.IsNestedPublic || t.IsNestedFamily || t.IsNestedFamORAssem,
        _ => false,
    };

    /// <summary>Everything a documented member name may refer to, including members of inherited interfaces.</summary>
    private static HashSet<string> Allowed(Type type)
    {
        var names = Required(type);
        names.UnionWith(Optional);
        foreach (var inherited in type.GetInterfaces().Append(type.BaseType).OfType<Type>())
            names.UnionWith(inherited.GetMembers().Select(m => m.Name));
        return names;
    }

    [Fact]
    public void Every_public_type_and_member_is_documented()
    {
        var documented = Documented();
        foreach (var assembly in Assemblies)
            foreach (var type in assembly.GetExportedTypes())
            {
                Assert.True(documented.TryGetValue(type.Name, out var entry), $"{type.Name} がリファレンスにありません。");
                Assert.Equal(assembly.GetName().Name, entry.Assembly);
                var missing = Required(type).Except(entry.Members).Order(StringComparer.Ordinal).ToArray();
                Assert.True(missing.Length == 0, $"{type.Name} のメンバー {string.Join(", ", missing)} がリファレンスにありません。");
            }
    }

    [Fact]
    public void Every_documented_entry_exists()
    {
        var exported = Assemblies.SelectMany(a => a.GetExportedTypes()).ToDictionary(t => t.Name);
        foreach (var (name, entry) in Documented())
        {
            Assert.True(exported.TryGetValue(name, out var type), $"リファレンスの {name} は公開型にありません。");
            var unknown = entry.Members.Except(Allowed(type!)).ToArray();
            Assert.True(unknown.Length == 0, $"リファレンスの {name}.{string.Join(", ", unknown)} は存在しません。");
        }
    }

    [Fact]
    public void Groups_and_role_guides_name_documented_types()
    {
        var reference = Reference();
        var documented = Documented();
        var grouped = reference.GetProperty("groups").EnumerateArray()
            .SelectMany(g => g.GetProperty("types").EnumerateArray().Select(t => t.GetString()!)).ToArray();
        Assert.Equal(grouped.Length, grouped.Distinct().Count());
        Assert.Equal(documented.Keys.Order(StringComparer.Ordinal), grouped.Order(StringComparer.Ordinal));
        foreach (var role in reference.GetProperty("roles").EnumerateObject())
        {
            var guide = role.Value;
            var type = guide.GetProperty("base").GetString()!;
            Assert.Contains(guide.GetProperty("method").GetString()!, documented[type].Members);
        }
    }
}
