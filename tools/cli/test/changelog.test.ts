import assert from 'node:assert/strict'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {changelogProblems, parseFragment, readFragments} from '../src/lib/changelog.ts'
import {assembleChangelog, releaseFragments, renderSection} from '../src/lib/changelog-notes.ts'

const fragment = (section: string, ...lines: string[]) => `---\nsection: ${section}\n---\n\n${lines.join('\n')}\n`

const changelog = [
  '# Changelog',
  '',
  'What changed in each release.',
  '',
  '## v0.3.1',
  '',
  '### Behaviour changes in 0.3.1',
  '',
  '- **Old** (#1).',
  '',
  '## v0.3.0',
  '',
  '### Fixes',
  '',
  '- **Older** (#0).',
  '',
].join('\n')

/** A repository with CHANGELOG.md and the given fragments in changelog.d/. */
function repository(fragments: Record<string, string>, text = changelog): string {
  const root = mkdtempSync(join(tmpdir(), 'tools-changelog-'))
  mkdirSync(join(root, 'changelog.d'))
  writeFileSync(join(root, 'CHANGELOG.md'), text)
  writeFileSync(join(root, 'changelog.d/README.md'), '# Changelog fragments\n')
  for (const [name, body] of Object.entries(fragments)) writeFileSync(join(root, 'changelog.d', name), body)
  return root
}

test('a fragment names its section and holds one-line list items', () => {
  const parsed = parseFragment('changelog.d/12.md', fragment('fixes', '- **A fix** (#12). Why.', '  - A detail.'))
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(parsed.fragment, {file: 'changelog.d/12.md', section: 'fixes', lines: ['- **A fix** (#12). Why.', '  - A detail.']})
})

test('a malformed fragment says what to fix, at its line', () => {
  const messages = (file: string, text: string) =>
    parseFragment(file, text).problems.map(({line, message}) => [line, message.split(':')[0]])
  assert.deepEqual(messages('changelog.d/12.md', '- no front matter\n'), [[1, 'A fragment starts with front matter naming its section']])
  assert.match(String(messages('changelog.d/12.md', fragment('bugs', '- x'))[0]?.[1]), /"bugs" is not a section/u)
  assert.deepEqual(messages('changelog.d/12.md', fragment('fixes', '- **A fix**', 'wrapped onto a second line.')), [
    [6, 'Every line is a list item ("- …", nested "  - …"), and each item stays on one line'],
  ])
  assert.deepEqual(messages('changelog.d/12.md', fragment('fixes', '### Fixes', '- x')), [[5, 'A fragment has no headings']])
  assert.deepEqual(messages('changelog.d/12.md', fragment('intro', '- not a list')), [[5, 'The intro is paragraphs, not a list']])
  assert.deepEqual(messages('changelog.d/12.md', fragment('fixes')), [[3, 'The fragment has no entries']])
  assert.match(String(messages('changelog.d/Fix_It.md', fragment('fixes', '- x'))[0]?.[1]), /named for its pull request/u)
})

test('notes list sections in order, fragments by pull request number then slug, versioned headings carry the version', () => {
  const root = repository({
    'zeta.md': fragment('fixes', '- **Slug z**.'),
    '100.md': fragment('fixes', '- **Fix 100** (#100).'),
    '9.md': fragment('fixes', '- **Fix 9** (#9).'),
    'alpha.md': fragment('fixes', '- **Slug a**.'),
    '50.md': fragment('behaviour-changes', '- **Changed** (#50).'),
    '51.md': fragment('renderer-authors', '- **Renamed** (#51).'),
    'intro.md': fragment('intro', 'Projections 0.3.2 fixes things.', '', 'Read the behaviour changes.'),
  })
  try {
    const {fragments, problems} = readFragments(root)
    assert.deepEqual(problems, [])
    assert.equal(
      renderSection(fragments, '0.3.2'),
      `${[
        '## v0.3.2',
        'Projections 0.3.2 fixes things.\n\nRead the behaviour changes.',
        '### Behaviour changes in 0.3.2',
        '- **Changed** (#50).',
        '### For renderer authors in 0.3.2',
        'Upgrade `@githubnext/projections` to `https://github.com/githubnext/projections/releases/download/v0.3.2/githubnext-projections-0.3.2.tgz` together with the 0.3.2 CLI.\n\n- **Renamed** (#51).',
        '### Fixes',
        '- **Fix 9** (#9).\n- **Fix 100** (#100).\n- **Slug a**.\n- **Slug z**.',
      ].join('\n\n')}\n`,
    )
    assert.match(renderSection(fragments), /^## Unreleased\n[\s\S]*\n### Behaviour changes\n/u)
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

test("the release step writes the version's notes above the latest release and deletes the fragments", () => {
  const root = repository({'7.md': fragment('fixes', '- **Fix** (#7).')})
  try {
    assert.deepEqual(releaseFragments(root, '0.3.2'), ['CHANGELOG.md', 'changelog.d/7.md'])
    assert.equal(
      readFileSync(join(root, 'CHANGELOG.md'), 'utf8'),
      changelog.replace('## v0.3.1', '## v0.3.2\n\n### Fixes\n\n- **Fix** (#7).\n\n## v0.3.1'),
    )
    assert.equal(existsSync(join(root, 'changelog.d/7.md')), false)
    assert.equal(existsSync(join(root, 'changelog.d/README.md')), true)
    assert.deepEqual(releaseFragments(root, '0.3.3'), [], 'nothing to assemble, nothing changed')
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

test("a release after its prerelease adds to the prerelease's notes, in section order", () => {
  const beta = assembleChangelog(changelog, readFragmentsOf({'8.md': fragment('fixes', '- **Beta fix** (#8).')}), '0.3.2-beta.1')
  assert.match(beta, /## v0\.3\.2\n\n### Fixes\n\n- \*\*Beta fix\*\* \(#8\)\.\n\n## v0\.3\.1/u)
  const final = assembleChangelog(
    beta,
    readFragmentsOf({
      '9.md': fragment('fixes', '- **Final fix** (#9).'),
      '10.md': fragment('behaviour-changes', '- **Changed** (#10).'),
    }),
    '0.3.2',
  )
  assert.equal(
    final.slice(0, final.indexOf('## v0.3.1')),
    [
      '# Changelog',
      '',
      'What changed in each release.',
      '',
      '## v0.3.2',
      '',
      '### Behaviour changes in 0.3.2',
      '',
      '- **Changed** (#10).',
      '',
      '### Fixes',
      '',
      '- **Beta fix** (#8).',
      '- **Final fix** (#9).',
      '',
      '',
    ].join('\n'),
  )
})

test('a fragment problem stops the release step before anything changes, and the gate reports a hand-written Unreleased section', () => {
  const root = repository(
    {'7.md': fragment('fixes', '- ok'), '8.md': fragment('nope', '- x')},
    changelog.replace('## v0.3.1', '## Unreleased\n\n## v0.3.1'),
  )
  try {
    assert.throws(() => releaseFragments(root, '0.3.2'), /changelog\.d\/8\.md:2: "nope" is not a section/u)
    assert.equal(existsSync(join(root, 'changelog.d/7.md')), true)
    assert.deepEqual(
      changelogProblems(root).map(({file, line}) => [file, line]),
      [
        ['changelog.d/8.md', 2],
        ['CHANGELOG.md', 5],
      ],
    )
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

/** Fragments parsed from texts by file name, in assembly order. */
function readFragmentsOf(texts: Record<string, string>) {
  const root = repository(texts)
  try {
    return readFragments(root).fragments
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
}

test("a prerelease's notes name its base version but its own tarball, and the final release's notes upgrade to the final", () => {
  const authors = readFragmentsOf({'51.md': fragment('renderer-authors', '- **Renamed** (#51).')})
  const tarball = (release: string) =>
    `https://github.com/githubnext/projections/releases/download/v${release}/githubnext-projections-${release}.tgz\` together with the ${release} CLI.`
  const preview = renderSection(authors, '0.3.2-beta.1')
  assert.match(preview, /^## v0\.3\.2\n\n### For renderer authors in 0\.3\.2\n/u)
  assert.ok(preview.includes(tarball('0.3.2-beta.1')))
  const beta = assembleChangelog(changelog, authors, '0.3.2-beta.1')
  assert.ok(beta.includes(tarball('0.3.2-beta.1')))
  const final = assembleChangelog(beta, [], '0.3.2')
  assert.ok(
    final.includes(tarball('0.3.2')) && !final.includes('beta.1'),
    'the final release, with no new fragments, still updates the line',
  )
  assert.equal(assembleChangelog(final, [], '0.3.2'), final, 'nothing more to change')
})

test("a final release that adds a section after the prerelease's last keeps one blank line before the next release", () => {
  const beta = assembleChangelog(changelog, readFragmentsOf({'8.md': fragment('behaviour-changes', '- **Changed** (#8).')}), '0.3.2-beta.1')
  const final = assembleChangelog(beta, readFragmentsOf({'9.md': fragment('fixes', '- **Fix** (#9).')}), '0.3.2')
  assert.ok(final.includes('### Fixes\n\n- **Fix** (#9).\n\n## v0.3.1'), final)
})
