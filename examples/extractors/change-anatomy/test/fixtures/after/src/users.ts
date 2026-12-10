import {db, log} from './db'
import type {Row, SaveOptions, User} from './types'

/** Loads one account, or throws. */
export function loadAccount(userId: string): User {
  const row = db.users.find(userId)
  if (!row) throw new Error('missing user')
  return toUser(row)
}

export function toUser(row: Row): User {
  return {id: row.id, name: row.name}
}

export function greet(user: User): string {
  return 'Hi ' + user.name
}

export function save(user: User, options?: SaveOptions): void {
  db.users.put(user.id, user)
  log.info('saved', user.id)
}

export function created(user: User): boolean {
  return db.users.has(user.id)
}
