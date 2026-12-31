const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { file } = require('./items.cjs')
const changes = [
  [
    'src/retry.ts',
    `@@ -1,8 +1,19 @@
-export const retries = 1
+export const retries = 3
+const baseDelay = 250
+const ceiling = 4000
 
-export async function deliver(send: () => Promise<void>) {
+export function delay(attempt: number) {
+  return Math.min(ceiling, baseDelay * 2 ** attempt)
+}
+
+export async function deliver(
+  send: () => Promise<void>,
+  wait: (ms: number) => Promise<void>
+) {
   for (let i = 0; i <= retries; i++) {
     try {
       return await send()
-    } catch {}
+    } catch (error) {
+      if (i === retries) throw error
+      await wait(delay(i))
+    }
   }
 }`
  ],
  [
    'src/retry.test.ts',
    `@@ -1,7 +1,21 @@
 import { expect, it, vi } from 'vitest'
-import { deliver } from './retry'
+import { delay, deliver } from './retry'
 
-it('sends a request', async () => {
-  const send = vi.fn()
-  await deliver(send)
-  expect(send).toHaveBeenCalledOnce()
+it('backs off after temporary errors', async () => {
+  const send = vi.fn().mockRejectedValueOnce(new Error('Busy'))
+    .mockResolvedValue(undefined)
+  const wait = vi.fn()
+  await deliver(send, wait)
+  expect(send).toHaveBeenCalledTimes(2)
+  expect(wait).toHaveBeenCalledWith(250)
+})
+
+it('caps long delays', () => {
+  expect(delay(8)).toBe(4000)
+})
+
+it('preserves the last error', async () => {
+  const send = vi.fn().mockRejectedValue(new Error('Offline'))
+  await expect(deliver(send, vi.fn())).rejects.toThrow('Offline')
+  expect(send).toHaveBeenCalledTimes(4)
 })`
  ]
]
const files = changes.map(([name, diff]) => file(name, diff))
function project(folder, name) {
  if (fs.existsSync(path.join(folder, '.git'))) return
  fs.mkdirSync(path.join(folder, 'src'), { recursive: true })
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
      cwd: folder,
      stdio: 'ignore',
      windowsHide: true
    })
  git('init', '-q', '-b', 'main')
  git('config', '--local', 'user.name', 'Sample Developer')
  git('config', '--local', 'user.email', 'developer@example.com')
  fs.writeFileSync(
    path.join(folder, 'README.md'),
    '# ' + name + '\n\nRun npm test to verify the delivery client.\n'
  )
  const write = (sign) => {
    for (const [name, diff] of changes) {
      const lines = diff
        .split('\n')
        .slice(1)
        .filter((x) => !x.startsWith(sign))
        .map((x) => x.slice(1))
      fs.writeFileSync(path.join(folder, name), lines.join('\n') + '\n')
    }
  }
  write('+')
  git('add', 'README.md', 'src/retry.ts', 'src/retry.test.ts')
  write('-')
  fs.writeFileSync(path.join(folder, 'src/index.ts'), "export { deliver } from './retry'\n")
}
const prompts = [
  'Review the cancellation path. Can we stop a delivery between attempts?',
  'Fix the empty search view so it explains what to do when a request times out.',
  'Update the retry limit to three attempts and keep the final error.',
  'Document the release workflow for the delivery client, including a rollback check.',
  'Chart the last eight minutes of delivery traffic and highlight the peak.',
  'Refactor keyboard navigation in the request list. Keep focus on the selected row.',
  'Investigate the failed job from the last batch. Show the test output.',
  'Search for outdated examples in the setup guide and check the imports.',
  'Review how the batch handler validates empty inputs before sending.',
  'Implement a compact layout for the delivery summary and verify the result.',
  'Run a background scan of delayed jobs and report which queue is growing.',
  'Update the setup guide with a minimal example for local development.',
  'Ask for approval before running the smoke tests against the sample project.',
  'Fix retry backoff in the delivery client. Review the tests and show the patch.'
]
const summaries = [
  [
    'cancellation',
    'A delivery can stop before the first attempt, but there is no cancellation check after a delay. Pass an abort signal through the wait function and check it before sending again.'
  ],
  [
    'empty search',
    'The empty view now distinguishes a timeout from a search with no matches. Retrying keeps the existing filters, and clearing the query restores the full list.'
  ],
  [
    'release workflow',
    'Build and test the package, publish a candidate and run one synthetic delivery. Roll back to the last tagged package if the worker logs a duplicate or loses the final error.'
  ],
  [
    'keyboard navigation',
    'The selected request now keeps its focus after a refresh. If the row disappears, focus moves to the next visible request. The empty state sends focus back to the search field.'
  ],
  [
    'outdated examples',
    'Two examples still import the internal retry module. Both can use the public delivery entry point. The setup guide also needs to supply a wait function.'
  ],
  [
    'empty inputs',
    'Empty batches return before the client opens a connection. A missing destination fails validation before the first send, so neither case consumes retry attempts.'
  ],
  [
    'compact layout',
    'The compact summary keeps the delivery status, destination and elapsed time visible. Retry details open below the selected request, preserving the position of the other rows.'
  ],
  [
    'setup guide',
    'The setup guide now starts with an in-memory delivery function and an injectable delay. You can verify the retry sequence without configuring a network endpoint.'
  ],
  [
    'summarize the current behavior',
    'The handler catches every exception and exits the loop without throwing the last one. As a result, the caller may report a successful delivery even after both attempts fail.'
  ]
]
function summary(topic) {
  return summaries.find(([key]) => topic.toLowerCase().includes(key))?.[1]
}
const epoch = Date.now()
function limits() {
  return [
    [0, '5h', 38, 132],
    [0, 'Week', 61, 3660],
    [1, '5h', 72, 68],
    [1, 'Week', 24, 7520]
  ].map(([provider, label, used, minutes]) => ({
    provider,
    label,
    used: spent && !provider ? 0 : used,
    reset: epoch + minutes * 60000,
    minutes: label === '5h' ? 300 : 10080,
    updated: epoch
  }))
}
const accounts = {
  0: { plan: 'Pro', resets: 2, expires: epoch + 19 * 86400000 },
  1: { plan: 'Max', resets: 0, expires: 0 }
}
let spent = false
function useReset() {
  spent = true
  accounts[0].resets--
  return 'reset'
}
module.exports = { useReset, files, project, prompts, summary, limits, accounts }
