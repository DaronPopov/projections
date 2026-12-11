use super::{OnDefaultBranch, Rejected, Unrecognized, candidate, file_revisions, signed_workflow};
use serde_json::json;

fn run(event: &str, head: &str, path: &str) -> serde_json::Value {
    json!({"id": 7, "event": event, "path": path,
        "repository": {"full_name": "acme/demo"}, "head_repository": {"full_name": head}})
}

#[test]
fn only_the_repository_own_push_and_pull_request_runs_are_candidates() {
    assert_eq!(
        candidate(&run("push", "acme/demo", ".github/workflows/ci.yml"), "acme/demo").as_deref(),
        Some(".github/workflows/ci.yml")
    );
    assert_eq!(
        candidate(
            &run("pull_request", "Acme/Demo", ".github/workflows/ci.yml@refs/heads/main"),
            "acme/demo"
        )
        .as_deref(),
        Some(".github/workflows/ci.yml")
    );
    // A fork's pull request runs the fork's own workflow files.
    assert_eq!(
        candidate(&run("pull_request", "mallory/demo", ".github/workflows/ci.yml"), "acme/demo"),
        None
    );
    assert_eq!(
        candidate(&json!({"event": "push", "path": ".github/workflows/ci.yml"}), "acme/demo"),
        None
    );
    for event in ["pull_request_target", "workflow_run", "workflow_dispatch", "schedule"] {
        assert_eq!(
            candidate(&run(event, "acme/demo", ".github/workflows/ci.yml"), "acme/demo"),
            None,
            "{event}"
        );
    }
    // Dynamic runs (such as Dependabot's or CodeQL's) have no workflow file.
    assert_eq!(
        candidate(&run("push", "acme/demo", "dynamic/dependabot/dependabot-updates"), "acme/demo"),
        None
    );
}

#[test]
fn an_attestation_names_the_workflow_of_its_run() {
    let certificate = json!({
        "sourceRepositoryURI": "https://github.com/Acme/Demo",
        "githubWorkflowTrigger": "push",
        "runInvocationURI": "https://github.com/acme/demo/actions/runs/4242/attempts/2",
        "buildConfigURI": "https://github.com/acme/demo/.github/workflows/ci.yml@refs/heads/main",
    });
    let prefix = "https://github.com/acme/demo";
    assert_eq!(
        signed_workflow(&certificate, prefix, 4242).as_deref(),
        Some(".github/workflows/ci.yml")
    );
    assert_eq!(signed_workflow(&certificate, prefix, 4243), None);
    let mut other = certificate.clone();
    other["sourceRepositoryURI"] = json!("https://github.com/mallory/demo");
    assert_eq!(signed_workflow(&other, prefix, 4242), None);
    let mut target = certificate.clone();
    target["githubWorkflowTrigger"] = json!("pull_request_target");
    assert_eq!(signed_workflow(&target, prefix, 4242), None);
    let mut elsewhere = certificate;
    elsewhere["runInvocationURI"] = json!("https://github.com/acme/demo-fork/actions/runs/4242/attempts/1");
    assert_eq!(signed_workflow(&elsewhere, prefix, 4242), None);
}

#[test]
fn an_unrecognized_projections_run_says_why_it_was_not_counted() {
    use OnDefaultBranch::{Absent, WithAction, WithoutAction};
    // Configured workflows decide alone, whatever the default branch holds.
    for default_branch in [None, Some(Absent), Some(WithoutAction), Some(WithAction)] {
        assert_eq!(Unrecognized::of(true, default_branch), Some(Unrecognized::NotNamed));
    }
    assert_eq!(Unrecognized::of(false, Some(Absent)), Some(Unrecognized::NotOnDefaultBranch));
    assert_eq!(
        Unrecognized::of(false, Some(WithoutAction)),
        Some(Unrecognized::WithoutActionOnDefaultBranch)
    );
    // Unread on the default branch, or accepted there: nothing to explain.
    assert_eq!(Unrecognized::of(false, None), None);
    assert_eq!(Unrecognized::of(false, Some(WithAction)), None);

    assert_eq!(
        Unrecognized::NotOnDefaultBranch.explain(4242, ".github/workflows/projections.yml"),
        "run 4242 of `.github/workflows/projections.yml` ran for it, but that workflow file isn't on the repository's default branch, so `--ci` doesn't count it as the Projections workflow: merge it to the default branch, or name it with `--ci-workflow projections.yml`"
    );
    let without = Unrecognized::WithoutActionOnDefaultBranch.explain(7, ".github/workflows/ci.yml");
    assert!(
        without.contains("doesn't use `githubnext/projections` on the repository's default branch"),
        "{without}"
    );
    assert!(without.ends_with("or name it with `--ci-workflow ci.yml`"), "{without}");
    let unnamed = Unrecognized::NotNamed.explain(7, ".github/workflows/ci.yml");
    assert!(unnamed.contains("(`ciWorkflows` or `--ci-workflow`) don't name it"), "{unnamed}");
    assert!(!unnamed.contains("paths"), "{unnamed}");
}

#[test]
fn a_workflow_file_is_read_at_each_commit_its_runs_ran_for() {
    let run = |id, workflow: &str, commit: &str| Rejected {
        id,
        workflow: workflow.into(),
        commit: commit.into(),
    };
    // A merge commit's run and its second parent's run of the same file are
    // each read; another run of the same file at the same commit isn't.
    let rejected = [
        run(3, ".github/workflows/projections.yml", "merge"),
        run(2, ".github/workflows/projections.yml", "head"),
        run(1, ".github/workflows/projections.yml", "merge"),
        run(0, ".github/workflows/ci.yml", "merge"),
    ];
    let ids: Vec<_> = file_revisions(&rejected).iter().map(|run| run.id).collect();
    assert_eq!(ids, [3, 2, 0]);
}
