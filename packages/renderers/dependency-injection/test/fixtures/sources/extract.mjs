// Regenerates the fixtures extracted from the Shop applications beside this script: each folder is a small .NET
// application whose `Shop.Composition.Services()` the `dotnet-di` extractor reads, and `<folder>.json` in the fixtures
// directory is its extraction, unedited. It builds each one (the .NET 8 SDK) and runs its registrations, so it needs
// --trust: run it from the repository root, after `npm run tools -- build packages/cli`, with
//
//   node packages/renderers/dependency-injection/test/fixtures/sources/extract.mjs [folder…]
import {spawnSync} from 'node:child_process'
import {cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const sources = dirname(fileURLToPath(import.meta.url))
const fixtures = dirname(sources)
const root = join(sources, '../../../../../..')
const binary = join(root, 'packages/cli/dist/projections')
const definition = {
  id: 'di',
  title: 'Shop',
  extractor: 'dotnet-di',
  renderer: 'dependency-injection',
  inputs: {project: 'app/Shop.csproj', factoryType: 'Shop.Composition', factoryMethod: 'Services'},
  execution: {timeoutMs: 240_000},
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024})
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`)
}

const folders = process.argv.slice(2).length
  ? process.argv.slice(2)
  : (await readdir(sources, {withFileTypes: true})).filter(entry => entry.isDirectory()).map(entry => entry.name)
const scratch = await mkdtemp(join(tmpdir(), 'projections-di-fixtures-'))
try {
  for (const folder of folders) {
    const directory = join(scratch, folder)
    await mkdir(join(directory, '.projections'), {recursive: true})
    await cp(join(sources, folder), join(directory, 'app'), {recursive: true})
    // Restores go through the same package feed as this repository's.
    await cp(join(root, 'nuget.config'), join(directory, 'nuget.config'))
    const git = (...args) => run('git', ['-c', 'user.name=Projections', '-c', 'user.email=projections@example.com', ...args], directory)
    git('init', '--quiet')
    git('add', '--all')
    git('commit', '--quiet', '--message', folder)
    await writeFile(join(directory, '.projections', 'di.json'), `${JSON.stringify(definition, null, 2)}\n`)
    const document = join(scratch, `${folder}.document.json`)
    run(binary, ['show', 'HEAD', '-C', directory, '-p', 'di', '--definition-revision', 'working-tree', '--trust', '--output', document])
    const {extraction} = JSON.parse(await readFile(document, 'utf8'))
    await writeFile(join(fixtures, `${folder}.json`), `${JSON.stringify(extraction, null, 2)}\n`)
    console.log(`Wrote ${folder}.json: ${extraction.entities.length} entities, ${extraction.relationships.length} relationships`)
  }
} finally {
  await rm(scratch, {recursive: true, force: true})
}
