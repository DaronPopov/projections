var builder = DistributedApplication.CreateBuilder(args);

var database = builder.AddSqlServer("sql")
    .AddDatabase("tododb");

var api = builder.AddProject<Projects.Todo_Api>("webapi")
    .WithReference(database)
    .WaitFor(database);

builder.AddNpmApp("webfrontend", "../Todo.Web")
    .WithReference(api)
    .WaitFor(api)
    .WithHttpEndpoint(env: "PORT");

builder.Build().Run();
