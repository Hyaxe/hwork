import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import https from 'node:https'
import { createGit } from '../electron/git/index.cjs'

test(
  'Git transfers use the selected HTTPS username and a single confirmed destination',
  { skip: process.env.HWORK_TEST_GIT_HTTPS !== '1', timeout: 60000 },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-git-https-'))
    const saved = { ...process.env }
    t.after(() => {
      process.env = saved
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
    })
    for (const key in process.env)
      if (/^(GIT_|HTTPS?_PROXY|ALL_PROXY)/i.test(key)) delete process.env[key]
    Object.assign(process.env, {
      HOME: root,
      USERPROFILE: root,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: path.join(root, 'missing'),
      NO_PROXY: '127.0.0.1'
    })
    const folder = path.join(root, 'local')
    const origin = path.join(root, 'repo.git')
    const cert = path.join(root, 'cert.pem')
    const key = path.join(root, 'key.pem')
    const openssl = process.env.HWORK_TEST_OPENSSL || 'openssl'
    execFileSync(
      openssl,
      [
        'req',
        '-newkey',
        'rsa:2048',
        '-x509',
        '-nodes',
        '-keyout',
        key,
        '-out',
        cert,
        '-days',
        '1',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1'
      ],
      { cwd: root, windowsHide: true, stdio: 'ignore' }
    )
    const run = (cwd, ...args) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      }).trim()
    run(root, 'init', '--bare', '-b', 'main', 'repo.git')
    run(root, 'init', '-b', 'main', 'local')
    const git = (...args) => run(folder, ...args)
    const names = []
    const server = https.createServer(
      { cert: fs.readFileSync(cert), key: fs.readFileSync(key) },
      (req, res) => {
        const endpoint = new URL(req.url, 'https://127.0.0.1')
        if (!req.headers.authorization) {
          res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="fixture"' })
          return res.end()
        }
        const auth = Buffer.from(req.headers.authorization.slice(6), 'base64').toString()
        const person = ['alice', 'bob'].find((user) => auth === user + ':fixture-only')
        if (!person) {
          names.push('unexpected')
          res.writeHead(403)
          return res.end()
        }
        names.push(person)
        const backend = spawn('git', ['http-backend'], {
          cwd: root,
          windowsHide: true,
          env: {
            ...process.env,
            GIT_PROJECT_ROOT: root,
            GIT_HTTP_EXPORT_ALL: '1',
            REMOTE_USER: person,
            REMOTE_ADDR: '127.0.0.1',
            PATH_INFO: endpoint.pathname,
            QUERY_STRING: endpoint.search.slice(1),
            REQUEST_METHOD: req.method,
            CONTENT_TYPE: req.headers['content-type'] || '',
            CONTENT_LENGTH: req.headers['content-length'] || ''
          }
        })
        req.pipe(backend.stdin)
        backend.stdin.on('error', () => {})
        const result = []
        backend.stdout.on('data', (chunk) => result.push(chunk))
        backend.on('close', (code) => {
          const data = Buffer.concat(result)
          const split = data.indexOf('\r\n\r\n')
          if (code || split === -1) {
            res.writeHead(500)
            return res.end()
          }
          for (const row of data.subarray(0, split).toString().split('\r\n')) {
            const i = row.indexOf(':')
            if (i > 0) res.setHeader(row.slice(0, i), row.slice(i + 1).trim())
          }
          res.end(data.subarray(split + 4))
        })
      }
    )
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    const host = '127.0.0.1:' + server.address().port
    const url = 'https://' + host + '/repo.git'
    git('config', 'http.sslBackend', 'openssl')
    git('config', 'http.sslCAInfo', cert)
    git('config', 'http.extraHeader', 'Authorization: Basic stale')
    git(
      'config',
      'credential.helper',
      '!f() { if test "$1" = get; then echo password=fixture-only; fi; }; f'
    )
    git('remote', 'add', 'origin', url)
    const api = createGit(root)
    const call = (action, p = {}) => api(action, { folder, ...p })
    await call('saveProfile', {
      type: 'author',
      label: 'Test',
      name: 'Local',
      email: 'sample@example.invalid'
    })
    fs.writeFileSync(path.join(folder, 'sample.txt'), 'test\n')
    await call('stage', { path: 'sample.txt' })
    await call('commit', { message: 'Fixture' })
    const info = await call('status')
    const request = {
      remote: 'origin',
      kind: 'https',
      branch: info.branch,
      head: info.head,
      destination: host + '/repo.git',
      confirm: true
    }
    const select = (login) =>
      call('saveProfile', { type: 'account', kind: 'https', label: login, host, login })
    await select('alice')
    request.account = (await call('profiles')).choice.account
    await call('push', request)
    assert.ok(names.length && names.every((name) => name === 'alice'))
    assert.equal(run(origin, 'rev-parse', 'main'), info.head)
    names.length = 0
    await select('bob')
    request.account = (await call('profiles')).choice.account
    await call('fetch', request)
    await call('pull', request)
    assert.ok(names.length && names.every((name) => name === 'bob'))
    assert.equal(git('config', 'http.extraHeader'), 'Authorization: Basic stale')
  }
)
