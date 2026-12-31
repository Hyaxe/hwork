// Adapted from Antares SQL (MIT, vendor/antares/LICENSE), WorkspaceTabNew* and WorkspaceTabProps*.
import type { ObjectType } from '../state.svelte'
import type { Customizations } from 'common/interfaces/customizations'
import type {
  CreateViewParams,
  CreateFunctionParams,
  CreateTriggerParams,
  EventInfos,
  UserTypeDetails,
  SequenceDetails
} from 'common/interfaces/antares'
export type Kind = Exclude<ObjectType, 'table'>
export type Definition = Partial<
  CreateViewParams &
    CreateFunctionParams &
    Omit<CreateTriggerParams, 'event'> &
    EventInfos &
    UserTypeDetails &
    SequenceDetails
> & { schema: string; name: string; event?: string | string[] }
const field = (kind: Kind) =>
  (
    ({ materializedView: 'view', triggerFunction: 'func', function: 'func' }) as Partial<
      Record<Kind, string>
    >
  )[kind] ?? kind
const channel = (kind: Kind) => kind.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
export function initial(kind: Kind, schema: string, can: Customizations, table = ''): Definition {
  const base = { schema, name: '' }
  switch (kind) {
    case 'view':
    case 'materializedView':
      return {
        ...base,
        algorithm: 'UNDEFINED',
        definer: '',
        security: 'DEFINER',
        updateOption: '',
        sql: ''
      }
    case 'trigger':
      return {
        ...base,
        sql: can.triggerSql ?? '',
        definer: '',
        table,
        activation: can.triggerActivations?.[0],
        event: can.triggerMultipleEvents ? ['INSERT'] : 'INSERT'
      }
    case 'triggerFunction':
      return { ...base, sql: can.triggerFunctionSql ?? '', language: can.triggerFunctionlanguages?.[0] }
    case 'routine':
    case 'function':
      return {
        ...base,
        sql: (kind === 'routine' ? can.procedureSql : can.functionSql) ?? '',
        language: can.languages?.[0],
        definer: '',
        comment: '',
        security: 'DEFINER',
        dataAccess: 'CONTAINS SQL',
        deterministic: false,
        parameters: [],
        returns: can.functionHeaderInSql ? undefined : can.dataTypes?.[0]?.types[0].name
      }
    case 'scheduler':
      return {
        ...base,
        definer: '',
        sql: 'BEGIN\n\nEND',
        comment: '',
        execution: 'EVERY',
        every: ['1', 'DAY'],
        preserve: true,
        state: 'DISABLE'
      }
    case 'sequence':
      return {
        ...base,
        comment: '',
        nextValue: '',
        increment: '1',
        minValue: '',
        maxValue: '',
        cycle: false
      }
    case 'userType':
      return {
        ...base,
        kind: 'enum',
        comment: '',
        values: [],
        attributes: [],
        baseType: '',
        notNull: false,
        default: '',
        checks: []
      }
  }
}
export function readRequest(kind: Kind, schema: string, name: string, table = '') {
  const key = kind === 'trigger' && table && !name.startsWith(table + '.') ? table + '.' + name : name
  return {
    channel: 'get-' + (kind === 'triggerFunction' ? 'function' : channel(kind)) + '-informations',
    args: { schema, [field(kind)]: key }
  }
}
export function writeRequest(kind: Kind, current: Definition, original: Definition) {
  const editing = !!original.name
  const action = (editing ? 'alter-' : 'create-') + channel(kind)
  const args =
    kind === 'sequence' || kind === 'userType'
      ? editing
        ? { [kind === 'sequence' ? 'sequence' : 'type']: current, original }
        : { [kind]: current }
      : editing
        ? { [field(kind)]: { ...current, oldName: original.name } }
        : current
  return { channel: action, args }
}
