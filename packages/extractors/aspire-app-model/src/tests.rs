use crate::constants::Constants;
use crate::model::{AppHost, evaluate, evaluate_with, join};
use crate::{declares_app_host, msbuild, project_references};
use serde_json::json;

fn app(source: &str) -> AppHost {
    let mut app = AppHost {
        directory: "src/Shop.AppHost".into(),
        label: "Shop.AppHost".into(),
        ..AppHost::default()
    };
    app.projects.insert("Shop_Api".into(), "src/Shop.Api/Shop.Api.csproj".into());
    evaluate(&mut app, "src/Shop.AppHost/AppHost.cs", source);
    app
}

fn edges(app: &AppHost, kind: &str) -> Vec<(String, String)> {
    app.edges
        .keys()
        .filter(|(k, _, _)| k == kind)
        .map(|(_, from, to)| (from.clone(), to.clone()))
        .collect()
}

fn pair(from: &str, to: &str) -> (String, String) {
    (from.to_owned(), to.to_owned())
}

#[test]
fn resources_variables_and_chained_relationships() {
    let app = app(r#"
        // A comment: builder.AddRedis("not-a-resource");
        var builder = DistributedApplication.CreateBuilder(args);
        var password = builder.AddParameter("pg-password", secret: true);
        var postgres = builder.AddPostgres("postgres", password: password)
            .WithDataVolume()
            .WithPgAdmin();
        var catalog = postgres.AddDatabase("catalogdb");
        IResourceBuilder<RedisResource> cache = builder.AddRedis("cache");
        var api = builder.AddProject<Projects.Shop_Api>("api")
            .WithReference(catalog).WaitFor(catalog)
            .WithReference(cache, connectionName: "redis")
            .WithHttpsEndpoint(port: 7443, name: "public")
            .WithReplicas(2);
        builder.AddNpmApp("web", "../web", "dev")
            .WithReference(api.GetEndpoint("https"))
            .WithEnvironment("API_KEY", password)
            .WithExternalHttpEndpoints()
            .WaitForCompletion(builder.AddContainer("migrate", "shop/migrate", "1.2"));
        builder.Build().Run();
    "#);
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["api", "cache", "catalogdb", "migrate", "pg-password", "postgres", "web"]);
    let kind = |name: &str| app.resources[name].kind;
    assert_eq!(
        ["api", "cache", "catalogdb", "migrate", "pg-password", "postgres", "web"].map(kind),
        [
            "project",
            "cache",
            "database",
            "container",
            "parameter",
            "database-server",
            "executable"
        ]
    );
    assert_eq!(app.resources["api"].data["project"], "src/Shop.Api/Shop.Api.csproj");
    assert_eq!(app.resources["migrate"].data["image"], "shop/migrate:1.2");
    assert_eq!(app.resources["pg-password"].data["secret"], true);
    assert_eq!(app.resources["web"].data["arguments"], json!(["../web", "dev"]));
    assert_eq!(app.resources["web"].data["external"], true);
    assert_eq!(app.resources["api"].data["replicas"], 2);
    assert_eq!(
        json!(app.resources["api"].endpoints),
        json!({"public": {"scheme": "https", "port": 7443}})
    );
    assert_eq!(app.resources["postgres"].calls, ["WithDataVolume", "WithPgAdmin"]);
    assert_eq!(edges(&app, "parent"), [pair("catalogdb", "postgres")]);
    assert_eq!(
        edges(&app, "references"),
        [
            pair("api", "cache"),
            pair("api", "catalogdb"),
            pair("postgres", "pg-password"),
            pair("web", "api"),
            pair("web", "pg-password")
        ]
    );
    assert_eq!(edges(&app, "waits-for"), [pair("api", "catalogdb"), pair("web", "migrate")]);
    let via = |kind: &str, from: &str, to: &str| -> Vec<String> {
        app.edges[&(kind.to_owned(), from.to_owned(), to.to_owned())]
            .via
            .iter()
            .cloned()
            .collect()
    };
    assert_eq!(via("references", "api", "cache"), ["WithReference(connectionName redis)"]);
    assert_eq!(via("references", "web", "api"), ["WithReference(endpoint https)"]);
    assert_eq!(via("references", "web", "pg-password"), ["WithEnvironment(API_KEY)"]);
    assert_eq!(via("references", "postgres", "pg-password"), ["AddPostgres(password)"]);
    assert_eq!(via("waits-for", "web", "migrate"), ["WaitForCompletion"]);
    assert!(app.unresolved.is_empty(), "{:?}", app.unresolved);
}

#[test]
fn helpers_in_the_same_file_are_followed() {
    let app = app(r#"
        var builder = DistributedApplication.CreateBuilder(args);
        var messaging = builder.AddMessaging("bus");
        AddWorker(builder, "orders-worker").WithReference(messaging);
        builder.AddProject<Projects.Shop_Api>("api").WithBus(messaging);
        builder.Build().Run();

        static IResourceBuilder<ContainerResource> AddWorker(IDistributedApplicationBuilder builder, string name)
            => builder.AddContainer(name, "shop/worker");

        public static class Extensions
        {
            public static IResourceBuilder<RabbitMQServerResource> AddMessaging(this IDistributedApplicationBuilder builder, string name)
            {
                var user = builder.AddParameter($"{name}-user");
                return builder.AddRabbitMQ(name).WithManagementPlugin();
            }

            public static IResourceBuilder<T> WithBus<T>(this IResourceBuilder<T> resource, IResourceBuilder<RabbitMQServerResource> bus, bool wait = true)
                where T : IResourceWithEnvironment, IResourceWithWaitSupport
            {
                if (wait)
                {
                    resource.WaitFor(bus);
                }
                return resource.WithReference(bus);
            }
        }
    "#);
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["api", "bus", "orders-worker"]);
    assert_eq!(app.resources["bus"].kind, "broker");
    assert_eq!(app.resources["orders-worker"].data["image"], "shop/worker");
    assert_eq!(edges(&app, "references"), [pair("api", "bus"), pair("orders-worker", "bus")]);
    assert_eq!(edges(&app, "waits-for"), [pair("api", "bus")]);
    assert!(app.edges[&("waits-for".to_owned(), "api".to_owned(), "bus".to_owned())].conditional);
    // The interpolated name is computed: listed, not guessed.
    assert_eq!(app.unresolved.len(), 1, "{:?}", app.unresolved);
    assert!(
        app.unresolved[0].message.contains("isn't a constant string"),
        "{:?}",
        app.unresolved
    );
}

#[test]
fn what_needs_the_program_to_run_is_unresolved() {
    let app = app(r#"
        var builder = DistributedApplication.CreateBuilder(args);
        var api = builder.AddProject<Projects.Shop_Api>("api").WithReference(Shared.Cache(builder));
        foreach (var name in new[] { "a", "b" })
        {
            builder.AddContainer(name, "image");
        }
        if (builder.ExecutionContext.IsPublishMode)
        {
            builder.AddAzureKeyVault("secrets");
        }
        unknown.WaitFor(api);
    "#);
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["api", "secrets"]);
    assert!(app.resources["secrets"].conditional);
    assert_eq!(app.resources["secrets"].kind, "resource");
    assert_eq!(app.resources["secrets"].data["method"], "AddAzureKeyVault");
    let messages: Vec<&str> = app.unresolved.iter().map(|u| u.message.as_str()).collect();
    assert_eq!(
        messages,
        [
            "WithReference(Shared.Cache(builder)): the argument isn't a resource this file declares",
            "AddContainer: the resource's name `name` isn't a constant string",
            "WaitFor: `unknown` isn't a resource this file declares",
        ]
    );
    assert_eq!(app.unresolved[0].line, 3);
}

#[test]
fn constant_names_strings_and_comments() {
    let app = app(r##"
        const string Prefix = "shop";
        /* builder.AddRedis("commented"); */
        #if DEBUG
        var builder = DistributedApplication.CreateBuilder(args);
        #endif
        builder.AddRedis(Prefix + "-cache");
        builder.AddContainer(name: nameof(Seq), image: @"datalust\seq");
        builder.AddContainer("raw", """
            image/with "quotes"
            """);
        builder.AddContainer("escaped", "a\"b").WithEnvironment("URL", $"http://{{literal}}");
    "##);
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["Seq", "escaped", "raw", "shop-cache"]);
    assert_eq!(app.resources["Seq"].data["image"], "datalust\\seq");
    assert_eq!(app.resources["raw"].data["image"], "image/with \"quotes\"");
    assert_eq!(app.resources["escaped"].data["image"], "a\"b");
}

#[test]
fn an_app_host_calls_create_builder() {
    assert!(declares_app_host("var builder = DistributedApplication.CreateBuilder(args);"));
    assert!(declares_app_host(
        "#:sdk Aspire.AppHost.Sdk@13.0.0\nvar b = DistributedApplication\n    .CreateBuilder(args);"
    ));
    assert!(!declares_app_host("var builder = WebApplication.CreateBuilder(args);"));
    assert!(!declares_app_host("// DistributedApplication.CreateBuilder(args)\nvar x = 1;"));
}

#[test]
fn project_references_name_project_resources() {
    let project = r#"<Project Sdk="Aspire.AppHost.Sdk/13.0.0">
  <ItemGroup>
    <ProjectReference Include="..\Shop.Api\Shop.Api.csproj" />
    <ProjectReference Include="..\Shop.Shared\Shop.Shared.csproj" IsAspireProjectResource="false" />
  </ItemGroup>
</Project>"#;
    assert_eq!(project_references(project), ["..\\Shop.Api\\Shop.Api.csproj"]);
    assert_eq!(
        join("src/Shop.AppHost", "..\\Shop.Api\\Shop.Api.csproj"),
        "src/Shop.Api/Shop.Api.csproj"
    );
    assert_eq!(join(".", "../outside"), "../outside");
}

#[test]
fn arguments_bind_as_csharp_binds_them() {
    let app = app(r#"
        var builder = global::Aspire.Hosting.DistributedApplication.CreateBuilder(args);
        var password = builder.AddParameter("password", secret: true);
        builder.AddContainer(name: "web", "shop/web", "1.0")
            .WithEnvironment(parameter: password, name: "PASSWORD");
        builder.AddContainer("api", "localhost:5000/shop/api", "v1").WithImageTag("v2");
        AddCache(builder: builder, "cache");
        builder.AddRedis("\u0063ache-\x0032");
        builder.AddAzureSqlServer("sql").ConfigureInfrastructure(infra => { }).AddDatabase("db");

        static IResourceBuilder<RedisResource> AddCache(IDistributedApplicationBuilder builder, string name)
            => builder.AddRedis(name);
    "#);
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["api", "cache", "cache-2", "db", "password", "sql", "web"]);
    assert_eq!(app.resources["web"].data["image"], "shop/web:1.0");
    assert_eq!(app.resources["api"].data["image"], "localhost:5000/shop/api:v2");
    assert_eq!(edges(&app, "references"), [pair("web", "password")]);
    assert_eq!(
        app.edges[&("references".to_owned(), "web".to_owned(), "password".to_owned())]
            .via
            .iter()
            .collect::<Vec<_>>(),
        ["WithEnvironment(PASSWORD)"]
    );
    assert_eq!(edges(&app, "parent"), [pair("db", "sql")]);
    assert_eq!(app.resources["sql"].calls, ["ConfigureInfrastructure"]);
}

#[test]
fn what_a_condition_chooses_between_is_every_alternative() {
    let app = app(r#"
        var builder = DistributedApplication.CreateBuilder(args);
        var cache = builder.AddRedis("local");
        if (builder.ExecutionContext.IsPublishMode)
        {
            cache = builder.AddRedis("published");
        }
        var api = builder.AddProject<Projects.Shop_Api>("api").WithReference(cache);
        api.WithReference(Store(builder, true));
        switch (mode)
        {
            case "publish":
                builder.AddRabbitMQ("published-bus");
                break;
            default:
                builder.AddRabbitMQ("local-bus");
                break;
        }
        AddServices(builder);

        static IResourceBuilder<IResourceWithConnectionString> Store(IDistributedApplicationBuilder builder, bool publish)
        {
            if (publish)
            {
                return builder.AddAzureStorage("cloud");
            }
            return builder.AddContainer("disk", "shop/disk");
        }

        static void AddServices(IDistributedApplicationBuilder b)
        {
            var db = b.AddPostgres("pg").AddDatabase("db");
            AddWorker();

            void AddWorker() => b.AddProject<Projects.Shop_Api>("worker").WithReference(db);
        }
    "#);
    assert!(!app.resources["local"].conditional);
    for name in ["published", "published-bus", "local-bus", "cloud", "disk"] {
        assert!(app.resources[name].conditional, "{name}");
    }
    assert_eq!(
        edges(&app, "references"),
        [
            pair("api", "cloud"),
            pair("api", "disk"),
            pair("api", "local"),
            pair("api", "published"),
            pair("worker", "db")
        ]
    );
    for to in ["cloud", "disk", "local", "published"] {
        assert!(
            app.edges[&("references".to_owned(), "api".to_owned(), to.to_owned())].conditional,
            "{to}"
        );
    }
    assert!(!app.edges[&("references".to_owned(), "worker".to_owned(), "db".to_owned())].conditional);
    assert!(app.unresolved.is_empty(), "{:?}", app.unresolved);
}

#[test]
fn conditional_compilation_reads_the_branches_symbols_decide() {
    let source = r#"
        #define Local
        #undef Cloud
        var builder = DistributedApplication.CreateBuilder(args);
        #if (UseRedis || UseValkey) && !Cloud
        var cache = builder.AddRedis("cache");
            #if Local
        builder.AddContainer("local-only", "busybox");
            #elif Mirror
        builder.AddContainer("mirror", "busybox");
            #endif
        #elif Defined
        builder.AddContainer("defined", "busybox");
        #else
        builder.AddContainer("fallback", "busybox");
        #endif
        #if Defined && Other
        builder.AddContainer("other", "busybox");
        #elif Cloud
        builder.AddContainer("cloud", "busy"box);
        #endif
        #if !Defined
        builder.AddContainer("never", "busybox");
        #endif
        #if Defined == Local
        builder.AddContainer("both", "busybox");
        #endif
    "#;
    let mut app = AppHost {
        directory: "AppHost".into(),
        symbols: crate::lexer::Symbols::new(["Defined".to_owned()]),
        ..AppHost::default()
    };
    evaluate(&mut app, "AppHost/AppHost.cs", source);
    let conditions: Vec<(&str, Option<&str>)> = app
        .resources
        .iter()
        .map(|(key, resource)| (key.as_str(), resource.condition.as_deref()))
        .collect();
    assert_eq!(
        conditions,
        [
            ("both", None),
            ("cache [UseRedis || UseValkey]", Some("(UseRedis || UseValkey)")),
            ("defined [else]", Some("!(UseRedis || UseValkey)")),
            ("local-only [UseRedis || UseValkey]", Some("(UseRedis || UseValkey)")),
            ("other [Other]", Some("Other")),
        ]
    );
    for (key, resource) in &app.resources {
        assert_eq!(resource.conditional, resource.condition.is_some(), "{key}");
    }
    // A symbol a branch that may not be read defines or undefines is unknown after it.
    let mut set = AppHost::default();
    evaluate(
        &mut set,
        "AppHost.cs",
        "#if DEBUG\n#define USE_REDIS\n#else\n#undef USE_REDIS\n#endif\nvar builder = DistributedApplication.CreateBuilder(args);\n#if USE_REDIS\nbuilder.AddRedis(\"cache\");\n#endif\n",
    );
    assert_eq!(set.resources["cache [USE_REDIS]"].condition.as_deref(), Some("USE_REDIS"));
    // Each branch starts from the variables before the group: one doesn't see another's.
    let mut branches = AppHost::default();
    evaluate(
        &mut branches,
        "AppHost.cs",
        "var builder = DistributedApplication.CreateBuilder(args);\n#if A\nvar server = builder.AddPostgres(\"server\");\nvar db = server.AddDatabase(\"db\");\n#else\nvar server = builder.AddSqlServer(\"server\");\nvar db = server.AddDatabase(\"db\");\n#endif\nbuilder.AddProject<Projects.Api>(\"api\").WithReference(db);\n",
    );
    // An assignment in a branch replaces what the variable held before the group, there.
    let mut assigned = AppHost::default();
    evaluate(
        &mut assigned,
        "AppHost.cs",
        "var builder = DistributedApplication.CreateBuilder(args);\nvar server = builder.AddPostgres(\"pg\");\n#if A\nserver = builder.AddSqlServer(\"sql\");\nserver.AddDatabase(\"db\");\n#endif\n",
    );
    assert_eq!(edges(&assigned, "parent"), [pair("db [A]", "sql [A]")]);
    // An `#else` with no statements keeps what the variable held before the group.
    let mut empty = AppHost::default();
    evaluate(
        &mut empty,
        "AppHost.cs",
        "var builder = DistributedApplication.CreateBuilder(args);\nvar cache = builder.AddRedis(\"local\");\n#if A\ncache = builder.AddRedis(\"cloud\");\n#else\n// nothing\n#endif\nbuilder.AddProject<Projects.Api>(\"api\").WithReference(cache);\n",
    );
    assert_eq!(edges(&empty, "references"), [pair("api", "cloud [A]"), pair("api", "local")]);
    let parents = edges(&branches, "parent");
    assert_eq!(parents, [pair("db [A]", "server [A]"), pair("db [else]", "server [else]")]);
    assert_eq!(edges(&branches, "references"), [pair("api", "db [A]"), pair("api", "db [else]")]);
    // Nothing reads the branches the symbols rule out, nor every branch of an undecided group.
    let mut every = AppHost::default();
    evaluate(
        &mut every,
        "AppHost.cs",
        "var builder = DistributedApplication.CreateBuilder(args);\n#if A\nbuilder.AddRedis(\"a\");\n#elif B\nbuilder.AddRedis(\"a\");\n#else\nbuilder.AddRedis(\"a\");\n#endif\n",
    );
    let keys: Vec<&str> = every.resources.keys().map(String::as_str).collect();
    assert_eq!(keys, ["a [A]", "a [B]", "a [else]"]);
}

#[test]
fn a_branch_resource_is_keyed_by_its_own_test_whatever_its_siblings() {
    let keys = |source: &str| {
        let mut app = AppHost::default();
        evaluate(
            &mut app,
            "AppHost.cs",
            &format!("var builder = DistributedApplication.CreateBuilder(args);\n{source}"),
        );
        app.resources
            .iter()
            .map(|(key, resource)| (key.clone(), resource.condition.clone()))
            .collect::<Vec<_>>()
    };
    let owned = |pairs: &[(&str, Option<&str>)]| -> Vec<(String, Option<String>)> {
        pairs
            .iter()
            .map(|(key, condition)| ((*key).to_owned(), condition.map(str::to_owned)))
            .collect()
    };
    let before = keys(
        "#if UsePostgreSQL\nvar dbserver = builder.AddAzurePostgresFlexibleServer(\"dbserver\");\nvar db = dbserver.AddDatabase(\"Db\");\n#elif UseSqlServer\nvar dbserver = builder.AddAzureSqlServer(\"dbserver\");\nvar db = dbserver.AddDatabase(\"Db\");\n#else\nvar db = builder.AddSqlite(\"Db\");\n#endif\n",
    );
    assert_eq!(
        before,
        owned(&[
            ("Db [UsePostgreSQL]", Some("UsePostgreSQL")),
            ("Db [UseSqlServer]", Some("!UsePostgreSQL && UseSqlServer")),
            ("Db [else]", Some("!UsePostgreSQL && !UseSqlServer")),
            ("dbserver [UsePostgreSQL]", Some("UsePostgreSQL")),
            ("dbserver [UseSqlServer]", Some("!UsePostgreSQL && UseSqlServer")),
        ])
    );
    // Deleting the first branch leaves the survivors' keys alone, dbserver's included though no branch shares its
    // name now; only their full conditions change.
    let after = keys(
        "#if UseSqlServer\nvar dbserver = builder.AddAzureSqlServer(\"dbserver\");\nvar db = dbserver.AddDatabase(\"Db\");\n#else\nvar db = builder.AddSqlite(\"Db\");\n#endif\n",
    );
    assert_eq!(
        after,
        owned(&[
            ("Db [UseSqlServer]", Some("UseSqlServer")),
            ("Db [else]", Some("!UseSqlServer")),
            ("dbserver [UseSqlServer]", Some("UseSqlServer")),
        ])
    );
    // A nested branch's key leads with its enclosing branches' tests.
    let nested = keys(
        "#if Cloud\n#if UseRedis\nbuilder.AddRedis(\"cache\");\n#else\nbuilder.AddGarnet(\"cache\");\n#endif\n#endif\n#if Fast\n#else\nbuilder.AddGarnet(\"cache\");\n#endif\n",
    );
    assert_eq!(
        nested,
        owned(&[
            ("cache [Cloud / UseRedis]", Some("Cloud && UseRedis")),
            ("cache [Cloud / else]", Some("Cloud && !UseRedis")),
            ("cache [else]", Some("!Fast")),
        ])
    );
    // Two `#else`s of different groups that add the same name are told apart by the later one's full condition.
    let colliding = keys("#if A\n#else\nbuilder.AddRedis(\"cache\");\n#endif\n#if B\n#else\nbuilder.AddGarnet(\"cache\");\n#endif\n");
    assert_eq!(colliding, owned(&[("cache [else: !B]", Some("!B")), ("cache [else]", Some("!A"))]));
}

#[test]
fn constants_are_read_with_their_projects_symbols() {
    let names = "static class Names {\n#if !Cloud\n    public const string Cache = \"local\";\n#else\n    public const string Cache = \"cloud\";\n#endif\n}\n";
    let cloud = crate::lexer::Symbols::new(["Cloud".to_owned()]);
    let constants = Constants::read_with([("AppHost/Names.cs", names)], |_| Some(&cloud));
    assert_eq!(constants.qualified("Names.Cache").as_deref(), Some("cloud"));
}

#[test]
fn define_constants_are_read_from_unconditioned_property_groups() {
    let props = r#"<Project>
      <PropertyGroup><DefineConstants>Replacing</DefineConstants></PropertyGroup>
      <PropertyGroup Label="Build">
        <DefineConstants>$(DefineConstants);First;Second</DefineConstants>
        <DefineConstants Condition="'$(X)' == 'y'">$(DefineConstants);Conditioned</DefineConstants>
      </PropertyGroup>
      <PropertyGroup Condition="'$(Configuration)' == 'Release'"><DefineConstants>Release</DefineConstants></PropertyGroup>
      <!-- <PropertyGroup><DefineConstants>Commented</DefineConstants></PropertyGroup> -->
    </Project>"#;
    let project = "<Project><PropertyGroup><DefineConstants>$(DefineConstants),Third</DefineConstants></PropertyGroup>\
        <Choose><When Condition=\"'$(X)' == 'y'\"><PropertyGroup><DefineConstants>$(DefineConstants);Chosen</DefineConstants></PropertyGroup></When></Choose>\
        <Target Name=\"T\"><PropertyGroup><DefineConstants>$(DefineConstants);Targeted</DefineConstants></PropertyGroup></Target>\
        <Target Name=\"BeforeBuild\" /><PropertyGroup><DefineConstants>$(DefineConstants);Fourth</DefineConstants></PropertyGroup></Project>";
    assert_eq!(
        msbuild::defined_symbols([
            "<Project><PropertyGroup><DefineConstants>Gone</DefineConstants></PropertyGroup></Project>",
            props,
            project
        ]),
        ["Replacing", "First", "Second", "Third", "Fourth"]
    );
    let files: Vec<String> = ["Directory.Build.props", "src/Directory.Build.props", "src/AppHost/AppHost.csproj"]
        .map(str::to_owned)
        .to_vec();
    let read = |nested: &'static str| {
        move |file: &str| {
            Some(match file {
                "src/Directory.Build.props" => nested.to_owned(),
                _ => "<Project><PropertyGroup><DefineConstants>Outer</DefineConstants></PropertyGroup></Project>".to_owned(),
            })
        }
    };
    // An empty `<DefineConstants />` clears them.
    assert!(msbuild::defined_symbols([props, "<Project><PropertyGroup><DefineConstants /></PropertyGroup></Project>"]).is_empty());
    // MSBuild imports the nearest one, and the one above it only when that imports it, unconditionally.
    assert_eq!(
        msbuild::imported(&files, "src/AppHost", "Directory.Build.props", read("<Project />")).len(),
        1
    );
    let chained = msbuild::imported(
        &files,
        "src/AppHost",
        "Directory.Build.props",
        read(
            "<Project><Import Project=\"$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))\" /></Project>",
        ),
    );
    assert_eq!(chained.len(), 2);
    assert!(chained[0].contains("Outer"));
    let conditioned = msbuild::imported(
        &files,
        "src/AppHost",
        "Directory.Build.props",
        read("<Project><Import Project=\"../Directory.Build.props\" Condition=\"false\" /></Project>"),
    );
    assert_eq!(conditioned.len(), 1);
}

#[test]
fn builder_calls_in_lambdas_are_read_or_reported() {
    let app = app(r#"
        var builder = DistributedApplication.CreateBuilder(args);
        var names = new[] { "orders", "billing" };
        var queues = names.Select(name => builder.AddRabbitMQ(name)).ToList();
        builder.AddProject<Projects.Shop_Api>("api")
            .RunAsContainer(container => container.WithLifetime(ContainerLifetime.Persistent))
            .WithReference(queues[0]);
        builder.Eventing.Subscribe<BeforeStartEvent>((e, token) =>
        {
            builder.AddRedis("late-cache");
            builder.AddContainer(e.Name, "busybox");
            return Task.CompletedTask;
        });
        var mode = Environment.GetEnvironmentVariable("MODE");
        var store = mode switch
        {
            "cloud" => builder.AddAzureStorage("cloud-store"),
            _ => builder.AddContainer("disk-store", "busybox"),
        };
        var picked = Pick("cloud") switch { "cloud" => builder.AddRedis("picked"), _ => builder.AddRedis("not-picked") };
        if (builder.AddRedis("tested") is var tested && tested is not null) { }
        if (settings.AddResourceName == ".AddRedis(") { }
        var keyed = names.ToDictionary(elementSelector: (string name) => builder.AddKafka(name + "-topic"), keySelector: name => name);
        builder.AddProject<Projects.Shop_Api>("reader").WithReference(keyed["orders"]);
        var guarded = mode switch
        {
            "a" when builder.AddRedis("guard") is not null => builder.AddRedis("guarded"),
            "b" => builder.AddService<Projects.Shop_Api, Settings>("generic"),
            _ => builder.AddRedis("fallback"),
        };
        var settled = "c" switch { "a" => builder.AddRedis("not-settled"), _ => builder.AddRedis("settled") };
        builder.AddResource(new CustomResource(name: GetName(), connectionString: "Host=localhost"));

        static string Pick(string name) => name;
    "#);
    // A lambda `Select` runs for each element is read for each, unconditionally; a callback, once and conditionally.
    assert!(!app.resources["orders"].conditional);
    assert!(!app.resources["billing"].conditional);
    assert!(app.resources["late-cache"].conditional);
    // A switch on what isn't known is each arm, conditionally; on a constant, the arm it matches.
    assert!(app.resources["cloud-store"].conditional && app.resources["disk-store"].conditional);
    assert!(!app.resources["picked"].conditional);
    assert!(!app.resources.contains_key("not-picked"));
    assert!(edges(&app, "references").contains(&pair("api", "orders")));
    assert!(!edges(&app, "references").contains(&pair("api", "billing")));
    // Named selectors are assigned by name; a discard arm on a known value is that arm only; a generic call's type
    // arguments don't split an arm.
    assert_eq!(
        edges(&app, "references")
            .iter()
            .filter(|(from, _)| from == "reader")
            .collect::<Vec<_>>(),
        [&pair("reader", "orders-topic")]
    );
    assert!(!app.resources["settled"].conditional && !app.resources.contains_key("not-settled"));
    assert!(
        ["guarded", "generic", "fallback"]
            .iter()
            .all(|name| app.resources.contains_key(*name))
    );
    assert!(!app.resources.contains_key("Host=localhost"));
    // Nothing is skipped silently: a name a lambda's parameter gives, and a call in an expression the reader doesn't
    // follow, are unresolved.
    let messages: Vec<&str> = app.unresolved.iter().map(|item| item.message.as_str()).collect();
    assert!(
        messages
            .iter()
            .any(|message| message.starts_with("AddContainer: the resource's name `e.Name`")),
        "{messages:?}"
    );
    let unread = |name: &str| format!("{name}: called in an expression that isn't read statically, so what it adds isn't drawn");
    // The pattern match, and the guard; not a property or a string that looks like one.
    assert_eq!(
        messages.iter().filter(|message| **message == unread("AddRedis")).count(),
        2,
        "{messages:?}"
    );
    assert!(
        !messages.iter().any(|message| message.starts_with("AddResourceName")),
        "{messages:?}"
    );
    assert!(
        messages
            .iter()
            .any(|message| message.starts_with("AddResource: the resource's name")),
        "{messages:?}"
    );
}

#[test]
fn catalogs_collections_and_captured_variables() {
    let app = app(r#"
        var builder = DistributedApplication.CreateBuilder(args);
        var names = new[] { "orders", "billing" };
        var reversed = names.Reverse().Select(name => builder.AddRabbitMQ(name)).ToArray();
        builder.AddProject<Projects.Shop_Api>("consumer").WithReference(reversed[0]);
        var ordered = Enum.GetValues<Valued>().Select(v => builder.AddRedis("valued")).ToArray();
        var services = Enum.GetValues<Service>().ToDictionary(s => s, s => builder.AddProject<Projects.Shop_Api>(s.Name));
        var fronts = services.Select(entry => builder.AddNpmApp(entry.Key.Name + "-web", "../web").WithReference(entry.Value)).ToList();
        var cache = builder.AddRedis("old");
        new[] { "new" }.ToList().ForEach(name => { cache = builder.AddRedis(name); });
        builder.AddProject<Projects.Shop_Api>("cached").WithReference(cache);
        var picked = builder.AddRedis("tested-ternary") is not null ? 1 : 2;
        var generic = names.ToDictionary(n => n, n => builder.AddService<Projects.Shop_Api, Settings>(n + "-svc"));
        var Service = GetRuntimeServices();
        builder.AddRedis(Service.Api.Name);

        enum Service { Api, Worker }
        enum Valued { Worker = 10, Api = 0 }
        static class Catalog
        {
            extension(Service service)
            {
                internal System.String Name => service.Entry.Name;
                private (Dictionary<string, bool> Flags, string Name) Entry => service switch
                {
                    Service.Api => (new(), "api"),
                    _ => (new(), "worker"),
                };
            }
        }
    "#);
    let references = edges(&app, "references");
    // A reordered collection's positions aren't known: each element may be the first.
    assert!(references.contains(&pair("consumer", "orders")) && references.contains(&pair("consumer", "billing")));
    assert!(app.resources["orders"].kind == "broker");
    // A dictionary's entries have its keys and values; a qualified return type and a generic tuple element are read.
    for (front, service) in [("api-web", "api"), ("worker-web", "worker")] {
        assert!(references.contains(&pair(front, service)), "{front} {references:?}");
    }
    // A lambda assigns a captured variable; a ternary's test and a generic call's arguments are read.
    assert!(references.contains(&pair("cached", "new")) && !references.contains(&pair("cached", "old")));
    assert!(app.resources.contains_key("orders-svc") && app.resources.contains_key("billing-svc"));
    let messages: Vec<&str> = app.unresolved.iter().map(|item| item.message.as_str()).collect();
    assert!(
        messages
            .iter()
            .any(|message| message.starts_with("AddRedis: called in an expression")),
        "{messages:?}"
    );
    // An enum with explicit values isn't enumerated (its lambda is read once, conditionally), and a variable hides an
    // enum of its name.
    assert!(app.resources["valued"].conditional);
    assert!(
        messages.iter().any(|message| message.contains("`Service.Api.Name`")),
        "{messages:?}"
    );
    // What follows a block-bodied lambda in its statement is reported on the statement's line.
    let mut lines = AppHost::default();
    evaluate(
        &mut lines,
        "AppHost.cs",
        "var builder = DistributedApplication.CreateBuilder(args);\nbuilder.Configure(c =>\n{\n    c.Run();\n}, builder.AddRedis(\"x\") is null);\n",
    );
    assert_eq!(lines.unresolved.iter().map(|item| item.line).collect::<Vec<_>>(), [2, 2]);
}

#[test]
fn a_method_that_creates_a_builder_runs_unless_another_calls_it() {
    let initialize = r#"
            public async Task InitializeAsync()
            {
                var builder = DistributedApplication.CreateBuilder(new DistributedApplicationOptions());
                _cache = builder.AddRedis("cache");
                builder.AddProject<Projects.Shop_Api>("api").WithReference(_cache);
                if (Publish())
                {
                    Optional();
                }
            }
    "#;
    let optional = r#"
            private void Optional()
            {
                var builder = global::Aspire.Hosting.DistributedApplication.CreateBuilder();
                builder.AddContainer("optional", "shop/optional");
            }
    "#;
    // Whichever is declared first, the one called under a condition runs only there, so what it adds stays conditional.
    for (first, second) in [(initialize, optional), (optional, initialize)] {
        let app = app(&format!(
            "public class Fixture\n{{\n    private IResourceBuilder<RedisResource> _cache;\n{first}\n{second}\n}}\n"
        ));
        let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
        assert_eq!(names, ["api", "cache", "optional"]);
        assert_eq!(edges(&app, "references"), [pair("api", "cache")]);
        assert!(app.resources["optional"].conditional);
        assert!(!app.resources["cache"].conditional);
    }
}

#[test]
fn const_fields_name_resources() {
    let shared = r#"
        namespace Shop.Shared
        {
            public static class Services
            {
                private const string Prefix = "shop";
                public const string Api = Prefix + "-api", Database = Prefix + "db";
                public const string Cache = Names.Cache;
                public static class Queues { public const string Orders = "orders"; }
            }
            internal static class Names { internal const string Cache = "cache"; }
            internal static class Other { internal const string Api = "other-api"; }
            public static class Outer
            {
                public const string Prefix = "outer";
                // Declared before the `Prefix` it names, which isn't `Outer.Prefix`.
                public static class Nested { public const string Api = Prefix + "-api"; public const string Prefix = "inner"; }
            }
        }
        namespace Other.Shop.Shared
        {
            public static class Services { public const string Cache = "elsewhere"; }
        }
    "#;
    let mut app = AppHost {
        directory: "src/Shop.AppHost".into(),
        constants: Constants::read([("src/Shop.Shared/Services.cs", shared)]),
        ..AppHost::default()
    };
    assert_eq!(app.constants.qualified("Outer.Nested.Api").as_deref(), Some("inner-api"));
    // `Shop.Shared.Services.Cache` is two fields with different values; `global::` names one.
    assert_eq!(app.constants.qualified("Shop.Shared.Services.Cache"), None);
    evaluate(
        &mut app,
        "src/Shop.AppHost/AppHost.cs",
        r#"
        using static Shop.Shared.Services;
        var builder = DistributedApplication.CreateBuilder(args);
        var db = builder.AddPostgres("pg").AddDatabase(Database);
        builder.AddRedis(global::Shop.Shared.Services.Cache);
        builder.AddRabbitMQ(Services.Queues.Orders);
        builder.AddProject<Projects.Shop_Api>(Services.Api).WithReference(db);
        // `using static` imports the class's own constants, not a nested class's.
        builder.AddContainer(Orders, "image");
        "#,
    );
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["cache", "orders", "pg", "shop-api", "shopdb"]);
    assert_eq!(edges(&app, "references"), [pair("shop-api", "shopdb")]);
    assert_eq!(app.unresolved.len(), 1, "{:?}", app.unresolved);
    assert!(app.unresolved[0].message.contains("`Orders`"), "{:?}", app.unresolved);
}

#[test]
fn a_programs_own_const_fields_name_resources() {
    let source = r#"
        namespace Shop.AppHost;

        public static class Program
        {
            private const string Api = "api", Cache = Api + "-cache";

            public static void Main(string[] args)
            {
                var builder = DistributedApplication.CreateBuilder(args);
                builder.AddRedis(Cache);
                builder.AddProject<Projects.Shop_Api>(Api);
            }
        }
    "#;
    let mut app = AppHost {
        directory: "src/Shop.AppHost".into(),
        constants: Constants::read([("src/Shop.AppHost/AppHost.cs", source)]),
        ..AppHost::default()
    };
    evaluate(&mut app, "src/Shop.AppHost/AppHost.cs", source);
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["api", "api-cache"]);
    assert!(app.unresolved.is_empty(), "{:?}", app.unresolved);
}

#[test]
fn test_projects_are_recognized_by_their_project_files_and_directories() {
    for project in [
        "<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><IsTestProject> true </IsTestProject></PropertyGroup></Project>",
        "<Project Sdk=\"MSTest.Sdk/3.6.0\"></Project>",
        "<Project><Sdk Name=\"MSTest.Sdk\" Version=\"3.6.0\" /></Project>",
        "<Project><ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" Version=\"17.0.0\" /></ItemGroup></Project>",
        "<Project><ItemGroup><PackageReference Version=\"2.9.0\" Include=\"xunit\" /></ItemGroup></Project>",
        "<Project><ItemGroup><PackageReference Include=\"NUnit\" /></ItemGroup></Project>",
    ] {
        assert!(msbuild::test_project(project), "{project}");
    }
    for project in [
        "<Project Sdk=\"Aspire.AppHost.Sdk/13.0.0\"><PropertyGroup><IsTestProject>false</IsTestProject></PropertyGroup></Project>",
        "<Project><ItemGroup><PackageReference Include=\"xunit.analyzers.helpers\" /><ProjectReference Include=\"..\\Tests\\Tests.csproj\" /></ItemGroup></Project>",
        "<Project><!-- <PropertyGroup><IsTestProject>true</IsTestProject></PropertyGroup> --><ItemGroup><!--<PackageReference Include=\"xunit\" />--></ItemGroup></Project>",
    ] {
        assert!(!msbuild::test_project(project), "{project}");
    }
    for file in [
        "tests/Fixture.cs",
        "src/test/AppHost.cs",
        "src/Shop.AppHost.UnitTests/Fixture.cs",
        "Shop.Tests/X.cs",
    ] {
        assert!(msbuild::in_test_directory(file), "{file}");
    }
    for file in [
        "src/Shop.AppHost/AppHost.cs",
        "tests.cs",
        "src/Contests/AppHost.cs",
        "src/LatestTests/AppHost.cs",
    ] {
        assert!(!msbuild::in_test_directory(file), "{file}");
    }
}

#[test]
fn helpers_in_other_files_are_read_in_their_own_scope() {
    let helpers = r#"
        namespace Shop.AppHost.Resources;

        public static class Backend
        {
            private const string Cache = "backend";
            private const string Bus = "bus";

            public static IResourceBuilder<RedisResource> AddBackend(this IDistributedApplicationBuilder builder, string name = Cache)
                => builder.AddRedis(name);

            public static IResourceBuilder<RabbitMQServerResource> AddBus(this IDistributedApplicationBuilder builder)
                => builder.AddRabbitMQ(Bus);

            extension<T>(IResourceBuilder<T> resource) where T : IResourceWithEnvironment
            {
                public IResourceBuilder<T> WithBus(IResourceBuilder<RabbitMQServerResource> bus) => resource.WithReference(bus);
            }
        }
    "#;
    let source = r#"
        var builder = DistributedApplication.CreateBuilder(args);
        // The caller's variables aren't the helper's.
        var Cache = "frontend";
        var Bus = "not-the-bus";
        var bus = builder.AddBus();
        builder.AddBackend();
        builder.AddProject<Projects.Shop_Api>("api").WithBus(bus);
    "#;
    let mut app = AppHost {
        directory: "src/Shop.AppHost".into(),
        constants: Constants::read([("src/Shop.AppHost/Resources/Backend.cs", helpers)]),
        ..AppHost::default()
    };
    let others = [("src/Shop.AppHost/Resources/Backend.cs".to_owned(), helpers.to_owned())];
    evaluate_with(&mut app, "src/Shop.AppHost/AppHost.cs", source, &others);
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["api", "backend", "bus"]);
    assert_eq!(app.resources["backend"].file, "src/Shop.AppHost/Resources/Backend.cs");
    // A generic extension block's members extend its receiver.
    assert_eq!(edges(&app, "references"), [pair("api", "bus")]);
    assert!(app.unresolved.is_empty(), "{:?}", app.unresolved);
}

#[test]
fn this_calls_and_variables_named_like_types() {
    let shared = "namespace Shop.Shared { public static class Services { public const string Cache = \"cache\"; } }";
    let mut app = AppHost {
        directory: "src/Shop.AppHost".into(),
        constants: Constants::read([("src/Shop.Shared/Services.cs", shared)]),
        ..AppHost::default()
    };
    evaluate(
        &mut app,
        "src/Shop.AppHost/Fixture.cs",
        r#"
        public class Fixture
        {
            public void Initialize()
            {
                var builder = DistributedApplication.CreateBuilder();
                builder.AddRedis(Services.Cache);
                if (Publish())
                {
                    this.Optional(builder);
                }
                // A variable hides the type its name shares: its `Cache` is computed.
                var Services = GetRuntimeNames();
                builder.AddRedis(Services.Cache);
            }

            private void Optional(IDistributedApplicationBuilder builder)
            {
                var other = DistributedApplication.CreateBuilder();
                builder.AddContainer("optional", "shop/optional");
            }
        }
        "#,
    );
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["cache", "optional"]);
    assert!(app.resources["optional"].conditional);
    assert_eq!(app.unresolved.len(), 1, "{:?}", app.unresolved);
    assert!(app.unresolved[0].message.contains("`Services.Cache`"), "{:?}", app.unresolved);
}

#[test]
fn constants_name_what_their_files_import() {
    let prefixes = "namespace Shop.Shared; public static class Prefixes { public const string Prefix = \"shop\"; }";
    let services = "using static Shop.Shared.Prefixes;\nnamespace Shop.Names; public static class Services { public const string Api = Prefix + \"-api\"; }";
    let constants = Constants::read([("Shared/Prefixes.cs", prefixes), ("Names/Services.cs", services)]);
    assert_eq!(constants.qualified("Services.Api").as_deref(), Some("shop-api"));
}

#[test]
fn loops_expression_bodied_generics_and_generic_parameters() {
    // Each loop's variable is its own: a second loop of the same name, under a condition, sees only its collection.
    let loops = app(r#"
var builder = DistributedApplication.CreateBuilder(args);
var a = builder.AddRedis("a");
var b = builder.AddRedis("b");
var api = builder.AddProject<Projects.Api>("api");
var worker = builder.AddProject<Projects.Worker>("worker");
if (args.Length > 0)
{
    foreach (var item in new[] { a })
    {
        api.WithReference(item);
    }
    foreach (var item in new[] { b })
        worker.WithReference(item);
}
builder.Build().Run();
"#);
    assert_eq!(edges(&loops, "references"), [pair("api", "a"), pair("worker", "b")]);

    // An expression-bodied generic helper with a `new()` constraint returns its object; a positional record's
    // parameters with generic types (`Func<string, string>`) are one property each.
    let helpers = app(r#"
var builder = DistributedApplication.CreateBuilder(args);
var services = Make<Projects.Api>(builder);
builder.AddContainer("web", "web").WithReference(services.Api);
builder.Build().Run();

static Services Make<T>(IDistributedApplicationBuilder builder) where T : IProjectMetadata, new() => new Services(
    s => s, builder.AddProject<T>("api"), builder.AddProject<Projects.Identity>("identity"));

record Services(Func<string, string> Format, IResourceBuilder<ProjectResource> Api, IResourceBuilder<ProjectResource> Identity);
"#);
    assert_eq!(edges(&helpers, "references"), [pair("web", "api")]);
}

#[test]
fn static_readonly_string_fields_name_resources() {
    let shared = r#"
        namespace Shop.Shared;

        public static class Names
        {
            private static readonly string Prefix = "shop-";
            public static readonly string Cache = Prefix + "cache", Broker = Prefix + "bus";
            internal readonly static System.String Queue = Services.Orders;
            public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);
            public static readonly string Computed = Environment.GetEnvironmentVariable("NAME");
            public readonly string Instance = "instance";
            public static string Mutable = "mutable";
            [Obsolete("Use Cache")] public static readonly string Legacy = "legacy", Old = Legacy + "-old";
            public static readonly string Unused, Store = "store";
            // C# initializes these in order: `Early` reads `Late` while it is still null.
            public static readonly string Early = Late + "-early";
            public static readonly string Late = "late";
            public static readonly string Itself = Names.Itself + "-again";
        }
        public static class Attributed { [Obsolete] public const string Api = "api"; }
        public static class Services { public const string Orders = "orders"; }
    "#;
    let mut app = AppHost {
        directory: "src/Shop.AppHost".into(),
        constants: Constants::read([("src/Shop.Shared/Names.cs", shared)]),
        ..AppHost::default()
    };
    evaluate(
        &mut app,
        "src/Shop.AppHost/AppHost.cs",
        r#"
        using Shop.Shared;
        var builder = DistributedApplication.CreateBuilder(args);
        builder.AddRedis(Names.Cache);
        builder.AddRabbitMQ(Names.Broker).AddQueue(Names.Queue);
        builder.AddContainer(Names.Computed, "image");
        builder.AddContainer(Names.Instance, "image");
        builder.AddContainer(Names.Mutable, "image");
        builder.AddContainer(Names.Old, "image");
        builder.AddContainer(Names.Store, "image");
        builder.AddContainer(Attributed.Api, "image");
        builder.AddContainer(Names.Late, "image");
        builder.AddContainer(Names.Early, "image");
        builder.AddContainer(Names.Itself, "image");
        "#,
    );
    let names: Vec<&str> = app.resources.keys().map(String::as_str).collect();
    assert_eq!(names, ["api", "late", "legacy-old", "orders", "shop-bus", "shop-cache", "store"]);
    // Computed at run time, an instance field, a field that isn't readonly, one that reads a field C# hasn't
    // initialized yet (or itself): none is a constant name.
    let unresolved: Vec<&str> = app.unresolved.iter().map(|u| u.message.as_str()).collect();
    assert_eq!(unresolved.len(), 5, "{unresolved:?}");
    for name in ["Names.Computed", "Names.Instance", "Names.Mutable", "Names.Early", "Names.Itself"] {
        assert!(unresolved.iter().any(|message| message.contains(name)), "{unresolved:?}");
    }
}

#[test]
fn a_variable_named_null_is_not_the_literal() {
    let app = app(r#"
        var builder = DistributedApplication.CreateBuilder(args);
        var services = builder.AddContainer("services", "shop/services");
        var @null = builder.AddRedis("cache");
        @null.WithParentRelationship(services);
    "#);
    assert_eq!(edges(&app, "parent"), [pair("cache", "services")]);
    assert!(app.unresolved.is_empty(), "{:?}", app.unresolved);
}
