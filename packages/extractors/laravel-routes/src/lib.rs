//! Laravel routes: the route table a Laravel application's route files declare, read without PHP, Composer or booting
//! the application.
//!
//! The application's routing registration (`withRouting` in Laravel 11's `bootstrap/app.php`, or an older
//! application's `RouteServiceProvider`) says which files in `routes/` are read, under which middleware group and
//! prefix. Each file is evaluated as Laravel's router evaluates it, so `Route::get` and the other verbs, groups with
//! their prefixes, names, middleware, controllers, domains and constraints, and `Route::resource`, `apiResource` and
//! `singleton` (with `only`, `except`, `names`, `parameters`, nesting and `shallow`) expand to the routes
//! `php artisan route:list` prints, each with the middleware it goes through. The middleware groups, aliases and
//! settings the application configures are listed too. Anything that needs the running application is listed as
//! unresolved rather than guessed.

mod bootstrap;
mod build;
mod middleware;
mod resources;
mod route;
mod router;

pub use build::{entities, signature};
pub use resources::{Resource, expand};
pub use route::{Action, Group, Middleware, Route, Unresolved};

use anyhow::Result;
use projections_extractor_php_support::laravel;
use projections_extractor_sdk::{Context, Descriptor, Trust, text};
use serde_json::{Value, json};

pub const ID: &str = "laravel-routes";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Laravel routes",
        description: "A Laravel application's routes: each route's verbs, path, controller action, name and middleware",
        schema: "api/v0",
        renderer: "api",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "application": "The Laravel application's directory; otherwise every application whose composer.json requires laravel/framework",
        }),
        template_inputs: None,
        template_execution: None,
        detects: &["routes/*.php", "**/routes/*.php"],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    const FILES: [&str; 4] = [
        "routes/**",
        "bootstrap/app.php",
        "app/Providers/RouteServiceProvider.php",
        "app/Http/Kernel.php",
    ];
    match path(inputs, "application") {
        Some(application) => under(&application, &FILES),
        None => {
            let anywhere: Vec<String> = FILES.iter().map(|file| format!("**/{file}")).collect();
            under(".", &anywhere.iter().map(String::as_str).collect::<Vec<_>>())
        }
    }
}

const LIMITATIONS: [&str; 5] = [
    "The routes the application's route files declare, read statically: routes a package registers (Auth::routes(), Fortify, Folio pages, broadcasting) and routes built from computed values are listed as unresolved, not expanded; a foreach over a literal list is expanded.",
    "The route files read are those bootstrap/app.php's withRouting or a RouteServiceProvider registers, under their middleware group and prefix (Laravel's web and api defaults when neither is found); other files in routes/ (but console.php and channels.php) are read without a group's attributes and listed in metadata.applications as unregistered.",
    "Conditions such as `if (app()->environment('local'))` are recorded as written, not evaluated: a route under one is listed with it.",
    "Middleware is listed as declared (group names, aliases and classes), not expanded into the members of Laravel's default web and api groups; the changes bootstrap/app.php's withMiddleware or app/Http/Kernel.php makes to them are their own entities.",
    "Routes are listed by path, not in the order Laravel matches them; Route::resourceVerbs, model bindings and implicit enum bindings aren't read.",
];

/// What reading one application found.
pub struct Application {
    /// Its directory: `""` or ending in `/`.
    pub root: String,
    /// Where it registers its routes.
    pub registration: &'static str,
    pub routes: Vec<Route>,
    pub middleware: Vec<Middleware>,
    pub unresolved: Vec<Unresolved>,
    /// Each route file read, and whether the registration reached it.
    pub files: Vec<(String, bool)>,
}

/// Reads the application at `root` among `files` (repository-relative and sorted); `read` gives a file's contents.
pub fn read_application(root: &str, files: &[String], read: &dyn Fn(&str) -> Option<String>) -> Application {
    let mut router = router::Router::new(root, read);
    let registration = bootstrap::register(&mut router, files);
    let mut read = router.finish();
    read.routes.sort_by(|a, b| (&a.path, &a.verbs).cmp(&(&b.path, &b.verbs)));
    Application {
        root: root.to_owned(),
        registration,
        routes: read.routes,
        middleware: read.middleware.0,
        unresolved: read.unresolved,
        files: read.files,
    }
}

/// Whether an application has route files to read.
fn has_routes(files: &[String], root: &str) -> bool {
    files.iter().any(|file| {
        file.strip_prefix(root)
            .and_then(|rest| rest.strip_prefix("routes/"))
            .is_some_and(|name| !name.contains('/') && name.ends_with(".php"))
    })
}

pub fn collect(cx: &Context) -> Result<Value> {
    let (files, definition) = (cx.files()?, cx.definition());
    let read = |path: &str| -> Option<String> {
        files.binary_search_by(|f| f.as_str().cmp(path)).ok()?;
        cx.read_source(path).ok()
    };
    let roots: Vec<String> = match definition["inputs"].get("application") {
        Some(value) => {
            let root = text(value, "inputs.application")?.trim_matches('/').trim_start_matches("./");
            vec![if root.is_empty() || root == "." {
                String::new()
            } else {
                format!("{root}/")
            }]
        }
        None => laravel::applications(files, &read),
    };
    let anchor = match definition["inputs"].get("application") {
        Some(_) => format!("{}routes/*.php", roots.first().map_or("", String::as_str)),
        None => "**/routes/*.php".to_owned(),
    };
    let roots: Vec<String> = roots.into_iter().filter(|root| has_routes(files, root)).collect();
    let listed: Vec<String> = files
        .iter()
        .filter(|file| {
            roots
                .iter()
                .any(|root| file.strip_prefix(root.as_str()).is_some_and(|f| f.starts_with("routes/")))
        })
        .cloned()
        .collect();
    // A revision before the application had routes has none.
    cx.subject_matches(&anchor, &listed)?;
    let applications: Vec<Application> = roots.iter().map(|root| read_application(root, files, &read)).collect();
    let mut entities = Vec::new();
    let mut unresolved = 0;
    for application in &applications {
        let app = application.root.trim_end_matches('/');
        unresolved += application.unresolved.len();
        entities.extend(build::entities(
            app,
            &application.routes,
            &application.middleware,
            &application.unresolved,
        ));
        for (file, registered) in &application.files {
            if !registered {
                cx.diagnose(&format!(
                    "{file} isn't registered by {}; its routes are read without a group's middleware or prefix",
                    application.registration
                ));
            }
        }
    }
    if unresolved > 0 {
        cx.diagnose(&format!(
            "{unresolved} routing declarations weren't expanded; they are listed as unresolved entities"
        ));
    }
    let described: Vec<Value> = applications
        .iter()
        .map(|application| {
            let files: Vec<Value> = application
                .files
                .iter()
                .map(|(file, registered)| json!({"file": file, "registered": registered}))
                .collect();
            json!({
                "path": application.root.trim_end_matches('/'),
                "registration": application.registration,
                "files": files,
            })
        })
        .collect();
    Ok(json!({
        "protocolVersion": 0,
        "schema": "api/v0",
        "entities": entities,
        "relationships": [],
        "metadata": {
            "framework": "laravel",
            "authority": "Laravel route files, evaluated statically by Projections",
            "applications": described,
            "unresolved": unresolved,
            "limitations": LIMITATIONS,
        },
    }))
}
