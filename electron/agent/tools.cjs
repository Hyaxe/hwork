const { keys } = require('../servers/control.cjs')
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
  terminal_run: [
    'Type one shell command in the terminal of this chat on a connected server and return what it prints. The user watches that terminal and can type in it. It keeps its folder, variables and running programs between calls. Prefer it to ssh_run. Requires write permission.',
    'servers',
    'write',
    'command',
    { wait: { type: 'number', description: 'Seconds to wait for it to end, up to 45. Default 20.' } }
  ],
  terminal_read: [
    'Read what the terminal of this chat shows, including what the user did in it.',
    'servers',
    'read',
    null,
    { wait: { type: 'number', description: 'Seconds to wait for a running command, up to 45.' } }
  ],
  terminal_input: [
    'Answer a program that waits in the terminal of this chat, or press a key such as ctrl_c. Never send passwords: the user types them. Requires write permission.',
    'servers',
    'write',
    null,
    {
      text: { type: 'string', description: 'One line to type. Add key enter to submit it.' },
      key: { type: 'string', enum: Object.keys(keys), description: 'Key to press after the text.' },
      wait: { type: 'number', description: 'Seconds to wait for a reaction, up to 45.' }
    }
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
const tools = Object.entries(definitions).map(([name, [description, kind, level, field, extra]]) => {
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
  Object.assign(properties, extra)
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
