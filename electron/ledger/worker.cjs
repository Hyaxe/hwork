const { parentPort, workerData } = require('node:worker_threads')
const { openStore } = require('./store.cjs')
const { createReport, span } = require('./report.cjs')

const store = openStore(workerData.file)
let scanning = false
let stopped = false

function report({ query, prices, cells, now }) {
  const { before } = span(query.days ?? 30, now)
  const out = createReport(query, prices, now)
  const covered = store.providers()
  for (const cell of store.cells(before, now)) {
    cell.tokens = cell.input + cell.output + cell.cacheRead + cell.cacheWrite
    out.take(cell)
  }
  // hwork's own runs of these providers are already in the session files.
  for (const cell of cells)
    if (!covered.includes(cell.provider)) out.take({ ...cell, title: undefined })
  return out.done()
}
async function scan({ since }) {
  if (scanning) return null
  scanning = true
  let last = 0
  try {
    return await store.scan(workerData.roots, since, {
      stopped: () => stopped,
      progress(done, total) {
        if (Date.now() - last < 250) return
        last = Date.now()
        parentPort.postMessage({ progress: { done, total } })
      }
    })
  } finally {
    scanning = false
  }
}
parentPort.on('message', async ({ id, op, ...body }) => {
  if (op === 'close') {
    stopped = true
    while (scanning) await new Promise((done) => setTimeout(done, 10))
    store.close()
    return process.exit(0)
  }
  try {
    parentPort.postMessage({ id, value: op === 'scan' ? await scan(body) : report(body) })
  } catch (error) {
    parentPort.postMessage({ id, error: error.message })
  }
})
