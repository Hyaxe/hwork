const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const electron = require('electron')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
const smoke = process.argv.includes('--smoke')
const profile = smoke ? fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-smoke-')) : undefined
if (profile) env.HWORK_SAMPLE_DIR = profile
const child = spawn(electron, ['.', ...process.argv.slice(2)], { env, stdio: 'inherit' })
child.on('exit', (code) => {
  if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  process.exitCode = code ?? 1
})
