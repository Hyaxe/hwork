import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkspace } from '../electron/workspace.cjs'
import learning from '../electron/learning.cjs'

/** A provider whose turns ask and end when the test says so. */
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-learning-'))
  const turns = []
  const pushed = []
  const change = { files: 1, diff: '+const retries = 3' }
  const open = () =>
    createWorkspace(root, {
      test: true,
      pick: async () => root,
      push: (event) => pushed.push(event),
      changes: async () => ({ ...change }),
      provider: {
        start(o, sink) {
          const id = o.resume || randomUUID()
          let turn
          return {
            send({ prompt }) {
              sink({ event: 'session', id })
              turn = {
                o,
                prompt,
                replies: [],
                ask: (questions) =>
                  sink({
                    event: 'request',
                    request: {
                      id: randomUUID(),
                      kind: 'question',
                      title: 'Input',
                      options: [],
                      questions
                    }
                  }),
                done(text) {
                  sink({
                    event: 'item',
                    item: { id: randomUUID(), kind: 'text', text, status: 'done' }
                  })
                  sink({ event: 'complete' })
                }
              }
              turns.push(turn)
            },
            respond: (_, p) => turn.replies.push(p),
            interrupt() {},
            close() {}
          }
        }
      }
    })
  let ws = open(),
    store
  t.after(() => {
    store?.close()
    ws.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const until = async (check) => {
    for (let i = 0; i < 300; i++) {
      const value = await check()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.fail('Timed out')
  }
  const api = (action, p) => ws.invoke(action, p)
  return {
    /** The database itself, to move dates and count rows. */
    store: () => (store ??= new DatabaseSync(join(root, 'workspace.sqlite'))),
    turns,
    pushed,
    change,
    until,
    api,
    load: (id) => api('load', { id }),
    reopen() {
      ws.close()
      ws = open()
      ws.resume()
    },
    async begin(learn = true) {
      const id = await api('project')
      await api('configure', { id, provider: 0, access: 'full' })
      if (learn) await api('learn', { id, value: true })
      const at = turns.length
      await api('send', { id, prompt: 'Pick a store' })
      return { id, turn: await until(() => turns[at]) }
    }
  }
}
const question = {
  id: 'db',
  text: 'Where do sessions live?',
  multi: false,
  options: [
    { label: 'Redis (Recommended)', detail: 'Fast. I recommend this one. Needs a service.' },
    { label: 'Postgres', detail: 'Already there. Not recommended above 10k writes.' }
  ]
}

test('the preference of the model leaves a text and warnings stay', () => {
  const { neutral, teaches } = learning
  assert.equal(neutral('Redis (Recommended)'), 'Redis')
  assert.equal(neutral('Redis - recomendado'), 'Redis')
  assert.equal(neutral('Recommended: keeps one source'), 'keeps one source')
  assert.equal(neutral('Fast. I recommend this one.'), 'Fast.')
  assert.equal(neutral('Not recommended for production.'), 'Not recommended for production.')
  assert.equal(neutral('Use the write-ahead log'), 'Use the write-ahead log')
  assert.ok(teaches('src/auth.ts'))
  for (const path of ['package-lock.json', 'docs/a.md', '.env.local', 'keys/server.pem'])
    assert.ok(!teaches(path), path)
})

test('a question hides the favourite, needs a reason and tells the model both', async (t) => {
  const { api, begin, load, until } = setup(t)
  const { id, turn } = await begin()
  assert.match(turn.prompt, /^Learn mode is on/)
  assert.equal((await load(id)).history[0].prompt, 'Pick a store')
  turn.ask([question])
  const [request] = (await load(id)).requests
  assert.ok(request.learn)
  assert.deepEqual(request.questions[0].options.map((o) => o.label).sort(), ['Postgres', 'Redis'])
  const shown = JSON.stringify(request)
  assert.doesNotMatch(shown, /\(Recommended\)|I recommend/)
  assert.match(shown, /Not recommended above/)

  const reply = { id, request: request.id, option: 'answer', answers: { db: ['Redis'] } }
  await assert.rejects(api('respond', reply), /Say why/)
  assert.equal((await load(id)).requests.length, 1)
  await api('respond', { ...reply, reasons: { db: 'Sessions expire' } })
  assert.deepEqual(turn.replies[0].answers.db, ['Redis (Recommended)', 'My reason: Sessions expire'])
  const choice = await until(async () =>
    (await load(id)).history[0].items.find((i) => i.kind === 'choice')
  )
  assert.equal(choice.answer, 'Redis')
  assert.equal(choice.why, 'Sessions expire')
  assert.equal(choice.marked, 'Redis')
})

test('a skipped reason is kept for the review and comes back on its days', async (t) => {
  const { store, api, begin, load } = setup(t)
  const { id, turn } = await begin()
  turn.ask([question])
  const [request] = (await load(id)).requests
  await api('respond', {
    id,
    request: request.id,
    option: 'answer',
    answers: { db: ['Postgres'] },
    skip: true
  })
  assert.deepEqual(turn.replies[0].answers.db, ['Postgres'])
  assert.equal((await api('list')).review, 0)
  const db = store()
  const wake = () => db.prepare('UPDATE learn_cards SET due=1').run()
  wake()
  assert.equal((await api('list')).review, 1)
  const [card] = await api('review', { op: 'list' })
  assert.match(card.question, /You chose Postgres/)
  assert.match(card.answer, /had marked Redis/)
  assert.equal(await api('review', { op: 'known', card: card.id }), 0)
  assert.equal(db.prepare('SELECT step FROM learn_cards').get().step, 1)
  await api('review', { op: 'again', card: card.id })
  assert.equal(db.prepare('SELECT step FROM learn_cards').get().step, 0)
  for (let i = 0; i < 5; i++) await api('review', { op: 'known', card: card.id })
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM learn_cards').get().n, 0)
})

test('without Learn mode a question reaches the person as the model wrote it', async (t) => {
  const { api, begin, load } = setup(t)
  const { id, turn } = await begin(false)
  assert.equal(turn.prompt, 'Pick a store')
  turn.ask([question])
  const [request] = (await load(id)).requests
  assert.deepEqual(request.questions, [question])
  await api('respond', { id, request: request.id, option: 'answer', answers: { db: ['Postgres'] } })
  assert.deepEqual(turn.replies[0].answers.db, ['Postgres'])
  assert.ok(!(await load(id)).history[0].items.length)
})

test('the tutor explains a pending question, only reads and stays out of the way', async (t) => {
  const { api, begin, load, turns, until } = setup(t)
  const { id, turn } = await begin()
  turn.ask([question])
  const [request] = (await load(id)).requests
  const topic = { id, request: request.id, question: 'db' }
  const tutor = await api('tutor', topic)
  const lesson = await until(() => turns[1])
  assert.equal(lesson.o.access, 'plan')
  assert.equal(lesson.o.orchestrate, false)
  assert.match(lesson.prompt, /^You are the tutor/)
  assert.match(lesson.prompt, /Help me decide: Where do sessions live\?/)
  assert.doesNotMatch(lesson.prompt, /\(Recommended\)/)
  assert.equal((await load(id)).requests.length, 1, 'The question keeps waiting')
  assert.equal(await api('tutor', topic), tutor, 'One tutor per thread')
  assert.equal((await load(tutor)).queue.length, 1)
  await api('configure', { id: tutor, provider: 0, access: 'full' })
  assert.equal((await load(tutor)).settings.access, 'plan')
  await assert.rejects(api('learn', { id: tutor, value: true }), /not available/)
  const row = (await api('list')).items.find((r) => r.id === tutor)
  assert.equal(row.owner, id)
  assert.equal(row.helper, 'tutor')
  lesson.done('It depends.')
  await until(() => turns[2])
  assert.equal(turns.filter((x) => x.o.thread === id).length, 1, 'No report reaches the thread')
})

test('a quiz hides its answers, grades them and does not ask twice about one change', async (t) => {
  const { api, begin, load, turns, until, pushed, change } = setup(t)
  const { id, turn } = await begin()
  turn.done('Changed the retries.')
  const start = () => api('quiz', { id, op: 'start', all: true })
  const first = await start()
  assert.equal(first.state, 'writing')
  const exam = await until(() => turns[1])
  assert.equal(exam.o.helper, 'examiner')
  assert.equal(exam.o.access, 'plan')
  assert.match(exam.prompt, /const retries = 3/)
  assert.doesNotMatch(JSON.stringify(await load(exam.o.thread)), /const retries = 3/)
  assert.ok(!(await api('list')).items.some((r) => r.id === exam.o.thread))
  exam.ask([question])
  assert.equal(exam.replies[0].option, 'deny')
  exam.done(
    'Looking at { retries }.\n```json\n' +
      JSON.stringify({
        questions: [
          { question: 'What if all fail?', answer: 'It throws.', file: 'a.ts' },
          { question: 'Why three?', answer: 'A limit.' }
        ]
      }) +
      '\n```'
  )
  const get = () => api('quiz', { id, op: 'get', quiz: first.id })
  const ready = await until(async () => (await get()).state === 'ready' && get())
  assert.equal(ready.questions.length, 2)
  assert.doesNotMatch(JSON.stringify(pushed), /It throws\./)
  const answer = (answers) => api('quiz', { id, op: 'answer', quiz: first.id, answers })
  await assert.rejects(answer(['It throws', ' ']), /Answer every/)
  await answer(['It throws', 'No idea'])
  const grade = await until(() => turns[2])
  assert.match(grade.prompt, /"expected":"A limit\."/)
  grade.done('{"results":[{"ok":true,"note":"Yes."},{"ok":false,"note":"Think of load."}]}')
  const graded = await until(async () => (await get()).state === 'graded' && get())
  assert.deepEqual(
    graded.questions.map((q) => q.ok),
    [true, false]
  )
  assert.equal(graded.questions[1].answer, 'A limit.')
  assert.equal((await start()).id, first.id)
  await answer(['', 'It limits the load'])
  const again = await until(() => turns[3])
  assert.doesNotMatch(again.prompt, /What if all fail/)
  again.done('{"results":[{"ok":true,"note":"Right."}]}')
  await until(async () => (await get()).questions.every((q) => q.ok))
  assert.equal((await start()).state, 'graded')
  assert.equal(turns.length, 4)
  change.diff = '+const retries = 4'
  assert.notEqual((await start()).id, first.id)
})

test('a quiz never blocks: nothing to ask, a bad reply, a skip and a restart', async (t) => {
  const { store, api, begin, turns, until, change, reopen } = setup(t)
  const { id, turn } = await begin()
  turn.done('Done.')
  const start = async (diff, files = 1) => {
    Object.assign(change, { diff, files })
    const at = turns.length
    const quiz = await api('quiz', { id, op: 'start' })
    return { quiz, exam: files ? await until(() => turns[at]) : null }
  }
  const state = async (quiz, wanted) =>
    until(async () => (await api('quiz', { id, op: 'get', quiz: quiz.id })).state === wanted)
  assert.equal((await start('', 0)).quiz.state, 'none')
  const plain = await start('a')
  plain.exam.done('{"questions":[]}')
  await state(plain.quiz, 'none')
  const bad = await start('b')
  bad.exam.done('Sorry, I cannot.')
  await state(bad.quiz, 'failed')
  const hurry = await start('c')
  assert.equal((await api('quiz', { id, op: 'skip', quiz: hurry.quiz.id })).state, 'skipped')
  hurry.exam.done('{"questions":[{"question":"Why?","answer":"Because."}]}')
  const db = store()
  await until(() => db.prepare('SELECT COUNT(*) AS n FROM learn_cards').get().n === 1)
  const cut = await start('d')
  const count = turns.length
  reopen()
  assert.equal((await api('quiz', { id, op: 'get', quiz: cut.quiz.id })).state, 'failed')
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(turns.length, count, 'An examiner is not resumed')
})

test('new threads and forks start as they should', async (t) => {
  const { api, begin, load } = setup(t)
  assert.equal(await api('learnDefault'), false)
  const { id, turn } = await begin()
  turn.done('Done.')
  const fork = await api('fork', { id, turn: (await load(id)).history[0].id })
  assert.equal((await load(fork)).learn, true)
  assert.equal((await load(await api('new'))).learn, false)
  await api('learnDefault', { value: true })
  assert.equal((await load(await api('new'))).learn, true)
})
