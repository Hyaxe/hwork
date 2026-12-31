const { definitions, launchModes } = require('./providers/registry.cjs')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const drivers = require('./provider.cjs')

function check(condition, message = 'Invalid provider request.') {
  if (!condition) throw new Error(message)
}

function available(file) {
  try {
    return !!file && path.isAbsolute(file) && !/^[/\\]{2}/.test(file) && fs.statSync(file).isFile()
  } catch {
    return false
  }
}

function validate(name, model) {
  check(
    typeof name === 'string' && name.trim() && name.length <= 48 && !/[\p{Cc}\p{Cf}]/u.test(name),
    'Use a configuration name of up to 48 characters.'
  )
  check(
    typeof model === 'string' && /^[\w./:+-]{0,120}$/.test(model) && !model.startsWith('-'),
    'Enter a valid model ID, or leave it blank.'
  )
}

function createProfiles(
  db,
  { config, host, runs, sessions, scheduler, analytics, resolveExe = (_, exe) => exe }
) {
  const get = db.prepare("SELECT value FROM settings WHERE key='providerPresets'")
  const put = db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)')
  let busy = false
  let picked

  function read() {
    const value = get.get()?.value
    const data = value ? JSON.parse(value) : { revision: 0, groups: [] }
    return {
      revision: data.revision,
      groups: config().map((item, i) => {
        const group = data.groups[i]
        if (group) {
          for (const entry of group.entries) entry.exe = resolveExe(i, entry.exe, entry.pinned)
          return group
        }
        const active = item.profileId || 'default-' + i
        return {
          active,
          enabled: !item.disabled,
          entries: [
            {
              id: active,
              name: item.name || 'Default',
              exe: item.exe,
              pinned: item.pinned,
              model: item.model
            }
          ]
        }
      })
    }
  }

  const usable = (exe) => (host.test && exe === 'fixture') || available(exe)
  function view(data, selected) {
    const groups = data.groups.map((group) => ({
      ...group,
      entries: group.entries.map((item) => ({ ...item, available: usable(item.exe) }))
    }))
    return { revision: data.revision, groups, selected }
  }

  async function invoke(p) {
    if (p.op === 'list') return view(read())
    check(!busy, 'Finish the current provider action first.')
    busy = true
    try {
      const data = read()
      const i = p.provider
      check(Number.isInteger(i) && i >= 0 && i < drivers.names.length)
      check(p.revision === data.revision, 'Provider settings changed. Refresh to continue.')
      check(!definitions[i].unsupported, definitions[i].unsupported)
      const group = data.groups[i]
      const item = group.entries.find((row) => row.id === p.id)
      if (p.op === 'browse' || p.op === 'detect') {
        const file =
          p.op === 'browse'
            ? await host.pick('openFile', ['exe'])
            : host.test
              ? ''
              : drivers.discover(i, true)
        if (p.op === 'browse' && !file) return null
        check(available(file), 'No local CLI executable found. Choose a file with Browse.')
        check(
          process.platform !== 'win32' ||
            file.toLowerCase().endsWith('.exe') ||
            (p.op === 'detect' && definitions[i].npm && /\.[cm]?js$/i.test(file)),
          'Choose a Windows executable.'
        )
        picked = {
          provider: i,
          revision: data.revision,
          token: randomUUID(),
          file,
          pinned: p.op === 'browse'
        }
        return { token: picked.token, file }
      }
      let selected = group.active
      const previous = config()
      const before = previous[i]
      if (p.op === 'save') {
        validate(p.name, p.model)
        const name = p.name.trim()
        check(
          !group.entries.some(
            (row) => row.id !== p.id && row.name.toLowerCase() === name.toLowerCase()
          ),
          'Choose another configuration name.'
        )
        const base = group.entries.find((row) => row.id === p.from)
        check(
          p.id ? item : p.id === null && base && group.entries.length < 16,
          'Choose a saved configuration or keep at most 16 per provider.'
        )
        const entry = item || { id: randomUUID(), exe: base.exe, pinned: base.pinned }
        if (p.token !== undefined) {
          check(
            picked &&
              picked.provider === i &&
              picked.revision === data.revision &&
              picked.token === p.token &&
              available(picked.file),
            'Choose the executable again.'
          )
          entry.exe = picked.file
          entry.pinned = picked.pinned
        }
        if (definitions[i].registry) {
          const mode = p.launchMode ?? entry.launchMode ?? base?.launchMode
          check(launchModes.includes(mode), 'Choose the ACP launch arguments from the agent registry.')
          entry.launchMode = mode
        }
        entry.name = name
        entry.model = p.model
        if (!item) group.entries.push(entry)
        selected = entry.id
      } else if (p.op === 'remove') {
        check(item && item.id !== group.active, 'Activate another configuration first.')
        group.entries = group.entries.filter((row) => row.id !== p.id)
      } else if (p.op === 'activate') {
        check(item && usable(item.exe), 'Choose an available executable before activation.')
        selected = group.active = item.id
        group.enabled = true
      } else if (p.op === 'enable') {
        check(typeof p.value === 'boolean')
        if (p.value)
          check(
            usable(group.entries.find((row) => row.id === group.active).exe),
            'Choose an available executable first.'
          )
        group.enabled = p.value
      } else throw new Error('Unknown provider action.')
      const active = group.entries.find((row) => row.id === group.active)
      const next = {
        exe: group.enabled ? active.exe : '',
        pinned: active.pinned,
        launchMode: active.launchMode,
        model: active.model,
        profileId: active.id === 'default-' + i ? '' : active.id,
        name: active.name,
        disabled: !group.enabled
      }
      const changed =
        before.exe !== next.exe ||
        before.launchMode !== next.launchMode ||
        before.model !== next.model ||
        (before.profileId || '') !== next.profileId ||
        !!before.disabled !== next.disabled
      if (changed)
        check(
          ![...runs.values()].some((r) => r.provider === i),
          'Stop active runs for this provider first.'
        )
      previous[i] = next
      data.revision++
      db.exec('BEGIN IMMEDIATE')
      try {
        put.run('providerPresets', JSON.stringify(data))
        put.run('providers', JSON.stringify(previous))
        if (changed) {
          sessions.invalidate(i)
          analytics?.clearLimits(i)
          scheduler.pauseProvider(i)
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      picked = undefined
      return view(data, selected)
    } finally {
      busy = false
    }
  }
  return { invoke }
}
module.exports = { createProfiles }
