using System.Reflection;

namespace Projections.Dotnet;

/// <summary>The stable identities of `dotnet-di` factory registrations.</summary>
internal static partial class Composition
{
    /**
     * Rule "a factory is named by its source": a factory registration is identified by what its source names, never
     * by a name the compiler makes up. A named method keeps its declaring type, name, type arguments and parameters
     * (`Fixture:Fixture.Composition::Build<Fixture:Fixture.Message>(System.ComponentModel:System.IServiceProvider)`)
     * and reads as C# names it (`Composition.Build<Message>`).
     *
     * An anonymous function (a lambda, an anonymous method or a local function) compiles to a method, and often a
     * closure type, that the compiler numbers by its place among the type's members and the method's functions
     * (`<>c__19`1`, `<AddCoreServices>b__19_0`, `<>c__DisplayClass18_0`). Those numbers shift whenever the code around
     * it changes, so an unchanged registration in a recompiled library would read as removed and another added. It is
     * identified instead by the type and member whose body declares it, as written, with their type arguments
     * (`Fixture:Fixture.Composition::AddGeneric<Fixture:Fixture.Message>:lambda`), and reads as `lambda in
     * Composition.AddGeneric<Message>`. Several from one member for one service are told apart by their occurrence,
     * as any binding registered again is (`#2`).
     */
    private static (string Binds, string Shown) FactoryBinding(MethodInfo method)
    {
        var declaring = method.DeclaringType;
        Type[] methodArguments = method.IsGenericMethod ? method.GetGenericArguments() : [];
        // A dynamic method (a compiled expression) has no declaring type, and its name is numbered too.
        if (declaring is null) return ($"{Constants.DynamicFactoryOwner}:{Constants.AnonymousFactory}", Constants.AnonymousFactory);
        if (!IsGenerated(method.Name) && !IsGenerated(declaring.Name))
        {
            // A closed generic factory names its type arguments, so Create<Foo> and Create<Bar> differ.
            var typeArguments = methodArguments.Length > 0 ? $"<{string.Join(",", methodArguments.Select(TypeId))}>" : "";
            var parameters = string.Join(",", method.GetParameters().Select(parameter => TypeId(parameter.ParameterType)));
            return ($"{TypeId(declaring)}::{method.Name}{typeArguments}({parameters})", $"{TypeLabel(declaring)}.{method.Name}{ArgumentsLabel(methodArguments)}");
        }
        var owner = declaring;
        while (IsGenerated(owner.Name) && owner.DeclaringType is not null) owner = owner.DeclaringType;
        if (owner.IsGenericType) owner = owner.GetGenericTypeDefinition();
        /*
         * A closure type has the parameters of the type that declares it and then those of the member it was written
         * in, as does a function the compiler adds to the declaring type itself: the first ones close the type, the
         * rest the member (`Setup<string>.AddCore`, `Setup.AddCore<Order>`).
         */
        Type[] arguments = [.. declaring.IsGenericType ? declaring.GetGenericArguments() : [], .. methodArguments];
        var ownerCount = Math.Min(owner.IsGenericTypeDefinition ? owner.GetGenericArguments().Length : 0, arguments.Length);
        Type[] ownerArguments = arguments[..ownerCount];
        Type[] memberArguments = arguments[ownerCount..];
        var ownerId = ownerArguments.Length > 0 ? $"{TypeId(owner)}[{string.Join(",", ownerArguments.Select(TypeId))}]" : TypeId(owner);
        var ownerLabel = ownerArguments.Length > 0 ? NamedTypeLabel(owner, ownerArguments) : TypeLabel(owner);
        var memberIds = memberArguments.Length > 0 ? $"<{string.Join(",", memberArguments.Select(TypeId))}>" : "";
        var member = DeclaringMember(method.Name);
        var binds = member is null ? $"{ownerId}:{Constants.AnonymousFactory}" : $"{ownerId}::{member}{memberIds}:{Constants.AnonymousFactory}";
        // A member the compiler names itself (top-level statements' `<Main>$`) reads as its type alone.
        var where = member is null || IsGenerated(member) ? ownerLabel : $"{ownerLabel}.{member}{ArgumentsLabel(memberArguments)}";
        return (binds, string.Format(System.Globalization.CultureInfo.InvariantCulture, Constants.AnonymousFactoryLabel, where));
    }

    /// <summary>Whether the compiler made `name` up: it holds a character no C#, Visual Basic or F# identifier can.</summary>
    private static bool IsGenerated(string name) => name.IndexOfAny(Constants.GeneratedNameCharacters) >= 0;

    /// <summary>
    /// The member whose body declares an anonymous function, from the name C# gives the function's method: the
    /// member's own name in angle brackets first (`&lt;AddCoreServices&gt;b__19_0`, `&lt;&lt;Main&gt;$&gt;b__0_0`), or null
    /// when the name has none (another compiler's).
    /// </summary>
    private static string? DeclaringMember(string name)
    {
        if (!name.StartsWith('<')) return null;
        var depth = 0;
        for (var index = 0; index < name.Length; index++)
        {
            if (name[index] == '<') depth++;
            else if (name[index] == '>' && --depth == 0) return index > 1 ? name[1..index] : null;
        }
        return null;
    }

    private static string ArgumentsLabel(Type[] arguments) =>
        arguments.Length > 0 ? $"<{string.Join(", ", arguments.Select(TypeLabel))}>" : "";
}
