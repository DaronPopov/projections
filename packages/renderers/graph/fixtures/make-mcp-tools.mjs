// Regenerates `mcp-tools-before.json` and `mcp-tools-after.json`: the GitHub MCP Server's tools, the toolsets that
// contain them and the OAuth scopes each may ask for, as its `list-scopes --toolsets=all` command reports them (tool
// names, toolsets and scopes are public, in github/github-mcp-server). The after revision adds the
// `copilot_automations` toolset and its 11 tools, every one requiring `repo`: a wide fan-out from one toolset into one
// scope among about 140 unchanged tools, 22 more toolsets and 12 scopes.
//
//   node packages/renderers/graph/fixtures/make-mcp-tools.mjs
import {writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

// Each tool: its name, `r` (read-only) or `w`, and its scopes when they aren't just `repo` (`-` for none).
const toolsets = {
  actions: [
    'actions_get r',
    'actions_list r',
    'actions_run_trigger w',
    'get_job_logs r',
  ],
  code_quality: [
    'get_code_quality_finding r',
    'list_code_quality_findings r',
  ],
  code_security: [
    'get_code_scanning_alert r security_events',
    'list_code_scanning_alerts r security_events',
    'update_code_scanning_alert w security_events',
  ],
  context: [
    'get_me r -',
    'get_team_members r read:org',
    'get_teams r read:org',
    'ui_get r repo,read:org',
  ],
  copilot: [
    'assign_copilot_to_issue w',
    'request_copilot_review w',
  ],
  copilot_automations: [
    'create_automation w',
    'delete_automation w',
    'get_automation r',
    'get_automation_revision r',
    'get_automations_configuration_for_repository r',
    'list_automation_revisions r',
    'list_automations r',
    'list_available_automation_tools r',
    'list_available_automation_triggers r',
    'run_automation w',
    'update_automation w',
  ],
  copilot_issue_intents: [
    'assign_copilot_to_issue_with_intent w',
  ],
  dependabot: [
    'get_dependabot_alert r security_events',
    'list_dependabot_alerts r security_events',
    'update_dependabot_alert w security_events',
  ],
  discussions: [
    'discussion_comment_write w',
    'get_discussion r',
    'get_discussion_comments r',
    'list_discussion_categories r',
    'list_discussions r',
  ],
  gists: [
    'create_gist w gist',
    'get_gist r -',
    'list_gists r -',
    'update_gist w gist',
  ],
  git: [
    'get_repository_tree r',
  ],
  governance: [
    'create_repository_ruleset w repo,admin:org,admin:enterprise',
    'custom_properties_read r repo,read:org,read:enterprise',
    'custom_properties_write w repo,admin:org,admin:enterprise',
    'repository_ruleset_read r repo,read:org,read:enterprise',
  ],
  issues: [
    'add_issue_comment w',
    'add_issue_comment_reaction w',
    'add_issue_reaction w',
    'add_sub_issue w',
    'create_issue w',
    'find_duplicate r',
    'get_label r',
    'hide_issue_comment w',
    'issue_artifact_read r',
    'issue_artifact_write w',
    'issue_dependency_read r',
    'issue_dependency_write w',
    'issue_read r',
    'issue_write w',
    'list_issue_fields r repo,read:org',
    'list_issue_types r repo,read:org',
    'list_issues r',
    'remove_issue_comment_reaction w',
    'remove_issue_reaction w',
    'remove_sub_issue w',
    'reprioritize_sub_issue w',
    'search_issues r',
    'set_issue_fields w',
    'sub_issue_write w',
    'unhide_issue_comment w',
    'update_issue_assignees w',
    'update_issue_body w',
    'update_issue_comment w',
    'update_issue_labels w',
    'update_issue_milestone w',
    'update_issue_state w',
    'update_issue_title w',
    'update_issue_type w',
  ],
  labels: [
    'get_label r',
    'label_write w',
    'list_label r',
  ],
  notifications: [
    'dismiss_notification w notifications',
    'get_notification_details r notifications',
    'list_notifications r notifications',
    'manage_notification_subscription w notifications',
    'manage_repository_notification_subscription w notifications',
    'mark_all_notifications_read w notifications',
  ],
  orgs: [
    'search_orgs r read:org',
  ],
  projects: [
    'projects_get r read:project',
    'projects_list r read:project',
    'projects_write w project',
  ],
  pull_requests: [
    'add_comment_to_pending_review w',
    'add_pull_request_review_comment w',
    'add_pull_request_review_comment_reaction w',
    'add_reply_to_pull_request_comment w',
    'create_pull_request w',
    'create_pull_request_review w',
    'delete_pending_pull_request_review w',
    'hide_pull_request_review w',
    'hide_pull_request_review_comment w',
    'list_pull_requests r',
    'merge_pull_request w',
    'pull_request_artifact_read r',
    'pull_request_artifact_write w',
    'pull_request_read r',
    'pull_request_review_write w',
    'remove_pull_request_review_comment_reaction w',
    'request_pull_request_reviewers w',
    'resolve_review_thread w',
    'search_pull_requests r',
    'submit_pending_pull_request_review w',
    'unhide_pull_request_review w',
    'unhide_pull_request_review_comment w',
    'unresolve_review_thread w',
    'update_pull_request w',
    'update_pull_request_body w',
    'update_pull_request_branch w',
    'update_pull_request_draft_state w',
    'update_pull_request_state w',
    'update_pull_request_title w',
  ],
  repos: [
    'create_branch w',
    'create_or_update_file w repo,workflow',
    'create_repository w',
    'delete_file w repo,workflow',
    'delete_repository w delete_repo,repo',
    'fork_repository w',
    'get_commit r',
    'get_file_blame r',
    'get_file_contents r',
    'get_latest_release r',
    'get_release_by_tag r',
    'get_tag r',
    'list_branches r',
    'list_commits r',
    'list_releases r',
    'list_repository_collaborators r',
    'list_tags r',
    'push_files w repo,workflow',
    'search_code r',
    'search_commits r',
    'search_repositories r',
  ],
  secret_protection: [
    'get_secret_scanning_alert r security_events',
    'list_secret_scanning_alerts r security_events',
    'update_secret_scanning_alert w security_events',
  ],
  security_advisories: [
    'get_global_security_advisory r security_events',
    'list_global_security_advisories r security_events',
    'list_org_repository_security_advisories r security_events',
    'list_repository_security_advisories r security_events',
  ],
  stargazers: [
    'list_starred_repositories r',
    'star_repository w',
    'unstar_repository w',
  ],
  users: [
    'search_users r',
  ],
}

const added = 'copilot_automations'

function extraction(withAdded) {
  const entities = []
  const relationships = []
  const scopes = new Set()
  // A tool in two toolsets (`get_label`) is one tool that both contain.
  const seen = new Set()
  for (const [toolset, tools] of Object.entries(toolsets)) {
    if (toolset === added && !withAdded) continue
    entities.push({id: `toolset:${toolset}`, kind: 'toolset', label: toolset})
    for (const line of tools) {
      const [name, access, listed = 'repo'] = line.split(' ')
      relationships.push({id: `toolset:${toolset}->tool:${name}`, kind: 'contains', from: `toolset:${toolset}`, to: `tool:${name}`})
      if (seen.has(name)) continue
      seen.add(name)
      entities.push({id: `tool:${name}`, kind: 'tool', label: name, data: {readOnly: access === 'r'}})
      for (const scope of listed === '-' ? [] : listed.split(',')) {
        scopes.add(scope)
        relationships.push({id: `tool:${name}->scope:${scope}`, kind: 'requires', from: `tool:${name}`, to: `scope:${scope}`})
      }
    }
  }
  for (const scope of [...scopes].sort()) entities.push({id: `scope:${scope}`, kind: 'scope', label: scope})
  return {protocolVersion: 0, schema: 'graph/v0', entities, relationships}
}

for (const [name, withAdded] of [
  ['before', false],
  ['after', true],
]) {
  writeFileSync(path.join(here, `mcp-tools-${name}.json`), `${JSON.stringify(extraction(withAdded), null, 2)}\n`)
}
