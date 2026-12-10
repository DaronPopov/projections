import {loadAccount} from './users'
import {cache} from './db'

export function current(session: {userId: string}) {
  const user = loadAccount(session.userId)
  return {user, since: session.userId.length}
}

export function touch(accountId: string): string {
  cache.delete(accountId)
  cache.set(accountId, Date.now())
  return accountId
}

export class Session {
  private started = 0

  constructor(readonly userId: string) {}

  describe(): string {
    return `session for ${this.userId}`
  }
}
