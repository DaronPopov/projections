import type {User} from './types'

export const formatAccount = (user: User): string => {
  const label = `${user.name} <${user.id}>`
  return label.trim()
}
