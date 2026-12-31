const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFile } = require('node:child_process')
const { names, definitions, launchModes } = require('./registry.cjs')
const defaults = [
  ['gpt-6.3-astra', 'gpt-5.4', 'gpt-5.3-codex'],
  [
    'opus',
    'sonnet',
    'haiku',
    'claude-opus-5-6',
    'claude-sonnet-5-6',
    'claude-haiku-5-5',
    'claude-fable-5-2'
  ],
  ['openai/gpt-6.3-astra', 'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6']
]
const cache = new Map()
const learned = new Map()
function remember({ index, exe, profileId = '', endpoint }, result, options, selected) {
  if (!exe || definitions[index].driver !== 'acp') return
  const secrets = Object.values(endpoint?.headers ?? {})
    .map((value) => value.replace(/^Bearer /i, ''))
    .filter(Boolean)
  const safe = (value) => typeof value === 'string' && !secrets.some((secret) => value.includes(secret))
  const key = JSON.stringify([index, exe, profileId])
  const entries = learned.get(key) || new Map()
  const model = options.find((x) => x.id === 'model' || x.category === 'model')
  const effort = options.find(
    (x) =>
      x.category === 'thought_level' ||
      ['effortLevel', 'effort', 'reasoning_effort', 'reasoningEffort'].includes(x.id)
  )
  const values = (option) =>
    (option?.options || []).flatMap((x) => x.options || [x]).map((x) => x.value)
  const current = selected || model?.currentValue || result.models?.currentModelId
  const levels = values(effort)
    .filter((v) => safe(v) && /^\w{1,32}$/.test(v))
    .slice(0, 16)
  const ids = [
    ...values(model),
    ...(result.models?.availableModels || []).map((x) => x.modelId),
    current
  ]
  for (const id of ids) {
    if (!safe(id) || !/^\w[\w./:+-]{0,119}$/.test(id)) continue
    if (entries.size >= 256 && !entries.has(id)) continue
    if (!entries.has(id) || id === current) entries.set(id, id === current ? levels : [])
  }
  if (entries.size) {
    learned.set(key, entries)
    for (const [cacheKey, row] of cache) if (row.index === index) cache.delete(cacheKey)
  }
}
const demoModels = definitions.map(
  (d, i) => ['gpt-6.3-astra', 'claude-sonnet-5-6', 'openai/gpt-6.3-astra'][i] ?? d.models?.[0]
)
function configuredModel(index, home) {
  try {
    const file =
      index === 2
        ? path.join(
            process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
            'opencode',
            'opencode.json'
          )
        : path.join(home, index === 0 ? 'config.toml' : 'settings.json')
    if (fs.statSync(file).size > 2000000) return
    const raw = fs.readFileSync(file, 'utf8')
    return index === 0
      ? raw.split(/^\s*\[/m)[0].match(/^\s*model\s*=\s*["']([^"']+)["']/m)?.[1]
      : JSON.parse(raw).model
  } catch {}
}
function models(index, home, test, selected, known) {
  let preferred = selected || (test ? demoModels[index] : home && configuredModel(index, home))
  const rows = new Map()
  function add(id, label, efforts, effort) {
    if (typeof id !== 'string' || !/^\w[\w./:+-]{0,119}$/.test(id) || rows.has(id)) return
    const options = efforts?.length
      ? efforts
      : index >= 2 || id.includes('haiku')
        ? []
        : ['low', 'medium', 'high', 'xhigh', ...(index === 1 ? ['max'] : [])]
    rows.set(id, {
      id,
      label: label || id,
      efforts: options,
      effort: effort || options.find((x) => x === 'medium') || options[0] || ''
    })
  }
  if (!test && home && index !== 1)
    try {
      const file = path.join(home, index === 0 ? 'models_cache.json' : 'models.json')
      if (fs.statSync(file).size < 16000000) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (index === 0) {
          preferred ||=
            data.default_model ||
            data.models.find((x) => x.is_default || x.isDefault)?.slug ||
            data.models.find((x) => x.visibility === 'list')?.slug
          for (const m of data.models)
            if (m.visibility !== 'hide')
              add(
                m.slug,
                m.display_name,
                m.supported_reasoning_levels?.map((x) => x.effort),
                m.default_reasoning_level
              )
        } else
          for (const provider of Object.values(data))
            for (const m of Object.values(provider.models || {}))
              add(provider.id + '/' + m.id, m.name, Object.keys(m.variants || {}))
      }
    } catch {}
  const definition = definitions[index]
  for (const [id, levels] of known || []) if (levels.length) add(id, id, levels)
  for (const id of defaults[index] ?? definition.models ?? [])
    add(
      id,
      id,
      definition.effortLevels?.(id) ?? definition.efforts,
      definition.autopilot ? 'high' : undefined
    )
  for (const id of known?.keys() || []) add(id)
  if (!defaults[index]) {
    add(preferred, preferred, definition.efforts)
  }
  add(preferred)
  return { models: [...rows.values()], default: rows.has(preferred) ? preferred : '' }
}
function probe(exe) {
  const launch = require('../provider.cjs').invocation(exe, ['--version'])
  return new Promise((resolve) =>
    execFile(
      launch.command,
      launch.args,
      { env: launch.env, timeout: 5000, windowsHide: true, maxBuffer: 32000, cwd: os.homedir() },
      (err, stdout) => resolve(err ? '' : stdout.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] || '')
    )
  )
}
async function catalog(config, refresh = false, test = false) {
  const home = os.homedir()
  const paths = [
    process.env.CODEX_HOME || path.join(home, '.codex'),
    process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    path.join(process.env.XDG_CACHE_HOME || path.join(home, '.cache'), 'opencode')
  ]
  return Promise.all(
    config.map(async ({ exe, disabled, model, launchMode, profileId = '' }, index) => {
      const { unsupported, registry, install, login } = definitions[index]
      const needsMode = registry && !launchModes.includes(launchMode)
      const key = JSON.stringify([
        index,
        exe,
        disabled,
        test,
        paths[index],
        model,
        launchMode,
        profileId
      ])
      if (!refresh && cache.has(key)) return cache.get(key)
      let installed = false
      if (exe && !unsupported && !needsMode && !disabled) {
        try {
          installed = test || fs.statSync(exe).isFile()
        } catch {}
      }
      const version = installed ? (test ? 'demo' : await probe(exe)) : ''
      const file = !paths[index]
        ? null
        : index === 2
          ? path.join(
              process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'),
              'opencode',
              'auth.json'
            )
          : path.join(paths[index], index === 0 ? 'auth.json' : '.credentials.json')
      const auth =
        test && installed
          ? 'ready'
          : !installed ||
              !file ||
              fs.existsSync(file) ||
              process.env[['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENCODE_API_KEY'][index]]
            ? 'unknown'
            : 'signin'
      const row = {
        index,
        name: names[index],
        installed,
        version,
        path: exe,
        auth,
        ...models(
          index,
          installed ? paths[index] : undefined,
          test,
          model,
          test ? undefined : learned.get(JSON.stringify([index, exe, profileId]))
        ),
        command: installed ? login : install,
        unsupported,
        launchModes: registry ? launchModes : undefined,
        install,
        login,
        error:
          unsupported ||
          (needsMode && exe
            ? install
            : disabled
              ? 'Enable this provider in Settings.'
              : !installed
                ? 'Install with ' + install
                : !version
                  ? 'Could not read CLI version. Check the configured executable.'
                  : auth === 'signin'
                    ? 'Sign in with ' + login
                    : '')
      }
      cache.set(key, row)
      return row
    })
  )
}
module.exports = { catalog, demoModels, remember }
