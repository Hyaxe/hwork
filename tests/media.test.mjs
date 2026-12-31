import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import media from '../electron/media.cjs'
import { markdown, nested, sourceOf, split } from '../src/lib/chat/media.ts'

const parse = (text) => markdown.lexer(text).flatMap(nested)

test('embeds written the way models write them', () => {
  const [one] = parse('Done.\n\n![Result](C:\\Users\\me\\.cache\\my shot.png)')
  assert.deepEqual(one, { href: 'C:\\Users\\me\\.cache\\my shot.png', alt: 'Result' })
  assert.equal(parse('![a](</tmp/a b.mp4> "t")')[0].href, '/tmp/a b.mp4')
  assert.equal(parse('![a](https://example.com/x)')[0].href, 'https://example.com/x')
  assert.equal(parse('- ![a](a.png)\n- text\n\n| x |\n| - |\n| ![b](b.png) |').length, 2)
  assert.equal(parse('`![a](a.png)` [![badge](b.svg)](https://example.com)').length, 0)
  const [paragraph] = markdown.lexer('Before ![a](a.png) ![b](b.png)\nafter')
  assert.deepEqual(
    split(paragraph).map((part) => (Array.isArray(part) ? part.length : part.type)),
    ['paragraph', 2, 'paragraph']
  )
})
test('sources', () => {
  assert.deepEqual(sourceOf('a.png', 'docs'), { type: 'image', path: 'docs/a.png' })
  assert.deepEqual(sourceOf('C:/x/a.webm', 'docs'), { type: 'video', path: 'C:/x/a.webm' })
  assert.deepEqual(sourceOf('https://example.com/a.mp3?x=1').type, 'audio')
  assert.equal(sourceOf('data:image/png;base64,AAAA').type, 'image')
  for (const href of [
    'javascript:alert(1)//a.png',
    'data:text/html;base64,AAAA',
    '\\\\host\\share\\a.png',
    '//host/share/a.png',
    'file://host/a.png',
    'notes.txt'
  ])
    assert.equal(sourceOf(href), null, href)
})
test('files are found by the paths models use, and nothing else is', async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-media-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'my shot.png')
  fs.writeFileSync(file, 'synthetic')
  fs.writeFileSync(path.join(root, 'secret.txt'), 'synthetic')
  fs.mkdirSync(path.join(root, 'folder.png'))
  for (const source of [file, 'my shot.png', './my%20shot.png', pathToFileURL(file).href])
    assert.equal((await media.find(source, root)).file, file, source)
  for (const source of [
    'secret.txt',
    'folder.png',
    'missing.png',
    '\\\\host\\share\\a.png',
    '%5C%5Chost%5Cshare%5Ca.png',
    file + ':stream.png',
    ''
  ])
    await assert.rejects(media.find(source, root), /not available/, source)
  await assert.rejects(media.find('my shot.png', ''))
})
