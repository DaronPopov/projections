namespace ConfiguredHost;

public sealed record IdentityEndpoint(Uri Address);

public interface IConfiguredMode;

public sealed class ConfiguredMode : IConfiguredMode;

public interface IPlaceholderMode;

public sealed class PlaceholderMode : IPlaceholderMode;
