const { start: acp } = require('./acp.cjs')

function start(o, sink) {
  const permission =
    o.access === 'full'
      ? { '*': 'allow' }
      : {
          '*': o.access === 'plan' ? 'deny' : 'ask',
          read: 'allow',
          glob: 'allow',
          grep: 'allow',
          list: 'allow',
          external_directory: 'deny',
          // hwork asks for its own tools, per resource, and the relay limits what a plan can call.
          'hwork_*': 'allow',
          ...(o.access === 'edits' ? { edit: 'allow' } : {})
        }
  const config = { permission, ...(o.model ? { model: o.model } : {}) }
  return acp(o, sink, {
    OPENCODE_PERMISSION: JSON.stringify(permission),
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config)
  })
}
module.exports = { start }
