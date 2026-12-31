const text = (description) => ({ type: 'string', description })
const target = {
  provider: text('Provider ID from list_agents. Omit it to keep your own.'),
  model: text('Model ID from list_agents. Omit it for the default of that provider.'),
  effort: text('Reasoning effort, when that model lists efforts.')
}
const taskId = text('Task ID from delegate_task.')
const chatId = text('Chat ID from list_chats.')
/** Tools a chat uses to work with other models. Resource tools live in tools.cjs. */
const definitions = {
  list_agents: [
    'List the installed providers with their model IDs and efforts. Call it before the first delegate_task that names a model.'
  ],
  delegate_task: [
    'Start a subagent on any installed model and return at once with its task ID. It runs in its own chat, in the same folder, and sees nothing of this conversation. Its report reaches you as a message once every running subagent ends and you are idle. Use it when the user asks for subagents or another model, or for independent work in parallel.',
    {
      task: text('Complete brief: goal, files to read, limits and what to report back.'),
      title: text('Three to six words shown to the user.'),
      ...target,
      access: {
        type: 'string',
        enum: ['plan', 'ask', 'edits', 'full'],
        description:
          'plan reads only, ask requests approval, edits writes files, full runs anything. Never broader than this chat. Omit it to use the same.'
      },
      isolation: {
        type: 'string',
        enum: ['shared', 'worktree'],
        description:
          'worktree gives it a new Git branch and folder from the last commit, for edits that would collide. Default shared.'
      }
    },
    ['task']
  ],
  task_status: [
    'Read the state and report of your subagents. With wait, returns as soon as one of them ends. Do not poll: finish your turn instead when you have nothing else to do.',
    {
      task: text('One task ID. Omit it for all of them.'),
      wait: { type: 'number', description: 'Seconds to wait, up to 45.' }
    }
  ],
  task_send: [
    'Send a follow-up to one of your subagents. It keeps its context, and its new report reaches you like the first.',
    { task: taskId, message: text('What to do next.') },
    ['task', 'message']
  ],
  task_cancel: ['Stop one of your subagents.', { task: taskId }, ['task']],
  list_chats: [
    'List recent hwork chats from every project.',
    { query: text('Words to find in the title or project.') }
  ],
  read_chat: ['Read the last messages of another chat.', { chat: chatId }, ['chat']],
  send_to_chat: [
    'Send a message to another chat as the user. Only when the user asks for it.',
    { chat: chatId, message: text('Message to send.') },
    ['chat', 'message']
  ],
  create_chat: [
    'Open a separate chat in the sidebar and send its first message. Only when the user asks for a new chat. For help with your own work use delegate_task.',
    { message: text('First message.'), title: text('Short title.'), ...target },
    ['message']
  ]
}
const tools = Object.entries(definitions).map(
  ([name, [description, properties = {}, required = []]]) => ({
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false }
  })
)
/** Reaching another chat runs work with that chat's access, so a planning chat cannot. */
const planTools = [
  'list_agents',
  'delegate_task',
  'task_status',
  'task_send',
  'task_cancel',
  'list_chats',
  'read_chat'
]
const instructions =
  'hwork runs this chat. When the user asks for subagents, another model or parallel work, use delegate_task from this server: it reaches every installed provider and the user can follow each subagent. Prefer it to your built-in subagents whenever a model of another provider is named. After delegating, continue with other work or end your turn: the reports arrive as a message. Servers and databases are available through list_resources.'
/** Told to every model, since a terminal would not show any of this. */
const embeds =
  'You run inside hwork. You can embed images, video and audio in replies using Markdown image syntax with absolute file paths, as in ![Result](C:/work/result.png).'
const known = (name) => Object.hasOwn(definitions, name)
function validate(name, args) {
  const { properties, required } = tools.find((tool) => tool.name === name).inputSchema
  if (!args || Object.getPrototypeOf(args) !== Object.prototype) throw Error('Invalid arguments.')
  for (const key of required)
    if (typeof args[key] !== 'string' || !args[key].trim()) throw Error('Specify ' + key + '.')
  for (const [key, value] of Object.entries(args)) {
    const rule = Object.hasOwn(properties, key) && properties[key]
    if (!rule) throw Error('Unknown argument ' + key + '.')
    if (typeof value !== rule.type) throw Error(key + ' must be a ' + rule.type + '.')
    if (rule.enum && !rule.enum.includes(value))
      throw Error(key + ' must be one of ' + rule.enum.join(', ') + '.')
  }
}
module.exports = { tools, planTools, instructions, embeds, known, validate }
