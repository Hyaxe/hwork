import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMaintenance } from '../electron/maintenance.cjs'

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-archive-'))
  const file = path.join(root, 'copy.hwork')
  const db = new DatabaseSync(path.join(root, 'workspace.sqlite'))
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE projects(folder);
 CREATE TABLE threads(id TEXT PRIMARY KEY,folder,title,provider,draft,updated,archived);
 CREATE TABLE turns(id TEXT PRIMARY KEY,thread,task,provider,prompt,text,step,tokens,error,started,finished);
 CREATE TABLE linked(folder,key);
 CREATE TABLE settings(key,value);
 CREATE TABLE provider_sessions(thread,session_id);
 CREATE TABLE learn_helpers(thread,owner,kind);
 INSERT INTO projects VALUES ('omit-project');
 INSERT INTO threads VALUES('a','omit-folder','Title',1,'omit-draft',10,0),('b','','Archive',1,'',11,1);
 INSERT INTO linked VALUES('omit-folder','omit-resource');
 INSERT INTO settings VALUES('credential','omit-key');
 INSERT INTO provider_sessions VALUES('a','omit-session');
 INSERT INTO turns VALUES
 ('1','a',0,1,'first','hello','Done',9,'omit-error',10,11),
 ('2','a',1,1,'omit-task','omit-result','Done',9,'',12,13),
 ('3','a',0,2,'omit-pending','','Starting',0,'',14,NULL),
 ('4','a',0,1,'second','password=omit-credential','Done',8,'',16,17),
 ('5','b',0,0,'','world','Imported',0,'',18,19);`)
  const state = { file, db, approve: true, notified: [], reviews: [] }
  state.invoke = createMaintenance(db, {
    root,
    config: () => [{ exe: process.execPath }, { exe: '' }],
    pick: async () => state.file,
    save: async () => state.file,
    confirm: async (...args) => {
      state.reviews.push(args)
      return state.approve
    },
    notify: (id) => state.notified.push(id)
  })
  t.after(() => {
    db.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  return state
}
test('local counts, runtime detection and opt-in workspace integrity do not expose paths', async (t) => {
  const s = setup(t)
  const info = await s.invoke('summary')
  assert.equal(info.threads, 2)
  assert.equal(info.archived, 1)
  assert.equal(info.turns, 5)
  assert.deepEqual(info.available, [true, false])
  assert.ok(info.bytes > 0)
  assert.equal(JSON.stringify(info).includes(process.execPath), false)
  assert.deepEqual(await s.invoke('integrity'), { ok: true })
  await assert.rejects(s.invoke('delete'), /Unknown/)
})
test('portable backup retains only visible chat text and restores isolated archived copies', async (t) => {
  const s = setup(t)
  // The chat of a quiz examiner is internal and stays out.
  s.db.exec(`INSERT INTO threads VALUES('q','','Quiz',1,'',12,0);
 INSERT INTO turns VALUES('q1','q',0,1,'omit-quiz','omit-answers','Done',0,'',20,21);
 INSERT INTO learn_helpers VALUES('q','a','examiner');`)
  assert.deepEqual(await s.invoke('export'), { chats: 2, turns: 3, redacted: 1 })
  s.db.exec("DELETE FROM threads WHERE id='q'; DELETE FROM turns WHERE id='q1'")
  const raw = fs.readFileSync(s.file, 'utf8')
  assert.doesNotMatch(raw, /omit-|tokens|provider|session|folder|draft|error|permission|task/)
  const archive = JSON.parse(raw)
  assert.deepEqual(
    archive.chats.map((c) => c.title),
    ['Title', 'Archive']
  )
  assert.deepEqual(
    archive.chats[0].turns.map((r) => r.prompt),
    ['first', 'second']
  )
  assert.deepEqual(await s.invoke('restore'), { chats: 2, turns: 3, redacted: 0 })
  assert.equal(s.notified.length, 1)
  const copies = s.db.prepare("SELECT * FROM threads WHERE id NOT IN ('a','b')").all()
  assert.equal(copies.length, 2)
  for (const row of copies) {
    assert.equal(row.archived, 1)
    assert.equal(row.folder, '')
    assert.equal(row.draft, '')
    assert.equal(row.provider, 0)
  }
  const turns = s.db.prepare("SELECT * FROM turns WHERE thread NOT IN ('a','b')").all()
  assert.equal(turns.length, 3)
  assert.ok(
    turns.every(
      (row) => row.step === 'Imported' && row.tokens === 0 && row.task === 0 && row.error === ''
    )
  )
  assert.equal(s.db.prepare('SELECT count(*) n FROM provider_sessions').get().n, 1)
  assert.equal(s.db.prepare('SELECT count(*) n FROM linked').get().n, 1)
  await s.invoke('restore')
  assert.equal(s.db.prepare('SELECT count(*) n FROM threads').get().n, 6)
})
test('native review cancellation, existing files and invalid backups leave current data alone', async (t) => {
  const s = setup(t)
  s.approve = false
  assert.equal(await s.invoke('export'), null)
  assert.equal(fs.existsSync(s.file), false)
  s.approve = true
  await s.invoke('export')
  const before = fs.readFileSync(s.file, 'utf8')
  await assert.rejects(s.invoke('export'), /exists/)
  assert.equal(fs.readFileSync(s.file, 'utf8'), before)
  s.approve = false
  assert.equal(await s.invoke('restore'), null)
  s.approve = true
  const data = JSON.parse(before)
  data.chats[0].turns[0].step = 'Done'
  for (const malformed of ['{', JSON.stringify(data), JSON.stringify({ ...data, chats: [] })]) {
    fs.writeFileSync(s.file, malformed)
    await assert.rejects(s.invoke('restore'), /unsupported/)
  }
  fs.truncateSync(s.file, 33 * 1024 * 1024)
  await assert.rejects(s.invoke('restore'), /32 MiB/)
  assert.equal(s.db.prepare('SELECT count(*) n FROM threads').get().n, 2)
  assert.equal(s.notified.length, 0)
})
test('restore rolls back all copies on mid-import insertion failure', async (t) => {
  const s = setup(t)
  await s.invoke('export')
  s.db.exec(
    "CREATE TRIGGER stop_import BEFORE INSERT ON turns WHEN NEW.text='world' BEGIN SELECT RAISE(ABORT,'fixture'); END;"
  )
  await assert.rejects(s.invoke('restore'), /No chats were imported/)
  assert.equal(s.db.prepare('SELECT count(*) n FROM threads').get().n, 2)
  assert.equal(s.db.prepare('SELECT count(*) n FROM turns').get().n, 5)
  assert.equal(s.notified.length, 0)
})
