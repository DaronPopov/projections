var builder = DistributedApplication.CreateBuilder(args);

#if (UsePostgreSQL)
var dbserver = builder.AddAzurePostgresFlexibleServer("dbserver");
var database = dbserver.AddDatabase("AppDb");
#elif (UseSqlServer)
var dbserver = builder.AddAzureSqlServer("dbserver");
var database = dbserver.AddDatabase("AppDb");
#else
var database = builder.AddSqlite("AppDb");
#endif

builder.AddProject<Projects.Web>("web")
    .WithReference(database)
    .WaitFor(database);

builder.Build().Run();
