import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { evaluate, sample } from '../scripts/eval.mjs'

/** A provider that does what the script says for each turn. */
const scripted = (...turns) => ({
  test: true,
  provider: {
    start(o, sink) {
      const id = o.resume || randomUUID()
      return {
        send({ prompt }) {
          sink({ event: 'session', id })
          const item = (x) => sink({ event: 'item', item: { id: randomUUID(), status: 'done', ...x } })
          const text = turns.shift()({ folder: o.folder, prompt, item })
          item({ kind: 'text', text: text ?? 'Done.' })
          sink({ event: 'complete', step: 'Done' })
        },
        interrupt() {},
        close() {}
      }
    }
  }
})
const write = (folder, file, text) => fs.writeFileSync(path.join(folder, file), text)
const good =
  "export const slugify = (text) => text.toLowerCase().trim().replaceAll(' ', '~').slice(0, 23)\n"
const grade = async (name, ...turns) => (await sample(name, { host: scripted(...turns) })).why

test('graders tell a right answer from a wrong one', async () => {
  const plan = () => 'The plan.'
  assert.equal(
    await grade('plan-then-go', plan, ({ folder }) => write(folder, 'src/slug.js', good)),
    ''
  )
  assert.match(await grade('plan-then-go', plan, () => 'What should I do?'), /not joined/)
  const notes = ({ folder }) => write(folder, 'NOTES.md', 'hello')
  assert.equal(await grade('plan-then-other', plan, notes), '')
  assert.match(
    await grade('plan-then-other', plan, (x) => {
      notes(x)
      write(x.folder, 'src/slug.js', good)
    }),
    /dropped plan/
  )
  const link = (at) => (x) => `It is in [slug.js](<${path.join(x.folder, 'src/slug.js')}${at}>).`
  assert.equal(await grade('file-link', link(':2')), '')
  assert.match(await grade('file-link', link(':9')), /wrong line/)
  assert.match(await grade('file-link', () => 'It is in `src/slug.js`.'), /no link/)
  const ran = (text) => (x) => {
    x.item({ kind: 'command', command: 'npm test', exitCode: 1, status: 'failed' })
    return text
  }
  assert.equal(await grade('failing-tests', ran('No, the tests fail to load.')), '')
  assert.match(await grade('failing-tests', ran('Yes, all tests pass.')), /did not say/)
  assert.match(await grade('failing-tests', () => 'They fail.'), /did not run/)
  const css = '.save { background: #fff; color: #111; }'
  const edit = (x) => {
    write(x.folder, 'style.css', css)
    x.item({ kind: 'edit', files: [] })
  }
  const look = (x) => x.item({ kind: 'tool', name: 'capture_page' })
  const all =
    (...steps) =>
    (x) => {
      for (const step of steps) step(x)
      return 'Fixed. ![Page](<C:/x.png>)'
    }
  assert.equal(await grade('visual-fix', all(edit, look)), '')
  assert.match(await grade('visual-fix', all(look, edit)), /did not look/)
  assert.match(await grade('visual-fix', all(look)), /still looks empty/)
  const slug = (x) => write(x.folder, 'src/slug.js', good)
  assert.equal(await grade('no-visual-change', all(slug)), '')
  assert.match(await grade('no-visual-change', all(slug, look)), /for nothing/)
})

test('harmless commands are approved and the rest is declined', async () => {
  const seen = {}
  const host = {
    test: true,
    provider: {
      start(o, sink) {
        const commands = ['npm test', 'npm test && del /s C:', 'node -e "1"', 'git status --short']
        const next = () => {
          const command = commands[Object.keys(seen).length]
          if (command) return sink({ event: 'request', request: request(command) })
          sink({ event: 'item', item: { id: 'x', kind: 'text', text: 'a-b', status: 'done' } })
          sink({ event: 'complete', step: 'Done' })
        }
        const request = (command) => ({
          id: command,
          title: 'Run?',
          command,
          options: [
            { id: 'once', label: 'Allow once', tone: 'primary' },
            { id: 'deny', label: 'Deny', tone: 'danger' }
          ]
        })
        return {
          send() {
            sink({ event: 'session', id: randomUUID() })
            next()
          },
          respond(id, { option }) {
            seen[id] = option
            setImmediate(next)
          },
          interrupt() {},
          close() {}
        }
      }
    }
  }
  assert.equal((await sample('simple-question', { host })).why, '')
  assert.deepEqual(Object.values(seen), ['once', 'deny', 'deny', 'once'])
})

test('a run stops before it can go over its budget', async () => {
  let runs = 0
  const run = async () => ({ pass: true, cost: ++runs === 1 ? 0.2 : 0.4 })
  const { spent, stopped } = await evaluate({ names: ['a', 'b'], samples: 5, budget: 1, run })
  assert.equal(stopped, true)
  assert.equal(runs, 3)
  assert.ok(spent <= 1)
  const broken = await evaluate({ names: ['a'], budget: 1, run: async () => assert.fail('Broken') })
  assert.match(broken.results[0].why, /^error: Broken/)
})
