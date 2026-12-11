use super::{
    bookmarks::{self, BOOKMARKS, bookmark_id, highlights},
    legibility::{Drawn, MAX_DRAWN_PER_PROJECTION, MAX_READABLE_CHANGES, Measure, RENDERER_FILTER_IDS, RENDERER_STEPS},
    *,
};
use crate::sweep;

fn candidate(id: &str, extractor: &str) -> Value {
    json!({"id": id, "adopted": null, "definition": {"id": id, "title": id, "extractor": extractor, "renderer": "graph"}})
}

fn change(after: &str, number: Option<u64>) -> sweep::Change {
    sweep::Change {
        before: format!("{after}0"),
        after: after.to_owned(),
        title: "Add posts".to_owned(),
        number,
        kind: "merge",
        date: String::new(),
        author: None,
        bot: false,
    }
}

#[test]
fn adopting_previews_writes_and_never_replaces() {
    let root = tempfile::tempdir().unwrap();
    let candidates = vec![candidate("files", "repository-map")];
    let ids = vec!["files".to_owned()];
    let highlights = vec![Highlight {
        projection: "files".to_owned(),
        change: change("abc", Some(4)),
        changes: 3,
        drawn: None,
    }];
    let preview = adopt(root.path(), &candidates, &ids, &highlights, None, true).unwrap();
    assert_eq!(preview["written"], false);
    assert_eq!(preview["files"][0]["path"], ".github/projections/files/projection.json");
    assert_eq!(preview["files"][1]["path"], BOOKMARKS);
    assert!(!root.path().join(".github").exists());
    // A stale digest is refused.
    let stale = adopt(root.path(), &candidates, &ids, &highlights, Some("sha256:00"), false).unwrap_err();
    assert!(is_conflict(&stale), "{stale:#}");
    let written = adopt(root.path(), &candidates, &ids, &highlights, preview["digest"].as_str(), false).unwrap();
    assert_eq!(written["written"], true);
    let text = std::fs::read_to_string(root.path().join(".github/projections/files/projection.json")).unwrap();
    assert!(text.starts_with("{\n  \"id\": \"files\",\n  \"title\""), "{text}");
    let definition: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(definition["extractor"], "repository-map");
    let text = std::fs::read_to_string(root.path().join(BOOKMARKS)).unwrap();
    assert!(text.contains("    {\n      \"id\": \"files-pr-4\",\n      \"title\""), "{text}");
    let bookmarks: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(bookmarks["bookmarks"][0]["id"], "files-pr-4");
    assert_eq!(bookmarks["bookmarks"][0]["title"], "#4 Add posts");
    // The file exists now.
    let again = adopt(root.path(), &candidates, &ids, &[], None, false).unwrap_err();
    assert!(format!("{again:#}").contains("already exists"), "{again:#}");
    let unknown = adopt(root.path(), &candidates, &["nope".to_owned()], &[], None, true).unwrap_err();
    // A flat definition of the same projection is never written over, nor beside.
    let flat = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(flat.path().join(".github/projections")).unwrap();
    std::fs::write(flat.path().join(".github/projections/files.json"), "{}").unwrap();
    let error = adopt(flat.path(), &candidates, &ids, &[], None, true).unwrap_err();
    assert!(format!("{error:#}").contains("run `projections migrate`"), "{error:#}");
    assert!(format!("{unknown:#}").contains("it proposes files"), "{unknown:#}");
}

#[test]
fn a_candidate_that_can_t_extract_as_proposed_isn_t_adopted() {
    let root = tempfile::tempdir().unwrap();
    let mut blocked = candidate("django-schema", "django-schema");
    blocked["needs"] = json!([
        {"kind": "install", "message": "install Python 3"},
        {"kind": "configuration", "blocking": true, "message": "no manage.py names a settings module: set inputs.settings"},
    ]);
    let error = adopt(root.path(), &[blocked.clone()], &["django-schema".to_owned()], &[], None, true).unwrap_err();
    let error = format!("{error:#}");
    assert!(
        error.starts_with(
            "django-schema isn't adopted: as explore proposes it, it can't extract, because no manage.py names a settings module"
        ),
        "{error}"
    );
    assert!(
        error.ends_with("or write .github/projections/django-schema/projection.json yourself"),
        "{error}"
    );
    // A need that doesn't block, such as an install, adopts it.
    blocked["needs"] = json!([{"kind": "install", "message": "install Python 3"}]);
    adopt(root.path(), &[blocked], &["django-schema".to_owned()], &[], None, true).unwrap();
}

#[test]
fn bookmarking_keeps_an_existing_files_layout() {
    let root = tempfile::tempdir().unwrap();
    let existing = "{\n    \"format\": \"projections.bookmarks\",\n    \"version\": 0,\n    \"bookmarks\": [\n        {\n            \"title\": \"Mine\",\n            \"id\": \"mine\",\n            \"projectionId\": \"files\",\n            \"after\": \"HEAD\"\n        }\n    ]\n}\n";
    std::fs::write(root.path().join(BOOKMARKS), existing).unwrap();
    let candidates = vec![candidate("files", "repository-map")];
    let highlights = vec![Highlight {
        projection: "files".to_owned(),
        change: change("abc", None),
        changes: 1,
        drawn: None,
    }];
    adopt(root.path(), &candidates, &["files".to_owned()], &highlights, None, false).unwrap();
    let text = std::fs::read_to_string(root.path().join(BOOKMARKS)).unwrap();
    assert!(text.starts_with(&existing[..existing.len() - "\n    ]\n}\n".len()]), "{text}");
    assert!(
            text.ends_with("        },\n        {\n            \"id\": \"files-abc\",\n            \"title\": \"Add posts\",\n            \"projectionId\": \"files\",\n            \"before\": \"abc0\",\n            \"after\": \"abc\"\n        }\n    ]\n}\n"),
            "{text}"
        );
}

#[test]
fn highlights_are_the_most_changed() {
    let changes = vec![change("a", Some(1)), change("b", Some(2)), change("c", None)];
    let cells = vec![
        json!({"projection": "p", "before": "a0", "after": "a", "status": "changed", "changes": 1}),
        json!({"projection": "p", "before": "b0", "after": "b", "status": "changed", "changes": 5}),
        json!({"projection": "p", "before": "c0", "after": "c", "status": "unchanged", "changes": 0}),
        json!({"projection": "q", "before": "c0", "after": "c", "status": "changed", "changes": 9}),
    ];
    let found = highlights("p", &changes, &cells, 3, &mut bookmarks::unmeasured);
    assert!(found.skipped.is_empty());
    let found = found.found;
    assert_eq!(
        found.iter().map(|highlight| highlight.change.after.as_str()).collect::<Vec<_>>(),
        ["b", "a"]
    );
    assert_eq!(bookmark_id(&found[0]), "p-pr-2");
    // Equal counts keep the newest change first, even when its cell comes last, as a swept one does after reused ones.
    let changes = vec![change("d", None), change("e", None), change("f", None), change("g", None)];
    let cells: Vec<Value> = ["e", "f", "g", "d"]
        .iter()
        .map(|after| json!({"projection": "p", "before": format!("{after}0"), "after": after, "status": "changed", "changes": 2}))
        .collect();
    let found = highlights("p", &changes, &cells, 3, &mut bookmarks::unmeasured).found;
    assert_eq!(
        found.iter().map(|highlight| highlight.change.after.as_str()).collect::<Vec<_>>(),
        ["d", "e", "f"]
    );
}

#[test]
fn a_change_that_added_or_removed_the_subject_is_highlighted_last() {
    let changes = vec![change("a", None), change("b", None), change("c", None)];
    let cells = vec![
        json!({"projection": "p", "before": "a0", "after": "a", "status": "changed", "changes": 40, "presence": "added"}),
        json!({"projection": "p", "before": "b0", "after": "b", "status": "changed", "changes": 2}),
        json!({"projection": "p", "before": "c0", "after": "c", "status": "changed", "changes": 3}),
    ];
    let found = highlights("p", &changes, &cells, 3, &mut bookmarks::unmeasured).found;
    assert_eq!(
        found.iter().map(|highlight| highlight.change.after.as_str()).collect::<Vec<_>>(),
        ["c", "b", "a"]
    );
}

#[test]
fn a_projection_without_bookmarks_says_why_and_never_calls_a_failure_no_change() {
    let changes: Vec<_> = ["a", "b", "c", "d"].iter().map(|after| change(after, Some(7))).collect();
    let cell = |after: &str, status: &str| json!({"projection": "p", "before": format!("{after}0"), "after": after, "status": status});
    let failed = |after: &str| {
        let mut cell = cell(after, "failed");
        cell["reason"] = json!("A compatible .NET SDK was not found");
        cell
    };
    let span = "the 4 changes sampled";
    let note = |cells: &[Value]| {
        let found = highlights("p", &changes, cells, 3, &mut bookmarks::unmeasured);
        bookmarks::unbookmarked("p", span, changes.len(), &cells.iter().collect::<Vec<_>>(), &found)
    };
    // Some failed, the rest unchanged: the failures are counted, with their reason, not called no change.
    assert_eq!(
        note(&[failed("a"), failed("b"), cell("c", "unchanged"), cell("d", "unchanged")]).as_deref(),
        Some(
            "p has no bookmarks: it failed on 2 of the 4 changes sampled (A compatible .NET SDK was not found), and showed no change on the other 2"
        )
    );
    // Every one failed.
    assert_eq!(
        note(&[failed("a"), failed("b"), failed("c"), failed("d")]).as_deref(),
        Some("p has no bookmarks: it failed on every one of the 4 changes sampled: A compatible .NET SDK was not found")
    );
    // A failure outranks a version bump on the rest.
    let mut bump = cell("c", "changed");
    bump["versionOnly"] = json!(true);
    assert!(note(&[failed("a"), bump.clone()]).unwrap().contains("it failed on 1 of"));
    // None failed: only versions moved, or nothing did.
    assert_eq!(
        note(&[cell("a", "unchanged"), bump]).as_deref(),
        Some("p only moved versions in the last 4 changes (a dependency or action bump), so nothing was bookmarked")
    );
    assert_eq!(
        note(&[cell("a", "unchanged"), cell("b", "unchanged")]).as_deref(),
        Some("p showed no change in the 4 changes sampled, so nothing was bookmarked")
    );
    // With bookmarks, nothing to say.
    let mut changed = cell("b", "changed");
    changed["changes"] = json!(3);
    assert_eq!(note(&[failed("a"), changed]), None);
}

#[test]
fn highlights_pass_over_changes_too_large_to_read() {
    let changes: Vec<_> = ["a", "b", "c", "d", "e"].iter().map(|after| change(after, None)).collect();
    let cell = |after: &str, changes: u64, steps: u64, items: u64| {
        json!({"projection": "p", "before": format!("{after}0"), "after": after, "status": "changed",
            "changes": changes, "steps": steps, "items": items})
    };
    let cells = vec![
        cell("a", 5, 2, 40),
        cell("b", MAX_READABLE_CHANGES + 1, 2, 400),
        cell("c", 150, RENDERER_STEPS + 1, 300),
        cell("d", 120, 3, RENDERER_FILTER_IDS + 1),
        cell("e", MAX_READABLE_CHANGES, 4, 900),
    ];
    let found = highlights("p", &changes, &cells, 2, &mut bookmarks::unmeasured);
    // The most-changed readable changes, the oversized ones above them passed over.
    assert_eq!(
        found
            .found
            .iter()
            .map(|highlight| highlight.change.after.as_str())
            .collect::<Vec<_>>(),
        ["e", "a"]
    );
    let skipped: Vec<Value> = found.skipped.iter().map(bookmarks::Skipped::json).collect();
    assert_eq!(
        skipped
            .iter()
            .map(|skipped| (skipped["change"]["after"].as_str().unwrap(), skipped["reason"].as_str().unwrap()))
            .collect::<Vec<_>>(),
        [("b", "changes"), ("c", "steps"), ("d", "items")]
    );
    assert_eq!(skipped[0]["projection"], "p");
    assert_eq!(skipped[0]["changes"], MAX_READABLE_CHANGES + 1);
    assert_eq!(
        skipped[0]["message"],
        format!(
            "it changed {} items, more than the {MAX_READABLE_CHANGES} a readable picture shows",
            MAX_READABLE_CHANGES + 1
        )
    );
    assert!(
        found.skipped[1].line().starts_with("skipped c for p: its picture has 1001 steps"),
        "{}",
        found.skipped[1].line()
    );

    // Only the changes ranked above the last bookmark are reported; one bookmark needs only the first readable change.
    let found = highlights("p", &changes, &cells[..2], 1, &mut bookmarks::unmeasured);
    assert_eq!(found.found.len(), 1);
    assert_eq!(found.skipped.len(), 1);
    // A change with nothing readable reports what it skipped and bookmarks nothing.
    let found = highlights("p", &changes, &cells[1..2], 3, &mut bookmarks::unmeasured);
    assert!(found.found.is_empty());
    assert_eq!(found.skipped[0].reason, "changes");
}

/// A dependency projection's changes as a lockfile-heavy repository has them: every change moves hundreds of
/// transitive packages, which its renderer folds into the cards of the few packages that pull them in.
fn lockfile_changes() -> (Vec<sweep::Change>, Vec<Value>) {
    let changes: Vec<_> = ["a", "b", "c", "d"].iter().map(|after| change(after, None)).collect();
    let cells = [("a", 612), ("b", 480), ("c", 350), ("d", 9)]
        .iter()
        .map(|(after, changed)| {
            json!({"projection": "deps", "before": format!("{after}0"), "after": after, "status": "changed",
                "changes": changed, "steps": 4, "items": 2400})
        })
        .collect();
    (changes, cells)
}

#[test]
fn changes_are_bookmarked_by_what_their_pictures_draw() {
    let (changes, cells) = lockfile_changes();
    // Without drawing them, only the small change is readable.
    let found = highlights("deps", &changes, &cells, 3, &mut bookmarks::unmeasured);
    assert_eq!(
        found.found.iter().map(|found| found.change.after.as_str()).collect::<Vec<_>>(),
        ["d"]
    );
    assert_eq!(found.skipped.len(), 3);

    // Drawn, the renderer folds each into a few dozen cards: the most-changed are bookmarked, as they were ranked.
    let mut drawn = Vec::new();
    let mut draw = |cell: &Value| {
        drawn.push(cell["after"].as_str().unwrap().to_owned());
        let changed = cell["changes"].as_u64().unwrap();
        Measure::Drawn(Drawn {
            items: 40 + changed / 20,
            changes: changed / 30,
        })
    };
    let found = highlights("deps", &changes, &cells, 3, &mut draw);
    assert_eq!(
        found.found.iter().map(|found| found.change.after.as_str()).collect::<Vec<_>>(),
        ["a", "b", "c"]
    );
    assert!(found.skipped.is_empty());
    assert_eq!(found.found[0].drawn, Some(Drawn { items: 70, changes: 20 }));
    // Only the changes too large by their changed items are drawn, and none past the last bookmark.
    assert_eq!(drawn, ["a", "b", "c"]);

    // A bookmark says what its picture draws.
    let root = tempfile::tempdir().unwrap();
    let result = adopt(
        root.path(),
        &[candidate("deps", "workspace-dependencies")],
        &["deps".to_owned()],
        &found.found,
        None,
        true,
    )
    .unwrap();
    assert_eq!(result["bookmarked"][0]["drawn"], json!({"items": 70, "changes": 20}));
}

#[test]
fn a_picture_drawing_too_many_changes_or_a_renderer_that_doesn_t_say_is_judged_as_before() {
    let (changes, cells) = lockfile_changes();
    let mut draw = |cell: &Value| match cell["after"].as_str().unwrap() {
        "a" => Measure::Drawn(Drawn { items: 900, changes: 450 }),
        "b" => Measure::Unreported,
        _ => Measure::Drawn(Drawn { items: 30, changes: 8 }),
    };
    let found = highlights("deps", &changes, &cells, 2, &mut draw);
    assert_eq!(
        found.found.iter().map(|found| found.change.after.as_str()).collect::<Vec<_>>(),
        ["c", "d"]
    );
    let skipped: Vec<Value> = found.skipped.iter().map(bookmarks::Skipped::json).collect();
    assert_eq!(skipped[0]["reason"], "changes");
    assert_eq!(skipped[0]["drawn"], json!({"items": 900, "changes": 450}));
    assert_eq!(
        skipped[0]["message"],
        "its picture draws 450 changes (of 612 changed items), more than the 200 a readable picture shows"
    );
    assert!(skipped[1].get("drawn").is_none());
    assert!(
        skipped[1]["message"]
            .as_str()
            .unwrap()
            .contains("its renderer breaks the renderer contract: it painted without saying what it draws"),
        "{}",
        skipped[1]["message"]
    );
}

#[test]
fn at_most_a_few_changes_are_drawn_per_projection() {
    let changes: Vec<_> = (0..20).map(|index| change(&format!("c{index}"), None)).collect();
    let cells: Vec<Value> = changes
        .iter()
        .map(|change| {
            json!({"projection": "deps", "before": change.before, "after": change.after, "status": "changed",
                "changes": MAX_READABLE_CHANGES + 1})
        })
        .collect();
    let mut drawings = 0;
    let found = highlights("deps", &changes, &cells, 20, &mut |_| {
        drawings += 1;
        Measure::Drawn(Drawn { items: 900, changes: 450 })
    });
    assert_eq!(drawings, MAX_DRAWN_PER_PROJECTION);
    // The rest are judged by the items they changed.
    assert_eq!(
        found.skipped.iter().filter(|skipped| skipped.drawn.is_some()).count(),
        MAX_DRAWN_PER_PROJECTION
    );
    assert_eq!(found.skipped.len(), 20);
}

#[test]
fn adopt_holds_one_comparison_at_a_time_however_many_changes_it_draws() {
    use super::drawing::on_demand;
    use std::sync::{Arc, Weak};
    // Twenty changes each too large by its changed items, as a lockfile-heavy history has them.
    let changes: Vec<_> = (0..20).map(|index| change(&format!("c{index}"), None)).collect();
    let cells: Vec<Value> = changes
        .iter()
        .map(|change| {
            json!({"projection": "deps", "before": change.before, "after": change.after, "status": "changed",
                "changes": MAX_READABLE_CHANGES * 3})
        })
        .collect();
    let compared = std::cell::RefCell::new(Vec::<Weak<Value>>::new());
    let alive = || compared.borrow().iter().filter(|comparison| comparison.strong_count() > 0).count();
    let mut most = 0;
    let found = highlights("deps", &changes, &cells, 20, &mut |cell| {
        on_demand(
            cell,
            &changes,
            |change| {
                // Each comparison is made only now, from the change.
                let comparison = Arc::new(json!({"comparison": {"changes": [change.after]}}));
                compared.borrow_mut().push(Arc::downgrade(&comparison));
                Some(comparison)
            },
            |_| {
                most = most.max(alive());
                Measure::Drawn(Drawn { items: 900, changes: 450 })
            },
        )
    });
    // Every change drawn was compared once, each dropped before the next was made, and none outlives adopting.
    assert_eq!(compared.borrow().len(), MAX_DRAWN_PER_PROJECTION);
    assert_eq!(most, 1);
    assert_eq!(alive(), 0);
    assert_eq!(found.skipped.len(), 20);
    // A change not among those swept isn't compared at all.
    let stray = json!({"projection": "deps", "before": "x0", "after": "x"});
    let measure = on_demand(
        &stray,
        &changes,
        |_| panic!("compared a change that wasn't swept"),
        |_| unreachable!(),
    );
    assert_eq!(measure, Measure::Unmeasured);
}

#[test]
fn skipped_changes_read_as_the_command_reports_them() {
    let changes = vec![change("a", Some(4)), change("b", None)];
    let cells = vec![
        json!({"projection": "p", "before": "a0", "after": "a", "status": "changed", "changes": MAX_READABLE_CHANGES + 1}),
        json!({"projection": "p", "before": "b0", "after": "b", "status": "changed", "changes": 1, "steps": RENDERER_STEPS + 1}),
    ];
    let found = highlights("p", &changes, &cells, 1, &mut bookmarks::unmeasured);
    let result = json!({"skipped": found.skipped.iter().map(bookmarks::Skipped::json).collect::<Vec<_>>()});
    let expected: String = found.skipped.iter().map(|skipped| format!("  {}\n", skipped.line())).collect();
    assert_eq!(skipped_text(&result), expected);
    assert!(expected.contains("skipped #4 for p: it changed 201 items"), "{expected}");
    assert_eq!(skipped_text(&json!({})), "");
}

#[test]
fn an_ignored_bookmarks_file_is_unignored_relative_to_the_gitignore_that_ignores_it() {
    use super::bookmarks::ignored_by;
    let root = ignored_by(".gitignore:1:.*\t.projections-bookmarks.json", ".projections-bookmarks.json").unwrap();
    assert!(
        root.starts_with(".gitignore:1 (`.*`) ignores .projections-bookmarks.json"),
        "{root}"
    );
    assert!(
        root.ends_with("Add `!.projections-bookmarks.json` to .gitignore, or commit it with `git add -f .projections-bookmarks.json`"),
        "{root}"
    );
    // A nested project's `.gitignore` takes a pattern relative to its directory; `git add -f` the repository's path.
    let path = "packages/app/.projections-bookmarks.json";
    let nested = ignored_by(&format!("packages/app/.gitignore:2:.*\t{path}"), path).unwrap();
    assert!(
        nested.ends_with(&format!(
            "Add `!.projections-bookmarks.json` to packages/app/.gitignore, or commit it with `git add -f {path}`"
        )),
        "{nested}"
    );
    // The repository's exclude file is relative to its root.
    let excluded = ignored_by(&format!(".git/info/exclude:1:.*\t{path}"), path).unwrap();
    assert!(excluded.contains(&format!("Add `!{path}` to .git/info/exclude")), "{excluded}");
    // A `!` pattern is the one that unignores it.
    assert_eq!(
        ignored_by(
            ".gitignore:3:!.projections-bookmarks.json\t.projections-bookmarks.json",
            ".projections-bookmarks.json"
        ),
        None
    );
}
