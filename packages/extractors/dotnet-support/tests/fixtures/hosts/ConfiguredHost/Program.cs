using ConfiguredHost;

var builder = WebApplication.CreateBuilder(args);
// Required just to build the host, as eShop's WebApp requires IdentityUrl: its Aspire AppHost supplies it at run time.
var identity = builder.Configuration["IdentityUrl"] ?? throw new InvalidOperationException("IdentityUrl is required");
builder.Services.AddSingleton(new IdentityEndpoint(new Uri(identity)));
// appsettings.json sets Mode, so a placeholder for it never wins over the application's own configuration.
if (builder.Configuration["Mode"] == "configured") builder.Services.AddSingleton<IConfiguredMode, ConfiguredMode>();
else builder.Services.AddSingleton<IPlaceholderMode, PlaceholderMode>();
var app = builder.Build();
File.WriteAllText("started.txt", "The host must never start.");
app.Run();
