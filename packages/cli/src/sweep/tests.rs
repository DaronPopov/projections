use super::{Cache, number};
use serde_json::json;
use std::sync::Arc;

#[test]
fn the_cache_drops_its_oldest_extractions_first() {
    let cache = Cache::default();
    for key in ["a", "b", "c"] {
        cache.insert_bounded(key.to_owned(), Arc::new(json!(key)), 2);
    }
    assert!(cache.get("a").is_none());
    assert_eq!(cache.get("c").as_deref(), Some(&json!("c")));
    // Replacing a key keeps one entry for it.
    cache.insert_bounded("b".to_owned(), Arc::new(json!("B")), 2);
    assert_eq!(cache.get("b").as_deref(), Some(&json!("B")));
    assert_eq!(cache.get("c").as_deref(), Some(&json!("c")));
}

#[test]
fn pull_request_numbers_come_from_messages() {
    assert_eq!(number("Merge pull request #42 from acme/feature", true), Some(42));
    assert_eq!(number("Add exports (#17)", false), Some(17));
    assert_eq!(number("Run reports earlier", false), None);
    // Only the merged pull request counts, never one or an issue the title mentions.
    assert_eq!(number("Fix the proxy (regression from #8284) (#8400)", false), Some(8400));
    assert_eq!(number("issue #2584: keep owners sorted", false), None);
    assert_eq!(number("Revert \"Add exports (#17)\"", false), None);
    assert_eq!(number("Revert \"Add exports (#17)\" (#19)", false), Some(19));
    assert_eq!(number("Close #12 and #13", false), None);
    assert_eq!(number("Merge pull request #42", true), Some(42));
    assert_eq!(number("Merge pull request #x from acme/feature", true), None);
    // A squash merge of a pull request titled like a merge commit is the squash's pull request.
    assert_eq!(number("Merge pull request #42 from acme/feature (#99)", false), Some(99));
    // A merge of GitHub's pull ref, by exactly that shape; other branch names are no pull request.
    assert_eq!(number("Merge remote-tracking branch 'upstream/pull/7156'", true), Some(7156));
    assert_eq!(number("Merge remote-tracking branch 'origin/pull/12' into main", true), Some(12));
    assert_eq!(number("Merge remote-tracking branch 'origin/pull/12-fix'", true), None);
    assert_eq!(number("Merge remote-tracking branch 'origin/feature/pull/12'", true), None);
    assert_eq!(number("Merge remote-tracking branch 'pull/12'", true), None);
    assert_eq!(number("Merge remote-tracking branch 'origin/pull/12' and more", true), None);
    assert_eq!(number("Merge remote-tracking branch 'upstream/pull/7156'", false), None);
}

#[test]
fn merged_pull_requests_are_titled_by_their_own_title() {
    let none = || None;
    assert_eq!(
        super::title("Merge pull request #4 from a/b", "Add posts\n\nMore", true, none),
        "Add posts"
    );
    assert_eq!(
        super::title("Merge pull request #4 from a/b", "", true, none),
        "Merge pull request #4 from a/b"
    );
    assert_eq!(super::title("Add posts (#4)", "Body", false, none), "Add posts (#4)");
    // A merge that says only what it merged is titled by the commit it merged in.
    let merged = || Some("Fix the layer switcher\n".to_owned());
    assert_eq!(
        super::title("Merge remote-tracking branch 'upstream/pull/7156'", "", true, merged),
        "Fix the layer switcher"
    );
    assert_eq!(
        super::title("Merge pull request #4 from a/b", "Add posts", true, merged),
        "Add posts"
    );
    // A merge titled in words keeps its title.
    assert_eq!(
        super::title("Merge authentication and billing fixes", "", true, merged),
        "Merge authentication and billing fixes"
    );
}

#[test]
fn squash_history_with_a_few_old_merges_sweeps_its_commits() {
    let change = |kind: &'static str| super::Change {
        before: "a".into(),
        after: "b".into(),
        title: String::new(),
        number: None,
        kind,
        date: String::new(),
    };
    let squashed: Vec<_> = (0..20).map(|_| change("commit")).collect();
    assert!(!super::merges_dominate(&squashed));
    let mut mixed = squashed.clone();
    mixed[3] = change("merge");
    assert!(!super::merges_dominate(&mixed), "one merge among recent squashes");
    let merged: Vec<_> = (0..20)
        .map(|index| change(if index % 4 == 0 { "commit" } else { "merge" }))
        .collect();
    assert!(super::merges_dominate(&merged), "a branch that takes changes by merging");
}

#[test]
fn failed_cells_keep_the_end_of_the_extractors_stderr() {
    assert_eq!(super::run::tail("short", 10), "short");
    let long = format!("{}é{}", "a".repeat(10), "z".repeat(5));
    // The cut lands inside `é`, so it moves to the next character.
    assert_eq!(super::run::tail(&long, 6), "…zzzzz");
    let change = super::Change {
        before: "a0".into(),
        after: "a1".into(),
        title: String::new(),
        number: Some(7),
        kind: "commit",
        date: String::new(),
    };
    let rows = vec![json!({"projection": "api", "status": "ready"})];
    let cells = vec![json!({"projection": "api", "before": "a0", "after": "a1", "status": "failed",
        "error": "Extractor api exited with exit status: 1", "stderr": "one\ntwo\nthree\nfour\nfive\nsix\nTypeError: x is undefined"})];
    let text = super::text(&[change], &rows, &cells);
    // The reason ends the summary line, the lines before it under it.
    assert!(text.contains("failed on 1: TypeError: x is undefined\n"), "{text}");
    assert!(text.contains("      six\n") && !text.contains("      TypeError"), "{text}");
    assert!(!text.contains("      two\n"), "only the last lines: {text}");
}

#[test]
fn sweeps_rank_projections_by_signal_and_say_which_are_noise() {
    let changes: Vec<super::Change> = (0..5)
        .map(|index| super::Change {
            before: format!("b{index}"),
            after: format!("a{index}"),
            title: String::new(),
            number: Some(index + 1),
            kind: "commit",
            date: String::new(),
        })
        .collect();
    let rows: Vec<_> = ["map", "ci", "schema", "flags"]
        .iter()
        .map(|id| match *id {
            "flags" => json!({"projection": id, "status": "trust", "error": "It runs repository code"}),
            _ => json!({"projection": id, "status": "ready"}),
        })
        .collect();
    let mut cells = Vec::new();
    for (index, change) in changes.iter().enumerate() {
        for (id, changed) in [("map", true), ("ci", false), ("schema", index == 2)] {
            cells.push(json!({"projection": id, "before": change.before, "after": change.after,
                "status": if changed { "changed" } else { "unchanged" }, "changes": usize::from(changed), "steps": usize::from(changed)}));
        }
    }
    let text = super::text(&changes, &rows, &cells);
    let order: Vec<usize> = ["  schema:", "  map:", "  ci:", "  flags:"]
        .iter()
        .map(|line| text.find(line).unwrap_or_else(|| panic!("{line} in {text}")))
        .collect();
    assert!(
        order.windows(2).all(|pair| pair[0] < pair[1]),
        "rare, noisy, quiet, skipped: {text}"
    );
    assert!(text.contains("    likely noise: it changed on 5 of 5 changes"), "{text}");
    assert!(text.contains("    never changed on these 5 changes"), "{text}");
    assert!(
        text.contains("Worth a look: schema.\nLikely noise (changed on nearly every change): map.\nNever changed here: ci.\n"),
        "{text}"
    );
    // Without anything in between, the sweep says so.
    let rows = vec![
        json!({"projection": "map", "status": "ready"}),
        json!({"projection": "ci", "status": "ready"}),
    ];
    let cells: Vec<_> = cells.into_iter().filter(|cell| cell["projection"] != "schema").collect();
    assert!(super::text(&changes, &rows, &cells).contains("None of these singles out particular changes"));
}

#[test]
fn a_few_changes_are_too_few_to_judge() {
    let cells: Vec<_> = (0..3)
        .map(|_| json!({"projection": "map", "status": "changed"}))
        .chain([json!({"projection": "map", "status": "failed"})])
        .collect();
    let tally = super::signal::tally("map", &cells);
    assert_eq!((tally.changed, tally.judged, tally.failed), (3, 3, 1));
    assert_eq!(tally.signal, super::signal::Signal::Unknown);
    let cells: Vec<_> = (0..5)
        .map(|index| json!({"projection": "map", "status": if index < 4 { "changed" } else { "unchanged" }}))
        .collect();
    assert_eq!(super::signal::tally("map", &cells).signal, super::signal::Signal::Noisy, "4 of 5");
}

#[test]
fn a_failure_is_said_in_the_extractor_s_own_words() {
    let cell = json!({"status": "failed", "error": "Extractor x exited with exit status: 1",
        "stderr": "warming up\nDuplicate workspace package name \"superego\"\n\n"});
    assert_eq!(super::failure_reason(&cell), "Duplicate workspace package name \"superego\"");
    assert_eq!(super::failure_reason(&json!({"error": "Timed out"})), "Timed out");
    // What went wrong, not where: a .NET helper's exception ends with its stack trace.
    let stderr = [
        "System.InvalidOperationException: Source generation failed:",
        "error CS8785: Generator 'ValueObjectGenerator' failed to generate source.",
        "   at Projections.Dotnet.PublicApi.Compile(Arguments arguments)",
        "--- End of stack trace from previous location ---",
        "   at Projections.Dotnet.Program.Main(String[] args)",
    ]
    .join("\n");
    let cell = json!({"status": "failed", "stderr": stderr});
    assert_eq!(
        super::failure_reason(&cell),
        "error CS8785: Generator 'ValueObjectGenerator' failed to generate source."
    );
    // A trace longer than the stderr a cell keeps: its tail starts inside a frame, so the runner's error says why.
    let frames: String = (0..60)
        .map(|step| format!("   at Projections.Dotnet.Generator.Step{step:03}(String[] args)\n"))
        .collect();
    let stderr = super::run::tail(&format!("error CS8785: the generator failed.\n{frames}"), 2048);
    assert!(stderr.starts_with('…') && !stderr.contains("CS8785"), "{stderr}");
    let cell = json!({"status": "failed", "error": "Extractor dotnet-public-api exited with exit status: 1", "stderr": stderr});
    assert_eq!(
        super::failure_reason(&cell),
        "Extractor dotnet-public-api exited with exit status: 1"
    );
}

#[test]
fn a_sweep_counts_its_failed_extractions() {
    let cell = |status: &str| json!({"projection": "api", "status": status, "error": "Extractor api exited with exit status: 1"});
    assert_eq!(super::failures(&[cell("changed"), cell("unchanged")]), None);
    assert_eq!(
        super::failures(&[cell("changed"), cell("failed")]).as_deref(),
        Some("1 of 2 extractions failed. The first, api: Extractor api exited with exit status: 1")
    );
    assert!(!super::every_cell_failed(&[cell("changed"), cell("failed")]));
    assert!(super::every_cell_failed(&[cell("failed"), cell("failed")]));
    assert!(!super::every_cell_failed(&[]), "a sweep that ran nothing didn't fail");
}

#[test]
fn a_change_that_only_moves_versions_is_told_apart() {
    let document = |reference: &str, version: &str| {
        json!({"extraction": {"entities": [
            {"id": "job:build", "kind": "job", "label": "build",
             "data": {"steps": {"actions": [{"action": "actions/checkout", "ref": reference}]}}},
            {"id": "package:left", "kind": "package", "label": "left", "data": {"version": version, "requirement": format!("^{version}")},
             "evidence": [{"kind": "file", "source": "package.json"}]},
        ], "relationships": []}})
    };
    let modified = |ids: &[&str]| {
        json!({"comparison": {"changes": ids.iter().map(|id| json!({"collection": "entities", "id": id,
            "status": "modified", "before": [id], "after": [id]})).collect::<Vec<_>>()}})
    };
    let before = document("v4", "1.2.3");
    let both = modified(&["job:build", "package:left"]);
    assert!(super::run::version_only(&both, &before, &document("v5", "1.3.0-beta.1")));
    let pinned = "11bd71901bbe5b1630ceea73d27597364c9af683";
    assert!(super::run::version_only(
        &modified(&["job:build"]),
        &before,
        &document(pinned, "1.2.3")
    ));
    // Anything else that changed, or an item added or removed, is a real change.
    assert!(!super::run::version_only(
        &modified(&["job:build"]),
        &before,
        &document("main", "1.2.3")
    ));
    // A hash in other text is content, not a pin; one after `@` pins an image.
    let digest = |prefix: &str, hash: &str| format!("{prefix}sha256:{}", hash.repeat(64));
    let job = modified(&["job:build"]);
    assert!(!super::run::version_only(
        &job,
        &document(&digest("", "a"), "1"),
        &document(&digest("", "b"), "1")
    ));
    assert!(super::run::version_only(
        &job,
        &document(&digest("node@", "a"), "1"),
        &document(&digest("node@", "b"), "1")
    ));
    let mut renamed = document("v5", "1.2.3");
    renamed["extraction"]["entities"][0]["label"] = json!("compile");
    assert!(!super::run::version_only(&modified(&["job:build"]), &before, &renamed));
    let added =
        json!({"comparison": {"changes": [{"collection": "entities", "id": "job:test", "status": "added", "after": ["job:test"]}]}});
    assert!(!super::run::version_only(&added, &before, &before));
    assert!(!super::run::version_only(&json!({"comparison": {"changes": []}}), &before, &before));

    // A projection that changed only versions is quiet, saying so, and not worth a look.
    let cell = |status: &str, versions: bool| json!({"projection": "ci", "status": status, "versionOnly": versions});
    let cells: Vec<_> = (0..5)
        .map(|index| cell(if index < 2 { "changed" } else { "unchanged" }, index < 2))
        .collect();
    let tally = super::signal::tally("ci", &cells);
    assert_eq!((tally.changed, tally.versions, tally.judged), (0, 2, 5));
    assert_eq!(tally.signal, super::signal::Signal::Quiet);
    assert!(
        super::signal::note(&tally)
            .unwrap()
            .contains("only versions changed on these 5 changes (a dependency or action bump on 2 of them)")
    );
    let rows = [json!({"projection": "ci", "status": "ready"})];
    let ranked = super::signal::ranked(&rows, &cells.iter().collect::<Vec<_>>());
    let advice = super::signal::advice(&ranked);
    assert!(
        advice.contains("Only versions changed (dependency or action bumps): ci."),
        "{advice}"
    );
    assert!(!advice.contains("Worth a look"), "{advice}");
}

#[test]
fn a_history_without_pull_request_numbers_says_it_looks_rebase_merged() {
    let change = |number: Option<u64>, kind: &'static str| super::Change {
        before: "a".repeat(40),
        after: "b".repeat(40),
        title: "Fix the parser".into(),
        number,
        kind,
        date: "2026-12-01T00:00:00Z".into(),
    };
    let rebased = vec![change(None, "commit"); 3];
    let note = super::history_note(&rebased).unwrap();
    assert!(
        note.starts_with("None of these 3 commits ends with the pull request that merged it (`(#N)`), so this branch looks rebase-merged"),
        "{note}"
    );
    // Squash merges and merge commits name theirs; one change is too few to tell.
    assert_eq!(super::history_note(&[change(Some(12), "commit"), change(None, "commit")]), None);
    assert_eq!(super::history_note(&[change(None, "merge"), change(None, "merge")]), None);
    assert_eq!(super::history_note(&[change(None, "commit")]), None);
}

#[test]
fn a_merge_is_named_by_what_it_merged_not_its_first_parents_latest_commit() {
    let repository = tempfile::tempdir().unwrap();
    let root = repository.path();
    let git = |args: &[&str]| {
        let output = std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(root)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_COUNT", "0")
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
    };
    git(&["init", "-q", "-b", "main"]);
    git(&["commit", "-q", "--allow-empty", "-m", "Start"]);
    git(&["checkout", "-q", "-b", "pull/7156"]);
    git(&["commit", "-q", "--allow-empty", "-m", "Fix the layer switcher"]);
    git(&["checkout", "-q", "main"]);
    // Another change lands on main after the pull request's commit: the newest commit that isn't a merge.
    git(&["commit", "-q", "--allow-empty", "-m", "Localisation updates (#7150)"]);
    git(&[
        "merge",
        "-q",
        "--no-ff",
        "pull/7156",
        "-m",
        "Merge remote-tracking branch 'upstream/pull/7156'",
    ]);
    let runner = crate::runtime::Runner::new(root.to_path_buf(), false);
    assert_eq!(super::merge_title(&runner, root, "HEAD").as_deref(), Some("Fix the layer switcher"));
    assert_eq!(super::merge_title(&runner, root, "HEAD~1"), None);
    let changes = super::changes(&runner, root, 1).unwrap();
    assert_eq!(changes[0].number, Some(7156));
    assert_eq!(changes[0].title, "Fix the layer switcher");
}
