import {db, log} from './db'
import type {User} from './types'

export function audit(user: User): void {
  log.info('audit', user.id, user.name)
  db.audit.push({user: user.id, at: Date.now()})
}
