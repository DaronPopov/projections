use super::*;

#[test]
fn a_workspace_listing_that_fails_warns_rather_than_counting_none() {
    let workspace = json!({"strategy": "worktree", "source": "default", "reason": "a Git worktree"});
    let kept = json!({"workspace": workspace, "workspaces": [{}, {}]});
    let failed = json!({"workspace": workspace, "workspacesError": "Cannot list the workspaces: permission denied"});
    let workspace_item = |report: &Value| {
        environment_items(report, false)
            .into_iter()
            .find(|item| item["title"] == "Workspace")
            .unwrap()
    };
    assert_eq!(workspace_item(&kept)["status"], "pass");
    assert!(workspace_item(&kept)["message"].as_str().unwrap().ends_with("2 kept"));
    let item = workspace_item(&failed);
    assert_eq!(item["status"], "warn");
    assert!(item["message"].as_str().unwrap().contains("permission denied"), "{item}");
}
