//! Go request flows: each router library's route discovery, and the synthetic shop service before and after a change,
//! whose extractions are the graph renderer's Go request flows scenario.

use std::{fs, path::Path};

use serde_json::{Value, json};

use crate::common::{Scratch, collect, compare, copy, definition, fixtures, items, selected, tool};

fn enabled() -> bool {
    selected(&["PROJECTIONS_NATIVE_ECOSYSTEMS", "PROJECTIONS_NATIVE_GO"])
}

/// The extraction of the fixture module at `module` (below `tests/fixtures`), copied with the stand-in modules its
/// `go.mod` replaces the router and client libraries with, so it loads offline.
fn extract(module: &str) -> Value {
    extract_with(module, json!({}))
}

/// [`extract`] with more inputs.
fn extract_with(module: &str, inputs: Value) -> Value {
    let scratch = Scratch::new();
    copy(&fixtures("go-request-flows"), &scratch.0.join("fixtures"), &[]);
    let root = scratch.0.join("fixtures").join(module);
    let mut inputs = inputs;
    inputs["goPath"] = json!(tool("PROJECTIONS_GO", "go"));
    let execution = json!({"timeoutMs": 300000, "environment": ["HOME", "GOCACHE", "GOMODCACHE"], "network": false});
    collect(&root, &definition("go-request-flows", inputs, execution), true).unwrap()
}

/// Each route as `METHOD path <- handler [middleware]`.
fn routes(extraction: &Value) -> Vec<String> {
    items(extraction, "entities")
        .iter()
        .filter(|entity| entity["kind"] == "route")
        .map(|route| {
            let middleware: Vec<&str> = route["data"]["middleware"]
                .as_array()
                .unwrap()
                .iter()
                .map(|name| name.as_str().unwrap())
                .collect();
            format!(
                "{} <- {} [{}]",
                route["label"].as_str().unwrap(),
                route["data"]["handler"].as_str().unwrap(),
                middleware.join(", ")
            )
        })
        .collect()
}

#[test]
fn native_go_request_flows_net_http_routes_patterns_and_stripped_prefixes() {
    if !enabled() {
        return;
    }
    let extraction = extract("routers/nethttp");
    assert_eq!(
        routes(&extraction),
        [
            // The package-level HandleFunc registers on the default ServeMux; a pattern without a method is any.
            "ANY /legacy <- nethttp.legacy []",
            // A mux mounted through http.StripPrefix inside middleware: the middleware runs before its routes.
            "GET /admin/users <- nethttp.adminUsers [nethttp.requireAdmin]",
            // A stripped mux kept in a variable before it is mounted, as the inline form.
            "GET /billing/invoices <- nethttp.invoices []",
            // A value whose type serves HTTP is handled by its ServeHTTP.
            "GET /files/ <- files.ServeHTTP []",
            // An interface's method value keeps its name, and handles with the module type that implements it.
            "GET /items <- itemService.List []",
            // Mounted without StripPrefix: only the route under the mount's pattern is reachable, not `GET /status`.
            "GET /legacy/health <- nethttp.legacyHealth []",
            // A mux mounted for GET: its route for any method serves GET, and its POST route isn't reached.
            "GET /ops/ping <- nethttp.ping []",
            "GET /ops/uptime <- nethttp.uptime []",
            // Registered in a function the mux is passed to, with Go 1.22 method patterns.
            "GET /users/{id} <- nethttp.getUser []",
            // A mux mounted below another through http.StripPrefix.
            "GET /v2/status <- nethttp.status []",
            // A HEAD mount: the child's GET route answers HEAD there.
            "HEAD /probe/ready <- nethttp.ready []",
            "POST /users <- nethttp.createUser []",
        ]
    );
    assert!(
        find(
            &extraction,
            "relationships",
            "calls:route:GET /items->func:(example.com/nethttp.items).List"
        )
        .is_some()
    );
}

#[test]
fn native_go_request_flows_chi_routes_groups_and_mounts() {
    if !enabled() {
        return;
    }
    assert_eq!(
        routes(&extract("routers/chi")),
        [
            "DELETE /accounts/{id} <- chi.remove [middleware.RequestID]",
            "GET / <- chi.index [middleware.RequestID]",
            "GET /accounts <- chi.list [middleware.RequestID]",
            "GET /accounts/{id} <- chi.get [middleware.RequestID]",
            // Registered on the router an interface method returns: its implementation's, mounted below /internal.
            "GET /internal/metrics <- chi.metrics [middleware.RequestID]",
            // A router a function returns, mounted below a prefix.
            "GET /reports/daily <- chi.daily [middleware.RequestID]",
            // Reached through two routers, in the order they were made, extraction after extraction.
            "GET /status/live <- chi.live [middleware.RequestID, chi.cors, chi.noCache, chi.auth]",
            "PATCH /settings <- chi.settings [middleware.RequestID]",
            // A group's own middleware applies to its routes only.
            "POST /admin <- chi.admin [middleware.RequestID, chi.auth]",
        ]
    );
}

#[test]
fn native_go_request_flows_gorilla_mux_routes_methods_and_subrouters() {
    if !enabled() {
        return;
    }
    assert_eq!(
        routes(&extract("routers/gorilla")),
        [
            "GET /api/orders/{id} <- gorilla.order [gorilla.auth]",
            // A route built across statements on a local: Methods, then the handler.
            "GET /carts <- gorilla.cart []",
            "GET /health <- gorilla.health []",
            // A subrouter of a GET route answers GET only: its POST route isn't reachable.
            "GET /jobs/list <- gorilla.listJobs []",
            "GET /products <- gorilla.list []",
            // The handler, then Methods on the route it returned.
            "POST /checkout <- gorilla.pay []",
            // One registration for two methods is a route each.
            "POST /products <- gorilla.create []",
            "PUT /products <- gorilla.create []",
        ]
    );
}

#[test]
fn native_go_request_flows_gin_routes_groups_and_handler_chains() {
    if !enabled() {
        return;
    }
    assert_eq!(
        routes(&extract("routers/gin")),
        [
            // Registered in a function the engine is passed to.
            "ANY /proxy <- gin.proxy [gin.Logger]",
            "DELETE /v1/admin/books/:id <- gin.deleteBook [gin.Logger, gin.authenticate]",
            "GET /ping <- gin.ping [gin.Logger]",
            "GET /v1/admin/authors <- gin.authors [gin.Logger, gin.authenticate]",
            "GET /v1/books <- gin.books [gin.Logger, gin.authenticate]",
            // Chained on the group the registration before it returns.
            "POST /v1/admin/authors <- gin.createAuthor [gin.Logger, gin.authenticate]",
            // The last handler handles; those before it are middleware.
            "POST /v1/books <- gin.createBook [gin.Logger, gin.authenticate, gin.rateLimit]",
        ]
    );
}

#[test]
fn native_go_request_flows_echo_routes_groups_and_route_middleware() {
    if !enabled() {
        return;
    }
    assert_eq!(
        routes(&extract("routers/echo")),
        [
            "GET / <- echo.home [echo.logger]",
            "GET /admin/stats <- echo.stats [echo.logger, echo.requireAdmin]",
            // Route middleware wraps the handler argument, so it runs before a wrapper applied inline there.
            "GET /reports <- echo.reports [echo.logger, echo.audit, echo.cache]",
            "PATCH /items/:id <- echo.patchItem [echo.logger]",
            // The handler comes first; middleware after it.
            "PUT /admin/config <- echo.config [echo.logger, echo.requireAdmin, echo.audit]",
        ]
    );
}

#[test]
fn native_go_request_flows_fiber_routes_groups_and_mounted_apps() {
    if !enabled() {
        return;
    }
    assert_eq!(
        routes(&extract("routers/fiber")),
        [
            // Middleware Use adds for a prefix runs only below it.
            "GET / <- fiber.root [fiber.logger]",
            "GET /api/projects <- fiber.projects [fiber.logger, fiber.audit, fiber.authenticate]",
            "GET /api/teams <- fiber.teams [fiber.logger, fiber.audit, fiber.guard, fiber.authenticate]",
            "GET /api/users <- fiber.users [fiber.logger, fiber.audit, fiber.trace, fiber.authenticate]",
            // An app mounted below a prefix keeps the parent's middleware.
            // A middleware held in a field and used for two prefixes resolves for each.
            "GET /meta/info <- fiber.info [fiber.logger, fiber.trace, fiber.guard]",
            // An app used at a slice of prefixes is mounted at each.
            "GET /one/status <- fiber.status [fiber.logger]",
            "GET /two/status <- fiber.status [fiber.logger]",
            // Chained on the group the registration before it returns.
            "POST /api/projects <- fiber.createProject [fiber.logger, fiber.audit, fiber.authenticate]",
            "POST /api/teams <- fiber.createTeam [fiber.logger, fiber.audit, fiber.guard, fiber.authenticate]",
        ]
    );
}

#[test]
fn native_go_request_flows_fiber_v3_runs_a_routes_handlers_in_order() {
    if !enabled() {
        return;
    }
    assert_eq!(
        routes(&extract("routers/fiberv3")),
        [
            // As in v2, the last handler handles and those before it are middleware.
            "GET /orders <- fiberv3.listOrders [fiberv3.auth]",
            "POST /orders <- fiberv3.createOrder []",
        ]
    );
}

/// Compares `actual` with the JSON at `path`, or writes it there with `PROJECTIONS_UPDATE_GOLDEN=1`.
fn golden(path: &Path, actual: &Value) {
    let rendered = format!("{}\n", serde_json::to_string_pretty(actual).unwrap());
    if std::env::var("PROJECTIONS_UPDATE_GOLDEN").as_deref() == Ok("1") {
        fs::write(path, &rendered).unwrap();
        return;
    }
    let expected: Value = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    assert!(
        &expected == actual,
        "{} differs from the extraction; set PROJECTIONS_UPDATE_GOLDEN=1 to accept:\n{rendered}",
        path.display()
    );
}

fn find<'a>(extraction: &'a Value, collection: &str, id: &str) -> Option<&'a Value> {
    items(extraction, collection).iter().find(|item| item["id"] == id)
}

#[test]
fn native_go_request_flows_shop_flows_reach_storage_and_outside_services() {
    if !enabled() {
        return;
    }
    let before = extract("shop/before");
    let after = extract("shop/after");
    let scenarios = Path::new(env!("CARGO_MANIFEST_DIR")).join("../renderers/graph/fixtures");
    golden(&scenarios.join("go-request-flows-before.json"), &before);
    golden(&scenarios.join("go-request-flows-after.json"), &after);

    assert_eq!(before["presence"], "present");
    assert_eq!(before["metadata"]["frameworks"], json!(["chi", "net/http"]));
    assert_eq!(before["metadata"]["detail"], "functions");
    // chi's routes are mounted below /api by net/http, through http.StripPrefix.
    let route = find(&before, "entities", "route:POST /api/orders").unwrap();
    assert_eq!(route["data"]["middleware"], json!(["middleware.Logger", "Handler.authenticate"]));
    assert_eq!(
        before["metadata"]["reaches"]["route:POST /api/orders"],
        json!(["PostgreSQL", "Redis"])
    );
    // The store interface's implementation reads the database the driver names, the order store writes it, and the
    // client calls the host its package's constant URL names.
    let items_list = "func:(*example.com/shop/internal/store.sqlItems).List";
    assert!(
        find(
            &before,
            "relationships",
            &format!("calls:func:(*example.com/shop/internal/api.Handler).listItems->{items_list}")
        )
        .is_some()
    );
    let database = find(&before, "relationships", &format!("reads:{items_list}->sink:database:postgresql")).unwrap();
    assert_eq!(database["data"]["sink"], "database");
    let place = "func:(*example.com/shop/internal/store.Orders).Place";
    assert!(find(&before, "relationships", &format!("writes:{place}->sink:database:postgresql")).is_some());
    assert_eq!(
        find(&before, "entities", "sink:web-service:api.weather.example").unwrap()["kind"],
        "web-service"
    );
    assert_eq!(
        find(&before, "entities", "route:GET /version").unwrap()["data"]["handler"],
        "inline"
    );

    // After: a new route, and the order handler newly charges through the payment provider.
    let comparison = compare(&before, &after);
    let status = |id: &str| {
        comparison["changes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|change| {
                change["after"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .chain(change["before"].as_array().unwrap())
                    .any(|item| item == id)
            })
            .map(|change| change["status"].as_str().unwrap().to_owned())
    };
    assert_eq!(status("route:GET /api/orders/{id}").as_deref(), Some("added"));
    assert_eq!(status("sink:web-service:api.payments.example").as_deref(), Some("added"));
    // The route itself is unchanged: what changed is its handler's call, and what it reaches is derived from that.
    assert_eq!(status("route:POST /api/orders").as_deref(), None);
    assert_eq!(
        after["metadata"]["reaches"]["route:POST /api/orders"],
        json!(["PostgreSQL", "Redis", "api.payments.example"])
    );
    assert!(
        find(
            &after,
            "relationships",
            "calls:func:(*example.com/shop/internal/api.Handler).createOrder->func:(*example.com/shop/internal/payments.Client).Charge"
        )
        .is_some()
    );
    assert_eq!(status("route:GET /api/items").as_deref(), None);
}

/// A helper several routes share gains a write to storage: the comparison is that one relationship, not a new path for
/// every route that reaches the helper.
#[test]
fn native_go_request_flows_a_shared_helpers_new_write_is_one_changed_relationship() {
    if !enabled() {
        return;
    }
    let before = extract("shared/before");
    let after = extract("shared/after");
    let audit = "func:(*example.com/notes/notes.Handler).audit";
    // Three routes reach the helper, which is drawn once, called from each handler.
    for handler in ["create", "update", "remove"] {
        let id = format!("calls:func:(*example.com/notes/notes.Handler).{handler}->{audit}");
        assert!(find(&before, "relationships", &id).is_some(), "{id}");
    }
    let comparison = compare(&before, &after);
    let changes: Vec<(String, String, Vec<Value>)> = comparison["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|change| {
            (
                change["collection"].as_str().unwrap().to_owned(),
                change["status"].as_str().unwrap().to_owned(),
                change["after"].as_array().unwrap().clone(),
            )
        })
        .collect();
    assert_eq!(
        changes,
        [(
            "relationships".to_owned(),
            "added".to_owned(),
            vec![json!(format!("writes:{audit}->sink:database:sql-database"))]
        )]
    );
    // What the routes reach is derived, so it moves with that one relationship.
    for route in ["POST /notes", "PUT /notes/{id}", "DELETE /notes/{id}"] {
        assert_eq!(
            after["metadata"]["reaches"][format!("route:{route}")],
            json!(["SQL database"]),
            "{route}"
        );
    }
}

/// An inline handler and a named handler share a helper, which gains a write: the helper is drawn once, called by
/// both, so the write is one changed relationship (to the database, new to the service); and the inline handler is
/// gated by the flag it names through the module's own check.
#[test]
fn native_go_request_flows_an_inline_handlers_helper_and_flags_are_drawn_once() {
    if !enabled() {
        return;
    }
    let inputs = json!({"flagChecks": ["features.Enabled"]});
    let before = extract_with("inline/before", inputs.clone());
    let after = extract_with("inline/after", inputs);
    let archive = "func:(*example.com/inline/files.Handler).archive";
    for id in [
        format!("calls:route:POST /files/purge->{archive}"),
        format!("calls:func:(*example.com/inline/files.Handler).remove->{archive}"),
        "gated-by:route:POST /files/purge->flag:bulk-purge".to_owned(),
    ] {
        assert!(find(&before, "relationships", &id).is_some(), "{id}");
    }
    let changes: Vec<(String, String, Vec<Value>)> = compare(&before, &after)["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|change| {
            (
                change["collection"].as_str().unwrap().to_owned(),
                change["status"].as_str().unwrap().to_owned(),
                change["after"].as_array().unwrap().clone(),
            )
        })
        .collect();
    assert_eq!(
        changes,
        [
            ("entities".to_owned(), "added".to_owned(), vec![json!("sink:database:sql-database")]),
            (
                "relationships".to_owned(),
                "added".to_owned(),
                vec![json!(format!("writes:{archive}->sink:database:sql-database"))]
            )
        ]
    );
}

/// A wrapper given its middleware and handler as parameters serves with what each call passes, and a call through a
/// function-typed field serves with what the function stored there returns; a handler built through a local function
/// variable is what every constructor assigned to it returns, and one a function returns by forwarding a constructor's
/// results (`return reports.NewReceiver(db)`) is what that constructor's concrete result serves with.
#[test]
fn native_go_request_flows_handlers_passed_as_parameters_and_local_constructors_resolve() {
    if !enabled() {
        return;
    }
    let extraction = extract("wrapped");
    assert_eq!(
        routes(&extraction),
        [
            "ANY /mcp <- inline []",
            "GET /forwarded <- handler.ServeHTTP []",
            "GET /named <- cached.ServeHTTP []",
            "GET /preview <- inline []",
            "GET /reports <- cached.ServeHTTP | handler.ServeHTTP []",
            "POST /receive <- Receiver.ServeHTTP []",
        ]
    );
    for id in [
        // `auth(next)` inside `withAuth(check, wired.Auth, client)`: auth is the field's middleware, next the client.
        "calls:route:ANY /mcp->func:example.com/wrapped/audit.Authenticate",
        // The client is what `wired.ClientMCP` returns, round the literal it is given.
        "calls:route:ANY /mcp->func:(*example.com/wrapped/mcp.server).ServeHTTP",
        "writes:route:ANY /mcp->sink:database:sql-database",
        // `newHandler := reports.New`, or `reports.NewCached` on another branch.
        "calls:route:GET /reports->func:(*example.com/wrapped/reports.handler).ServeHTTP",
        "calls:route:GET /reports->func:(*example.com/wrapped/reports.cached).ServeHTTP",
        "calls:route:GET /preview->func:(*example.com/wrapped/reports.cached).ServeHTTP",
        "calls:route:POST /receive->func:(*example.com/wrapped/reports.Receiver).ServeHTTP",
    ] {
        assert!(find(&extraction, "relationships", id).is_some(), "{id}");
    }
    // A forwarded (http.Handler, error) and named results returned bare resolve as an explicit return does.
    for route in [
        "ANY /mcp",
        "GET /forwarded",
        "GET /named",
        "GET /preview",
        "GET /reports",
        "POST /receive",
    ] {
        assert_eq!(
            extraction["metadata"]["reaches"][format!("route:{route}")],
            json!(["SQL database"]),
            "{route}"
        );
    }
}

/// A function calling two hosts reaches each by the URL its own call names: the sidecar on this machine is Outbound
/// HTTP, never dropped for the outside host the other call names.
#[test]
fn native_go_request_flows_each_client_call_names_its_own_host() {
    if !enabled() {
        return;
    }
    let extraction = extract("hosts");
    assert_eq!(
        extraction["metadata"]["reaches"]["route:POST /sync"],
        json!(["Outbound HTTP", "inventory.example.com"])
    );
    // Only a call's URL argument names its host, not a URL in the form it posts; a request it sends names the host of
    // the URL it was built with, not one a header names.
    assert_eq!(extraction["metadata"]["reaches"]["route:POST /hooks"], json!(["hooks.example.com"]));
    assert_eq!(
        extraction["metadata"]["reaches"]["route:GET /prices"],
        json!(["pricing.example.com"])
    );
    // A sink lists the clients the drawn functions reach it with: not resty, which only an unreachable function uses.
    assert_eq!(
        find(&extraction, "entities", "sink:web-service:outbound-http").unwrap()["data"]["clients"],
        json!(["net/http"])
    );
}

/// A handler that checks a feature flag through the module's own wrapper is gated by the flag the call names.
#[test]
fn native_go_request_flows_flag_checks_gate_the_function_that_names_the_flag() {
    if !enabled() {
        return;
    }
    let extraction = extract("flags");
    let flag = find(&extraction, "entities", "flag:express-checkout").unwrap();
    assert_eq!(flag["kind"], "flag");
    assert_eq!(flag["data"]["provider"], "OpenFeature");
    assert!(
        find(
            &extraction,
            "relationships",
            "gated-by:func:example.com/flags/checkout.checkout->flag:express-checkout"
        )
        .is_some()
    );
    // A computed key names no flag, and the string fallback after it isn't one (`StringValue(ctx, key, "control", …)`).
    assert!(find(&extraction, "entities", "flag:control").is_none());
    // The wrapper evaluates whatever key it is passed, so it is gated by none.
    assert_eq!(
        items(&extraction, "relationships")
            .iter()
            .filter(|relationship| relationship["kind"] == "gated-by")
            .count(),
        1
    );
}

/// Handlers built in one package and registered from another through a struct's fields, a function-typed field, a
/// package variable and a constructor's result resolve to what the module stores there, whichever package is visited
/// first.
#[test]
fn native_go_request_flows_handlers_held_in_fields_variables_and_results_resolve() {
    if !enabled() {
        return;
    }
    let extraction = extract("held");
    assert_eq!(
        routes(&extraction),
        [
            // `routes.Hosted` holds a gateway the wiring package builds; `routes.AuthenticateToken` holds middleware.
            "ANY /hosted/ <- Gateway.ServeHTTP []",
            "ANY /legacy <- wiring.gone []",
            "ANY /private/ <- Gateway.ServeHTTP [audit.Authenticate]",
            "GET /health <- inline []",
            "GET /ready <- inline []",
        ]
    );
    let gateway = "func:(*example.com/held/internal/gateway.Gateway).ServeHTTP";
    for id in [
        // `g.Reports.ServeHTTP` reaches the handler reports.New returns, and `g.Audit(...)` the method stored there.
        format!("calls:{gateway}->func:(*example.com/held/internal/reports.handler).ServeHTTP"),
        format!("calls:{gateway}->func:(*example.com/held/internal/audit.Log).Record"),
        // The literal serves with what the constructor returns: `h, err := reports.NewChecked(db); h.ServeHTTP(w, r)`.
        "calls:route:GET /health->func:(*example.com/held/internal/reports.status).ServeHTTP".to_owned(),
        "writes:func:(*example.com/held/internal/audit.Log).Record->sink:database:sql-database".to_owned(),
    ] {
        assert!(find(&extraction, "relationships", &id).is_some(), "{id}");
    }
    // The cache interface resolves only to the implementation the server links: not to test support (gatewaytest),
    // nor to a package the server never imports (offline). The cache's sidecar on 127.0.0.1 isn't an outside service
    // by name, nor named after the warming service its package's Warm calls (no route reaches Warm).
    let cache = format!("calls:{gateway}->func:(*example.com/held/internal/memcache.Cache).Get");
    assert!(find(&extraction, "relationships", &cache).is_some(), "{cache}");
    let reached: Vec<&str> = items(&extraction, "relationships")
        .iter()
        .filter(|relationship| relationship["from"] == gateway)
        .map(|relationship| relationship["to"].as_str().unwrap())
        .collect();
    assert!(
        reached.iter().all(|to| !to.contains("gatewaytest") && !to.contains("offline")),
        "{reached:?}"
    );
    assert!(items(&extraction, "entities").iter().all(|entity| {
        let label = entity["label"].as_str().unwrap_or_default();
        label != "127.0.0.1" && !label.contains("warmer")
    }));
    for (route, reaches) in [
        ("ANY /hosted/", json!(["Outbound HTTP", "SQL database"])),
        ("ANY /private/", json!(["Outbound HTTP", "SQL database"])),
        ("GET /health", json!(["SQL database"])),
        // Building a handler only to check its constructor's error serves nothing with it.
        ("GET /ready", json!([])),
    ] {
        assert_eq!(extraction["metadata"]["reaches"][format!("route:{route}")], reaches, "{route}");
    }
}

/// The module's own flag checks, named in inputs.flagChecks: a flag type's method, and a method that asks a rollout
/// function it was given. The first string parameter is the key, also when a context comes first.
#[test]
fn native_go_request_flows_in_house_flag_checks_gate_the_callers_that_name_a_flag() {
    if !enabled() {
        return;
    }
    let checks = json!(["rollout.(*Flags).Enabled", "auth.(*Service).rolloutEnabled"]);
    let extraction = extract_with("flags", json!({"flagChecks": checks}));
    let gates: Vec<&str> = items(&extraction, "relationships")
        .iter()
        .filter(|relationship| relationship["kind"] == "gated-by")
        .map(|relationship| relationship["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        gates,
        [
            "gated-by:func:(*example.com/flags/auth.Service).Passkeys->flag:passkeys",
            "gated-by:func:example.com/flags/checkout.checkout->flag:express-checkout",
            "gated-by:func:example.com/flags/checkout.login->flag:receipts-v2",
        ]
    );
    assert_eq!(
        find(&extraction, "entities", "flag:receipts-v2").unwrap()["data"]["provider"],
        "Flags.Enabled"
    );
}

/// A dispatcher with more private callees than one component folds in keeps them drawn, and a drawn function lists
/// what it folds in, so a private helper added to one is a change to its owner.
#[test]
fn native_go_request_flows_dispatchers_keep_their_callees_and_owners_list_their_folds() {
    if !enabled() {
        return;
    }
    let before = extract("dispatch/before");
    let after = extract("dispatch/after");
    for job in [
        "export",
        "importAll",
        "reindex",
        "compact",
        "backup",
        "restore",
        "notify",
        "prune",
        "audit",
    ] {
        let id = format!("calls:func:example.com/dispatch/jobs.run->func:example.com/dispatch/jobs.{job}");
        assert!(find(&before, "relationships", &id).is_some(), "{id}");
    }
    let status = "func:example.com/dispatch/jobs.status";
    assert_eq!(
        find(&before, "entities", status).unwrap()["data"]["folds"],
        json!(["format", "load"])
    );
    assert_eq!(
        find(&after, "entities", status).unwrap()["data"]["folds"],
        json!(["format", "load", "retry"])
    );
    let changes: Vec<(String, String, Vec<Value>)> = compare(&before, &after)["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|change| {
            (
                change["collection"].as_str().unwrap().to_owned(),
                change["status"].as_str().unwrap().to_owned(),
                change["after"].as_array().unwrap().clone(),
            )
        })
        .collect();
    assert_eq!(changes, [("entities".to_owned(), "modified".to_owned(), vec![json!(status)])]);
}
