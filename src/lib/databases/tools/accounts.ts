// Adapted from Antares SQL (MIT, vendor/antares/LICENSE).
import type { UserDetails, UserAttributeDefinition } from 'common/interfaces/antares'

export function accountPayload(user: UserDetails, definitions: UserAttributeDefinition[]): UserDetails {
  const entries = Object.entries(user.attributes).flatMap(([key, raw]) => {
    const attribute = definitions.find((a) => a.name === key)
    if (attribute?.readonly) return []
    const value = typeof raw === 'string' && !raw.trim() ? null : raw
    if (attribute?.type !== 'number' || value == null) return [[key, value] as const]
    const number = Number(value)
    if (!Number.isFinite(number) || (attribute.min !== undefined && number < attribute.min))
      throw Error('Check the value of ' + key + '.')
    return [[key, number] as const]
  })
  return { ...user, name: user.name.trim(), attributes: Object.fromEntries(entries) }
}
