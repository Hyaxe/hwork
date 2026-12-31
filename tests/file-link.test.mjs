import test from 'node:test'
import assert from 'node:assert/strict'
import { fileLink, seal, unseal } from '../src/lib/files/link.ts'
import { markdown } from '../src/lib/chat/media.ts'

test('a link finds its file and line in the ways that models write it', () => {
  for (const [href, path, line] of [
    ['C:/work/a.ts:42', 'C:/work/a.ts', 42],
    ['C:\\work\\a.ts:42:7', 'C:\\work\\a.ts', 42],
    ['C:/my%20work/a.ts', 'C:/my work/a.ts'],
    ['file:///C:/work/a.ts#L12-L20', 'C:/work/a.ts', 12],
    ['file:///home/me/a.ts', '/home/me/a.ts'],
    ['src/a.ts#L9', 'src/a.ts', 9],
    ['/home/me/a.ts:3-8', '/home/me/a.ts', 3],
    ['docs/100%.md', 'docs/100%.md'],
    ['a.ts', 'a.ts']
  ])
    assert.deepEqual(fileLink(href), line ? { path, line } : { path }, href)
  for (const href of [
    '',
    '#title',
    'https://example.com/a.ts:42',
    'mailto:a@example.com',
    'javascript:alert(1)',
    'data:text/html,x',
    'vscode://file/C:/a.ts',
    '//server/share/a.ts',
    '\\\\server\\share\\a.ts',
    'file://server/share/a.ts',
    '%5C%5Cserver%5Cshare%5Ca.ts'
  ])
    assert.equal(fileLink(href), null, href)
})

test('only files are sealed, and nothing is lost on the way', () => {
  for (const href of ['C:/my work/ñ "a"&b.ts:42', 'docs/100%.md'])
    assert.equal(unseal(seal(href)), href)
  for (const href of ['https://example.com', 'javascript:alert(1)']) assert.equal(seal(href), href)
})

test('Markdown keeps Windows links whole', () => {
  const html = (text) => markdown.parse(text)
  for (const [text, href] of [
    ['[a](C:/work/a.ts:42)', 'C:/work/a.ts:42'],
    ['[a](C:\\work\\_new\\a.ts:42)', 'C:\\work\\_new\\a.ts:42'],
    ['[a](<C:/my work/a.ts:42>)', 'C:/my work/a.ts:42'],
    ['[a](C:/my work/a.ts)', 'C:/my work/a.ts'],
    ['- see [`a.ts`](C:/work/a(1).ts)', 'C:/work/a(1).ts']
  ]) {
    const found = /<a href="([^"]*)"/.exec(html(text))
    assert.ok(found, text)
    assert.equal(unseal(found[1]), href, text)
  }
  assert.match(
    html('[site](https://example.com/a?b=1&c=2)'),
    /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/
  )
  assert.match(html('[**bold**](C:/a.ts)'), /<strong>bold<\/strong><\/a>/)
  assert.doesNotMatch(html('`[a](C:/a.ts)`'), /<a /)
})
