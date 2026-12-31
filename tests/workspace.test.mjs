import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { createWorkspace } from '../electron/workspace.cjs'
import { decode, argsFor } from '../electron/provider.cjs'
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-store-'))
  const calls = []
  const host = {
    test: true,
    notify() {},
    pick: async () => root,
    confirm: async () => false,
    provider: {
      run(options) {
        calls.push(options)
        return { finished: Promise.resolve({ text: 'response', step: 'Done', tokens: 7, error: '' }) }
      }
    }
  }
  const workspace = createWorkspace(root, host)
  t.after(() => {
    workspace.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { root, host, calls, api: workspace.invoke, workspace }
}
test('thread context, delegation and inline access', async (t) => {
  const { api, calls, workspace } = setup(t)
  assert.throws(() => workspace.checkFolder('unknown'))
  const id = await api('project')
  await api('draft', { id, value: 'keep me' })
  await api('send', { id, provider: 0, task: true, prompt: 'child' })
  assert.equal((await api('load', { id })).draft, 'keep me')
  await api('send', { id, provider: 0, prompt: 'first' })
  await api('send', { id, provider: 0, prompt: 'second' })
  assert.match(calls[2].prompt, /first/)
  assert.doesNotMatch(calls[2].prompt, /child/)
  await api('send', { id, provider: 1, prompt: 'independent', task: true, write: true })
  assert.equal(calls[3].prompt, 'independent')
  assert.equal(calls[3].write, false)
  await api('send', { id, provider: 1, prompt: 'new provider' })
  assert.match(calls[4].prompt, /first[^]*second[^]*Current request:\nnew provider$/)
  assert.doesNotMatch(calls[4].prompt, /child|independent/)
  await api('send', { id, provider: 0, prompt: 'edit', write: true })
  assert.equal((await api('list')).usage[0].tokens, 28)
})
test('linking never grants access and revocation or reconnect discards pending output', async (t) => {
  const { api, host } = setup(t)
  const id = await api('project')
  const request = { id, kind: 'servers', resource: 's', query: '/var/log/test.log' }
  let session = 1,
    count = 0
  host.servers = async (action) =>
    action === 'list' ? [{ id: 's', name: 'Server', session }] : ++count
  await api('link', { id, key: 'servers:s', enabled: true })
  await assert.rejects(api('read', request), /cancelled/)
  assert.equal(count, 0)
  host.confirm = async () => true
  assert.match(await api('read', request), /output/)
  host.servers = async (action) => {
    if (action === 'list') return [{ id: 's', name: 'Server', session }]
    session++
    return 'secret'
  }
  await assert.rejects(api('read', request), /expired/)
  host.servers = async (action) => {
    if (action === 'list') return [{ id: 's', name: 'Server', session }]
    await api('revoke', { id })
    return 'secret'
  }
  await assert.rejects(api('read', request), /expired/)
})
test('H3 scratch copy omits deleted records and gives context to any provider', async (t) => {
  const { root, api, calls, host } = setup(t)
  const file = path.join(root, 'source.sqlite')
  const db = new DatabaseSync(file)
  db.exec(
    "CREATE TABLE projection_threads(thread_id,title,updated_at,deleted_at); INSERT INTO projection_threads VALUES ('a','Title',0,null),('b','Private',0,1);CREATE TABLE projection_thread_messages(thread_id,role,created_at,text);INSERT INTO projection_thread_messages VALUES ('a','user','2026-01-01','external')"
  )
  db.close()
  host.pick = async () => file
  const choices = await api('import')
  assert.equal(choices.length, 1)
  const id = await api('import', choices[0])
  const row = await api('load', { id })
  assert.equal(row.folder, '')
  assert.deepEqual(row.links, [])
  assert.equal(row.history[0].prompt, 'external')
  await api('send', { id, prompt: 'new', provider: 1 })
  assert.match(calls[0].prompt, /\[User\]\nexternal\n<\/earlier_messages>\n\nCurrent request:\nnew$/)
  const again = await api('import', (await api('import'))[0])
  assert.equal(again, id)
  await api('send', { id, prompt: 'more', provider: 0 })
  assert.match(
    calls[1].prompt,
    /<earlier_messages>\n\[User\]\nexternal\n\n\[User\]\nnew\n\n[^]*Current request:\nmore$/
  )
})
test('provider stream mapping and default permission flags', () => {
  assert.deepEqual(decode(0, { type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }), {
    delta: 'ok\n'
  })
  assert.equal(decode(1, { event: { delta: { type: 'text_delta', text: 'a' } } }).delta, 'a')
  assert.equal(decode(2, { type: 'text', part: { text: 'b' } }).delta, 'b')
  assert.ok(argsFor(0, '', false).includes('read-only'))
  assert.ok(argsFor(1, '', false).includes('plan'))
})

test('V2 import rechecks archived state and copies message text', async (t) => {
  const { root, api, host } = setup(t)
  const file = path.join(root, 'v2.sqlite')
  const db = new DatabaseSync(file)
  db.exec(
    "CREATE TABLE orchestration_v2_projection_threads(thread_id,title,updated_at,deleted_at,archived_at); INSERT INTO orchestration_v2_projection_threads VALUES ('a','Active',0,null,null),('b','Archived',0,null,null);CREATE TABLE orchestration_v2_projection_messages(thread_id,role,created_at,payload_json)"
  )
  db.prepare(
    "INSERT INTO orchestration_v2_projection_messages VALUES ('a','assistant','2026-01-01',?)"
  ).run(JSON.stringify({ text: 'example' }))
  host.pick = async () => file
  const items = await api('import')
  db.exec("UPDATE orchestration_v2_projection_threads SET archived_at=1 WHERE thread_id='b'")
  db.close()
  await assert.rejects(
    api(
      'import',
      items.find((r) => r.title === 'Archived')
    ),
    /no longer available/
  )
  const id = await api(
    'import',
    items.find((r) => r.title === 'Active')
  )
  assert.equal((await api('load', { id })).history[0].text, 'example')
})
test('provider process receives stdin and reports response with final usage', async (t) => {
  const { root } = setup(t)
  const { run } = await import('../electron/provider.cjs')
  const { spawn } = await import('node:child_process')
  const updates = []
  const processRun = run(
    { folder: root, index: 0, prompt: 'sample', exe: 'fixture' },
    (u) => updates.push(u),
    (_exe, _args, options) => {
      assert.equal(options.shell, false)
      return spawn(
        process.execPath,
        [
          '-e',
          `process.stdin.on('data',chunk=>{console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:chunk.toString()}}));process.stdout.write(JSON.stringify({type:'turn.completed',usage:{input_tokens:5,output_tokens:2}}))})`
        ],
        options
      )
    }
  )
  assert.deepEqual(await processRun.finished, { text: 'sample', step: 'Done', tokens: 7, error: '' })
  assert.equal(updates.length, 2)
})

test('project folder provider overrides apply only to new conversations', async (t) => {
  const { root, api } = setup(t)
  const before = await api('project', { provider: 1 })
  const after = await api('project', { provider: 1, overrides: { [root]: 2 } })
  assert.equal((await api('load', { id: before })).provider, 1)
  assert.equal((await api('load', { id: after })).provider, 2)
})

test('fork preserves only prior parent text, skips grants, child data and accounting', async (t) => {
  const { api } = setup(t)
  const id = await api('project')
  await api('send', { id, provider: 0, prompt: 'private task', task: true })
  const turn = await api('send', { id, provider: 0, prompt: 'branch here' })
  await api('send', { id, provider: 0, prompt: 'later' })
  await api('pin', { id, value: true })
  const fork = await api('fork', { id, turn })
  const result = await api('load', { id: fork })
  assert.equal(result.parent, id)
  assert.equal(result.origin, turn)
  assert.deepEqual(
    result.history.map((t) => t.prompt),
    ['branch here']
  )
  assert.equal(result.history[0].tokens, 0)
  assert.equal((await api('list')).usage[0].tokens, 21)
  assert.equal((await api('load', { id })).pinned, 1)
  assert.equal(result.pinned, 0)
  assert.equal((await api('activity')).length, 3)
  await assert.rejects(api('fork', { id: fork, turn }), /not found/)
})
test('message search, pagination and archived scope', async (t) => {
  const { api } = setup(t)
  const id = await api('project')
  for (let i = 0; i < 204; i++) await api('send', { id, provider: 0, prompt: 'Búsqueda ' + i })
  const first = await api('search', { query: 'BÚSQUEDA' })
  assert.equal(first.hits.length, 50)
  const second = await api('search', { query: 'búsqueda', before: first.before })
  assert.equal(second.hits[0].excerpt, 'Búsqueda 153')
  const last = await api('load', { id })
  assert.equal(last.older, true)
  const older = await api('load', { id, anchor: last.history[0].id, direction: 'older' })
  assert.equal(older.history.length, 4)
  assert.equal(older.newer, true)
  const newer = await api('load', { id, anchor: older.history.at(-1).id, direction: 'newer' })
  assert.equal(newer.history[0].prompt, 'Búsqueda 4')
  await api('archive', { id })
  assert.equal((await api('search', { query: 'Búsqueda' })).hits.length, 0)
  assert.equal((await api('search', { query: 'Búsqueda', archived: true })).hits.length, 50)
})
test('native context stays scoped, never leaks its identifier and can start fresh', async (t) => {
  const { api, host, calls } = setup(t)
  const id = await api('project')
  const first = '83fc298b-a8c9-4e1d-997a-338d22d44021'
  host.provider.run = (options) => {
    calls.push(options)
    return {
      finished: Promise.resolve({
        text: 'native',
        step: 'Done',
        tokens: 1,
        error: '',
        sessionId: calls.length === 3 ? '95fc298b-a8c9-4e1d-997a-338d22d44021' : first
      })
    }
  }
  for (const prompt of ['one', 'two', 'three'])
    await api('send', { id, provider: 0, native: true, fresh: prompt === 'three', prompt })
  assert.equal(calls[1].session.resume, first)
  assert.equal(calls[1].prompt, 'two')
  assert.equal(calls[2].session.resume, null)
  const row = await api('load', { id })
  assert.equal(row.statuses[0][0], 'ready')
  assert.equal(row.statuses[0][1], 'ready', 'Codex goes on with write access')
  assert.equal(JSON.stringify(row).includes(first), false)
  await api('send', { id, provider: 0, task: true, native: true, prompt: 'test' })
  assert.equal(calls.at(-1).session, undefined)
  await api('send', { id, provider: 0, isolated: true, prompt: 'only this' })
  assert.equal(calls.at(-1).prompt, 'only this')
  await api('send', { id, provider: 0, prompt: 'normal' })
  // The fresh start leaves out what came before it, and the isolated turn never travels.
  assert.match(calls.at(-1).prompt, /three[^]*Current request:\nnormal$/)
  assert.doesNotMatch(calls.at(-1).prompt, /\bone\b|\btwo\b|only this/)
})
test('restart keeps partial answers and never replays interrupted work', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-resume-'))
  const host = {
    test: true,
    notify() {},
    provider: {
      run(_, update) {
        update({ text: 'partial', tokens: 2, step: 'Running' })
        return { finished: new Promise(() => {}), cancel() {} }
      }
    }
  }
  const first = createWorkspace(root, host)
  const id = await first.invoke('new')
  await first.invoke('send', { id, provider: 0, native: true, prompt: 'do not replay' })
  first.close()
  const next = createWorkspace(root, host)
  t.after(() => {
    next.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const state = await next.invoke('load', { id })
  assert.equal(state.history[0].text, 'partial')
  assert.equal(state.history[0].step, 'Interrupted')
  assert.equal(state.statuses[0][0], 'interrupted')
  await assert.rejects(
    next.invoke('send', { id, provider: 0, native: true, prompt: 'again' }),
    /interrupted/
  )
})

test('thread overrides never replace scheduled or delegated provider defaults', async (t) => {
  const { api, calls } = setup(t)
  const id = await api('project')
  await api('model', { id, provider: 0, model: 'local/model' })
  await api('send', { id, provider: 0, prompt: 'one' })
  await api('send', { id, provider: 0, prompt: 'two', task: true })
  assert.equal(calls[0].model, 'local/model')
  assert.equal(calls[1].model, '')
  await assert.rejects(api('model', { id, provider: 0, model: '--unsafe' }))
  await api('model', { id, provider: 0, model: '' })
  assert.deepEqual((await api('load', { id })).overrides, {})
})

test('recent context crosses configurations and forks, and usage counts originals only', async (t) => {
  const { api, calls, host } = setup(t)
  const id = await api('project')
  host.pick = async () => process.execPath
  const profiles = (op, revision, options = {}) =>
    api('profiles', { provider: 0, op, revision, ...options })
  const { token } = await profiles('browse', 0)
  await profiles('save', 0, { id: 'default-0', name: 'Default', model: '', token })
  await api('send', { id, provider: 0, prompt: 'default context' })
  const preset = await profiles('save', 1, { from: 'default-0', id: null, name: 'Work', model: 'work' })
  await profiles('activate', 2, { id: preset.selected })
  const turn = await api('send', { id, provider: 0, prompt: 'other context' })
  assert.match(calls.at(-1).prompt, /default context/)
  const fork = await api('fork', { id, turn })
  await api('send', { id: fork, provider: 0, prompt: 'continue' })
  assert.match(calls.at(-1).prompt, /other context/)
  await profiles('activate', 3, { id: 'default-0' })
  await api('send', { id: fork, provider: 0, prompt: 'again' })
  assert.match(calls.at(-1).prompt, /default context[^]*other context[^]*continue/)
  const report = await api('analytics', { days: 1 })
  assert.equal(report.total.tokens, 28)
  assert.equal(report.total.turns, 4)
})

test('a thread is blank until something is written and a draft until it is sent', async (t) => {
  const { api, root, workspace, host } = setup(t)
  const stage = async (id) => (await api('list')).items.find((r) => r.id === id)?.stage
  const id = await api('new')
  assert.equal(await stage(id), 'blank')
  await api('draft', { id, value: ' \n ' })
  assert.equal(await stage(id), 'blank')
  await api('draft', { id, value: 'idea' })
  assert.equal(await stage(id), 'draft')
  await api('draft', { id, value: '' })
  assert.equal(await stage(id), 'blank')
  await api('send', { id, provider: 0, prompt: 'hello' })
  assert.equal(await stage(id), null)
  const [pinned, old, recent, kept] = [
    await api('new'),
    await api('new'),
    await api('new'),
    await api('new')
  ]
  await api('pin', { id: pinned, value: true })
  await api('draft', { id: kept, value: 'keep me' })
  for (const x of [id, pinned, old, kept]) workspace.seedTime(x, Date.now() - 2 * 86400000)
  const next = createWorkspace(root, host)
  try {
    const ids = (await next.invoke('list')).items.map((r) => r.id)
    assert.deepEqual(
      [id, pinned, old, recent, kept].map((x) => ids.includes(x)),
      [true, true, false, true, true]
    )
  } finally {
    next.close()
  }
})

test('Choosing a project keeps a scratch draft and cannot redirect existing work', async (t) => {
  const { api, root, host } = setup(t)
  const id = await api('new')
  await api('draft', { id, value: 'first message' })
  assert.equal(await api('project', { scratch: id, provider: 1 }), id)
  const row = await api('load', { id })
  assert.equal(row.draft, 'first message')
  assert.equal(row.provider, 1)
  assert.equal(row.folder, fs.realpathSync(root))
  await assert.rejects(api('project', { scratch: id }), /scratch/)
  const other = await api('new')
  await api('send', { id: other, provider: 0, prompt: 'hello' })
  await assert.rejects(api('project', { scratch: other }), /scratch/)
  const pending = await api('new')
  host.confirm = () => assert.fail('unexpected native prompt')
  await api('send', { id: pending, provider: 0, prompt: 'test', write: true })
  await assert.rejects(api('project', { scratch: pending }), /scratch/)
})

test('projects keep a name, colour and picture, and can be removed and added again', async (t) => {
  const { api, root, workspace } = setup(t)
  const make = (name) => {
    const folder = path.join(root, name)
    fs.mkdirSync(folder)
    return workspace.registerProject(folder)
  }
  const [plain, branded] = [make('plain'), make('branded')]
  fs.mkdirSync(path.join(branded, 'static'))
  fs.writeFileSync(
    path.join(branded, 'static/favicon.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"/>'
  )
  const list = await api('projects', { op: 'list' })
  assert.deepEqual(
    list.map((p) => [p.folder, p.name, p.picture, !!p.icon, p.missing]),
    [
      [branded, '', null, true, false],
      [plain, '', null, false, false]
    ]
  )
  assert.match(list[0].icon, /^data:image\/svg\+xml;base64,/)

  const picture = 'data:image/png;base64,iVBORw0KGgo='
  const edited = await api('projects', {
    op: 'edit',
    folder: plain,
    name: ' Plain app ',
    hue: 230,
    picture
  })
  assert.deepEqual([edited.name, edited.hue, edited.picture], ['Plain app', 230, picture])
  assert.equal((await api('projects', { op: 'edit', folder: plain, hue: 25 })).name, 'Plain app')
  for (const patch of [
    { name: 'x'.repeat(61) },
    { hue: 400 },
    { picture: 'https://example.com/a.png' },
    { picture: 'data:image/svg+xml;base64,PHN2Zy8+' },
    { picture: 'data:image/png;base64,' + 'A'.repeat(300 * 1024) }
  ])
    await assert.rejects(api('projects', { op: 'edit', folder: plain, ...patch }))
  await assert.rejects(api('projects', { op: 'edit', folder: root, name: 'x' }), /registered project/)

  const id = await api('new', { folder: plain, provider: 0 })
  assert.deepEqual(await api('projects', { op: 'remove', folder: plain }), { archived: 1 })
  assert.deepEqual((await api('list')).folders, [branded])
  assert.equal((await api('load', { id })).archived, 1)
  assert.ok(fs.existsSync(plain))
  // Restoring a thread needs its project, which comes back as it was.
  await api('archive', { id })
  const again = (await api('projects', { op: 'list' })).find((p) => p.folder === plain)
  assert.deepEqual([again.name, again.hue, again.picture], ['Plain app', 25, picture])
})
