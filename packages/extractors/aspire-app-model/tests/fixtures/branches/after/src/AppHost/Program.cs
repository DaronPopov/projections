var builder = DistributedApplication.CreateBuilder(args);

#if (UseSqlServer)
var dbserver = builder.AddAzureSqlServer("dbserver");
var database = dbserver.AddDatabase("AppDb");
#else
var database = builder.AddSqlite("AppDb");
#endif

builder.AddProject<Projects.Web>("web")
    .WithReference(database)
    .WaitFor(database);

builder.Build().Run();
