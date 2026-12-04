// ---------------------------------------------------------------------------------------------------------------
// Agent prompt files: markdown for coding agents (docs/agents/*.md), which the CLI bundles and prints with
// `projections help agents NAME`, and which the docs' "paste into your coding agent" prompts point at. Each is a setup
// page's text, or the guide the CLI prints with `projections help authoring` (the skill `projections init` writes),
// behind a brief for the agent.
import {readFile} from 'node:fs/promises'
import {join, posix} from 'node:path'
import {fail, header, projections, root, run} from './shared.mjs'

export const agentsDir = 'docs/agents'
/**
 * The repository's files on GitHub, where links for people (and the install prompt, for agents without the CLI) go.
 * The CLI's `DOCS_BASE` (packages/cli/src/docs.rs) and the VS Code extension's are the same; repoint all three together.
 */
const DOCS_BASE = 'https://github.com/githubnext/projections/blob/main/'
/**
 * The release this checkout is (the Cargo workspace's version, which `tools version` sets). The prompts link the
 * install prompt at its tag, so a prompt read at a release installs with that release's instructions; `tools version`
 * moves the links with the version.
 */
async function releaseTag() {
  const cargo = await readFile(join(root, 'Cargo.toml'), 'utf8')
  const version = /^\[workspace\.package\][^[]*?\nversion\s*=\s*"([^"]+)"/mu.exec(cargo)?.[1]
  if (!version) fail('Cargo.toml has no [workspace.package] version')
  return `v${version}`
}

/**
 * A markdown page's body for an agent: without its title, links absolute (GitHub source), and each prompt block (the
 * docs site's copy button, `\x60\x60\x60prompt Title`) as a plain `text` block, so the sentence leading into it still
 * has what it introduces.
 */
export function agentText(file, text) {
  return text
    .replace(/^# .*\n+/u, '')
    .replaceAll(/^\x60\x60\x60prompt[^\n]*$/gmu, '\x60\x60\x60text')
    .replaceAll(/\]\((?![a-z][a-z0-9+.-]*:|#)([^)#\s]+)(#[^)\s]*)?\)/giu, (_, path, anchor = '') => {
      const target = posix.normalize(posix.join(posix.dirname(file), path))
      if (target.startsWith('..')) fail(`${file}: link ${path} leaves the repository`)
      return `](${DOCS_BASE}${target}${anchor})`
    })
}
const agentBody = async file => agentText(file, await readFile(join(root, file), 'utf8'))

/**
 * The lines of `text` outside code that end a paragraph with a colon but aren't followed by what it introduces (a
 * list, code block, table, quote or HTML), as `line: text`: a block the generator dropped leaves one of these.
 */
export function danglingLeadIns(text) {
  const lines = text.split('\n')
  const found = []
  let fenced = false
  lines.forEach((line, index) => {
    if (/^\s*\x60\x60\x60/u.test(line)) fenced = !fenced
    if (fenced || !/:\s*$/u.test(line) || lines[index + 1]?.trim()) return
    const next = lines.slice(index + 1).find(candidate => candidate.trim())
    if (next === undefined || !/^\s*(?:[-*+] |\d+[.)] |\x60\x60\x60|[|<>]| {4})/u.test(next)) found.push(`${index + 1}: ${line.trim()}`)
  })
  return found
}
/** Demotes every heading outside code by one level, so a guide nests under the brief's title. */
const demoteHeadings = text => {
  let fenced = false
  return text
    .split('\n')
    .map(line => {
      if (/^\x60\x60\x60/u.test(line)) fenced = !fenced
      return !fenced && /^#{1,5} /u.test(line) ? `#${line}` : line
    })
    .join('\n')
}
const brief = (title, sources, summary, steps) =>
  `${header(sources)}# ${title}

${summary}

## Your task

${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}
`

export async function agents() {
  const install = `https://github.com/githubnext/projections/blob/${await releaseTag()}/${agentsDir}/install.md`
  const authoring = run(projections(), ['help', 'authoring'])
  const docs = {
    [`${agentsDir}/install.md`]: `${brief(
      'Install the Projections CLI',
      ['docs/setup/install.md'],
      'This file guides you, a coding agent, to install the Projections CLI on this machine for the person you are helping.',
      [
        'Check whether it is already installed: `projections --version`. If it prints a version, you are done.',
        'Download and verify the release asset for this platform as described below. Never skip verification. If `gh` fails with HTTP 403, follow “When `gh` gets a 403” to download and verify without a token.',
        'Put it on the PATH as `projections`, in a directory in the person’s home directory unless they ask otherwise.',
        'Verify: `projections --version` prints a version.',
      ],
    )}
${await agentBody('docs/setup/install.md')}`,
    [`${agentsDir}/explore.md`]: `${brief(
      'Explore Projections in this repository',
      ['docs/setup/quick-start.md'],
      'This file guides you, a coding agent, to find the projections that apply to this repository, try them on its recent pull requests, and help the person choose which to keep and add to CI. You work with the Projections tools or the `projections` CLI, and show the person the projections yourself in the Projections viewer, a page on this machine that you drive and they watch. Nothing is written until they choose.',
      [
        'Prefer the Projections tools when you have them: in VS Code’s agent the Projections extension offers them, and an MCP client gets them from `projections mcp` (an MCP server over standard input and output; add it as a stdio server run in this repository). They do each step below and answer in short text; writes preview first and write only once confirmed (over MCP, call again with the preview’s `confirm` token after the person agrees). Otherwise use the CLI commands below.',
        `Check the CLI: \`projections --version\`. If it is missing, install it by following ${install}.`,
        "Propose: the `explore` tool, or `projections explore --list --json`, lists the projections whose built-in extractors apply here, each with the files that suggested it and what it `needs` first (configuration, or an install such as the repository's own TypeScript): do that, or leave it out.",
        'Sweep: the `sweep` tool, or `projections explore --sweep --json`, runs each one on the last 20 merges into this branch (`--last N` for more). Projections that run repository code are skipped unless you pass `--trust`; ask the person first.',
        'Report, per projection, the pull requests it changed on and how (for example `#12: 3 added, 1 removed`), ' +
          "why it failed when it did (the sweep gives the extractor's own words), and its `signal`, which ranks the sweep: `rare` (only on structural work: worth a look), `noisy` (on nearly every change: likely noise, so don’t recommend it) or `quiet` (never changed here, or only version updates: a dependency or action bump marked `versionOnly`); and the pull requests where several changed. " +
          'Recommend projections that show something characteristic of this codebase (the picture a long-time maintainer would recognize as theirs), not just the ones that change least. Don’t add `repository-map` or `code-statistics`, which explore no longer proposes: they only show what Projections can draw, not this codebase. ' +
          'To look at one yourself, draw it: `projections compare <before>..<after> -p <id> --png FILE` (a new file outside the repository).',
        'Ask the person which projections to keep. Never adopt or change CI on your own; a request to set projections up for them is their go-ahead to adopt the few the sweep shows are worth having, so you can show them. Say which you adopted and why.',
        'Adopt what they chose: `projections adopt <id>... --dry-run`, then `projections adopt <id>...`. ' +
          'Built-in projections fit standard systems like Actions workflows, database schemas and package dependencies, but rarely cover what’s distinctive about a codebase. Name the characteristic systems they missed (its own registries, extension points, protocols, pipelines) and offer to build projections for them, usually with custom renderers. ' +
          'To build one, run `projections help agents create-projection` and follow what it prints.',
        'Show them each adopted projection yourself: `projections view show -p <id> --choice bookmark:<bookmark>` (or the `open_projection` tool) shows it in the Projections viewer on a pull request it changed on (`projections bookmark list` lists the ones adopt saved) and prints the viewer’s URL. When the person asks to “open it in the inspector” or to “show” a projection, they mean this viewer.',
        'Open that page for them the first time: in your own browser if you have one (Codex’s, for example), else in the system browser by adding `--open`. Give them the bare link only when you can open neither. Later `projections view show` calls change what the open page shows; to show several projections side by side, give each its own page with `--viewer <name>` (the `viewer` input), and open each. ' +
          'In the GitHub Copilot app, use the Projections canvas instead of a browser tab: run `projections canvas install` once, then open the `projections` canvas, which shows the same viewer in the app’s theme (one canvas per viewer name).',
        'Talk them through what each one shows, and remove the definitions of any they don’t want. People who want an editor-integrated experience closer to the code can also use the VS Code extension (**Projections: Explore Repository**, under “Alternate path: the VS Code extension” below).',
        'When they are happy, offer to add Projections to their CI: run `projections help agents ci` and follow what it prints. Commit only if they ask.',
      ],
    )}
${await agentBody('docs/setup/quick-start.md')}`,
    [`${agentsDir}/create-projection.md`]: `${brief(
      'Create a projection',
      ['projections help authoring (packages/cli/templates/SKILL.md)'],
      'This file guides you, a coding agent, to build a Projections projection for this repository: an extractor that reads the system the person described, presented by a renderer that fits it. The person’s request says what the projection should show.',
      [
        `Check the CLI: \`projections --version\`. If it is missing, install it by following ${install}.`,
        'Scaffold: `projections init <id>`, with a short ID for what the person wants to see (for example `service-map`). ' +
          'It writes the definition, a starter extractor in this project’s toolchain and the projections skill, which holds the guide below, in the skills directory the repository already uses (else `.agents/skills/`), and prints where. ' +
          'Tell the person where it went; if the repository keeps its skills somewhere else, pass `--skills-dir DIR`, and if they don’t want the skill, `--no-skill`. ' +
          'If you are Claude Code, or the person uses it, add `--claude` so Claude Code finds the skill too. ' +
          'Then run the repository’s own formatter and linter on the files it wrote, and install the renderer through the package registry the repository configures (“Make the files the repository’s own” below).',
        'Build the extractor and its renderer using the guide below, aiming for a picture a long-time maintainer recognizes as their codebase (see “Aim for recognition”). ' +
          'For a system characteristic of this codebase, write a custom renderer on the renderer kit (`projections init <id> --renderer custom`); built-ins suit standard systems such as Actions workflows, database schemas or package dependencies. ' +
          'Keep in `data` only facts about each item itself: a count or list of things elsewhere (“files importing this module”) or a line number makes an item modified on changes that didn’t touch it.',
        'Verify: `projections check -p <id> --trust` (or the `check` tool) passes. Fix everything it reports; don’t weaken the projection to make it pass.',
        'Look at it before the person does: draw a real change (`projections compare <before>..<after> -p <id> --trust --definition-revision working-tree --png FILE`); for a custom renderer, check it against the “Visual craft” list below. Fix what fails, redraw and check again.',
        'Show it to the person yourself, then discuss it: open it in the Projections viewer on a change where it says something (`projections view show -p <id> --before <before> --after <after>`, or the `open_projection` tool), in your own browser if you have one or the system browser (`--open`) otherwise, as “Show the person” below says. ' +
          'Tell them what it shows and ask whether it looks like their codebase. If their reaction is lukewarm, treat it as a miss and rework it. Commit only if they ask.',
      ],
    )}
${demoteHeadings(authoring.trim())}
`,
    [`${agentsDir}/ci.md`]: `${brief(
      'Add Projections to CI',
      ['docs/setup/ci.md'],
      'This file guides you, a coding agent, to add the Projections GitHub Action to this repository’s CI, so every pull request and push summarizes how its projections changed and uploads them as an artifact. Where the step belongs depends on the repository’s CI, so no command writes it: you read the workflows, reason about where it fits, and propose the change for the person to approve.',
      [
        'Check that the repository defines at least one projection: `projections list`. If it defines none, say so and stop: they are adopted with `projections explore` and `projections adopt`, or built with `projections init`. Note which projections it says run repository code (they need `trust: true`), and run `projections doctor` for the toolchains and prepare steps their extractors use.',
        'Read every workflow in `.github/workflows/`: its triggers, default branch, runners, matrices, permissions, path filters, and each job’s setup, install and build steps. If one already runs `githubnext/projections`, say so and stop.',
        'Decide where the step belongs, as “Where it goes” below explains. The default is a step in the job that already sets up the toolchains and installs the dependencies (in a repository with one build, test and lint workflow, that job), after its install, build and test steps, so nothing is installed twice and the step can read what they produced.',
        'Propose a workflow of its own only when no job sets up what the extractors need, every projection only reads files, or the job can’t take the step.',
        'Adapt the step to that job: change its checkout to `persist-credentials: false` (and `fetch-depth: 0` only if they want `compare: true`); guard the step with `if:` when the workflow runs on events other than `pull_request` and `push`; run it in one matrix entry only; add `working-directory` for a project in a subdirectory.',
        'Add `trust: true` only for projections that need it, in a job with read-only permissions and no secrets. Check what the checkout change affects, such as a later step that pushes with the checkout’s credentials, and pick the narrowest fix.',
        'Show the person the diff and why you chose that place over the alternatives, including what it costs (a step after the build and tests, and a full-history checkout if they compare) and what a pull request projects (below). Write it only once they agree; never change CI on your own.',
        'Commit only if they ask. After the change is merged, every push and pull request run uploads the projections of the commit it checked out.',
      ],
    )}
${await agentBody('docs/setup/ci.md')}`,
  }
  for (const [file, text] of Object.entries(docs)) {
    const dangling = danglingLeadIns(text)
    if (dangling.length) fail(`${file}: a sentence ends with a colon and nothing follows it (line ${dangling.join(', line ')})`)
  }
  return docs
}
