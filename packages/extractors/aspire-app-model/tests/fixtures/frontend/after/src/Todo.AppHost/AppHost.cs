var builder = DistributedApplication.CreateBuilder(args);

var useApiOnly = builder.Configuration.GetValue<bool>("UseApiOnly");

var database = builder.AddSqlServer("sql")
    .AddDatabase("tododb");

var api = builder.AddProject<Projects.Todo_Api>("webapi")
    .WithReference(database)
    .WaitFor(database);

if (!useApiOnly)
{
    builder.AddNpmApp("webfrontend", "../Todo.Web")
        .WithReference(api)
        .WaitFor(api)
        .WithHttpEndpoint(env: "PORT");
}

builder.Build().Run();
