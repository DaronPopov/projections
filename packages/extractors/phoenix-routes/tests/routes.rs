//! `storefront/v1` and `v2` are a Phoenix 1.7 storefront's router a few
//! changes apart; `umbrella` is an umbrella project whose web application has
//! its own router. The expected route tables below follow `Phoenix.Router`'s
//! own expansion (scope joins, resource actions in Phoenix's order, member
//! paths named after the controller). The renderer scenario's fixtures are the golden extractions; regenerate them with
//! `PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-phoenix-routes`.

use projections_extractor_phoenix_routes::{Route, collect, read};
use projections_extractor_sdk::testing::{self, golden};
use projections_extractor_sdk::{normalize_extraction, repository_files};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").canonicalize().unwrap()
}

fn extract(root: &Path, inputs: Value) -> Value {
    let files = repository_files(root).unwrap();
    let definition = json!({"id": "routes", "extractor": "phoenix-routes", "inputs": inputs});
    testing::extract(&testing::context(root, definition).with_files(files), collect).unwrap()
}

fn storefront(revision: &str) -> Vec<Route> {
    let path = "lib/storefront_web/router.ex";
    let source = fs::read_to_string(fixtures().join("storefront").join(revision).join(path)).unwrap();
    let mut routers = read(path, &source).unwrap();
    assert_eq!(routers.len(), 1);
    routers.remove(0).routes
}

fn table(routes: &[Route]) -> Vec<String> {
    routes
        .iter()
        .map(|route| {
            format!(
                "{} {} {} {}",
                route.verb,
                route.path,
                route.module.as_deref().unwrap_or("-"),
                route.action.as_deref().unwrap_or("-")
            )
        })
        .collect()
}

#[test]
fn expands_scopes_resources_and_nesting_as_phoenix_does() {
    let routes = storefront("v2");
    let table = table(&routes);
    let expected = [
        "GET / StorefrontWeb.PageController :home",
        "GET /about StorefrontWeb.PageController :about",
        "GET /products StorefrontWeb.ProductController :index",
        "GET /products/:slug StorefrontWeb.ProductController :show",
        "GET /catalog StorefrontWeb.CatalogLive.Index :index",
        "GET /catalog/:category StorefrontWeb.CatalogLive.Index :category",
        // A singleton has no index, and its member routes are at its own path.
        "GET /account/profile/edit StorefrontWeb.Accounts.ProfileController :edit",
        "GET /account/profile/new StorefrontWeb.Accounts.ProfileController :new",
        "GET /account/profile StorefrontWeb.Accounts.ProfileController :show",
        "POST /account/profile StorefrontWeb.Accounts.ProfileController :create",
        "PATCH /account/profile StorefrontWeb.Accounts.ProfileController :update",
        "PUT /account/profile StorefrontWeb.Accounts.ProfileController :update",
        "DELETE /account/session StorefrontWeb.Accounts.SessionController :delete",
        "GET /account/orders StorefrontWeb.Accounts.OrderLive.Index :index",
        "GET /account/orders/:id StorefrontWeb.Accounts.OrderLive.Show :show",
        "GET /admin/customers StorefrontWeb.Admin.CustomerController :index",
        "GET /admin/customers/:id/edit StorefrontWeb.Admin.CustomerController :edit",
        "GET /admin/customers/new StorefrontWeb.Admin.CustomerController :new",
        "GET /admin/customers/:id StorefrontWeb.Admin.CustomerController :show",
        "POST /admin/customers StorefrontWeb.Admin.CustomerController :create",
        "PATCH /admin/customers/:id StorefrontWeb.Admin.CustomerController :update",
        "PUT /admin/customers/:id StorefrontWeb.Admin.CustomerController :update",
        "DELETE /admin/customers/:id StorefrontWeb.Admin.CustomerController :delete",
        // Nested routes are under the member path, its parameter named after the controller.
        "GET /admin/customers/:customer_id/notes StorefrontWeb.Admin.NoteController :index",
        "POST /admin/customers/:customer_id/notes StorefrontWeb.Admin.NoteController :create",
        "DELETE /admin/customers/:customer_id/notes/:id StorefrontWeb.Admin.NoteController :delete",
        "POST /admin/customers/:customer_id/impersonate StorefrontWeb.Admin.ImpersonationController :create",
        "GET /admin/orders StorefrontWeb.Admin.OrderController :index",
        "GET /admin/orders/:id/edit StorefrontWeb.Admin.OrderController :edit",
        "GET /admin/orders/:id StorefrontWeb.Admin.OrderController :show",
        "PATCH /admin/orders/:id StorefrontWeb.Admin.OrderController :update",
        "PUT /admin/orders/:id StorefrontWeb.Admin.OrderController :update",
        "GET /admin/orders/:order_id/refunds/new StorefrontWeb.Admin.RefundController :new",
        "POST /admin/orders/:order_id/refunds StorefrontWeb.Admin.RefundController :create",
        "GET /admin/gift_cards StorefrontWeb.Admin.GiftCardController :index",
        "GET /admin/gift_cards/:id/edit StorefrontWeb.Admin.GiftCardController :edit",
        "GET /admin/gift_cards/new StorefrontWeb.Admin.GiftCardController :new",
        "GET /admin/gift_cards/:id StorefrontWeb.Admin.GiftCardController :show",
        "POST /admin/gift_cards StorefrontWeb.Admin.GiftCardController :create",
        "PATCH /admin/gift_cards/:id StorefrontWeb.Admin.GiftCardController :update",
        "PUT /admin/gift_cards/:id StorefrontWeb.Admin.GiftCardController :update",
        "DELETE /admin/gift_cards/:id StorefrontWeb.Admin.GiftCardController :delete",
        "GET /admin/gift_cards StorefrontWeb.Admin.FeatureController :disabled",
        "GET /api/v1/orders StorefrontWeb.API.V1.OrderController :index",
        "GET /api/v1/orders/:id StorefrontWeb.API.V1.OrderController :show",
        "POST /api/v1/orders StorefrontWeb.API.V1.OrderController :create",
        "PATCH /api/v1/orders/:id StorefrontWeb.API.V1.OrderController :update",
        "PUT /api/v1/orders/:id StorefrontWeb.API.V1.OrderController :update",
        "ANY /api/v1/ping StorefrontWeb.API.V1.HealthController :ping",
        "OPTIONS /api/v1/orders StorefrontWeb.API.V1.CorsController :preflight",
        "HEAD /api/v1/orders/:id StorefrontWeb.API.V1.OrderController :head",
        "POST /webhooks/payments StorefrontWeb.Webhooks.PaymentController :receive",
        // `alias: false` keeps the controller as written.
        "PUT /webhooks/inventory/:sku InventoryController :update",
        "PATCH /webhooks/shipments/:id StorefrontWeb.Webhooks.ShipmentController :update",
        "ANY /dev/mailbox Plug.Swoosh.MailboxPreview -",
        "GET /dev/flags StorefrontWeb.FlagController :index",
    ];
    assert_eq!(table, expected);
}

#[test]
fn routes_record_their_pipelines_live_sessions_names_hosts_and_conditions() {
    let routes = storefront("v2");
    let find = |verb: &str, path: &str| routes.iter().find(|r| r.verb == verb && r.path == path).unwrap();
    let signature = |verb: &str, path: &str| projections_extractor_phoenix_routes::signature(find(verb, path));
    assert_eq!(
        signature("GET", "/about"),
        "StorefrontWeb.PageController :about as about pipe_through [:browser]"
    );
    assert_eq!(
        signature("GET", "/account/orders/:id"),
        "live StorefrontWeb.Accounts.OrderLive.Show :show pipe_through [:browser, :require_customer] live_session :account"
    );
    assert_eq!(
        signature("PATCH", "/admin/orders/:id"),
        "StorefrontWeb.Admin.OrderController :update pipe_through [:browser, :require_customer, :staff]"
    );
    assert_eq!(
        signature("GET", "/api/v1/orders"),
        "StorefrontWeb.API.V1.OrderController :index pipe_through [:api] host \"api.\""
    );
    assert_eq!(
        signature("POST", "/webhooks/payments"),
        "StorefrontWeb.Webhooks.PaymentController :receive pipe_through [:api] private: %{raw_body: true}"
    );
    assert_eq!(
        signature("ANY", "/dev/mailbox"),
        "forward Plug.Swoosh.MailboxPreview pipe_through [:browser]"
    );
    assert_eq!(
        signature("GET", "/dev/flags"),
        "StorefrontWeb.FlagController :index pipe_through [:browser] if Application.compile_env(:storefront, :dev_routes)"
    );
    let gift_cards: Vec<&Route> = routes.iter().filter(|r| r.path == "/admin/gift_cards" && r.verb == "GET").collect();
    assert_eq!(gift_cards[0].conditions, ["within within_feature :gift_cards"]);
    assert_eq!(gift_cards[1].conditions, ["within within_feature :gift_cards else"]);
    // A resource's `as:` names its routes, an update's PUT excepted, and its nested routes' prefix.
    let named: Vec<Option<&str>> = routes
        .iter()
        .filter(|r| r.path.starts_with("/account/profile"))
        .map(|r| r.name.as_deref())
        .collect();
    assert_eq!(named, [None; 6]);
}

#[test]
fn reads_a_router_into_its_routes_pipelines_and_what_it_cannot_expand() {
    let extraction = extract(&fixtures().join("storefront/v2"), json!({}));
    assert_eq!(extraction["presence"], "present");
    let entity = |id: &str| {
        extraction["entities"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entity| entity["id"] == id)
            .unwrap_or_else(|| panic!("no {id}"))
    };
    assert_eq!(
        entity("pipeline:staff")["data"]["signature"],
        "StorefrontWeb.Plugs.RequireRole, role: :staff → StorefrontWeb.Plugs.AuditTrail (if Application.compile_env(:storefront, :audit_staff, true))"
    );
    assert_eq!(
        entity("live_session:account")["data"]["signature"],
        "on_mount: [{StorefrontWeb.Accounts.Auth, :ensure_authenticated}], layout: {StorefrontWeb.Layouts, :account}"
    );
    assert_eq!(entity("route:/admin/gift_cards GET #2")["data"]["action"], ":disabled");
    assert_eq!(entity("forward:/dev/mailbox")["label"], "/dev/mailbox");
    // A route's verb is words and its path code; a forward is its path, code as undeclared.
    assert!(entity("forward:/dev/mailbox").get("labelParts").is_none());
    assert_eq!(
        entity("route:/admin/gift_cards GET #2")["labelParts"],
        serde_json::json!([{"text": "GET ", "format": "text"}, {"text": "/admin/gift_cards", "format": "code"}])
    );
    let unresolved: Vec<(&str, &str)> = extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|entity| entity["kind"] == "unresolved")
        .map(|entity| (entity["label"].as_str().unwrap(), entity["data"]["signature"].as_str().unwrap()))
        .collect();
    assert_eq!(
        unresolved,
        [
            ("get @health_path, StorefrontWeb.HealthController, :show", "the path is computed"),
            (
                "live_dashboard \"/dashboard\", metrics: StorefrontWeb.Telemetry",
                "`live_dashboard` isn't part of Phoenix's router if Application.compile_env(:storefront, :dev_routes)"
            ),
        ]
    );
    assert_eq!(extraction["metadata"]["unresolved"], 2);
}

#[test]
fn an_umbrella_s_web_application_is_found_and_names_its_routes() {
    let extraction = extract(&fixtures().join("umbrella"), json!({}));
    let ids: Vec<&str> = extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        [
            "pipeline:apps/market_web:api",
            "route:apps/market_web:/api/stalls GET",
            "route:apps/market_web:/api/stalls/:id GET"
        ]
    );
    assert_eq!(
        extraction["metadata"]["routers"],
        json!([{"router": "apps/market_web/lib/market_web/router.ex", "module": "MarketWeb.Router"}])
    );
}

#[test]
fn discovered_or_declared_routers_are_the_subject_and_a_revision_without_them_is_absent() {
    let root = tempfile::tempdir().unwrap();
    fs::create_dir_all(root.path().join("lib/shop_web")).unwrap();
    fs::write(
        root.path().join("lib/shop_web/router.ex"),
        "defmodule ShopWeb.Router do\n  use ShopWeb, :router\nend\n",
    )
    .unwrap();
    let discovered = extract(root.path(), json!({}));
    assert_eq!(discovered["presence"], "present");
    assert!(discovered.get("missingInputs").is_none());
    let declared = extract(
        root.path(),
        json!({"router": ["lib/shop_web/router.ex", "lib/admin_web/router.ex"]}),
    );
    assert_eq!(declared["presence"], "present");
    assert_eq!(declared["missingInputs"], json!(["lib/admin_web/router.ex"]));
    assert_eq!(
        extract(root.path(), json!({"router": "lib/admin_web/router.ex"}))["presence"],
        "absent"
    );
    let empty = tempfile::tempdir().unwrap();
    assert_eq!(extract(empty.path(), json!({}))["presence"], "absent");
    // A file that defines no Phoenix router is an error, not an empty route table.
    fs::write(
        root.path().join("lib/shop_web/router.ex"),
        "defmodule ShopWeb.Router do\n  use Plug.Router\nend\n",
    )
    .unwrap();
    let files = repository_files(root.path()).unwrap();
    let definition = json!({"id": "routes", "extractor": "phoenix-routes", "inputs": {}});
    let error = testing::extract(&testing::context(root.path(), definition).with_files(files), collect).unwrap_err();
    assert!(error.to_string().contains("defines no Phoenix router"), "{error}");
}

#[test]
fn computed_plugs_resource_scopes_forward_options_and_shared_applications() {
    let source = r#"
defmodule ShopWeb.Router do
  use ShopWeb, :router

  scope "/", ShopWeb do
    get "/health", @controller, :show
    forward "/jobs", JobPlug, [], private: %{feature: :jobs}

    resources "/users", UserController, only: [:show], alias: false, private: %{area: :users} do
      get "/avatar", AvatarController, :show
    end
  end
end

defmodule ShopWeb.AdminRouter do
  use Phoenix.Router
  get "/health", ShopWeb.HealthController, :show
end
"#;
    let routers = read("lib/shop_web/router.ex", source).unwrap();
    let shop = &routers[0];
    assert_eq!(shop.unresolved[0].reason, "the plug is computed");
    let rows: Vec<String> = shop.routes.iter().map(projections_extractor_phoenix_routes::signature).collect();
    assert_eq!(
        rows,
        [
            "forward ShopWeb.JobPlug, [] private: %{feature: :jobs}",
            "ShopWeb.UserController :show private: %{area: :users}",
            // A resource's `alias: false` resets its nested routes' alias; its private options reach them.
            "AvatarController :show private: %{area: :users}",
        ]
    );
    // Two routers in one application are told apart by module, so their IDs never collide.
    let root = tempfile::tempdir().unwrap();
    fs::create_dir_all(root.path().join("lib/shop_web")).unwrap();
    fs::write(root.path().join("lib/shop_web/router.ex"), source).unwrap();
    let extraction = extract(root.path(), json!({}));
    normalize_extraction(&extraction).unwrap();
    let ids: Vec<&str> = extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert!(ids.contains(&"route:ShopWeb.Router:/users/:user_id/avatar GET"), "{ids:?}");
    assert!(ids.contains(&"route:ShopWeb.AdminRouter:/health GET"), "{ids:?}");
}

#[test]
fn a_loop_over_literals_expands_once_per_value() {
    let source = r#"
defmodule ShopWeb.Router do
  use Phoenix.Router

  scope "/api", ShopWeb.API do
    for prefix <- ["/", "/repos/:repository"] do
      scope prefix do
        post "/publish", ReleaseController, :publish
      end
    end

    for kind <- [:readme, :changelog] do
      get "/docs/#{kind}", DocsController, :show
    end

    for kind <- Docs.kinds() do
      get "/files/#{kind}", DocsController, :file
    end
  end
end
"#;
    let routers = read("lib/shop_web/router.ex", source).unwrap();
    let paths: Vec<&str> = routers[0].routes.iter().map(|r| r.path.as_str()).collect();
    assert_eq!(
        paths,
        [
            "/api/publish",
            "/api/repos/:repository/publish",
            "/api/docs/readme",
            "/api/docs/changelog"
        ]
    );
    // A loop over computed values stays unresolved.
    assert_eq!(routers[0].unresolved[0].reason, "the path is computed");
}

/// The `api` renderer's scenario fixtures are these revisions' extractions, as the runner normalizes them.
#[test]
fn the_api_renderer_scenario_is_this_extractor_s_output() {
    let renderer = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../renderers/api/fixtures");
    for (revision, name) in [("v1", "phoenix-before.json"), ("v2", "phoenix-after.json")] {
        let extraction = normalize_extraction(&extract(&fixtures().join("storefront").join(revision), json!({}))).unwrap();
        golden(&renderer.join(name), &extraction);
    }
}
