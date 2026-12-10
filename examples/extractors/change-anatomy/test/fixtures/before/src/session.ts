import {loadUser} from './users'
import {cache} from './db'

export function current(session: {userId: string}) {
  const user = loadUser(session.userId)
  return {user, since: session.userId.length}
}

export function touch(userId: string): string {
  cache.delete(userId)
  cache.set(userId, Date.now())
  return userId
}

export class Session {
  private started = 0

  constructor(readonly userId: string) {}

  describe(): string {
    // Formatting and comments never count.
    return `session for ${this.userId}`
  }
}
