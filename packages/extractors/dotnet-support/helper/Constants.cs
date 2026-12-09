namespace Projections.Dotnet;

/// <summary>Names the helper shares with the .NET runtime, the examined application and the extractor that runs it.</summary>
internal static class Constants
{
    /// <summary>The name of the <see cref="ApplicationLoadContext"/>, as diagnostics show it.</summary>
    public const string ApplicationLoadContext = "Projections application";

    /// <summary>The runtime's own shared framework: the helper's, supplied through the default load context.</summary>
    public const string RuntimeFramework = "Microsoft.NETCore.App";

    /// <summary>The runtime property listing the assemblies of the default load context (its trusted platform assemblies).</summary>
    public const string TrustedPlatformAssemblies = "TRUSTED_PLATFORM_ASSEMBLIES";

    /// <summary>The runtime property naming the `.deps.json` files of the process's dependency context.</summary>
    public const string DependencyContextFiles = "APP_CONTEXT_DEPS_FILES";

    public const string DiagnosticSourceAssembly = "System.Diagnostics.DiagnosticSource";
    public const string DiagnosticListenerType = "System.Diagnostics.DiagnosticListener";

    /// <summary>The diagnostic listener whose HostBuilding and HostBuilt events stop a minimal host.</summary>
    public const string HostingListener = "Microsoft.Extensions.Hosting";

    /// <summary>
    /// The prefixes of the environment variables every .NET host reads as its own configuration, which comes before
    /// appsettings.json and every other source the application adds: a value set this way is its lowest-priority
    /// configuration. `DOTNET_` is the generic and minimal hosts', `ASPNETCORE_` the web hosts'.
    /// </summary>
    public static readonly string[] HostConfigurationPrefixes = ["DOTNET_", "ASPNETCORE_"];

    /// <summary>The separator a configuration key's sections take in an environment variable's name (`Section__Key`).</summary>
    public const string EnvironmentSectionSeparator = "__";

    public const string JsonElementType = "System.Text.Json.JsonElement";
    public const string JsonDocumentType = "System.Text.Json.JsonDocument";
    public const string JsonDocumentOptionsType = "System.Text.Json.JsonDocumentOptions";

    /// <summary>
    /// The stderr line that precedes the stack trace of the helper's failure, which its summary follows. The
    /// extractor (`TRACE_MARKER` in `src/output.rs`) tells the trace from what the application wrote before it.
    /// </summary>
    public const string TraceMarker = "Projections.Dotnet trace:";

    /// <summary>
    /// The stderr line that precedes the helper's failure summary, the last thing it writes. The extractor
    /// (`FAILURE_MARKER` in `src/output.rs`) shows the summary first, however much was written before it.
    /// </summary>
    public const string FailureMarker = "Projections.Dotnet failure:";

    /// <summary>
    /// The most characters of the failure summary written. At up to 3 UTF-8 bytes each, it stays well within the
    /// 64 KiB of stderr the extractor keeps (`MAX_STDERR` in the extractor SDK's `src/process.rs`), so the marker
    /// and summary always survive.
    /// </summary>
    public const int FailureSummaryLength = 8192;

    /// <summary>The most exceptions of a failure's chain the summary names.</summary>
    public const int FailureCauses = 8;
}
