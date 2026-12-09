---
section: authoring
---

- **`dotnet-di` supplies the configuration an application requires just to build its host** (#PR). An application that throws unless a value is configured (eShop's WebApp reads `IdentityUrl` and `CallBackUrl` with `GetRequiredValue`; its Aspire AppHost supplies them at run time) failed on every revision. A new `appConfiguration` input maps configuration keys to placeholder strings, added as the host's lowest-priority configuration, so the application's own `appsettings.json`, secrets, environment and command line still win. The host is never started, so placeholders only get past its checks. `projections explore` finds required keys statically (`GetRequiredValue("Key")`, and `configuration["Key"]`, `GetValue<T>("Key")` or `GetConnectionString("Name")` followed by `?? throw`) and proposes placeholders (`http://localhost` for addresses), so they are reviewed in the definition and the same on every revision and runner.
