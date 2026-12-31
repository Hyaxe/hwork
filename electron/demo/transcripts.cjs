const fs = require('node:fs')
const path = require('node:path')

const day = 86400000
/** Repeatable, so two demos look alike. */
function dice(seed) {
  let value = seed
  return () => (value = (value * 16807) % 2147483647) / 2147483647
}

/** Session files as the CLIs write them, with invented counters, so Usage has a month to show. */
function seedTranscripts(root) {
  const folder = path.join(root, 'demo-sessions')
  const roots = [
    { provider: 0, folder: path.join(folder, 'codex') },
    { provider: 1, folder: path.join(folder, 'claude') }
  ]
  if (fs.existsSync(folder)) return roots
  for (const { folder } of roots) fs.mkdirSync(folder, { recursive: true })
  const random = dice(20260)
  const projects = ['Orbit Console', 'Parcel API', 'Beacon Worker', 'Mosaic Docs'].map((name) =>
    path.join(root, name)
  )
  const pick = (list, bias = 1) => list[Math.floor(random() ** bias * list.length)]
  for (let back = 69; back >= 0; back--) {
    const date = Date.now() - back * day
    const busy = [0, 6].includes(new Date(date).getDay()) ? 0.35 : 1
    for (const index of [0, 1]) {
      for (let session = 0; session < Math.round((1 + random() * 3) * busy); session++) {
        const id = `sample-${index}-${back}-${session}`
        const cwd = pick(projects, 1.6)
        const model = index
          ? pick(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'], 1.5)
          : pick(['gpt-6.3-astra', 'gpt-6.2-sol', 'orbit-preview'], 2)
        const lines = []
        let at = back
          ? new Date(date).setHours(9 + Math.floor(random() * 9), 5)
          : date - (2 + session * 5) * 3600000
        const stamp = () => new Date((at += 20000 + random() * 160000)).toISOString()
        if (!index) {
          lines.push({ type: 'session_meta', timestamp: stamp(), payload: { id, cwd } })
          if (random() > 0.8)
            lines.push({
              type: 'event_msg',
              timestamp: stamp(),
              payload: {
                type: 'thread_settings_applied',
                thread_settings: { service_tier: 'priority' }
              }
            })
          lines.push({ type: 'turn_context', timestamp: stamp(), payload: { model, cwd } })
        }
        let context = 14000 + random() * 20000
        for (let step = 0; step < 8 + random() * 26 * busy; step++) {
          const fresh = Math.round(900 + random() * 5200)
          const output = Math.round(250 + random() * 2600)
          const cached = Math.round(context)
          context += fresh + output
          if (index)
            lines.push({
              type: 'assistant',
              timestamp: stamp(),
              sessionId: id,
              cwd,
              requestId: id + step,
              message: {
                id: 'message-' + step,
                model,
                usage: {
                  input_tokens: Math.round(fresh / 20),
                  cache_read_input_tokens: cached,
                  cache_creation_input_tokens: fresh,
                  output_tokens: output
                }
              }
            })
          else
            lines.push({
              type: 'token_usage_record',
              timestamp: stamp(),
              payload: {
                response_id: id + step,
                usage: {
                  input_tokens: cached + fresh,
                  cached_input_tokens: cached,
                  output_tokens: output,
                  reasoning_output_tokens: Math.round(output / 3)
                }
              }
            })
        }
        const file = path.join(roots[index].folder, id + '.jsonl')
        fs.writeFileSync(file, lines.map((line) => JSON.stringify(line) + '\n').join(''))
        fs.utimesSync(file, at / 1000, at / 1000)
      }
    }
  }
  return roots
}
module.exports = { seedTranscripts }
