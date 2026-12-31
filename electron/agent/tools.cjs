const definitions = {
  list_resources: [
    'List project-linked and granted resources with their IDs and availability. A link alone grants no access.'
  ],
  db_schema: ['Inspect tables, columns, keys and indexes before writing SQL.', 'databases', 'read'],
  db_query: [
    'Run one read-only SELECT, WITH, SHOW or EXPLAIN. Use explicit limits and named :params.',
    'databases',
    'read',
    'sql'
  ],
  db_execute: [
    'Apply one SQL change. Requires write permission. Check affected rows before retrying.',
    'databases',
    'write',
    'sql'
  ],
  ssh_run: [
    'Run one shell command on a connected server. Requires write permission even for diagnostic commands.',
    'servers',
    'write',
    'command'
  ],
  ssh_read_file: [
    'Preview up to 128 KiB of a remote UTF-8 file by absolute path.',
    'servers',
    'read',
    'path'
  ],
  ssh_list_files: [
    'List files in an absolute remote directory, or omit path for home.',
    'servers',
    'read',
    'path'
  ]
}
const tools = Object.entries(definitions).map(([name, [description, kind, level, field]]) => {
  const properties = kind
    ? { resource: { type: 'string', description: 'Resource ID from list_resources' } }
    : {}
  const required = Object.keys(properties)
  if (field) {
    properties[field] = { type: 'string' }
    if (name !== 'ssh_list_files') required.push(field)
    if (field === 'sql')
      properties.params = {
        type: 'object',
        additionalProperties: { type: ['string', 'number', 'boolean', 'null'] }
      }
  }
  return {
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false }
  }
})
function validate(name, args) {
  const tool = tools.find((t) => t.name === name)
  if (!tool || !args || Object.getPrototypeOf(args) !== Object.prototype) throw Error('Invalid tool.')
  const { properties, required } = tool.inputSchema
  if (
    required.some((k) => !args[k]) ||
    Object.keys(args).some(
      (k) => !Object.hasOwn(properties, k) || typeof args[k] !== properties[k].type
    )
  )
    throw Error('Invalid arguments.')
  return definitions[name]
}
module.exports = { tools, validate }
