import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync, readFileSync, copyFileSync, renameSync } from 'node:fs'
import { createWorkspace } from '../electron/workspace.cjs'

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-h3-'))
  const file = join(root, 'h3.sqlite')
  const sql = (fn) => {
    const src = new DatabaseSync(file)
    try {
      return fn(src)
    } finally {
      src.close()
    }
  }
  const write = (statement) => sql((db) => db.exec(statement))
  write(
    "CREATE TABLE projection_projects(project_id TEXT PRIMARY KEY,title,deleted_at,archived_at); INSERT INTO projection_projects VALUES('api','API',null,null),('d','Deleted',1,null),('a','Archived',null,1);CREATE TABLE projection_threads(thread_id TEXT PRIMARY KEY,title,project_id,updated_at,deleted_at,archived_at);CREATE TABLE projection_thread_messages(thread_id,message_id,role,created_at,text,is_streaming INTEGER DEFAULT 0);CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT PRIMARY KEY,title,project_id,updated_at,deleted_at,archived_at);CREATE TABLE orchestration_v2_projection_messages(thread_id,message_id,role,created_at,payload_json,streaming INTEGER DEFAULT 0);"
  )
  const host = {
    test: true,
    notify() {},
    pick: async (type) => (type === 'openDirectory' ? root : file)
  }
  const workspace = createWorkspace(root, host)
  t.after(() => {
    workspace.close()
    rmSync(root, { recursive: true, force: true })
  })
  const api = workspace.invoke
  const catalog = (options = {}) => api('import', { catalog: true, ...options })
  const copy = (entry, extra = {}) => api('import', { key: entry.key, details: true, ...extra })
  return { api, write, sql, file, root, catalog, copy, host }
}
test('Shared projects, archived opt-in, projection precedence and stable selection scope', async (t) => {
  const { catalog, copy, api, write } = setup(t)
  write(
    "INSERT INTO projection_threads VALUES('gone','Stale','api',1,null,null),('v1','Old','api',0,null,null);INSERT INTO orchestration_v2_projection_threads VALUES('gone','Deleted','api',0,1,null),('orphan','Orphan','d',0,null,null),('missing','Unknown','other',0,null,null),('arch','Project archive','a',0,null,null),('arch2','Thread archive','api',0,null,1),('v2','New','api',0,null,null);INSERT INTO orchestration_v2_projection_messages VALUES('arch','m','user',1,'{\"text\":\"archive\"}',0)"
  )
  const initial = await catalog()
  assert.deepEqual(initial.items.map((e) => e.title).sort(), ['New', 'Old'])
  assert.ok(initial.items.every((e) => e.project === 'API'))
  const expanded = await catalog({ includeArchived: true, rescan: initial.token })
  assert.equal(expanded.items.length, 4)
  await assert.rejects(copy(initial.items[0]), /Invalid selection/)
  const result = await copy(expanded.items.find((e) => e.title === 'Project archive'))
  assert.equal(result.archived, true)
  assert.equal((await api('load', { id: result.id })).archived, 1)
  write("UPDATE projection_projects SET deleted_at=1 WHERE project_id='api'")
  await assert.rejects(copy(expanded.items.find((e) => e.title === 'New')), /no longer available/)
  await api('import', { release: expanded.token })
  await assert.rejects(copy(expanded.items[0]), /Choose/)
})

test('Large thread persists once across backups, with incremental appends and preserved edits', async (t) => {
  const { catalog, copy, api, write, root, file, host } = setup(t)
  write(
    "INSERT INTO projection_threads VALUES('id','Large','api',0,null,null);WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<800) INSERT INTO projection_thread_messages SELECT 'id',i,'user',i,'Message '||i,0 FROM n;INSERT INTO projection_thread_messages VALUES('id',801,'assistant',801,'unfinished',1)"
  )
  const before = readFileSync(file)
  const choice = (await catalog()).items[0]
  await assert.rejects(copy(choice, { folder: root }), /registered/)
  await api('project')
  const first = await copy(choice, { folder: root })
  assert.equal(first.added, 800)
  assert.deepEqual(before, readFileSync(file))
  const id = first.id
  assert.equal((await api('load', { id })).folder, root)
  await api('draft', { id, value: 'private draft' })
  await api('rename', { id, title: 'My title' })
  await assert.rejects(copy(choice), /different destination/)
  assert.deepEqual(await copy(choice, { folder: root }), { id, added: 0, archived: false })
  write("UPDATE projection_thread_messages SET is_streaming=0,text='complete' WHERE message_id=801")
  const clone = join(root, 'clone.db')
  copyFileSync(file, clone)
  host.pick = async () => clone
  const next = (await catalog()).items[0]
  assert.deepEqual(await copy(next, { folder: root }), { id, added: 1, archived: false })
  const thread = await api('load', { id })
  assert.equal(thread.draft, 'private draft')
  assert.equal(thread.title, 'My title')
  assert.equal(thread.history.at(-1).text, 'complete')
  const target = new DatabaseSync(join(root, 'workspace.sqlite'), { readOnly: true })
  try {
    assert.equal(target.prepare('SELECT count(*) AS n FROM turns WHERE thread=?').get(id).n, 801)
  } finally {
    target.close()
  }
})

test('Divergent and shorter backups cannot change an earlier import', async (t) => {
  const { catalog, copy, api, write } = setup(t)
  write(
    "INSERT INTO projection_threads VALUES('id','Example','api',0,null,null);INSERT INTO projection_thread_messages VALUES('id','m','user',1,'Original',0),('id','r','assistant',2,'Reply',0)"
  )
  const entry = (await catalog()).items[0]
  const { id } = await copy(entry)
  write("UPDATE projection_thread_messages SET text='Changed' WHERE message_id='m'")
  await assert.rejects(copy(entry), /history changed/)
  write("DELETE FROM projection_thread_messages WHERE message_id='m'")
  await assert.rejects(copy(entry), /older/)
  const row = await api('load', { id })
  assert.equal(row.history.length, 2)
  assert.equal(row.history[0].prompt, 'Original')
})

test('Failed thread rolls back independently and filters streaming and account-generated notices', async (t) => {
  const { catalog, copy, api, write, sql } = setup(t)
  write(
    "INSERT INTO orchestration_v2_projection_threads VALUES('ok','Supported','api',1,null,null),('bad','Broken','api',0,null,null)"
  )
  sql((db) => {
    const save = db.prepare(
      "INSERT INTO orchestration_v2_projection_messages VALUES(?,?, 'user',?,?,?)"
    )
    save.run('ok', 1, 1, JSON.stringify({ text: 'request' }), 0)
    save.run('ok', 2, 2, JSON.stringify({ text: 'ignore', createdBy: 'agent' }), 0)
    save.run('ok', 3, 3, JSON.stringify({ text: 'partial' }), 1)
    save.run('bad', 1, 1, JSON.stringify({ text: 'first' }), 0)
    save.run('bad', 2, 2, 'invalid', 0)
  })
  const entries = (await catalog()).items
  const valid = await copy(entries.find((e) => e.title === 'Supported'))
  assert.equal(valid.added, 1)
  await assert.rejects(copy(entries.find((e) => e.title === 'Broken')), /Invalid H3 message/)
  const items = (await api('list')).items
  assert.ok(items.some((item) => item.id === valid.id))
  assert.ok(!items.some((item) => item.title === 'Broken'))
})
test('Replaced source and stale picker keys never authorize another read', async (t) => {
  const { catalog, copy, file, write } = setup(t)
  write(
    "INSERT INTO projection_threads VALUES('id','Example','api',0,null,null);INSERT INTO projection_thread_messages VALUES('id','m','user',1,'Original',0)"
  )
  const first = await catalog()
  const second = await catalog()
  await assert.rejects(copy(first.items[0]), /Invalid selection/)
  renameSync(file, file + '.old')
  copyFileSync(file + '.old', file)
  await assert.rejects(copy(second.items[0]), /backup file changed/)
})

test('text after a NUL survives the import', async (t) => {
  const { catalog, copy, api, write } = setup(t)
  write(
    "INSERT INTO projection_threads VALUES('n','Zero','api',0,null,null);INSERT INTO projection_thread_messages VALUES('n',1,'user',1,'before '||char(0)||'after é',0)"
  )
  const { id } = await copy((await catalog()).items[0])
  assert.equal((await api('load', { id })).history[0].prompt, 'before after é')
})

test('known H3 provider IDs survive synthetic text import', async (t) => {
  const { catalog, copy, api, write } = setup(t)
  write(
    "ALTER TABLE projection_threads ADD COLUMN provider_instance_id TEXT; INSERT INTO projection_threads VALUES('agent','Test','api',1,null,null,'antigravity'); INSERT INTO projection_thread_messages VALUES('agent','m','user',1,'Hi',0)"
  )
  const result = await copy((await catalog()).items[0])
  const state = await api('load', { id: result.id })
  assert.equal(state.settings.provider, 6)
  assert.equal(state.history[0].provider, 6)
})
