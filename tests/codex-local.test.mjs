import { DatabaseSync } from 'node:sqlite'
import { createSessions } from '../electron/sessions.cjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { run, discover } from '../electron/provider.cjs'

test(
  'Codex CLI responds using a disposable home and loopback model',
  { skip: process.env.HWORK_TEST_CODEX_LOCAL !== '1', timeout: 45000 },
  async (t) => {
    const exe = discover(0)
    assert.ok(exe)
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-codex-local-'))
    let count = 0
    const server = http.createServer(async (req, res) => {
      if (req.method !== 'POST' || !req.url.endsWith('/responses')) {
        res.writeHead(404).end()
        return
      }
      for await (const chunk of req) void chunk
      count++
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const item = {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: 'Loopback response', annotations: [] }]
      }
      const response = {
        id: 'resp_1',
        object: 'response',
        model: 'gpt-5',
        status: 'completed',
        output: [item],
        usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 }
      }
      for (const event of [
        { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
        {
          type: 'response.output_text.delta',
          item_id: item.id,
          output_index: 0,
          content_index: 0,
          delta: 'Loopback response'
        },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response }
      ])
        res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
      res.end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.closeAllConnections()
      server.close()
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
    })
    const home = path.join(root, 'home')
    fs.mkdirSync(home)
    fs.writeFileSync(
      path.join(home, 'config.toml'),
      [
        'model_provider="loopback"',
        'check_for_update_on_startup=false',
        '[analytics]',
        'enabled=false',
        '[model_providers.loopback]',
        'name="Loopback"',
        'wire_api="responses"',
        'base_url="http://127.0.0.1:' + server.address().port + '/v1"',
        'request_max_retries=0',
        'stream_max_retries=0'
      ].join('\n')
    )
    const env = {
      CODEX_HOME: home,
      HOME: home,
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      TEMP: root,
      TMP: root,
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HTTPS_PROXY: 'http://127.0.0.1:1',
      HTTP_PROXY: 'http://127.0.0.1:1',
      NO_PROXY: '127.0.0.1'
    }
    function launch(cmd, args, opts) {
      const child = spawn(cmd, args, { ...opts, env, timeout: 20000 })
      return child
    }
    const turn = run(
      {
        index: 0,
        exe,
        folder: root,
        model: 'gpt-5',
        write: false,
        prompt: 'Return a synthetic reply.'
      },
      () => {},
      launch
    )
    const result = await turn.finished
    assert.equal(result.step, 'Done', result.error)
    assert.equal(result.text, 'Loopback response')
    assert.equal(result.tokens, 8)
    assert.equal(count, 1)
    const db = new DatabaseSync(':memory:')
    t.after(() => db.close())
    const sessions = createSessions(db)
    const scope = { thread: 'test', index: 0, exe, folder: root, model: 'gpt-5', write: false }
    for (const prompt of ['New session', 'Continue session']) {
      const session = sessions.begin(scope)
      assert.equal(!!session.resume, prompt === 'Continue session')
      const reply = await run({ ...scope, prompt, session }, () => {}, launch).finished
      sessions.finish(session, reply)
      assert.equal(reply.step, 'Done', reply.error)
      assert.equal(reply.text, 'Loopback response')
      assert.equal(sessions.status(scope), 'ready')
    }
    assert.equal(count, 3)
  }
)
