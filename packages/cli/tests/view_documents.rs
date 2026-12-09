//! `projections view` with saved documents (`--document`): a saved comparison or extraction shown with no repository,
//! its custom renderer from a projections folder, and the errors that say what's missing.

use std::{fs, path::Path, process::Command, time::Duration};

use projections_cli::view::client;
use serde_json::Value;

fn git(root: &Path, arguments: &[&str]) {
    let output = Command::new("git")
        .args(["--no-pager", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false"])
        .args(["-c", "user.name=Viewer Fixture", "-c", "user.email=fixture@example.invalid"])
        .args(arguments)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .current_dir(root)
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
}

/// Stand-ins for the Inspector's assets: the viewer serves them, and nothing here runs them.
fn assets(root: &Path) {
    fs::create_dir_all(root.join("engine")).unwrap();
    fs::write(root.join("mount.js"), "export {};").unwrap();
    fs::write(root.join("mount.css"), "body{margin:0}").unwrap();
    for name in ["worker-entry.js", "wasm-transport.js", "transport.js"] {
        fs::write(root.join("engine").join(name), "export {};").unwrap();
    }
    fs::write(root.join("engine/engine.wasm"), b"\0asm\x01\0\0\0").unwrap();
}

const BUNDLE: &str = ".github/projections/packages/renderer/dist";

/// A trial's run folder: `documents/` saved from a repository at two commits (a comparison and one revision of the
/// `packages` projection, whose renderer is custom, and a comparison of `map`, whose renderer is built in), and
/// `projections/`, its definitions and the custom renderer's built bundle. The repository is gone afterwards.
fn run_folder(root: &Path) -> std::path::PathBuf {
    let repo = root.join("repo");
    let definitions = repo.join(".github/projections");
    fs::create_dir_all(repo.join(BUNDLE)).unwrap();
    fs::create_dir_all(repo.join("packages/a")).unwrap();
    fs::write(
        repo.join("package.json"),
        r#"{"name": "root", "private": true, "workspaces": ["packages/*"]}"#,
    )
    .unwrap();
    fs::write(repo.join("packages/a/package.json"), r#"{"name": "a", "version": "1.0.0"}"#).unwrap();
    fs::write(
        definitions.join("packages.json"),
        format!(
            r#"{{"id": "packages", "title": "Packages", "extractor": "workspace-dependencies", "renderer": {{"bundle": "{BUNDLE}"}}}}"#
        ),
    )
    .unwrap();
    fs::write(
        definitions.join("map.json"),
        r#"{"id": "map", "title": "Package map", "extractor": "workspace-dependencies", "renderer": "dependencies"}"#,
    )
    .unwrap();
    fs::write(
        repo.join(BUNDLE).join("index.html"),
        "<!doctype html><title>custom packages</title>",
    )
    .unwrap();
    fs::write(repo.join(BUNDLE).join("renderer.json"), r#"{"schemas": ["dependencies/v0"]}"#).unwrap();
    git(&repo, &["init", "--quiet", "--initial-branch=main"]);
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "--quiet", "-m", "Start"]);
    fs::write(repo.join("packages/a/package.json"), r#"{"name": "a", "version": "2.0.0"}"#).unwrap();
    git(&repo, &["commit", "--quiet", "-am", "Bump a"]);
    let run = root.join("run");
    fs::create_dir_all(run.join("documents")).unwrap();
    for (name, arguments) in [
        ("packages.json", &["compare", "HEAD~1..HEAD", "-p", "packages", "--json"][..]),
        ("packages.head.json", &["show", "HEAD", "-p", "packages", "--json"][..]),
        ("map.json", &["compare", "HEAD~1..HEAD", "-p", "map", "--json"][..]),
    ] {
        let output = Command::new(env!("CARGO_BIN_EXE_projections"))
            .arg("-C")
            .arg(&repo)
            .args(arguments)
            .output()
            .unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        fs::write(run.join("documents").join(name), &output.stdout).unwrap();
    }
    copy(&definitions, &run.join("projections"));
    fs::remove_dir_all(&repo).unwrap();
    run
}

fn copy(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        if entry.file_type().unwrap().is_dir() {
            copy(&entry.path(), &to.join(entry.file_name()));
        } else {
            fs::copy(entry.path(), to.join(entry.file_name())).unwrap();
        }
    }
}

/// A raw `GET` of a server-relative `path`, for its headers.
fn raw(url: &str, path: &str) -> String {
    use std::io::{Read, Write};
    let address = url.trim_start_matches("http://").split('/').next().unwrap();
    let mut stream = std::net::TcpStream::connect(address).unwrap();
    write!(stream, "GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n").unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    answer
}

#[test]
fn saved_documents_show_without_a_repository() {
    let root = tempfile::tempdir().unwrap();
    // Outside any Git repository: a temporary directory, not this checkout's target.
    let root = root.path().canonicalize().unwrap();
    assets(&root.join("assets"));
    let run = run_folder(&root);
    let projections = |arguments: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_projections"))
            .arg("-C")
            .arg(&run)
            .args(arguments)
            .env("PROJECTIONS_CACHE_DIR", root.join("cache"))
            .env("PROJECTIONS_INSPECTOR_ASSETS", root.join("assets"))
            .stdin(std::process::Stdio::null())
            .output()
            .unwrap()
    };
    let shown = |arguments: &[&str]| {
        let output = projections(arguments);
        assert!(
            output.status.success(),
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let text = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str::<Value>(text.trim().lines().last().unwrap()).unwrap()
    };
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let get = |url: &str, path: &str| {
        runtime
            .block_on(client::request(
                client::Endpoint::page(url),
                "GET",
                path,
                None,
                Duration::from_secs(10),
            ))
            .unwrap()
    };

    // A built-in renderer: the CLI's own. The viewer starts here, though no repository is.
    let built_in = shown(&["view", "show", "--document", "documents/map.json", "--json"]);
    let url = built_in["url"].as_str().unwrap().to_owned();
    let state = get(&url, "view/state").json().unwrap();
    assert_eq!(
        (state["projection"].as_str(), state["compared"].as_str()),
        (Some("map"), Some("Saved comparison"))
    );
    let key = state["document"].as_str().unwrap().to_owned();
    let served = get(&url, &format!("documents/{key}/api/document")).json().unwrap();
    assert_eq!(served["document"]["format"], "projections.comparison");
    assert!(get(&url, &format!("documents/{key}/api/renderers")).json().unwrap()["customRendererBase"].is_null());
    // Nothing runs for a document: its service has no jobs.
    let job = runtime
        .block_on(client::request(
            client::Endpoint::page(&url),
            "POST",
            &format!("documents/{key}/api/jobs"),
            Some(&serde_json::json!({})),
            Duration::from_secs(10),
        ))
        .unwrap();
    assert_eq!(job.status, 403);

    // A custom renderer, from the projections folder beside the documents, in a named viewer beside the default one.
    let custom = shown(&[
        "view",
        "show",
        "--document",
        "documents/packages.json",
        "--viewer",
        "custom",
        "--json",
    ]);
    assert_eq!(custom["url"].as_str().unwrap(), format!("{url}?viewer=custom"));
    let state = get(&url, "view/state?viewer=custom").json().unwrap();
    let key = state["document"].as_str().unwrap().to_owned();
    let base = get(&url, &format!("documents/{key}/api/renderers")).json().unwrap()["customRendererBase"]
        .as_str()
        .unwrap()
        .to_owned();
    let token = url.trim_end_matches('/').rsplit('/').next().unwrap();
    assert!(base.starts_with(&format!("/{token}/documents/{key}/custom-renderers/")), "{base}");
    let frame = get(
        &url,
        &format!("{}working-tree/packages/index.html", base.trim_start_matches(&format!("/{token}/"))),
    );
    assert_eq!(frame.status, 200);
    assert!(String::from_utf8_lossy(&frame.body).contains("custom packages"));
    // It runs as any renderer does: sandboxed, with no network.
    let answer = raw(&url, &format!("{}working-tree/packages/index.html", base));
    let policy = answer
        .lines()
        .find(|line| line.to_ascii_lowercase().starts_with("content-security-policy:"))
        .unwrap();
    assert!(
        policy.contains("sandbox allow-scripts") && policy.contains("connect-src 'none'"),
        "{policy}"
    );
    // Only the document's own renderer, and only its two files.
    let other = get(
        &url,
        &format!("{}working-tree/map/index.html", base.trim_start_matches(&format!("/{token}/"))),
    );
    assert_eq!(other.status, 404);

    // A canvas reopening its viewer names only the viewer: it keeps showing the document.
    shown(&["view", "show", "--viewer", "custom", "--json"]);
    assert_eq!(
        get(&url, "view/state?viewer=custom").json().unwrap()["document"].as_str(),
        Some(key.as_str())
    );

    // current_view says it is a document, and where its renderer came from.
    let current = projections(&["view", "current", "--viewer", "custom", "--json"]);
    let current: Value = serde_json::from_slice(&current.stdout).unwrap();
    assert_eq!(current["document"]["format"], "projections.comparison");
    // By component: Windows spells them with backslashes.
    assert!(Path::new(current["document"]["renderer"]["bundle"].as_str().unwrap()).ends_with("packages/renderer/dist"));
    assert!(Path::new(current["document"]["path"].as_str().unwrap()).ends_with("documents/packages.json"));
    // One revision (`show --json`), with the folder named explicitly; refresh reads it again under a new key.
    let folder = run.join("projections").to_string_lossy().into_owned();
    shown(&[
        "view",
        "show",
        "--document",
        "documents/packages.head.json",
        "--projections",
        &folder,
        "--viewer",
        "one",
        "--json",
    ]);
    let before = get(&url, "view/state?viewer=one").json().unwrap();
    assert_eq!(before["compared"], "Saved extraction");
    assert!(before["before"].is_null());
    let refreshed = projections(&["view", "refresh", "--viewer", "one"]);
    assert!(refreshed.status.success(), "{}", String::from_utf8_lossy(&refreshed.stderr));
    assert!(String::from_utf8_lossy(&refreshed.stdout).contains("Read the document again"));
    let after = get(&url, "view/state?viewer=one").json().unwrap();
    assert_ne!(before["document"], after["document"]);
    assert_eq!(
        get(&url, &format!("documents/{}/api/document", before["document"].as_str().unwrap())).status,
        404
    );

    // What can't be shown says why, and how to supply what's missing.
    let failed = |arguments: &[&str]| {
        let output = projections(arguments);
        assert!(!output.status.success());
        format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        )
    };
    fs::copy(run.join("documents/packages.json"), root.join("elsewhere.json")).unwrap();
    let elsewhere = root.join("elsewhere.json").to_string_lossy().into_owned();
    let missing = failed(&["view", "show", "--document", &elsewhere]);
    assert!(
        missing.contains("custom renderer") && missing.contains("--projections DIR"),
        "{missing}"
    );
    fs::write(root.join("broken.json"), "{\"format\": ").unwrap();
    let broken = failed(&["view", "show", "--document", &root.join("broken.json").to_string_lossy()]);
    assert!(broken.contains("Can't show") && broken.contains("broken.json"), "{broken}");
    fs::write(root.join("other.json"), r#"{"name": "not a document"}"#).unwrap();
    let unrelated = failed(&["view", "show", "--document", &root.join("other.json").to_string_lossy()]);
    assert!(
        unrelated.contains("projections.extraction or projections.comparison"),
        "{unrelated}"
    );
    // Without a repository, only documents.
    let live = failed(&["view", "show", "-p", "map"]);
    assert!(live.contains("saved documents only"), "{live}");

    let stopped = projections(&["view", "stop"]);
    assert!(stopped.status.success(), "{}", String::from_utf8_lossy(&stopped.stderr));
}
