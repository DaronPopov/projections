import {db, log} from './db'
import type {Row, SaveOptions, User} from './types'

/** Loads one user, or throws. */
export function loadUser(userId: string): User {
  const row = db.users.find(userId)
  if (!row) throw new Error('missing user')
  return toUser(row)
}

export function toUser(row: Row): User {
  return {id: row.id, name: row.name}
}

export function greet(user: User): string {
  return 'Hello ' + user.name
}

export function save(user: User): void {
  db.users.put(user.id, user)
  log.info('saved', user.id)
}

export function audit(user: User): void {
  log.info('audit', user.id, user.name)
  db.audit.push({user: user.id, at: Date.now()})
}

export const formatUser = (user: User): string => {
  const label = `${user.name} <${user.id}>`
  return label.trim()
}

export function purge(user: User): void {
  db.users.delete(user.id)
}
