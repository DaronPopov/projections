using Microsoft.Extensions.DependencyInjection;

namespace Shop;

public static class Composition
{
    /// <summary>A composition that registers nothing yet.</summary>
    public static IServiceCollection Services() => new ServiceCollection();
}
