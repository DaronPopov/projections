//! The static reader against Rails' own router.
//!
//! `tests/fixtures/expected` holds the route tables ActionPack 6.1.7.10's
//! `RouteSet` builds from each fixture (`tests/fixtures/oracle.rb` printed
//! them), so these tests check that the reader reproduces Rails' routing
//! semantics (names, paths, controllers, actions and their order), not merely
//! its own earlier output.

use projections_extractor_rails_routes::{Application, Route, api_only, evaluate};
use projections_extractor_ruby_support::{inflect::Inflections, parse};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn read(relative: &str) -> anyhow::Result<Option<String>> {
    let path = fixtures().join(relative);
    Ok(path.is_file().then(|| fs::read_to_string(path).unwrap()))
}

/// The routes and unresolved declarations of the application in `fixtures/<app>`.
fn evaluated(app: &str) -> (Vec<Route>, Vec<projections_extractor_rails_routes::Unresolved>) {
    let mut inflections = Inflections::default();
    let initializer = format!("{app}/config/initializers/inflections.rb");
    if let Some(source) = read(&initializer).unwrap() {
        inflections.read(&parse(&source, &initializer).unwrap());
    }
    let path = format!("{app}/config/routes.rb");
    let source = read(&path).unwrap().unwrap();
    let application = Application {
        root: "",
        path: &path,
        source: &source,
        api_only: read(&format!("{app}/config/application.rb")).unwrap().is_some_and(|s| api_only(&s)),
        inflections: &inflections,
        read: &read,
    };
    evaluate(&application).unwrap()
}

/// One route as both sides can state it: name, verbs, pattern, controller, action and endpoint.
type Row = (Option<String>, String, String, Option<String>, Option<String>, Option<String>);

fn rails(app: &str) -> Vec<Row> {
    let expected: Vec<Value> = serde_json::from_str(&read(&format!("expected/{app}.json")).unwrap().unwrap()).unwrap();
    expected
        .iter()
        .map(|route| {
            let text = |key: &str| route[key].as_str().map(str::to_owned);
            let verb = route["verb"].as_str().unwrap();
            let endpoint = if route["redirect"].is_string() {
                Some("redirect".to_owned())
            } else {
                text("endpoint")
            };
            (
                text("name"),
                if verb.is_empty() { "ANY".into() } else { verb.into() },
                text("path").unwrap(),
                text("controller"),
                text("action"),
                endpoint,
            )
        })
        .collect()
}

fn read_statically(routes: &[Route]) -> Vec<Row> {
    routes
        .iter()
        .map(|route| {
            let endpoint = route.endpoint.as_ref().map(|e| {
                if e.starts_with("redirect(") {
                    "redirect".to_owned()
                } else {
                    e.clone()
                }
            });
            (
                route.name.clone(),
                route.verbs.join("|"),
                route.pattern.clone(),
                route.controller.clone(),
                route.action.clone(),
                endpoint,
            )
        })
        .collect()
}

#[test]
fn reproduces_rails_route_tables() {
    for app in ["storefront", "api"] {
        let (routes, unresolved) = evaluated(app);
        assert!(unresolved.is_empty(), "{app}: {unresolved:#?}");
        let (actual, expected) = (read_statically(&routes), rails(app));
        for (index, (a, e)) in actual.iter().zip(&expected).enumerate() {
            assert_eq!(a, e, "{app}: route {index}");
        }
        assert_eq!(actual.len(), expected.len(), "{app}: route count");
    }
}

fn application<'a>(
    source: &'a str,
    inflections: &'a Inflections,
    read: &'a projections_extractor_rails_routes::Read<'a>,
) -> Application<'a> {
    Application {
        root: "web/",
        path: "web/config/routes.rb",
        source,
        api_only: false,
        inflections,
        read,
    }
}

const GEMS_AND_RUBY: &str = r#"require "sidekiq/web"

Rails.application.routes.draw do
  devise_for :users, controllers: { sessions: "users/sessions" }
  authenticate :user, ->(user) { user.admin? } do
    mount Sidekiq::Web => "/sidekiq"
  end
  %w[about terms].each do |page|
    get page, to: "pages##{page}"
  end
  get "status/#{ENV["REGION"]}", to: "status#show"
  if Rails.env.development?
    mount LetterOpenerWeb::Engine, at: "/letter_opener"
  end
  get "/up", to: "rails/health#show", as: :rails_health_check unless ENV["NO_HEALTH"]
  draw :missing
  resources :photos, only: :index, constraints: ->(request) { request.format == :json }
  get "about"
end
"#;

#[test]
fn lists_what_it_cannot_expand_and_keeps_conditions_as_written() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let (routes, unresolved) = evaluate(&application(GEMS_AND_RUBY, &inflections, &none)).unwrap();
    let reasons: Vec<(usize, &str)> = unresolved.iter().map(|u| (u.line, u.reason.as_str())).collect();
    assert_eq!(reasons.len(), 6, "{reasons:#?}");
    assert!(reasons[0].1.contains("`devise_for` isn't part of Rails' routing DSL"));
    assert!(reasons[1].1.contains("`authenticate`"));
    assert_eq!(reasons[2], (8, "Ruby the routes reader doesn't evaluate"));
    assert!(reasons[3].1.contains("computed"));
    assert_eq!(reasons[4], (16, "config/routes/missing.rb doesn't exist"));
    assert!(reasons[5].1.contains("controller isn't given"));
    type Listed = (String, Option<String>, Vec<String>, Vec<String>);
    let rows: Vec<Listed> = routes
        .iter()
        .map(|r| {
            (
                format!("{} {}", r.verbs.join("|"), r.path),
                r.name.clone(),
                r.conditions.clone(),
                r.constraints.clone(),
            )
        })
        .collect();
    assert_eq!(
        rows,
        [
            (
                "ANY /letter_opener".into(),
                Some("letter_opener_web".into()),
                vec!["if Rails.env.development?".into()],
                vec![]
            ),
            (
                "GET /up".into(),
                Some("rails_health_check".into()),
                vec!["unless ENV[\"NO_HEALTH\"]".into()],
                vec![]
            ),
            (
                "GET /photos".into(),
                Some("photos".into()),
                vec![],
                vec!["->(request) { request.format == :json }".into()]
            ),
        ]
    );
}

#[test]
fn lists_routes_by_path_with_their_endpoints_as_signatures() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let source = "Rails.application.routes.draw do\n  resources :photos, only: %i[index show]\n  get \"/old\", to: redirect(\"/photos\")\n  mount Blog::Engine => \"/blog\"\n  devise_for :users\nend\n";
    let (entities, unresolved) = projections_extractor_rails_routes::entities(&application(source, &inflections, &none)).unwrap();
    assert_eq!(unresolved, 1);
    let rows: Vec<(&str, &str, &str, &str)> = entities
        .iter()
        .map(|e| {
            (
                e["id"].as_str().unwrap(),
                e["kind"].as_str().unwrap(),
                e["label"].as_str().unwrap(),
                e["data"]["signature"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        rows,
        [
            ("route:web:/photos GET", "route", "GET /photos", "photos#index as photos"),
            ("route:web:/photos/:id GET", "route", "GET /photos/:id", "photos#show as photo"),
            ("route:web:/old GET", "route", "GET /old", "redirect(\"/photos\") as old"),
            ("mount:web:/blog", "mount", "/blog", "mount Blog::Engine as blog"),
            (
                "unresolved:web:web/config/routes.rb:devise_for :users",
                "unresolved",
                "devise_for :users",
                "`devise_for` isn't part of Rails' routing DSL (it may come from a gem), so its routes aren't expanded"
            ),
        ]
    );
    assert_eq!(entities[0]["evidence"][0]["location"]["line"], 2);
    // A route's verb is words and its path code; a mount is its path, code as undeclared.
    assert_eq!(
        entities[0]["labelParts"],
        serde_json::json!([{"text": "GET ", "format": "text"}, {"text": "/photos", "format": "code"}])
    );
    assert!(entities[3].get("labelParts").is_none() && entities[3].get("labelFormat").is_none());
}

#[test]
fn draws_route_files_from_the_routes_folder() {
    let inflections = Inflections::default();
    let read = |path: &str| {
        Ok((path == "web/config/routes/admin.rb").then(|| "namespace :admin do\n  resources :users, only: :index\nend\n".to_owned()))
    };
    let source = "Rails.application.routes.draw do\n  draw :admin\nend\n";
    let (routes, unresolved) = evaluate(&application(source, &inflections, &read)).unwrap();
    assert!(unresolved.is_empty());
    assert_eq!(routes[0].path, "/admin/users");
    assert_eq!((routes[0].source.as_str(), routes[0].line), ("web/config/routes/admin.rb", 2));
}

#[test]
fn records_computed_requirements_endpoints_and_constraint_objects_as_written() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let source = r#"Rails.application.routes.draw do
  root to: "home#index", protocol: (Rails.application.config.force_ssl ? "https://" : "http://"), as: "root"
  constraints DOMAINS do
    get "d", to: "d#show"
  end
  get "/old/*rest" => redirect { |params, _| "/new/#{params[:rest]}" }
  get "x", to: "x#show", as: SOME_NAME
end
"#;
    let (routes, unresolved) = evaluate(&application(source, &inflections, &none)).unwrap();
    assert_eq!(unresolved.len(), 1, "a computed name decides the route: {unresolved:#?}");
    assert_eq!(unresolved[0].line, 7);
    assert_eq!(
        routes[0].defaults,
        ["protocol: (Rails.application.config.force_ssl ? \"https://\" : \"http://\")"]
    );
    assert_eq!(
        (routes[1].path.as_str(), routes[1].constraints.as_slice()),
        ("/d", ["DOMAINS".to_owned()].as_slice())
    );
    assert!(routes[2].endpoint.as_deref().unwrap().starts_with("redirect { |params, _|"));
}

/// A block's constraints are recorded once, on a `scope` entity, so changing them modifies that scope, not every route
/// inside it, nor the scopes nested in it; a route keeps the constraints it or its resource declares.
#[test]
fn a_scope_s_constraints_are_recorded_once_on_the_scope() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let draw = |api: &str, admin: &str| {
        let source = format!(
            r#"Rails.application.routes.draw do
  constraints subdomain: "{api}" do
    resources :photos, only: %i[index show], constraints: {{ id: /\d+/ }} do
      constraints format: :json do
        get :preview, on: :member
      end
    end
    get "status", to: "status#show"
  end
  constraints subdomain: "{admin}" do
    namespace :admin, constraints: {{ ip: /10\./ }} do
      resources :users, only: :index
    end
  end
  get "about", to: "pages#about"
end
"#
        );
        projections_extractor_rails_routes::entities(&application(&source, &inflections, &none))
            .unwrap()
            .0
    };
    let before = draw("api", "admin");
    let row = |entities: &[Value], id: &str| {
        let entity = entities
            .iter()
            .find(|e| e["id"] == id)
            .unwrap_or_else(|| panic!("{id}: {entities:#?}"));
        (
            entity["data"]["signature"].as_str().unwrap().to_owned(),
            entity["data"]["scope"].clone(),
            entity["evidence"][0]["location"]["line"].as_u64().unwrap(),
        )
    };
    let scopes: Vec<(&str, &str)> = before
        .iter()
        .filter(|e| e["kind"] == "scope")
        .map(|e| (e["id"].as_str().unwrap(), e["label"].as_str().unwrap()))
        .collect();
    // Every constrained block, in the order they're declared: a `constraints` block by its path and keys, the second
    // with the same keys at `/` numbered after the first, and a namespace by its path.
    assert_eq!(
        scopes,
        [
            ("scope:web:/ subdomain", "/"),
            ("scope:web:/photos format", "/photos"),
            ("scope:web:/ subdomain #2", "/"),
            ("scope:web:/admin", "/admin"),
        ]
    );
    assert_eq!(
        row(&before, "scope:web:/ subdomain"),
        ("constraints subdomain: \"api\"".into(), Value::Null, 2)
    );
    assert_eq!(
        row(&before, "scope:web:/admin"),
        ("constraints ip: /10\\./".into(), "scope:web:/ subdomain #2".into(), 11)
    );
    // A resource's constraint stays its routes' own, inside a constrained block too.
    assert_eq!(
        row(&before, "route:web:/photos/:id GET"),
        (
            "photos#show as photo constraints id: /\\d+/".into(),
            "scope:web:/ subdomain".into(),
            3
        )
    );
    assert_eq!(
        row(&before, "route:web:/photos/:id/preview GET"),
        (
            "photos#preview as preview_photo constraints id: /\\d+/".into(),
            "scope:web:/photos format".into(),
            5
        )
    );
    assert_eq!(
        row(&before, "route:web:/status GET"),
        ("status#show as status".into(), "scope:web:/ subdomain".into(), 8)
    );
    assert_eq!(row(&before, "route:web:/admin/users GET").1, Value::from("scope:web:/admin"));
    assert_eq!(row(&before, "route:web:/about GET").1, Value::Null);
    // A new subdomain changes its scope alone, not the routes or scopes inside it.
    let changed = |after: Vec<Value>| -> Vec<String> {
        assert_eq!(before.len(), after.len());
        before
            .iter()
            .zip(&after)
            .filter(|(old, new)| old != new)
            .map(|(old, _)| old["id"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(changed(draw("api2", "admin")), ["scope:web:/ subdomain"]);
    assert_eq!(changed(draw("api", "staff")), ["scope:web:/ subdomain #2"]);
}

/// A scope's ID comes from what it is, not where it's declared: a `constraints` block is identified by its path and the
/// keys it constrains (or a constraint object), a `scope`, `namespace` or `controller` block by its path. Wrapping the
/// routes in a new constrained block, or adding a block before the others, leaves every other scope's ID as it was.
#[test]
fn a_new_constrained_block_keeps_the_other_scopes_ids() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let draw = |outer: &str, first: &str| {
        let source = format!(
            r#"Rails.application.routes.draw do
  scope format: "html"{outer} do
{first}    constraints id: DOMAINS do
      get "/domains/:id" => "domains#show"
    end
    constraints identifier: ORIGINS do
      get "/origins/:identifier" => "origins#show"
    end
    constraints AdminConstraint.new(role: :admin) do
      get "/admin" => "admin#index"
    end
    namespace :mod do
      constraints id: DOMAINS do
        patch "/domains/:id" => "domains#update"
      end
    end
    get "/~:user" => "users#show"
  end
end
"#
        );
        projections_extractor_rails_routes::entities(&application(&source, &inflections, &none))
            .unwrap()
            .0
    };
    let scopes = |entities: &[Value]| -> Vec<(String, Value)> {
        entities
            .iter()
            .filter(|e| e["kind"] == "scope")
            .map(|e| (e["id"].as_str().unwrap().to_owned(), e["data"]["scope"].clone()))
            .collect()
    };
    let before = draw("", "");
    assert_eq!(
        scopes(&before),
        [
            ("scope:web:/ id".into(), Value::Null),
            ("scope:web:/ identifier".into(), Value::Null),
            ("scope:web:/ AdminConstraint.new".into(), Value::Null),
            ("scope:web:/mod id".into(), Value::Null),
        ]
    );
    // An enclosing constrained block and a new `constraints` block before the others: each existing scope keeps its
    // ID, now inside the new block.
    let after = draw(
        ",\n    constraints: {\n      user: USERNAME\n    }",
        "    constraints format: :json do\n      get \"/feed\" => \"feeds#show\"\n    end\n",
    );
    let outer = Value::from("scope:web:/");
    assert_eq!(
        scopes(&after),
        [
            ("scope:web:/".into(), Value::Null),
            ("scope:web:/ format".into(), outer.clone()),
            ("scope:web:/ id".into(), outer.clone()),
            ("scope:web:/ identifier".into(), outer.clone()),
            ("scope:web:/ AdminConstraint.new".into(), outer.clone()),
            ("scope:web:/mod id".into(), outer.clone()),
        ]
    );
    // Each existing scope's constraints stay its own, not another's.
    let constraints = |entities: &[Value], id: &str| entities.iter().find(|e| e["id"] == id).unwrap()["data"]["constraints"].clone();
    for id in [
        "scope:web:/ id",
        "scope:web:/ identifier",
        "scope:web:/ AdminConstraint.new",
        "scope:web:/mod id",
    ] {
        assert_eq!(constraints(&before, id), constraints(&after, id), "{id}");
    }
    // A route in an existing block still names that block.
    let scope_of = |entities: &[Value]| entities.iter().find(|e| e["id"] == "route:web:/admin GET").unwrap()["data"]["scope"].clone();
    assert_eq!(scope_of(&before), Value::from("scope:web:/ AdminConstraint.new"));
    assert_eq!(scope_of(&after), scope_of(&before));
    // A key the enclosing block gains, or a new value for a block's key, changes no scope's ID.
    let ids = |entities: &[Value]| -> Vec<String> { scopes(entities).into_iter().map(|(id, _)| id).collect() };
    let grown = draw(
        ",\n    constraints: {\n      page: /\\d+/,\n      user: USERNAME\n    }",
        "    constraints format: :xml do\n      get \"/feed\" => \"feeds#show\"\n    end\n",
    );
    assert_eq!(ids(&grown), ids(&after));
}

/// A scope's shared requirements reach only the routes with those segments, as Rails applies them, so editing one key of
/// a shared `constraints:` hash modifies the scope and the routes with that segment, not every route in the block.
#[test]
fn a_shared_constraints_hash_constrains_only_the_segments_each_route_has() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let draw = |user: &str, shared_id: bool, extra: &str| {
        let (shared_id, resource_id) = if shared_id {
            (" id: /\\d+/,", "")
        } else {
            ("", ", constraints: {id: /\\d+/}")
        };
        let source = format!(
            r#"Rails.application.routes.draw do
  scope format: "html",
    constraints: {{
      page: /\d+/,{shared_id}
      user: {user},{extra}
      subdomain: "www"
    }} do
    resources :stories, only: %i[index show]{resource_id}
    get "/page/:page" => "home#index"
    get "/~:user" => "users#show", :as => "user"
    get "/~:user/page/:page" => "users#show"
    get "/about" => "about#index"
  end
end
"#
        );
        projections_extractor_rails_routes::entities(&application(&source, &inflections, &none))
            .unwrap()
            .0
    };
    let before = draw("USERNAME", false, "");
    let signature = |entities: &[Value], id: &str| {
        let entity = entities
            .iter()
            .find(|e| e["id"] == id)
            .unwrap_or_else(|| panic!("{id}: {entities:#?}"));
        (
            entity["data"]["signature"].as_str().unwrap().to_owned(),
            entity["data"]["scope"].clone(),
        )
    };
    let scope = Value::from("scope:web:/");
    // Each route lists the requirements of its own segments, in path order; the subdomain stays the scope's.
    assert_eq!(
        signature(&before, "route:web:/~:user/page/:page GET"),
        ("users#show constraints user: USERNAME, page: /\\d+/".into(), scope.clone())
    );
    assert_eq!(
        signature(&before, "route:web:/about GET"),
        ("about#index as about".into(), scope.clone())
    );
    // A resource's requirement for `:id` doesn't reach its index, which has no `:id`, as Rails drops it there.
    assert_eq!(
        signature(&before, "route:web:/stories GET"),
        ("stories#index as stories".into(), scope.clone())
    );
    assert_eq!(
        signature(&before, "route:web:/stories/:id GET"),
        ("stories#show as story constraints id: /\\d+/".into(), scope.clone())
    );
    assert_eq!(
        signature(&before, "scope:web:/").0,
        "constraints page: /\\d+/, user: USERNAME, subdomain: \"www\""
    );
    let changed = |after: Vec<Value>| -> Vec<String> {
        assert_eq!(before.len(), after.len());
        before
            .iter()
            .zip(&after)
            .filter(|(old, new)| old != new)
            .map(|(old, _)| old["id"].as_str().unwrap().to_owned())
            .collect()
    };
    // Editing one key modifies the scope and the routes with that segment.
    assert_eq!(
        changed(draw("Users::NAME", false, "")),
        ["scope:web:/", "route:web:/~:user GET", "route:web:/~:user/page/:page GET"]
    );
    // A key no route has a segment for modifies the scope alone.
    assert_eq!(changed(draw("USERNAME", false, " code: /\\w+/,")), ["scope:web:/"]);
    // Moving an identical requirement from a resource into the shared hash (on the same line) leaves its routes as they
    // were.
    assert_eq!(changed(draw("USERNAME", true, "")), ["scope:web:/"]);
}

/// As Rails' `nested_options`, a resource's parameter requirement constrains its nested routes' parent parameter.
#[test]
fn a_nested_resource_takes_its_parent_s_parameter_requirement() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let source = r#"Rails.application.routes.draw do
  resources :posts, only: [], constraints: { id: /\d+/ } do
    resources :comments, only: :index
  end
  resources :tags, only: [], param: :slug, constraints: { slug: /[a-z]+/ } do
    resources :stories, only: :index
  end
  resources :users, only: [], constraints: { id: USER_ID } do
    resources :hats, only: :index
  end
end
"#;
    let (routes, unresolved) = evaluate(&application(source, &inflections, &none)).unwrap();
    assert!(unresolved.is_empty(), "{unresolved:#?}");
    let rows: Vec<(&str, Vec<String>)> = routes.iter().map(|r| (r.path.as_str(), r.listed_constraints.clone())).collect();
    assert_eq!(
        rows,
        [
            ("/posts/:post_id/comments", vec!["post_id: /\\d+/".to_owned()]),
            ("/tags/:tag_slug/stories", vec!["tag_slug: /[a-z]+/".to_owned()]),
            // Only a regular expression is taken over, as in Rails.
            ("/users/:user_id/hats", vec![]),
        ]
    );
}

/// Which declaration of a key wins, as Rails merges them: an explicit `:format` segment takes a block's requirement, a
/// route's `constraints:` hash wins over its own shorthand, and a block's request constraint overrides its resource's.
#[test]
fn the_winning_declaration_of_a_constraint_is_the_one_listed() {
    let inflections = Inflections::default();
    let none = |_: &str| Ok(None);
    let draw = |www: &str| {
        let source = format!(
            r#"Rails.application.routes.draw do
  constraints format: /json/ do
    get "/reports/:format", to: "reports#show", format: false
  end
  get "/:id", to: "posts#show", id: /[a-z]+/, constraints: {{ id: /\d+/ }}
  resources :photos, only: [], constraints: {{ subdomain: "{www}" }} do
    constraints subdomain: "admin" do
      get :search, on: :collection
    end
  end
end
"#
        );
        projections_extractor_rails_routes::entities(&application(&source, &inflections, &none))
            .unwrap()
            .0
    };
    let before = draw("www");
    let signature = |id: &str| {
        before.iter().find(|e| e["id"] == id).unwrap_or_else(|| panic!("{id}: {before:#?}"))["data"]["signature"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    assert_eq!(
        signature("route:web:/reports/:format GET"),
        "reports#show constraints format: /json/"
    );
    assert_eq!(signature("route:web:/:id GET"), "posts#show constraints id: /\\d+/");
    assert_eq!(signature("route:web:/photos/search GET"), "photos#search as search_photos");
    // The overridden subdomain isn't in effect, so changing it modifies nothing.
    let after = draw("staff");
    assert_eq!(before, after);
}

#[test]
fn discovered_or_declared_routes_files_are_the_subject_and_a_revision_without_them_is_absent() {
    use projections_extractor_sdk::testing;
    let root = tempfile::tempdir().unwrap();
    fs::create_dir_all(root.path().join("web/config")).unwrap();
    fs::write(root.path().join("web/config/routes.rb"), "Rails.application.routes.draw do\nend\n").unwrap();
    let run = |inputs: Value| {
        let definition = serde_json::json!({"id": "routes", "extractor": "rails-routes", "inputs": inputs});
        testing::extract(
            &testing::context(root.path(), definition),
            projections_extractor_rails_routes::collect,
        )
        .unwrap()
    };
    let discovered = run(serde_json::json!({}));
    assert_eq!(discovered["presence"], "present");
    assert!(discovered.get("missingInputs").is_none());
    let declared = run(serde_json::json!({"routes": ["web/config/routes.rb", "api/config/routes.rb"]}));
    assert_eq!(declared["presence"], "present");
    assert_eq!(declared["missingInputs"], serde_json::json!(["api/config/routes.rb"]));
    let absent = run(serde_json::json!({"routes": "api/config/routes.rb"}));
    assert_eq!(absent["presence"], "absent");
}
