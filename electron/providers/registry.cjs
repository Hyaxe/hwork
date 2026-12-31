const names = require('./names.json')
const path = require('node:path')
const os = require('node:os')

// SQLite stores the position of each provider. Append only.
const cli = (binary, driver, install, login, extra) => ({ binary, driver, install, login, ...extra })
const registry = (binary) =>
  cli(
    binary,
    'acp',
    'Install the local agent from the ACP registry and select its ACP launch arguments.',
    'Sign in using the agent CLI.',
    { registry: true }
  )
const definitions = [
  cli('codex', 'codex', 'npm install -g @openai/codex', 'codex login', {
    demo: true,
    home: 'CODEX_HOME',
    tells: 'system',
    portable: true
  }),
  cli('claude', 'claude', 'npm install -g @anthropic-ai/claude-code', 'claude auth login', {
    demo: true,
    home: 'CLAUDE_CONFIG_DIR',
    tells: 'system',
    portable: true
  }),
  cli('opencode', 'opencode', 'npm install -g @opencode/cli', 'opencode auth login', {
    demo: true,
    home: 'XDG_DATA_HOME',
    tells: 'tools',
    portable: true
  }),
  { unsupported: 'Cursor requires the Cursor Agent SDK and its credential store.' },
  cli('grok', 'acp', 'npm install -g @xai-official/grok', 'grok login', {
    npm: '@xai-official/grok',
    home: 'GROK_HOME',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    models: ['grok-4.6', 'grok-4.6-fast', 'grok-4.5'],
    demo: true,
    args: (access) =>
      access === 'full'
        ? ['agent', '--always-approve', 'stdio']
        : ['--permission-mode', 'default', 'agent', 'stdio'],
    auth: () => (process.env.XAI_API_KEY ? 'xai.api_key' : 'cached_token'),
    legacyEffort: true,
    initializeMeta: { clientType: 'extension' },
    cancelMeta: { cancelTrigger: 'ctrl_c' }
  }),
  cli('fx', 'acp', 'Install the Vercel fx CLI from fx.sh.', 'fx login', {
    args: () => ['acp'],
    models: ['gpt-5.5', 'gpt-5.4-mini'],
    efforts: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    backend: true,
    mode: (access) => (access === 'full' ? 'full-access' : 'ask')
  }),
  cli('agy', 'acp', 'Install the Antigravity CLI (agy).', 'agy acp --login', {
    home: 'GEMINI_HOME',
    env: () => ({
      GEMINI_HOME: process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini'),
      AGY_ACP_FORCE_FILE_STORAGE: '1',
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
      PYTHONUNBUFFERED: '1'
    }),
    omitEnv: [
      'GEMINI_API_KEY',
      'GOOGLE_API_KEY',
      'GOOGLE_APPLICATION_CREDENTIALS',
      'GOOGLE_CLOUD_PROJECT',
      'GOOGLE_CLOUD_LOCATION',
      'GOOGLE_CLOUD_QUOTA_PROJECT',
      'GOOGLE_GENAI_USE_VERTEXAI',
      'GCLOUD_PROJECT',
      'CLOUDSDK_CORE_PROJECT',
      'AGY_ACP_CCPA_PROJECT',
      'AGY_ACP_ENABLE_OAUTH'
    ],
    authPrefix: 'Open the following link to authenticate the ACP server: ',
    models: ['gemini-3.8-flash'],
    demo: true,
    args: () => [
      'acp',
      '--gemini-dir',
      process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini'),
      '--app-data-dir',
      'antigravity-acp'
    ],
    auth: () => 'oauth-personal',
    eager: true,
    resume: true,
    mode: () => 'default'
  }),
  cli('kiro-cli', 'acp', 'Install Kiro CLI with the V3 agent engine.', 'kiro-cli login', {
    args: () => ['acp', '--agent-engine=v3', '--auth-method=cli'],
    demo: true,
    models: ['claude-sonnet-4.6', 'claude-opus-4.8'],
    autopilot: true,
    effortLevels: (id) =>
      id === 'claude-sonnet-4.6'
        ? ['low', 'medium', 'high', 'max']
        : id === 'claude-opus-4.8'
          ? ['low', 'medium', 'high', 'xhigh', 'max']
          : []
  }),
  cli(
    'pi',
    'pi',
    'npm install -g --ignore-scripts @earendil-works/pi-coding-agent',
    'Run /login inside Pi.',
    {
      npm: '@earendil-works/pi-coding-agent',
      home: 'PI_CODING_AGENT_DIR',
      efforts: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']
    }
  ),
  { unsupported: 'Muse requires the Muse Code SDK for its MSP transport.' },
  registry('copilot'),
  registry('devin'),
  registry('droid'),
  registry('kimi'),
  registry('omp'),
  registry(null)
]
const validProvider = (i) => Number.isInteger(i) && i >= 0 && i < definitions.length
const launchModes = ['acp', '--acp', '--acp --stdio', 'stdio (no arguments)']
module.exports = { names, definitions, validProvider, launchModes }
