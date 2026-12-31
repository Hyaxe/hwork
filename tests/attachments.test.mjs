import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, linkSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAttachments, prepareInput } from '../electron/attachments.cjs'
import { argsFor } from '../electron/provider.cjs'
import { createWorkspace } from '../electron/workspace.cjs'

const sample = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hwork-image-'))
  const file = join(dir, 'local image.png')
  writeFileSync(file, sample)
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const profile = { exe: 'fixture', model: 'sample' }
  const thread = { id: 'a', title: 'Example' }
  const host = { pick: async () => file, confirm: async () => true }
  const module = createAttachments(host)
  const list = () => module.invoke(thread, { op: 'list' })
  const add = () => module.invoke(thread, { op: 'add' })
  const approve = async (provider = 0, overrides = {}) =>
    module.approve(
      thread,
      { id: thread.id, provider, attachments: (await list()).map((f) => f.id), ...overrides },
      profile
    )
  const options = (index, images) => ({
    index,
    thread: thread.id,
    images,
    ...profile,
    prompt: 'test\nrequest'
  })
  return { dir, file, profile, thread, host, module, list, add, approve, options }
}
test('Image selections use the picker, return a preview and reject cross-thread transfers', async (t) => {
  const { file, thread, host, module, add, list, approve } = setup(t)
  const [entry] = await add()
  assert.equal(entry.name, 'local image.png')
  assert.equal(entry.width, 1)
  assert.deepEqual(Object.keys(entry).sort(), ['height', 'id', 'name', 'preview', 'size', 'width'])
  const other = { ...thread, id: 'b' }
  assert.deepEqual(await module.invoke(other, { op: 'list' }), [])
  await assert.rejects(
    module.approve(other, { id: 'b', attachments: [entry.id], provider: 0 }, { exe: 'fixture' }),
    /selection changed/
  )
  await assert.rejects(add(), /already attached/)
  await assert.rejects(approve(0, { task: true }), /foreground/)
  assert.equal(entry.preview, 'data:image/png;base64,' + sample.toString('base64'))
  host.confirm = () => assert.fail('Send needs no extra confirmation')
  await approve()
  assert.equal((await list()).length, 1)
  await module.invoke(thread, { op: 'remove', key: entry.id })
  assert.deepEqual(await list(), [])
  host.pick = async () => null
  assert.deepEqual(await module.invoke(thread, { op: 'add', file }), [])
})
test('Image approval is single-use and CLI formats preserve the text prompt and options', async (t) => {
  const { file, dir, add, list, approve, options } = setup(t)
  for (const index of [0, 1, 2]) {
    await add()
    const scope = options(index, await approve(index))
    const base = argsFor(index, 'sample', false)
    const { args, stdin } = prepareInput(scope, base)
    assert.deepEqual(await list(), [])
    assert.throws(() => prepareInput(scope, base), /Invalid image approval/)
    if (index === 1) {
      assert.deepEqual(args, [...base, '--input-format', 'stream-json'])
      const frame = JSON.parse(stdin)
      assert.equal(frame.type, 'user')
      assert.deepEqual(frame.message.content, [
        { type: 'text', text: scope.prompt },
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/png', data: sample.toString('base64') }
        }
      ])
      assert.equal(stdin.split('\n').length, 2)
    } else {
      assert.equal(stdin, scope.prompt)
      assert.equal(args[args.indexOf(index === 0 ? '--image' : '--file') + 1], file)
      if (index === 0) assert.equal(args.at(-1), '-')
    }
    assert.deepEqual(prepareInput(options(index, undefined), base), { args: base, stdin: scope.prompt })
  }
  assert.deepEqual(readdirSync(dir), ['local image.png'])
})
test('Approval refuses altered files and invalidated, child or mismatched grants', async (t) => {
  const { file, thread, module, host, approve, add, options } = setup(t)
  await add()
  await assert.rejects(approve(0, { attachments: ['forged'] }), /selection changed/)
  assert.throws(() => prepareInput(options(0, {}), []), /Invalid image approval/)
  for (const patch of [
    { thread: 'b' },
    { index: 2 },
    { task: true },
    { exe: 'other' },
    { model: 'other' }
  ]) {
    const granted = options(0, await approve())
    assert.throws(() => prepareInput({ ...granted, ...patch }, ['--json']), /Invalid image approval/)
  }
  const stale = options(0, await approve())
  module.clear(thread.id)
  assert.throws(() => prepareInput(stale, ['--json']), /changed/)
  await add()
  const grant = options(0, await approve())
  writeFileSync(file, 'replaced')
  assert.throws(() => prepareInput(grant, ['--json']), /changed/)
  module.clear()
  writeFileSync(file, sample)
  await add()
  writeFileSync(file, 'changed')
  await assert.rejects(approve(), /changed/)
})
test('Malformed, oversized and linked images fail closed', async (t) => {
  const { dir, file, add, host } = setup(t)
  for (const bytes of [Buffer.from('credential'), Buffer.alloc(4 * 1024 * 1024 + 1)]) {
    writeFileSync(file, bytes)
    await assert.rejects(add(), /local PNG/)
  }
  const large = Buffer.from(sample)
  large.writeUInt32BE(9000, 16)
  writeFileSync(file, large)
  await assert.rejects(add(), /local PNG/)
  writeFileSync(file, sample)
  const second = join(dir, 'alias.png')
  linkSync(file, second)
  host.pick = async () => second
  await assert.rejects(add(), /local PNG/)
  host.pick = async () => join(dir, '.env')
  await assert.rejects(add(), /local PNG/)
})
test('Sent images persist in the transcript without exposing paths or prompting twice', async (t) => {
  const { host, file, dir } = setup(t)
  const provider = (await import('../electron/fixture.cjs')).default(dir, { instant: true }).provider
  const workspace = createWorkspace(dir, {
    ...host,
    test: true,
    provider,
    confirm() {
      assert.fail('Send is sufficient')
    }
  })
  try {
    const api = workspace.invoke
    const id = (await api('list')).items[0].id
    const [image] = await api('attachments', { id, op: 'add' })
    await api('send', { id, prompt: 'describe', provider: 1, attachments: [image.id] })
    const { history } = await api('load', { id })
    assert.deepEqual(history[0].attachments, [{ id: image.id, name: image.name, url: image.preview }])
    assert.ok(!JSON.stringify(history).includes(file))
    assert.deepEqual(await api('attachments', { id, op: 'list' }), [])
  } finally {
    workspace.close()
  }
})
test('All four image formats have draft previews', async (t) => {
  const { module, thread } = setup(t)
  t.after(() => module.clear())
  const sharp = (await import('sharp')).default
  for (const format of ['jpeg', 'png', 'gif', 'webp']) {
    const bytes = await sharp(sample).toFormat(format).toBuffer()
    const data = bytes.toString('base64')
    const list = await module.invoke(thread, { op: 'paste', type: 'image/' + format, data })
    assert.equal(list.at(-1).preview, 'data:image/' + format + ';base64,' + data)
  }
})
test('Pasted images are bounded, approved, scoped and removed after use', async (t) => {
  const { module, thread, approve, options, list } = setup(t)
  t.after(() => module.clear())
  const paste = { op: 'paste', type: 'image/png', data: sample.toString('base64') }
  await assert.rejects(module.invoke(thread, { ...paste, data: 'invalid' }))
  await assert.rejects(module.invoke(thread, { ...paste, type: 'application/octet-stream' }))
  const [entry] = await module.invoke(thread, paste)
  assert.match(entry.name, /^Screenshot-/)
  assert.equal(entry.file, undefined)
  const token = await approve()
  const { args } = prepareInput(options(0, token), argsFor(0, 'sample', false))
  const file = args[args.indexOf('--image') + 1]
  assert.deepEqual(readFileSync(file), sample)
  assert.deepEqual(await list(), [])
  module.release(token)
  assert.throws(() => readFileSync(file), /ENOENT/)
})
