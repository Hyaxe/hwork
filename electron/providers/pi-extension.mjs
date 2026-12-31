// Loaded by Pi in the CLI process. Never expose relay credentials to shell tools.
export default function permissionExtension(pi) {
  const access = process.env.HWORK_PI_ACCESS
  const endpoint = JSON.parse(process.env.HWORK_PI_ENDPOINT || 'null')
  delete process.env.HWORK_PI_ENDPOINT
  pi.registerCommand('hwork-access', {
    description: 'Show hwork access mode',
    handler: async (_, ctx) => ctx.ui.notify(access, 'info')
  })
  pi.on('tool_call', async ({ toolName, input }, ctx) => {
    if (access === 'full' || ['read', 'grep', 'find', 'ls'].includes(toolName)) return
    if (access === 'edits' && ['edit', 'write'].includes(toolName)) return
    if (
      access === 'plan' ||
      !(await ctx.ui.confirm('Allow ' + toolName + '?', JSON.stringify(input).slice(0, 8000), {
        signal: ctx.signal
      }))
    )
      return { block: true, reason: 'Tool declined in hwork.' }
  })
  if (!endpoint) return
  for (const tool of endpoint.tools) {
    pi.registerTool({
      name: 'mcp__hwork__' + tool.name,
      label: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
      async execute(id, args, signal) {
        const response = await fetch(endpoint.url, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { ...endpoint.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name: tool.name, arguments: args }
          })
        })
        if (!response.ok) throw Error('hwork resource request denied.')
        const body = await response.json()
        if (body.error) throw Error(body.error.message)
        return { ...body.result, details: {} }
      }
    })
  }
}
