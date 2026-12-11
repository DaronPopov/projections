import {mkdtempSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type {Entity, Extraction, Relationship} from '@githubnext/projections-schemas'

/**
 * Large synthetic extractions, for timing the renderer checks at the sizes real projects reach: a database schema of
 * many tables, an architecture of tens of resources and a dependency graph of a large workspace. Each `after` revision
 * adds, removes, renames and modifies items throughout, so the comparison has many changes in several steps.
 */
type Revision = 'before' | 'after'

function document(schema: Extraction['schema'], entities: Entity[], relationships: Relationship[]): Extraction {
  return {protocolVersion: 0, schema, entities, relationships}
}

/** `tables` tables of seven or eight columns, a primary key and an index each, and a foreign key to an earlier table. */
export function largeSchema(tables: number, revision: Revision): Extraction {
  const after = revision === 'after'
  const entities: Entity[] = []
  const relationships: Relationship[] = []
  const names = Array.from({length: tables}, (_, index) => `Table${String(index).padStart(3, '0')}`).filter(
    (_, index) => !(after && index % 40 === 3),
  )
  if (after) names.push('AuditLog')
  for (const [index, table] of names.entries()) {
    entities.push({id: `table:${table}`, kind: 'table', label: table})
    const columns = ['Id', 'Name', 'CreatedAt', 'UpdatedAt', 'OwnerId', 'Status', 'Notes', ...(index % 3 === 0 ? ['ParentId'] : [])]
    if (after && index % 7 === 0) columns.push('Archived')
    for (const column of columns) {
      const columnType = () => {
        if (column.endsWith('Id')) return 'uuid'
        if (column.endsWith('At')) return 'timestamp'
        return after && index % 5 === 0 && column === 'Name' ? 'character varying(400)' : 'character varying(200)'
      }
      const type = columnType()
      entities.push({id: `column:${table}.${column}`, kind: 'column', label: column, data: {type, nullable: column === 'Notes'}})
      relationships.push({id: `contains:${table}.${column}`, kind: 'contains', from: `table:${table}`, to: `column:${table}.${column}`})
    }
    entities.push({id: `key:PK_${table}`, kind: 'primary-key', label: `PK_${table}`, data: {columns: ['Id']}})
    relationships.push(
      {id: `constraint:PK_${table}`, kind: 'constraint', from: `table:${table}`, to: `key:PK_${table}`},
      {id: `key-column:PK_${table}.Id`, kind: 'key-column', from: `key:PK_${table}`, to: `column:${table}.Id`},
    )
    entities.push({id: `index:IX_${table}_OwnerId`, kind: 'index', label: `IX_${table}_OwnerId`, data: {columns: ['OwnerId']}})
    relationships.push(
      {id: `has-index:IX_${table}_OwnerId`, kind: 'index', from: `table:${table}`, to: `index:IX_${table}_OwnerId`},
      {id: `index-column:IX_${table}_OwnerId`, kind: 'index-column', from: `index:IX_${table}_OwnerId`, to: `column:${table}.OwnerId`},
    )
    const target = index > 0 ? names[Math.floor(index / 2)] : undefined
    if (target && target !== table) {
      relationships.push({
        id: `relation:FK_${table}_${target}`,
        kind: 'relation',
        from: `table:${table}`,
        to: `table:${target}`,
        data: {columns: ['OwnerId'], principalColumns: ['Id'], name: `FK_${table}_${target}`},
      })
    }
  }
  return document('database/v0', entities, relationships)
}

/** `count` resources in five modules, each referencing an earlier one. */
export function largeArchitecture(count: number, revision: Revision): Extraction {
  const after = revision === 'after'
  const entities: Entity[] = []
  const relationships: Relationship[] = []
  const modules = 5
  const removed = (index: number) => after && index % 9 === 7
  for (let module = 0; module < modules; module++) entities.push({id: `module${module}`, kind: 'module', label: `module-${module}`})
  for (let index = 0; index < count; index++) {
    if (removed(index)) continue
    const id = `resource${index}`
    entities.push({
      id,
      kind: 'resource',
      label: after && index % 6 === 1 ? `resource-${index}-v2` : `resource-${index}`,
      data: {tier: after && index % 4 === 2 ? 'premium' : 'standard'},
    })
    relationships.push({id: `module${index % modules}->${id}`, kind: 'contains', from: `module${index % modules}`, to: id})
    const target = Math.floor(index / 2)
    if (index > 0 && !removed(target)) {
      relationships.push({id: `${id}->resource${target}`, kind: 'references', from: id, to: `resource${target}`})
    }
  }
  if (after) {
    for (let index = 0; index < 4; index++) {
      const id = `resource-new${index}`
      entities.push({id, kind: 'resource', label: `resource-new-${index}`, data: {tier: 'standard'}})
      relationships.push(
        {id: `module${index}->${id}`, kind: 'contains', from: `module${index}`, to: id},
        {id: `${id}->resource${index + 1}`, kind: 'references', from: id, to: `resource${index + 1}`},
      )
    }
  }
  return document('architecture/v0', entities, relationships)
}

/** A workspace of ten packages and `count - 10` external packages, each depending on up to three later ones. */
export function largeDependencies(count: number, revision: Revision): Extraction {
  const after = revision === 'after'
  const workspaces = 10
  const id = (index: number) => (index < workspaces ? `workspace:@acme/pkg${index}` : `package:lib-${index}`)
  const removed = (index: number) => after && index % 23 === 17
  const entities: Entity[] = []
  const relationships: Relationship[] = []
  for (let index = 0; index < count; index++) {
    if (removed(index)) continue
    const workspace = index < workspaces
    const version = after && index % 9 === 0 ? `${2 + (index % 4)}.1.0` : `${1 + (index % 4)}.0.${index % 10}`
    entities.push({
      id: id(index),
      kind: workspace ? 'package' : 'external-package',
      label: workspace ? `@acme/pkg${index}` : `lib-${index}`,
      data: {version},
    })
  }
  for (let index = 0; index < count; index++) {
    for (const target of new Set([index * 2 + 1, index * 3 + 7, index + 11])) {
      if (target >= count || removed(index) || removed(target)) continue
      relationships.push({
        id: `dependency:${id(index)}->${id(target)}`,
        kind: 'dependencies',
        from: id(index),
        to: id(target),
        label: '^1.0.0',
        data: {type: 'dependencies'},
      })
    }
  }
  if (after) {
    entities.push({id: 'package:lib-new', kind: 'external-package', label: 'lib-new', data: {version: '1.0.0'}})
    relationships.push({
      id: 'dependency:new',
      kind: 'dependencies',
      from: id(0),
      to: 'package:lib-new',
      label: '^1.0.0',
      data: {type: 'dependencies'},
    })
  }
  return document('graph/v0', entities, relationships)
}

/** A scenarios file of the large documents (`large/<id>`), each compared and alone (`<id>-now`), in a directory of its own. */
export function largeScenarios(): string {
  const pairs = [
    {id: 'schema', renderer: 'database', make: (revision: Revision) => largeSchema(150, revision)},
    {id: 'architecture', renderer: 'architecture', make: (revision: Revision) => largeArchitecture(40, revision)},
    {id: 'dependencies', renderer: 'dependencies', make: (revision: Revision) => largeDependencies(170, revision)},
  ]
  const scenarios = pairs.flatMap(({id, renderer, make}) => [
    {id, title: `Large ${id}`, renderer, before: make('before'), after: make('after')},
    {id: `${id}-now`, title: `Large ${id}, one revision`, renderer, extraction: make('after')},
  ])
  const file = join(mkdtempSync(join(tmpdir(), 'projections-large-')), 'large.scenarios.json')
  writeFileSync(file, JSON.stringify({format: 'projections.scenarios', version: 0, title: 'Large', scenarios}))
  return file
}
