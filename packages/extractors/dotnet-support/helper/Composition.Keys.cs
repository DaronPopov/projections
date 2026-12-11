using System.Globalization;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace Projections.Dotnet;

/// <summary>The stable identities of `dotnet-di` service keys.</summary>
internal static partial class Composition
{
    /// <summary>`KeyedService.AnyKey` of the application's DI version, when it has keyed services.</summary>
    private static object? anyKey;

    private static readonly JsonSerializerOptions KeyJson = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /**
     * A key's identity, or null when it has none that is stable across runs. Beyond
     * scalars, a composite key is identified by every instance field, as a JSON
     * object so no value can be mistaken for a delimiter, but only when its type
     * compares by exactly those fields: a struct with the default equality, or a
     * record. A key compared by reference (or by custom equality) has no identity
     * that tells its instances apart the way the container does.
     */
    private static string? KeyId(object? key, int depth = 0)
    {
        if (key is null) return "null";
        if (anyKey is not null && ReferenceEquals(key, anyKey)) return "any-key";
        if (key is Type type) return "type:" + TypeId(type);
        if (key is string or bool or char or byte or sbyte or short or ushort or int or uint or long or ulong or float or double or decimal or Guid || key.GetType().IsEnum)
            return TypeId(key.GetType()) + ":" + Convert.ToString(key, CultureInfo.InvariantCulture);
        if (depth >= 4 || !ComparedByFields(key.GetType())) return null;
        var fields = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var field in KeyFields(key))
            if (KeyId(field.GetValue(key), depth + 1) is not { } part || !fields.TryAdd(FieldName(field), part)) return null;
        return TypeId(key.GetType()) + JsonSerializer.Serialize(fields, KeyJson);
    }

    /**
     * A key with an identity (`KeyId`) as C# writes it, for the service's `key`:
     * `"paypal"`, `42`, `PaymentKind.Card`, `typeof(Gateway)` or
     * `Route { Name = "orders" }`. The identity stays in the service's ID.
     */
    private static string KeyLabel(object? key)
    {
        switch (key)
        {
            case null: return "null";
            case var any when anyKey is not null && ReferenceEquals(any, anyKey): return "KeyedService.AnyKey";
            case Type type: return $"typeof({TypeLabel(type)})";
            case string text: return JsonSerializer.Serialize(text, KeyJson);
            case char character: return $"'{CharEscape(character)}'";
            case bool flag: return flag ? "true" : "false";
            case Enum value: return EnumLabel(value);
            case Guid guid: return guid.ToString();
            case IFormattable number when key.GetType().IsPrimitive || key is decimal: return NumberLabel(number);
        }
        var fields = KeyFields(key).Select(field => (Name: FieldName(field), Value: KeyLabel(field.GetValue(key)))).OrderBy(field => field.Name, StringComparer.Ordinal);
        return $"{TypeLabel(key.GetType())} {{ {string.Join(", ", fields.Select(field => $"{field.Name} = {field.Value}"))} }}";
    }

    /// <summary>
    /// A number as C# writes a literal of its type, so keys the container tells apart read apart: `42`, `42L`, `42u`,
    /// `42ul`, `1.5f`, `1.5d`, `42m`, a cast for the types with no suffix (`(byte)1`), and `double.NaN` and the like.
    /// </summary>
    private static string NumberLabel(IFormattable number)
    {
        var text = number.ToString(number is float or double ? "R" : null, CultureInfo.InvariantCulture);
        return number switch
        {
            double value when !double.IsFinite(value) => "double." + NonFinite(value),
            float value when !float.IsFinite(value) => "float." + NonFinite(value),
            int => text,
            long => text + "L",
            uint => text + "u",
            ulong => text + "ul",
            float => text + "f",
            double => text + "d",
            decimal => text + "m",
            _ => $"({TypeLabel(number.GetType())}){text}",
        };
    }

    private static string NonFinite(double value) =>
        double.IsNaN(value) ? "NaN" : value > 0 ? "PositiveInfinity" : "NegativeInfinity";

    /// <summary>An enum value by its members' names (`Kind.Card`, `Flags.A | Flags.B`), or cast from its number when it names none.</summary>
    private static string EnumLabel(Enum value)
    {
        var type = TypeLabel(value.GetType());
        var names = value.ToString();
        return names.Length > 0 && (char.IsDigit(names[0]) || names[0] == '-')
            ? $"({type}){names}"
            : string.Join(" | ", names.Split(", ").Select(name => $"{type}.{name}"));
    }

    /// <summary>
    /// A type as C# names it: by its short name, with its generic arguments and its element's (`Gateway`,
    /// `IRepository&lt;Order&gt;`, `List&lt;int&gt;[]`, `IRepository&lt;&gt;` for an open generic), and a nested type
    /// after the type that declares it, each with its own arguments (`Dictionary&lt;string, int&gt;.KeyCollection`).
    /// </summary>
    private static string TypeLabel(Type type)
    {
        if (type.IsArray) return $"{TypeLabel(type.GetElementType()!)}[{new string(',', type.GetArrayRank() - 1)}]";
        if (type.HasElementType) return TypeLabel(type.GetElementType()!) + (type.IsByRef ? "&" : "*");
        if (Keywords.TryGetValue(type, out var keyword)) return keyword;
        return NamedTypeLabel(type.IsGenericType ? type.GetGenericTypeDefinition() : type, type.IsGenericType ? type.GetGenericArguments() : []);
    }

    /// <summary>A type definition with `arguments` for its own and its declaring types' parameters, outermost first.</summary>
    private static string NamedTypeLabel(Type definition, Type[] arguments)
    {
        var declaring = definition.IsNested && !definition.IsGenericParameter ? definition.DeclaringType! : null;
        var inherited = declaring is { IsGenericTypeDefinition: true } ? declaring.GetGenericArguments().Length : 0;
        var prefix = declaring is null ? "" : NamedTypeLabel(declaring, arguments[..inherited]) + ".";
        var own = arguments[inherited..];
        var name = prefix + definition.Name.Split('`')[0];
        if (own.Length == 0) return name;
        return own.All(argument => argument.IsGenericParameter)
            ? $"{name}<{new string(',', own.Length - 1)}>"
            : $"{name}<{string.Join(", ", own.Select(TypeLabel))}>";
    }

    /// <summary>The built-in types C# names by keyword.</summary>
    private static readonly Dictionary<Type, string> Keywords = new()
    {
        [typeof(bool)] = "bool", [typeof(byte)] = "byte", [typeof(sbyte)] = "sbyte", [typeof(char)] = "char",
        [typeof(short)] = "short", [typeof(ushort)] = "ushort", [typeof(int)] = "int", [typeof(uint)] = "uint",
        [typeof(long)] = "long", [typeof(ulong)] = "ulong", [typeof(float)] = "float", [typeof(double)] = "double",
        [typeof(decimal)] = "decimal", [typeof(string)] = "string", [typeof(object)] = "object",
    };

    /// <summary>A character as a C# character literal writes it: quotes, backslashes and unprintable ones escaped.</summary>
    private static string CharEscape(char character) => character switch
    {
        '\'' => "\\'",
        '\\' => "\\\\",
        '\0' => "\\0",
        '\a' => "\\a",
        '\b' => "\\b",
        '\f' => "\\f",
        '\n' => "\\n",
        '\r' => "\\r",
        '\t' => "\\t",
        '\v' => "\\v",
        _ when char.IsControl(character) || char.IsSurrogate(character) || char.GetUnicodeCategory(character)
            is UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator or UnicodeCategory.Format => $"\\u{(int)character:x4}",
        _ => character.ToString(),
    };

    /// <summary>Every instance field of a composite key, its base types' included.</summary>
    private static IEnumerable<FieldInfo> KeyFields(object key)
    {
        for (var declaring = key.GetType(); declaring is not null && declaring != typeof(object) && declaring != typeof(ValueType); declaring = declaring.BaseType)
            foreach (var field in declaring.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                yield return field;
    }

    /// <summary>
    /// Whether equal instances of `type` are exactly those with equal fields: a struct
    /// that keeps `ValueType.Equals`, or a record, whose compiler-generated equality
    /// compares every field. A record that writes its own typed `Equals` (or derives
    /// from one that does) keeps a compiler-generated `Equals(object)` that calls it,
    /// so the typed one is checked at every level too.
    /// </summary>
    private static bool ComparedByFields(Type type)
    {
        var equals = type.GetMethod(nameof(Equals), BindingFlags.Public | BindingFlags.Instance, [typeof(object)]);
        if (equals is null) return false;
        if (type.IsValueType && equals.DeclaringType == typeof(ValueType)) return true;
        if (equals.DeclaringType != type || !equals.IsDefined(typeof(CompilerGeneratedAttribute), false)) return false;
        for (var level = type; level is not null && level != typeof(object) && level != typeof(ValueType); level = level.BaseType)
        {
            var typed = level.GetMethod(nameof(Equals), BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly, [level]);
            if (typed is null || !typed.IsDefined(typeof(CompilerGeneratedAttribute), false)) return false;
        }
        return true;
    }

    /// <summary>A field's name, or its property's for an auto-property's backing field.</summary>
    private static string FieldName(FieldInfo field) =>
        field.Name.StartsWith('<') && field.Name.EndsWith(">k__BackingField", StringComparison.Ordinal)
            ? field.Name[1..^">k__BackingField".Length] : field.Name;
}
