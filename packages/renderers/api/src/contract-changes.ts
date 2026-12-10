// What changed in a declaration's structured contract facts (api/v0) when its signature text didn't: a parameter's
// optionality, passing or default, a union member gained or lost by a type the signature names (an alias), a property
// of an object type it expands to, a generic parameter's constraint, an overload. Each is a field change named in the
// renderer's own terms, its values short code, never the contract's JSON.

import {sameValue} from '@githubnext/projections-renderer-kit'
import {align} from './align.js'
import type {DataChange} from './data-changes.js'
import {itemTexts} from './item-text.js'
import {objectMembers, pairObjects} from './object-members.js'
import {
  isSignature,
  isTypeParameter,
  isTypeRef,
  listOf,
  readableValue,
  supertypesOf,
  type Parameter,
  type Signature,
  type TypeParameter,
  type TypeRef,
} from './contract-shapes.js'

/** A fact's name within a scope (`parameter runtime · default`), or alone at the contract's top level. */
const within = (scope: string, name: string) => (scope ? `${scope} · ${name}` : name)

/** A change of one fact, or none when its two values are the same. */
function fact(path: string, before: string | undefined, after: string | undefined): DataChange[] {
  return before === after ? [] : [{path, before, after}]
}

/** A list of strings as one value: joined, or nothing when it is empty or absent (api/v0 treats those alike). */
const joined = (items: readonly string[] | undefined) => (items !== undefined && items.length > 0 ? items.join(', ') : undefined)

/** A parameter as a signature writes it: `...name?: type = default`. */
function parameterText(parameter: Parameter): string {
  const rest = parameter.variadic ? '...' : ''
  const optional = parameter.optional && parameter.default === undefined ? '?' : ''
  const value = parameter.default === undefined ? '' : ` = ${parameter.default}`
  return `${rest}${parameter.name}${optional}: ${parameter.type.text}${value}`
}

/** A generic parameter as code writes it: `T extends Base = Default`. */
function typeParameterText(parameter: TypeParameter): string {
  const type = parameter.type === undefined ? '' : `: ${parameter.type}`
  const constraints = parameter.constraints.length ? ` extends ${parameter.constraints.join(' & ')}` : ''
  const value = parameter.default === undefined ? '' : ` = ${parameter.default}`
  return `${parameter.name}${type}${constraints}${value}`
}

/** A signature as one short line: its parameters and what it returns. */
function signatureText(signature: Signature): string {
  return `(${signature.parameters.map(parameterText).join(', ')}) → ${signature.returns.text}`
}

/** Two object types' members that differ, each by its name: changed, added or removed. */
function memberChanges(scope: string, before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): DataChange[] {
  const names = [...new Set([...after.keys(), ...before.keys()])]
  return names.flatMap(name => fact(within(scope, name), before.get(name), after.get(name)))
}

/** Whether a type's union is only the type itself, so it says nothing its text doesn't. */
const opaque = (type: TypeRef) => type.union === undefined || (type.union.length === 1 && type.union[0]?.text === type.text)

/** A type's union members, or the type itself as its only member. */
const membersOf = (type: TypeRef) => type.union ?? [{text: type.text}]

/** A union's members that changed primitive (a literal's widening), by their text. */
function primitiveChanges(scope: string, before: TypeRef, after: TypeRef): DataChange[] {
  const was = new Map(membersOf(before).map(member => [member.text, member.primitive]))
  return membersOf(after).flatMap(member =>
    was.has(member.text) ? fact(within(scope, `${member.text} primitive`), was.get(member.text), member.primitive) : [],
  )
}

/**
 * The union members only one revision has. An object type in each that shares members with the other is the same
 * member changed, told apart property by property (`pairObjects`); a single member replaced by another reads as
 * `old → new`; the rest as gained or lost.
 */
function unionChanges(scope: string, removed: readonly string[], added: readonly string[]): DataChange[] {
  const objects = (texts: readonly string[]) =>
    texts.flatMap(text => {
      const members = objectMembers(text)
      return members ? [{text, members}] : []
    })
  const pairs = pairObjects(objects(removed), objects(added))
  const changes = pairs.flatMap(([was, now]) => memberChanges(scope, was.members, now.members))
  const paired = new Set(pairs.flat().map(object => object.text))
  const unpaired = (texts: readonly string[]) => texts.filter(text => !paired.has(text))
  const lost = unpaired(removed),
    gained = unpaired(added)
  const member = within(scope, 'union member')
  if (lost.length === 1 && gained.length === 1) return [...changes, {path: member, before: lost[0], after: gained[0]}]
  return [
    ...changes,
    ...lost.map(text => ({path: member, before: text, after: undefined})),
    ...gained.map(text => ({path: member, before: undefined, after: text})),
  ]
}

/** What changed in a type: its text, then (when it resolves to a union) the members that changed. */
export function typeChanges(scope: string, before: TypeRef, after: TypeRef): DataChange[] {
  // A singleton's primitive can change with its text the same (`number` gaining `primitive: number`).
  const changes = [...fact(within(scope, 'type'), before.text, after.text), ...primitiveChanges(scope, before, after)]
  if (opaque(before) && opaque(after)) return changes
  const was = membersOf(before).map(member => member.text),
    now = membersOf(after).map(member => member.text)
  return [
    ...changes,
    ...unionChanges(
      scope,
      was.filter(text => !now.includes(text)),
      now.filter(text => !was.includes(text)),
    ),
  ]
}

const optionality = (parameter: Parameter) => (parameter.optional ? 'optional' : 'required')
const arity = (parameter: Parameter) => (parameter.variadic ? 'variadic' : 'single')

/** What changed in a parameter: its name, whether it is optional or variadic, how it is passed, its default and type. */
function parameterChanges(scope: string, index: number, before: Parameter, after: Parameter): DataChange[] {
  const named = before.name === after.name ? `${scope}parameter ${after.name}` : `${scope}parameter ${index + 1}`
  return [
    ...fact(`${named} · name`, before.name, after.name),
    ...fact(`${named} · optionality`, optionality(before), optionality(after)),
    ...fact(`${named} · variadic`, arity(before), arity(after)),
    ...fact(`${named} · passing`, before.passing, after.passing),
    ...fact(`${named} · default`, before.default, after.default),
    ...fact(`${named} · attributes`, joined(before.attributes), joined(after.attributes)),
    ...typeChanges(named, before.type, after.type),
  ]
}

/** What changed in a declaration's generic parameters, each by its name: its constraints, default and type. */
export function typeParameterChanges(scope: string, before: readonly TypeParameter[], after: readonly TypeParameter[]): DataChange[] {
  const was = new Map(before.map(parameter => [parameter.name, parameter]))
  const now = new Map(after.map(parameter => [parameter.name, parameter]))
  return [...new Set([...now.keys(), ...was.keys()])].flatMap(name => {
    const a = was.get(name),
      b = now.get(name)
    const named = `${scope}type parameter ${name}`
    if (!a || !b) return fact(named, a && typeParameterText(a), b && typeParameterText(b))
    return [
      ...fact(`${named} · constraints`, joined(a.constraints), joined(b.constraints)),
      ...fact(`${named} · default`, a.default, b.default),
      ...fact(`${named} · type`, a.type, b.type),
    ]
  })
}

/** What changed in one signature: its generic parameters by name, its parameters by position, and what it returns. */
function signaturePairChanges(scope: string, before: Signature, after: Signature): DataChange[] {
  const changes = typeParameterChanges(scope, before.typeParameters ?? [], after.typeParameters ?? [])
  const count = Math.max(before.parameters.length, after.parameters.length)
  for (let index = 0; index < count; index++) {
    const a = before.parameters[index],
      b = after.parameters[index]
    if (a && b) changes.push(...parameterChanges(scope, index, a, b))
    else changes.push(...fact(`${scope}parameter ${(a ?? b)?.name ?? index + 1}`, a && parameterText(a), b && parameterText(b)))
  }
  changes.push(
    ...typeChanges(`${scope}returns`, before.returns, after.returns),
    ...fact(`${scope}returns · attributes`, joined(before.returnAttributes), joined(after.returnAttributes)),
  )
  return changes
}

/**
 * What changed between two lists of signatures, overload by overload when there are several: the overloads both keep
 * unchanged are lined up first (`align`), so one inserted early reads as added rather than as every later one changed.
 * An overload is numbered by its place in the revision that has it (After's when both do).
 */
function signatureChanges(before: readonly Signature[], after: readonly Signature[]): DataChange[] {
  const several = Math.max(before.length, after.length) > 1
  return align(before, after, sameValue).flatMap(({before: a, after: b}) => {
    const number = (b ?? a)?.index ?? 0
    if (a && b) return signaturePairChanges(several ? `overload ${number + 1} · ` : '', a.item, b.item)
    return fact(`overload ${number + 1}`, a && signatureText(a.item), b && signatureText(b.item))
  })
}

/** The items only one of two lists has, each lost or gained, under `path`. */
function itemChanges(path: string, before: readonly string[], after: readonly string[]): DataChange[] {
  return [
    ...before.filter(text => !after.includes(text)).map(text => ({path, before: text, after: undefined})),
    ...after.filter(text => !before.includes(text)).map(text => ({path, before: undefined, after: text})),
  ]
}

/** The same change found twice (a property changed in each member of a union) listed once. */
function distinctChanges(changes: readonly DataChange[]): DataChange[] {
  const seen = new Set<string>()
  return changes.filter(change => {
    const key = JSON.stringify([change.path, change.before, change.after])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Both values as a list of `T`, or nothing when either isn't one. */
function lists<T>(before: unknown, after: unknown, read: (value: unknown) => T[] | undefined): [T[], T[]] | undefined {
  const a = read(before),
    b = read(after)
  return a && b ? [a, b] : undefined
}

/** How each structured contract field's changes are told, from its two values; nothing when they aren't what api/v0 says. */
const fieldChanges: Record<string, (before: unknown, after: unknown) => DataChange[] | undefined> = {
  signatures: (before, after) => {
    const both = lists(before, after, value => listOf(value, isSignature))
    return both && signatureChanges(...both)
  },
  type: (before, after) => (isTypeRef(before) && isTypeRef(after) ? typeChanges('', before, after) : undefined),
  typeParameters: (before, after) => {
    const both = lists(before, after, value => listOf(value, isTypeParameter))
    return both && typeParameterChanges('', ...both)
  },
  supertypes: (before, after) => {
    const both = lists(before, after, supertypesOf)
    return both && itemChanges('supertype', ...both)
  },
}

/**
 * What changed in one of a declaration's api/v0 contract fields whose value is structured, as field changes in the
 * renderer's own terms: `signatures` (`parameter runtime · union member`: `"ant"` added; overload by overload when
 * there are several), a property's `type` (`union member`), `typeParameters` (`type parameter T · constraints`) and
 * `supertypes` (`extends Base` added), and any other list whose items each read as one line, by the items it gained and
 * lost (`contract.native.merged`: `{ kind: "namespace", source: "server.ts" }` added). Each change is listed once. Nothing when the field is another one, when either
 * value isn't what api/v0 says it holds, or when no change can be told this way: the caller then names the field
 * instead.
 */
export function contractChanges(field: string, before: unknown, after: unknown): DataChange[] {
  const changes = Object.hasOwn(fieldChanges, field) ? fieldChanges[field]?.(before, after) : listChanges(field, before, after)
  return distinctChanges(changes ?? [])
}

/**
 * Any other contract list of items that aren't all strings (a list of strings is shown whole, as a value), each item
 * reading as a line (`itemText`): the items it gained and lost, under its path (`contract.native.merged`).
 */
function listChanges(field: string, before: unknown, after: unknown): DataChange[] | undefined {
  if (readableValue(before) && readableValue(after)) return undefined
  const both = lists(before, after, itemTexts)
  return both && itemChanges(`contract.${field}`, ...both)
}
